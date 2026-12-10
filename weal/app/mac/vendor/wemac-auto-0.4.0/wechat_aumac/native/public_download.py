"""Public HTTPS resources using verified TLS, pinned DNS and bounded redirects.

Authenticated WeChat CDN/file operations stay in the native transport. This
reader sends no cookies, account credentials or model API keys and never marks
its receipt as a native-client download.
"""
from __future__ import annotations
import hashlib,http.client,socket,ssl,time,uuid
from pathlib import Path
from urllib.parse import urljoin,urlsplit
from .cdn_download import MAX_BYTES,public_download_addresses


class HTTPStatusError(RuntimeError):
    def __init__(self, status):
        self.status = status
        super().__init__(f'HTTPS resource status {status}')


def resolve(url, *, host_allowed=None):
    if not isinstance(url,str) or not 1<=len(url)<=8192 or any(ord(c)<33 for c in url):
        raise ValueError('Invalid public resource URL')
    parsed=urlsplit(url)
    if parsed.scheme!='https' or not parsed.hostname or parsed.username is not None or parsed.password is not None or parsed.port not in (None,443):
        raise ValueError('Public resources require HTTPS without credentials')
    if host_allowed is not None and not host_allowed(parsed.hostname):
        raise ValueError('Public resource is outside the approved hosts')
    addresses=socket.getaddrinfo(parsed.hostname,443,type=socket.SOCK_STREAM)
    approved = parsed.hostname if host_allowed is not None else None
    if not public_download_addresses(parsed.hostname,addresses,approved_tunnel_host=approved):
        raise ValueError('Public resource refuses local or private addresses')
    addresses=sorted(addresses,key=lambda row:row[0]!=socket.AF_INET)
    return parsed,addresses[0][4][0]


class PinnedHTTPSConnection(http.client.HTTPSConnection):
    def __init__(self,hostname,address,timeout,context):
        super().__init__(hostname,443,timeout=timeout,context=context);self.address=address
    def connect(self):
        raw=socket.create_connection((self.address,443),self.timeout)
        try:self.sock=self._context.wrap_socket(raw,server_hostname=self.host)
        except BaseException:raw.close();raise


def fetch(url,*,timeout=20,signed_host=None):
    return fetch_response(url, timeout=timeout, signed_host=signed_host)[0]


def fetch_response(url, *, timeout=20, signed_host=None, host_allowed=None, max_bytes=MAX_BYTES,
                   user_agent='WemacAuto/4.2.1'):
    """Read HTTPS with an optional host policy, checked before every connection."""
    if not isinstance(timeout,(int,float)) or not 0<timeout<=60:raise ValueError('Invalid public resource timeout')
    if type(max_bytes) is not int or not 0 < max_bytes <= MAX_BYTES:
        raise ValueError('Invalid public resource size bound')
    if signed_host is not None:
        if not isinstance(url, str) or len(url) > 8192:
            raise ValueError('Invalid signed media URL')
        origin = urlsplit(url)
        if origin.hostname != signed_host or origin.fragment:
            raise ValueError('Signed media URL differs from the configured origin')
    import certifi
    context=ssl.create_default_context(cafile=certifi.where())
    deadline=time.monotonic()+timeout;visited=set()
    for hop in range(6):
        if url in visited:raise ValueError('Public resource redirect loop')
        visited.add(url)
        parsed,address=resolve(url) if host_allowed is None else resolve(url,host_allowed=host_allowed)
        remaining=deadline-time.monotonic()
        if remaining<=0:raise TimeoutError('Public resource deadline exceeded')
        connection=PinnedHTTPSConnection(parsed.hostname,address,min(10,remaining),context)
        try:
            target=(parsed.path or '/')+('?' + parsed.query if parsed.query else '')
            connection.request('GET',target,headers={'Accept':'*/*','Accept-Encoding':'identity','User-Agent':user_agent})
            response=connection.getresponse()
            if response.status in (301,302,303,307,308):
                if signed_host is not None:
                    raise ValueError('Signed media redirects are refused')
                location=response.getheader('Location')
                if not location:raise ValueError('Public resource redirect has no location')
                url=urljoin(url,location);continue
            if response.status!=200:raise HTTPStatusError(response.status)
            declared=response.getheader('Content-Length')
            if declared is not None and (not declared.isdecimal() or not 0<int(declared)<=max_bytes):raise ValueError('Public resource exceeds size bound')
            chunks=[];size=0
            while True:
                remaining=deadline-time.monotonic()
                if remaining<=0:raise TimeoutError('Public resource deadline exceeded')
                if connection.sock:connection.sock.settimeout(min(10,remaining))
                chunk=response.read(min(65536,max_bytes+1-size))
                if not chunk:break
                size+=len(chunk)
                if size>max_bytes:raise ValueError('Public resource exceeds size bound')
                chunks.append(chunk)
            if not size or (declared is not None and size!=int(declared)):raise ValueError('Public resource body is empty or incomplete')
            return b''.join(chunks), url, response.headers
        finally:connection.close()
    raise ValueError('Public resource exceeds redirect bound')


def download(session,url,*,timeout=20):
    with session._rpc_lock:
        if session._session is None or session._closing or session._detached or session.mode not in ('receive','full'):
            raise RuntimeError('Public resource reads require a connected receive/full session')
        owner=session.identity()['user_id']
        data=fetch(url,timeout=timeout)
        if session._closing or session._detached or session.identity()['user_id']!=owner:
            raise RuntimeError('Account changed or disconnected during public download')
        root=Path.home()/'Library/Containers'/session.profile['bundle_id']/'Data/Library/Caches/Wemac-auto/PublicResources'
        root.mkdir(parents=True,exist_ok=True);root.chmod(0o700)
        path=root/(uuid.uuid4().hex+'.bin')
        with path.open('xb') as stream:
            path.chmod(0o600);stream.write(data)
        return {'path':str(path),'native_download':False,'transport':'verified_public_https',
                'output_sha256':hashlib.sha256(data).hexdigest()}
