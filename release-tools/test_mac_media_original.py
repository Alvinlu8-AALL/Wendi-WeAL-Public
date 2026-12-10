"""Compile the WeAL decoder and check media originals using owned bytes only."""
import argparse
import ctypes as c
import hashlib
import io
import json
from pathlib import Path
import platform
import struct
import subprocess
import sys
import unittest

from build_native_macos import RECEIVE_LIBRARY, ROOT, build_receive_library
from test_mac_receive import ACCEPT_CHAT, Memory, Request


BUILDS = {
    '270604': (b'f99eae67e97bf49c49e9af799971fdd751138ed0db2c0df25376b3126735b057', 0x8624160),
    '270645': (b'cbec1b3945083f8676dd0bbb8b7da6276c56d916714bba85db62fa96dd7618f4', 0x89712a8),
}
OK, IGNORED, UNSUPPORTED = 0, 1, 2
ACCOUNT = b'wxid_fixture_self'
PEER = b'wxid_fixture_peer'
ROOM = b'fixture@chatroom'
NOW = 1700000000
SERVER_ID = (1 << 64) - 2
IMAGE_BASE = 0x100000000
MESSAGE_ADDRESS = 0x200000000
BODY_ADDRESS = 0x300000000
BODY_OFFSET = 0x118
SAMPLES = {
    'image': (3, b'<msg><img aeskey="image-key" cdnbigimgurl="image-original" hdlength="4096" '
                 b'cdnmidimgurl="image-standard" length="1024" cdnthumburl="unused"/></msg>', {
        'transport': 'c2c_cdn', 'aes_key': 'image-key', 'variants': [
            {'variant': 'original', 'file_id': 'image-original', 'expected_bytes': 4096},
            {'variant': 'standard', 'file_id': 'image-standard', 'expected_bytes': 1024},
        ],
    }),
    'video': (43, b'<msg><videomsg cdnrawvideourl="video-original" cdnrawvideoaeskey="raw-key" rawlength="8192" '
                  b'cdnvideourl="video-standard" aeskey="standard-key" length="2048" '
                  b'fromusername="wxid_fixture_xml"/></msg>', {
        'transport': 'c2c_cdn', 'variants': [
            {'variant': 'original', 'file_id': 'video-original', 'aes_key': 'raw-key', 'expected_bytes': 8192},
            {'variant': 'standard', 'file_id': 'video-standard', 'aes_key': 'standard-key', 'expected_bytes': 2048},
        ],
    }),
    'file': (49, b'<msg><appmsg><title>fixture.pdf</title><type>6</type><appattach>'
                 b'<cdnattachurl>file-original</cdnattachurl><attachid>unused</attachid><aeskey>file-key</aeskey>'
                 b'<totallen>512</totallen><fileext>pdf</fileext></appattach></appmsg></msg>', {
        'transport': 'c2c_cdn', 'file_id': 'file-original', 'aes_key': 'file-key',
        'expected_bytes': 512, 'file_name': 'fixture.pdf',
    }),
    'emoticon': (47, b'<msg><emoji cdnurl="https://fixture.qpic.cn/owned.gif" '
                     b'md5="ABCDEF0123456789ABCDEF0123456789"/></msg>', {
        'transport': 'public_emoticon', 'url': 'https://fixture.qpic.cn/owned.gif',
        'md5': 'abcdef0123456789abcdef0123456789',
    }),
}


class SyntheticMessage:
    def __init__(self, build, kind, conversation):
        image_hash, vtable = BUILDS[build]
        media_type, body, _ = SAMPLES[kind]
        if conversation == ROOM:
            body = PEER + b':\r\n' + body

        object_bytes = bytearray(632)
        struct.pack_into('<Q', object_bytes, 0, IMAGE_BASE + vtable)
        struct.pack_into('<I', object_bytes, 0x0c, media_type)
        for offset, identity in ((0x18, conversation), (0x30, ACCOUNT)):
            object_bytes[offset:offset + len(identity)] = identity
            object_bytes[offset + 23] = len(identity)
        struct.pack_into('<Q', object_bytes, 0xe0, SERVER_ID)
        struct.pack_into('<I', object_bytes, 0xfc, NOW)
        struct.pack_into('<QQQ', object_bytes, BODY_OFFSET, BODY_ADDRESS, len(body), (1 << 63) | (len(body) + 1))

        self.memory = Memory()
        self.memory.parts[MESSAGE_ADDRESS] = object_bytes
        self.memory.parts[BODY_ADDRESS] = body + b'\0'
        self.request = Request(abi_version=1, struct_size=c.sizeof(Request), architecture=b'arm64',
                               slice_sha256=image_hash, build=build.encode(), cpu_subtype=0,
                               image_base=IMAGE_BASE, message_address=MESSAGE_ADDRESS, receive_mode=1,
                               now_seconds=NOW, account=ACCOUNT, read_bytes=self.memory.callback,
                               read_context=None)


class MediaOriginalTests(unittest.TestCase):
    def decode(self, message, kind, allowed, *, capture_file=..., capture_card=False):
        if capture_card:
            entry = self.library.weal_mac_receive_capture_matching
            extra_types, extra_args = [c.c_int], [1]
        elif capture_file is not ...:
            entry = self.library.weal_mac_receive_capture_file_matching
            extra_types, extra_args = [c.c_char_p], [capture_file]
        else:
            entry = getattr(self.library, f'weal_mac_receive_{kind}_original_matching')
            extra_types, extra_args = [], []
        entry.argtypes = [c.POINTER(Request), ACCEPT_CHAT, c.c_void_p, *extra_types,
                          c.c_void_p, c.c_size_t, c.POINTER(c.c_size_t)]
        entry.restype = c.c_int
        self.scopes = []

        @ACCEPT_CHAT
        def accept(_context, conversation):
            self.scopes.append(conversation)
            return int(conversation == allowed)

        output = c.create_string_buffer(b'previous output', 4096)
        size = c.c_size_t(123)
        status = entry(c.byref(message.request), accept, None, *extra_args, output, len(output), c.byref(size))
        if status != OK:
            self.assertEqual((output.value, size.value), (b'', 0))
            return status, None
        self.assertEqual(size.value, len(output.value))
        return status, json.loads(output.value)

    def assert_original(self, build, kind, conversation=PEER):
        message = SyntheticMessage(build, kind, conversation)
        status, event = self.decode(message, kind, conversation)
        self.assertEqual(status, OK)
        self.assertEqual(self.scopes, [conversation])
        media_type, _, expected = SAMPLES[kind]
        self.assertEqual(event['weal_native_attachment'], expected)
        self.assertEqual(event['native_type'], media_type)
        self.assertEqual(event['target_id'], conversation.decode())
        self.assertEqual(event['sender_wxid'], PEER.decode())
        self.assertEqual(event['to_wxid'], ACCOUNT.decode())
        self.assertEqual(event['message_id'], str(SERVER_ID))
        if conversation == ROOM:
            self.assertEqual(event['group_id'], ROOM.decode())
        if kind == 'file':
            self.assertEqual((event['native_subtype'], event['file_name']), (6, 'fixture.pdf'))

    def test_image_270604(self):
        self.assert_original('270604', 'image')

    def test_image_270645(self):
        self.assert_original('270645', 'image')

    def test_group_video_270604(self):
        self.assert_original('270604', 'video', ROOM)

    def test_group_video_270645(self):
        self.assert_original('270645', 'video', ROOM)

    def test_file_270604(self):
        self.assert_original('270604', 'file')

    def test_file_270645(self):
        self.assert_original('270645', 'file')

    def test_file_card_projection_has_no_original_credentials(self):
        status, event = self.decode(SyntheticMessage('270645', 'file', PEER), 'file', PEER, capture_card=True)
        self.assertEqual(status, OK)
        self.assertEqual(event['message'], [{'type': 'weal_file_card', 'data': {'title': 'fixture.pdf'}}])
        self.assertNotIn('weal_native_original', event)

    def test_file_capture_keeps_exact_authorized_group_original(self):
        message = SyntheticMessage('270645', 'file', ROOM)
        status, event = self.decode(message, 'file', ROOM, capture_file=b'fixture.pdf')
        self.assertEqual(status, OK)
        self.assertEqual(event['weal_native_original'], {'server_id': str(SERVER_ID), 'type': '49',
            'author': PEER.decode(), 'conversation': ROOM.decode(), 'file_name': 'fixture.pdf',
            'media_kind': 'file', 'text': SAMPLES['file'][1].decode()})

    def test_file_capture_requires_the_approved_name_and_route(self):
        message = SyntheticMessage('270645', 'file', ROOM)
        status, event = self.decode(message, 'file', ROOM, capture_file=None)
        self.assertEqual(status, OK)
        self.assertNotIn('weal_native_original', event)
        self.assertEqual(self.decode(message, 'file', ROOM, capture_file=b'other.pdf'), (IGNORED, None))
        message.memory.read_ranges.clear()
        self.assertEqual(self.decode(message, 'file', PEER, capture_file=b'fixture.pdf'), (IGNORED, None))
        self.assertTrue(all(end <= MESSAGE_ADDRESS + BODY_OFFSET for _, end in message.memory.read_ranges))

    def test_public_emoticon_270604(self):
        self.assert_original('270604', 'emoticon')

    def test_public_emoticon_270645(self):
        self.assert_original('270645', 'emoticon', ROOM)

    def test_public_emoticon_unreviewed_build_fails_closed(self):
        message = SyntheticMessage('270645', 'emoticon', PEER)
        message.request.build = b'270390'
        self.assertEqual(self.decode(message, 'emoticon', PEER), (UNSUPPORTED, None))
        self.assertEqual(self.scopes, [])
        self.assertEqual(message.memory.calls, 0)

    def test_unapproved_room_270645_does_not_read_body(self):
        message = SyntheticMessage('270645', 'video', ROOM)
        self.assertEqual(self.decode(message, 'video', PEER), (IGNORED, None))
        self.assertEqual(self.scopes, [ROOM])
        self.assertTrue(all(end <= MESSAGE_ADDRESS + BODY_OFFSET for _, end in message.memory.read_ranges))

    def test_wrong_fingerprint_270645_fails_closed(self):
        message = SyntheticMessage('270645', 'image', PEER)
        message.request.slice_sha256 = BUILDS['270604'][0]
        self.assertEqual(self.decode(message, 'image', PEER), (UNSUPPORTED, None))
        self.assertEqual(self.scopes, [])
        self.assertEqual(message.memory.calls, 0)


def sha256(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def source_hashes():
    tools = ROOT / 'release-tools'
    native = ROOT / 'weal/native/macos'
    files = [Path(__file__).resolve(), tools / 'test_mac_receive.py', tools / 'build_native_macos.py']
    files.extend(path for path in native.glob('*.h'))
    files.extend(path for path in (native / 'receive').iterdir() if path.suffix in {'.h', '.mm'})
    return {str(path.relative_to(ROOT)): sha256(path) for path in sorted(files)}


def run(output):
    output.mkdir(parents=True, exist_ok=False)
    library_path = output / RECEIVE_LIBRARY
    record = {
        'kind': 'owned-media-original-decoder',
        'architecture': platform.machine(), 'macos': platform.mac_ver()[0],
        'source_commit': subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=ROOT, text=True).strip(),
        'source_sha256': source_hashes(),
        'compiled': False, 'tests': 0, 'success': False,
        'wechat_loaded': False, 'real_messages_read': 0, 'real_downloads': 0,
    }
    try:
        arch = 'arm64' if platform.machine() == 'arm64' else 'x64'
        build_receive_library(library_path, arch)
        record['compiled'] = True
        record['library_sha256'] = sha256(library_path)
        MediaOriginalTests.library = c.CDLL(str(library_path))
        suite = unittest.defaultTestLoader.loadTestsFromTestCase(MediaOriginalTests)
        log = io.StringIO()
        results = unittest.TextTestRunner(stream=log, verbosity=2).run(suite)
        (output / 'run.log').write_text(log.getvalue(), encoding='utf-8')
        print(log.getvalue(), end='')
        record.update(tests=results.testsRun, failures=len(results.failures), errors=len(results.errors))
        record['sources_stable'] = record['source_sha256'] == source_hashes()
        record['success'] = results.wasSuccessful() and record['sources_stable']
        return record['success']
    finally:
        (output / 'result.json').write_text(json.dumps(record, indent=2) + '\n', encoding='utf-8')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--out', type=Path, required=True, help='New directory for the library and test report')
    options = parser.parse_args()
    if sys.platform != 'darwin':
        parser.error('Native compilation requires macOS and Xcode command line tools.')
    sys.exit(0 if run(options.out.resolve()) else 1)
