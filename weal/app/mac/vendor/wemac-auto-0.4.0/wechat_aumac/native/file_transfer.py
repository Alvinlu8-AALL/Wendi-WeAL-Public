"""Bounded native file upload, type-6 message construction and exact downloads.

A successful upload is not a sent message. Only the subsequent AppMsg receipt
can acknowledge send_file. No timeout or ambiguous receipt triggers a retry.
"""
from __future__ import annotations
from dataclasses import dataclass
import hashlib,math,re,time,uuid,xml.etree.ElementTree as ET
from pathlib import Path
from .cards import parse_xml
from .incoming_media import _read_regular, _write_private
from .media import base_request_placeholder
from .message_actions import identifier
from .sns_upload import NativeSnsUpload
from .wire import blob,integer

MAX_BYTES=32*1024*1024
MAX_SENT_FILE_SOURCES = 256


@dataclass(frozen=True)
class SentFileSource:
    staged_path: Path
    sha256: str
    message_sha256: str


def remember_sent_file(session, request, response, source_sha256):
    """Bind an acknowledged AppMsg to the exact bytes used by its upload."""
    if not isinstance(source_sha256, str) or not re.fullmatch(r'[0-9a-f]{64}', source_sha256):
        return
    key = (request['sender'], request['receiver'], response['server_message_id'])
    staged_path = session._file_upload_reader.folder / (source_sha256 + '.bin')
    xml_digest = hashlib.sha256(request['content'].encode('utf-8')).hexdigest()
    sources = session._sent_file_sources
    sources[key] = SentFileSource(staged_path, source_sha256, xml_digest)
    if len(sources) > MAX_SENT_FILE_SOURCES:
        del sources[next(iter(sources))]


def _read_sent_file(session, message, owner, text, size, md5):
    if message.get('direction') != 'outgoing' or message.get('sender') != owner or message.get('revoked'):
        return None
    key = (owner, message['chat_id'], str(message['message_id']))
    with session._rpc_lock:
        source = session._sent_file_sources.get(key)
        if source is None or hashlib.sha256(text.encode('utf-8')).hexdigest() != source.message_sha256:
            return None
        try:
            data = _read_regular(source.staged_path)
        except (OSError, ValueError):
            return None
    if len(data) != size or hashlib.sha256(data).hexdigest() != source.sha256:
        return None
    if md5 and hashlib.md5(data).hexdigest() != md5.lower():
        return None
    return data

def filename(value):
    if not isinstance(value,str) or not value or value in ('.','..') or len(value.encode('utf-8'))>180:
        raise ValueError('Filename must be nonempty and at most 180 UTF-8 bytes')
    if any(ord(c)<32 for c in value) or any(c in value for c in '/\\'):
        raise ValueError('Filename must be a single plain filename')
    return value

def validate_upload(result,key,data):
    if not result.get('ready'):return False
    if any(result.get(k) for k in ('return_code','secondary_error','server_error')):
        raise ValueError('Native file upload failed')
    if (result.get('client_id')!=key or (result.get('data_type'),result.get('file_type'),result.get('scene'))!=(1,1,5)
        or result.get('uploaded_bytes')!=len(data) or result.get('md5','').lower()!=hashlib.md5(data).hexdigest()):
        raise ValueError('Native file upload receipt differs from its source')
    if (not isinstance(result.get('file_id'),str) or not 1<=len(result['file_id'])<=8192
        or any(ord(c)<33 for c in result['file_id']) or not re.fullmatch(r'[a-fA-F0-9]{32}(?:[a-fA-F0-9]{32})?',result.get('aes_key',''))):
        raise ValueError('Native file upload lacks exact CDN metadata')
    return True

class NativeFileUpload(NativeSnsUpload):
    def __init__(self,session):
        super().__init__(session,config_key='nativeFileUpload',cache_name='Uploads')
    def upload(self,path,receiver,*,timeout=40):
        identifier(receiver)
        if not isinstance(timeout,(int,float)) or not math.isfinite(timeout) or not 0<timeout<=120:
            raise ValueError('Invalid file upload timeout')
        path=Path(path).expanduser().resolve();filename(path.name)
        if not path.is_file() or not 0<path.stat().st_size<=MAX_BYTES:raise ValueError('File must be 1 byte to 32 MiB')
        data=path.read_bytes()
        if not 0<len(data)<=MAX_BYTES:raise ValueError('File size changed while reading')
        digest=hashlib.sha256(data).hexdigest();key='wemac_file_'+uuid.uuid4().hex
        staged=self.folder/(digest+'.bin')
        with self.session._rpc_lock,self._lock:
            if self.session._closing or self._script is None:raise RuntimeError('File uploader is closing')
            if self.session.identity()['user_id']!=self.owner:raise RuntimeError('Account changed; reconnect uploader')
            if staged.is_symlink():raise ValueError('File staging path must be regular')
            if not staged.exists() or hashlib.sha256(staged.read_bytes()).hexdigest()!=digest:staged.write_bytes(data)
            staged.chmod(0o600);api=self._script.exports_sync
            job=api.prepare(key,str(staged),receiver);code=api.upload(job['id'])
            if code:
                api.release(job['id']);return {'status':'rejected','return_code':code,'stage':'file_upload','message_sent':False}
            deadline=time.monotonic()+timeout
            while time.monotonic()<deadline and not self.session._detached:
                result=api.result(job['id'])
                if result.get('ready'):
                    try:
                        validate_upload(result,key,data)
                        return {**result,'status':'acknowledged','filename':path.name,'source_sha256':digest,'message_sent':False}
                    except ValueError:
                        # Upload may exist; never submit a message with unverified metadata.
                        checks={k:result.get(k) for k in ('return_code','secondary_error','server_error','data_type','file_type','scene','uploaded_bytes')}
                        checks.update(client_matches=result.get('client_id')==key,md5_matches=result.get('md5','').lower()==hashlib.md5(data).hexdigest(),
                                      file_id_length=len(result.get('file_id','')),aes_key_length=len(result.get('aes_key','')))
                        return {'status':'unconfirmed','stage':'file_upload','message_sent':False,'receipt_checks':checks,
                                'detail':'Native upload receipt could not be validated; do not retry automatically'}
                    finally:api.release(job['id'])
                time.sleep(.1)
            return {'status':'unconfirmed','stage':'file_upload','message_sent':False,'upload_job':job['id'],'detail':'Upload may exist; do not retry automatically'}

def file_request(sender,receiver,name,media,*,client_id,timestamp):
    for value in (sender,receiver,client_id):identifier(value)
    filename(name)
    if isinstance(timestamp,bool) or not isinstance(timestamp,int) or not 0<timestamp<1<<32:raise ValueError('Invalid timestamp')
    if media.get('status')!='acknowledged' or not 0<media.get('uploaded_bytes',0)<=MAX_BYTES:raise ValueError('File upload must be acknowledged first')
    if not re.fullmatch('[a-fA-F0-9]{32}',media.get('md5','')):raise ValueError('File digest missing')
    if not re.fullmatch('[a-fA-F0-9]{32}(?:[a-fA-F0-9]{32})?',media.get('aes_key','')):raise ValueError('File CDN key missing')
    file_id=media.get('file_id','')
    if not isinstance(file_id,str) or not 1<=len(file_id)<=8192 or any(ord(c)<33 for c in file_id):raise ValueError('File CDN identifier missing')
    root=ET.Element('appmsg',{'appid':'','sdkver':'0'})
    for tag,value in [('title',name),('des',''),('action',''),('type','6'),('showtype','0'),('content',''),('url','')]:ET.SubElement(root,tag).text=value
    attach=ET.SubElement(root,'appattach')
    for tag,value in [('totallen',str(media['uploaded_bytes'])),('attachid',''),('fileext',Path(name).suffix.lstrip('.')),('cdnattachurl',file_id),('aeskey',media['aes_key']),('encryver','1'),('filemd5',media['md5'])]:ET.SubElement(attach,tag).text=value
    ET.SubElement(root,'md5').text=media['md5'];xml=ET.tostring(root,encoding='unicode');parse_xml(xml)
    app=(blob(1,sender)+blob(2,'')+integer(3,0)+blob(4,receiver)+integer(5,6)+blob(6,xml)+integer(7,timestamp)
         +blob(8,client_id)+integer(10,1)+blob(12,'<msgsource><alnode><fr>1</fr></alnode></msgsource>')+blob(13,'')+blob(14,'')+blob(15,''))
    return blob(1,base_request_placeholder())+blob(2,app)+blob(5,'')+integer(9,0)+integer(10,0)+integer(11,2)

def download_attachment(session,message,directory,*,source='auto'):
    """Read the acknowledged local upload if available, or its exact CDN resource."""
    if source not in ('auto', 'cdn'):
        raise ValueError('Attachment source must be auto or cdn')
    identifier(message.get('chat_id'));identifier(str(message.get('message_id','')))
    if message.get('message_type')!=49:raise ValueError('Expected a native app/file message')
    if session.event_chat_ids is not None and message['chat_id'] not in session.event_chat_ids:raise ValueError('Attachment outside session chat allowlist')
    owner=session.identity()['user_id']
    text=message.get('text') or ''
    if message['chat_id'].endswith('@chatroom'):text=re.sub(r'^[A-Za-z0-9_.@-]{1,128}:\r?\n(?=<)','',text)
    root=parse_xml(text);app=root if root.tag=='appmsg' else root.find('.//appmsg')
    if app is not None and app.findtext('type')=='74':
        # The upload-start notification has a token, not usable CDN metadata.
        # Resolve the completed upload, including a replacement message ID;
        # require its sender, time, title, size and digest to match. Never
        # guess credentials from the token or look up a similarly named file.
        title=app.findtext('title') or ''
        size=app.findtext('appattach/totallen') or ''
        digest=app.findtext('md5') or ''
        for attempt in range(21):
            if session.identity()['user_id']!=owner:raise RuntimeError('Account changed while waiting for attachment')
            rows=session.get_history(message['chat_id'],message_ids=[str(message['message_id'])],limit=1)
            replacement=False
            if not rows:
                resolved=session._database(extended=True).completed_file_message(message)
                rows=[resolved] if resolved else [];replacement=bool(resolved)
            if rows:
                candidate=rows[0]
                if (candidate.get('chat_id')!=message['chat_id'] or (not replacement and str(candidate.get('message_id'))!=str(message['message_id']))
                        or candidate.get('message_type')!=49):raise ValueError('Resolved attachment identity differs')
                fresh=parse_xml(candidate.get('text') or '')
                fresh=fresh if fresh.tag=='appmsg' else fresh.find('.//appmsg')
                if fresh is not None and fresh.findtext('type')=='6':
                    if (fresh.findtext('title') or '')!=title or (fresh.findtext('appattach/totallen') or '')!=size:
                        raise ValueError('Resolved attachment metadata differs')
                    if digest and (fresh.findtext('md5') or fresh.findtext('appattach/filemd5') or '').lower()!=digest.lower():
                        raise ValueError('Resolved attachment digest differs')
                    app=fresh;break
            if attempt<20:time.sleep(.5)
        else:raise RuntimeError('Native file upload is still pending; exact message has no completed CDN metadata')
    if app is None or app.findtext('type')!='6':raise ValueError('Not a native file message')
    attach=app.find('appattach')
    if attach is None:raise ValueError('Missing attachment metadata')
    name=Path((app.findtext('title') or 'attachment').replace('\\','/')).name
    ext=attach.findtext('fileext') or ''
    if not Path(name).suffix and re.fullmatch('[A-Za-z0-9]{1,12}',ext):name+='.'+ext
    name=re.sub(r'[\x00-\x1f/:]','_',name)
    suffix=Path(name).suffix[:16];stem=name[:-len(suffix)] if suffix else name
    name=stem.encode('utf-8')[:180-len(suffix.encode())].decode('utf-8','ignore')+suffix;filename(name)
    size=int(attach.findtext('totallen') or 0)
    if not 0<size<=MAX_BYTES:raise ValueError('Attachment must be 1 byte to 32 MiB')
    md5=attach.findtext('filemd5') or app.findtext('md5') or ''
    if md5 and not re.fullmatch('[a-fA-F0-9]{32}',md5):raise ValueError('Invalid attachment digest')
    data = _read_sent_file(session, message, owner, text, size, md5) if source == 'auto' else None
    if data is None:
        proof=session._cdn_download().download(attach.findtext('cdnattachurl') or '',attach.findtext('aeskey') or '',kind='file',expected_size=size)
        data = _read_regular(proof['path'])
        if len(data)!=size or (md5 and hashlib.md5(data).hexdigest()!=md5.lower()):raise ValueError('Downloaded file checksum/length mismatch')
        if hashlib.sha256(data).hexdigest()!=proof.get('output_sha256'):raise ValueError('Native download provenance differs')
    folder=Path(directory).expanduser().resolve()
    key=hashlib.sha256((owner+':'+message['chat_id']+':'+str(message['message_id'])).encode()).hexdigest()[:20]
    destination=folder/(key+'-'+name)
    with session._rpc_lock:
        if session.identity()['user_id'] != owner:
            raise RuntimeError('Account changed during download')
        if destination.is_symlink():raise ValueError('Attachment destination must be regular')
        return _write_private(destination, data)
