"""Download an exact incoming media item via its applicable transport."""
from __future__ import annotations

from contextlib import contextmanager
from dataclasses import dataclass, field
import hashlib
import io
import json
import math
import os
from pathlib import Path
import re
import stat
import tempfile
import time
import wave

from .cards import parse_xml
from .cdn_download import MAX_BYTES
from .media_experimental import amr_duration_ms
from .message_actions import message_reference
from .voice import HEADER, packets


class MediaAuthorizationRequired(PermissionError):
    """No usable authorization for this account and exact message."""


class MediaSourceMissing(MediaAuthorizationRequired):
    """The configured source has no entry for this media reference."""


@dataclass(frozen=True)
class MediaReference:
    account_id: str = field(repr=False)
    chat_id: str = field(repr=False)
    message_id: str = field(repr=False)
    kind: str

    def __post_init__(self):
        for identifier in (self.account_id, self.chat_id):
            if not isinstance(identifier, str) or not re.fullmatch(r'[A-Za-z0-9_.@-]{1,128}', identifier):
                raise ValueError('Media requires an exact account and chat ID')
        if (not isinstance(self.message_id, str) or not re.fullmatch(r'[1-9][0-9]{0,19}', self.message_id)
                or int(self.message_id) >= 1 << 64):
            raise ValueError('Media requires a server message ID')
        if self.kind not in ('voice', 'video', 'channels_video'):
            raise ValueError('Unsupported authorized media kind')

    @property
    def storage_key(self):
        values = (self.account_id, self.chat_id, self.message_id, self.kind)
        return hashlib.sha256(json.dumps(values).encode('ascii')).hexdigest()


def _read_regular(path):
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    with os.fdopen(fd, 'rb') as stream:
        info = os.fstat(stream.fileno())
        if not stat.S_ISREG(info.st_mode) or not 0 < info.st_size <= MAX_BYTES:
            raise ValueError('Media must be a regular file of at most 32 MiB')
        data = stream.read(MAX_BYTES + 1)
        if len(data) != info.st_size:
            raise ValueError('Media changed while reading')
        return data


def _media_extension(data, kind):
    if not isinstance(data, bytes) or not 0 < len(data) <= MAX_BYTES:
        raise ValueError('Invalid media size')
    if kind in ('video', 'channels_video'):
        # The registered desktop video format is MP4. The consumer still has
        # to decode an actual video stream before reporting visible frames.
        if len(data) < 24 or data[4:8] != b'ftyp' or not 16 <= int.from_bytes(data[:4], 'big') <= len(data):
            raise ValueError('Expected an MP4 media file')
        return '.mp4'
    if data.startswith(HEADER):
        for _ in packets(data):
            pass
        return '.silk'
    if data.startswith(b'#!AMR\n'):
        amr_duration_ms(data)
        return '.amr'
    if data.startswith(b'RIFF') and data[8:12] == b'WAVE':
        try:
            with wave.open(io.BytesIO(data), 'rb') as audio:
                frames = audio.getnframes()
                rate = audio.getframerate()
                frame_bytes = audio.getsampwidth() * audio.getnchannels()
                if not 0 < frames <= 60 * rate or len(audio.readframes(frames)) != frames * frame_bytes:
                    raise ValueError('Voice is empty, truncated or exceeds 60 seconds')
        except (wave.Error, EOFError) as exc:
            raise ValueError('Invalid PCM WAV voice') from exc
        return '.wav'
    raise ValueError('Expected SILK, AMR-NB or PCM WAV voice')


def _write_private(path, data):
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as stream:
        temporary = Path(stream.name)
        try:
            stream.write(data)
            stream.close()
            temporary.replace(path)
        finally:
            temporary.unlink(missing_ok=True)
    return path


class AuthorizedMediaDirectory:
    """A local store populated explicitly with files exported by their owner."""

    def __init__(self, directory):
        self.root = Path(directory).expanduser().resolve()

    def import_file(self, reference: MediaReference, path):
        data = _read_regular(Path(path).expanduser())
        _media_extension(data, reference.kind)
        return _write_private(self.root / reference.storage_key, data)

    def __call__(self, reference: MediaReference) -> bytes:
        try:
            return _read_regular(self.root / reference.storage_key)
        except FileNotFoundError:
            raise MediaSourceMissing('No authorized file for this account, chat and message') from None


@dataclass(frozen=True)
class SignedMediaGrant:
    reference: MediaReference
    url: str = field(repr=False)
    sha256: str
    expires_at: float


class SignedMediaProvider:
    """Consume short-lived download grants issued by a trusted media service.

    A caller supplies the resolver and exact download origin. The resolver
    receives only the message reference, never card XML or account credentials.
    """

    def __init__(self, resolve_grant, host):
        if not callable(resolve_grant) or not isinstance(host, str) or not re.fullmatch(r'[a-zA-Z0-9.-]+', host):
            raise ValueError('Expected a trusted grant resolver and exact HTTPS hostname')
        self.resolve_grant = resolve_grant
        self.host = host.lower()

    def __call__(self, reference: MediaReference) -> bytes:
        from .public_download import HTTPStatusError, fetch

        grant = self.resolve_grant(reference)
        if grant is None:
            raise MediaSourceMissing('No media grant for this message')
        if not isinstance(grant, SignedMediaGrant) or grant.reference != reference:
            raise MediaAuthorizationRequired('No matching media grant')
        if not isinstance(grant.expires_at, (float, int)) or not math.isfinite(grant.expires_at):
            raise MediaAuthorizationRequired('Invalid media grant expiry')
        if grant.expires_at <= time.time():
            raise MediaAuthorizationRequired('Media grant expired')
        if not isinstance(grant.sha256, str) or not re.fullmatch(r'[0-9a-f]{64}', grant.sha256):
            raise ValueError('Media grant must include SHA-256')
        try:
            data = fetch(grant.url, timeout=25, signed_host=self.host)
        except HTTPStatusError as exc:
            if exc.status in (401, 403, 404, 410):
                raise MediaAuthorizationRequired('Media grant rejected or no longer valid') from None
            raise
        if hashlib.sha256(data).hexdigest() != grant.sha256:
            raise ValueError('Downloaded media differs from the grant')
        return data


def _provider_bytes(session, reference):
    provider = session.media_provider
    if provider is None:
        raise MediaSourceMissing('No authorized media provider configured')
    return provider(reference)


def _message_xml(message, sender):
    text = message.get('text') or ''
    if message['chat_id'].endswith('@chatroom'):
        for separator in (':\r\n', ':\n'):
            if text.startswith(sender + separator):
                text = text[len(sender + separator):]
                break
    return parse_xml(text)


def _native_video(session, message, sender):
    from .backend_421 import BACKEND_ID

    if session.profile.get('backend') != BACKEND_ID:
        raise MediaAuthorizationRequired('Native video downloads require the 4.2.1 backend or an authorized source')
    root = _message_xml(message, sender)
    candidates = [child for child in root.iter('videomsg')]
    if len(candidates) != 1:
        raise MediaAuthorizationRequired('No exact original video metadata in this message')
    video = candidates[0]
    resource = video.get('cdnvideourl') or ''
    key = video.get('aeskey') or ''
    if (not re.fullmatch(r'[A-Za-z0-9_.=+/-]{16,8192}', resource) or resource.startswith('/')
            or not re.fullmatch(r'[0-9a-fA-F]{32}(?:[0-9a-fA-F]{32})?', key)):
        raise MediaAuthorizationRequired('No exact original video resource in this message')
    length = video.get('length') or ''
    if not re.fullmatch(r'[1-9][0-9]{0,7}', length) or int(length) > MAX_BYTES:
        raise ValueError('Video length is missing or exceeds 32 MiB')
    digest = video.get('md5') or ''
    if digest and not re.fullmatch(r'[0-9a-fA-F]{32}', digest):
        raise ValueError('Invalid video message digest')
    size = int(length)
    receipt = session._cdn_download().download(resource, key, kind='video', expected_size=size, timeout=30)
    if receipt.get('native_download') is not True:
        raise ValueError('Video downloader did not confirm a native result')
    data = _read_regular(receipt['path'])
    if len(data) != size or hashlib.sha256(data).hexdigest() != receipt.get('output_sha256'):
        raise ValueError('Downloaded video length or provenance differs')
    if digest and hashlib.md5(data).hexdigest() != digest.lower():
        raise ValueError('Downloaded video differs from the message digest')
    return data


def download(session, message, directory, *, kind):
    with session._rpc_lock:
        if session._session is None or session._closing or session._detached or session.mode not in ('receive', 'full'):
            raise RuntimeError('Media downloads require a connected receive/full session')
        if not isinstance(message, dict) or message.get('direction') != 'incoming':
            raise ValueError('Expected an incoming media message')
        chat_id = message.get('chat_id')
        if session.event_chat_ids is not None and chat_id not in session.event_chat_ids:
            raise ValueError('Media outside session chat allowlist')
        message_id, sender, message_type = message_reference(message, chat_id)
        owner = session.identity()['user_id']
        if sender == owner or message_type != {'voice': 34, 'video': 43, 'channels_video': 49}[kind]:
            raise ValueError('Incoming media sender or type differs')
        if kind == 'channels_video':
            root = _message_xml(message, sender)
            app = root if root.tag == 'appmsg' else root.find('./appmsg')
            if app is None and root.tag == 'message-fragments':
                app = root.find('./msg/appmsg')
            if app is None or (app.findtext('type') != '51' and app.find('.//finderFeed') is None):
                raise ValueError('Expected a received Channels card')
        reference = MediaReference(owner, chat_id, str(int(message_id)), kind)
        try:
            data = _provider_bytes(session, reference)
        except MediaSourceMissing:
            if kind != 'video':
                raise
            data = _native_video(session, message, sender)
        extension = _media_extension(data, kind)
        if session._closing or session._detached or session.identity()['user_id'] != owner:
            raise RuntimeError('Account changed or disconnected during media download')
        digest = hashlib.sha256(data).hexdigest()
        return _write_private(Path(directory).expanduser() / (reference.storage_key + '-' + digest + extension), data)
