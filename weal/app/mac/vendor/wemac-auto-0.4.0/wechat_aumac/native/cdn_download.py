"""Receive exact message attachments with the selected client's native CDN API."""
import hashlib,json,re,threading,time,uuid
from pathlib import Path
from importlib.resources import files

MAX_BYTES=32*1024*1024
_FILE_CDN_TIMEOUT = (0, -10012)
_FILE_RETRY_PAUSE = 1.0
_MIN_REMAINING_FOR_RETRY = 0.25


class NativeCdnCompletedError(RuntimeError):
    """The native client confirmed that this download finished with an error."""

    def __init__(self, primary, secondary):
        self.primary = primary
        self.secondary = secondary
        super().__init__(f'Native CDN download failed: primary={primary}, secondary={secondary}')

def public_download_addresses(host, addresses, *, approved_tunnel_host=None):
    """Permit a known WeChat CDN's Fake-IP only behind a macOS TUN route.

    All other nonpublic DNS answers remain rejected, including LAN/loopback.
    This exception never changes DNS, proxy settings or the requested URL.
    """
    import ipaddress,subprocess,sys
    ips={ipaddress.ip_address(row[4][0]) for row in addresses}
    if ips and all(ip.is_global for ip in ips):return True
    if (sys.platform!='darwin' or host.lower() not in ('wxapp.tc.qq.com', approved_tunnel_host) or not ips
            or any(ip not in ipaddress.ip_network('198.18.0.0/15') for ip in ips)):
        return False
    try:
        for ip in ips:
            route=subprocess.run(['/sbin/route','-n','get',str(ip)],capture_output=True,text=True,timeout=2)
            if route.returncode or not re.search(r'^\s*interface:\s*utun[0-9]+\s*$',route.stdout,re.M):return False
    except (OSError,subprocess.TimeoutExpired):return False
    return True

class NativeCdnDownload:
    def __init__(self,session):
        if session._session is None or session.mode not in ('receive','full'):
            raise RuntimeError('Native attachment reads require a connected receive/full session')
        self.session=session;self._script=None;self._lock=threading.RLock()
        self.owner=session.identity()['user_id']
        config=session.profile.get('nativeCdnDownload') or {};bridge=config.get('bridge') or {}
        if not bridge.get('path') or hashlib.sha256(Path(bridge['path']).read_bytes()).hexdigest()!=bridge.get('sha256'):
            raise RuntimeError('Native CDN reader fingerprint unavailable or changed')
        root=Path.home()/'Library/Containers'/str(session.profile.get('bundle_id'))/'Data/Library/Caches/Wemac-auto/Downloads'
        self.root=Path(config['cacheRoot']).resolve()
        if self.root!=root.resolve():raise ValueError('CDN output must belong to the selected WeChat container')
        self.root.mkdir(parents=True,exist_ok=True)
        self.root.chmod(0o700)
        options={k:session.profile[k] for k in ('corePath','functions','nativeCdnDownload')}
        script=session._session.create_script('const CONFIG='+json.dumps(options)+';\n'+files(__package__).joinpath('cdn_download_agent.js').read_text())
        errors=[];script.on('message',lambda m,d:errors.append(m.get('description','Native CDN agent failed')) if m.get('type')=='error' else None)
        try:
            script.load()
            if errors:raise RuntimeError('; '.join(errors))
            self._script=script
        except Exception:
            script.unload();raise
    def download(self,file_id,aes_key,*,kind='image',expected_size=0,timeout=30):
        if (not isinstance(file_id,str) or not 1<=len(file_id)<=8192 or '\0' in file_id
                or (kind!='http' and not re.fullmatch(r'[a-fA-F0-9]{32}(?:[a-fA-F0-9]{32})?',aes_key or ''))):
            raise ValueError('Native attachment CDN metadata is incomplete')
        if kind not in ('image','file','video','http') or not 0<=int(expected_size)<=MAX_BYTES or not 0<timeout<=60:
            raise ValueError('Native attachment download exceeds bounds')
        if kind=='http':
            if not self.session.profile.get('functions',{}).get('cdnHttpsDownload'):
                raise RuntimeError('This backend has no verified public HTTPS downloader')
            import socket,ipaddress
            from urllib.parse import urlsplit
            parsed=urlsplit(file_id)
            if parsed.scheme!='https' or not parsed.hostname or parsed.username or parsed.password or parsed.port not in (None,443) or any(ord(c)<33 for c in file_id):
                raise ValueError('Native public download requires a public HTTPS URL')
            addresses=socket.getaddrinfo(parsed.hostname,443,type=socket.SOCK_STREAM)
            if not public_download_addresses(parsed.hostname,addresses):
                raise ValueError('Native public download refuses local or private addresses')
        deadline = time.monotonic() + timeout
        try:
            receipt = self._download_once(file_id, aes_key, kind, expected_size, deadline)
            return {**receipt, 'attempts': 1}
        except NativeCdnCompletedError as exc:
            # A confirmed failed file read is finished. An unconfirmed callback
            # still belongs to its native job and cannot be safely replayed.
            if (kind != 'file' or (exc.primary, exc.secondary) != _FILE_CDN_TIMEOUT
                    or self.session._closing or self.session._detached
                    or deadline - time.monotonic() <= _FILE_RETRY_PAUSE + _MIN_REMAINING_FOR_RETRY):
                raise
            time.sleep(_FILE_RETRY_PAUSE)
            if deadline - time.monotonic() <= _MIN_REMAINING_FOR_RETRY:
                raise
        receipt = self._download_once(file_id, aes_key, kind, expected_size, deadline)
        return {**receipt, 'attempts': 2}

    def _download_once(self, file_id, aes_key, kind, expected_size, deadline):
        key='wemac_read_'+uuid.uuid4().hex;path=self.root/(key+'.bin')
        with self.session._rpc_lock,self._lock:
            if self.session._closing or self.session._detached or self._script is None:
                raise RuntimeError('Native CDN reader is disconnected or closing')
            if self.session.identity()['user_id']!=self.owner:raise RuntimeError('Account changed; reconnect downloader')
            if time.monotonic() >= deadline:
                raise TimeoutError('Native attachment download deadline expired before submission')
            api=self._script.exports_sync;job=api.start(key,file_id,aes_key,str(path),{'image':2,'file':5,'video':4,'http':8}[kind])
            if job['code']:
                api.release(job['id']);raise RuntimeError('Native CDN request rejected: '+str(job['code']))
            while time.monotonic()<deadline and not self.session._detached:
                result=api.status(job['id'])
                if result['ready']:
                    if result['error'] or result['secondary']:
                        error = NativeCdnCompletedError(result['error'], result['secondary'])
                        if not api.release(job['id']):
                            raise RuntimeError(f'{error}; failed to release native download job')
                        try:
                            path.unlink(missing_ok=True)
                        except OSError:
                            pass
                        raise error
                    try:
                        if not path.is_file() or path.is_symlink() or not 0<path.stat().st_size<=MAX_BYTES:
                            raise ValueError('Native downloaded attachment size is invalid')
                        if kind=='file' and expected_size and path.stat().st_size!=int(expected_size):
                            raise ValueError('Native attachment length differs from the message')
                        path.chmod(0o600)
                        if self.session.identity()['user_id']!=self.owner:raise RuntimeError('Account changed during native download')
                        return {'path':str(path),'native_download':True,'output_sha256':hashlib.sha256(path.read_bytes()).hexdigest()}
                    finally:api.release(job['id'])
                remaining = deadline - time.monotonic()
                if remaining > 0:
                    time.sleep(min(.1, remaining))
        raise RuntimeError('Native attachment download is unconfirmed; no automatic duplicate request')
    def close(self):
        with self._lock:
            if self._script:self._script.exports_sync.dispose();self._script.unload();self._script=None
