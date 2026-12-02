"""Bounded offers for triggered type-47 messages; URLs never leave worker."""
import re,time,hashlib,ssl,urllib.request,urllib.parse,xml.etree.ElementTree as ET
from collections import OrderedDict
from policy import group,person
MAX_BYTES=2*1024*1024
LEGACY_CDN={'wxapp.tc.qq.com','vweixinf.tc.qq.com','vweixin.tc.qq.com'}

def resource(raw):
 if not isinstance(raw,str) or len(raw)>20000 or '<!DOCTYPE' in raw.upper() or '<!ENTITY' in raw.upper():raise ValueError('emoticon_unavailable')
 try:
  root=ET.fromstring(raw);node=root if root.tag=='emoji' else root.find('.//emoji')
 except ET.ParseError:raise ValueError('emoticon_unavailable') from None
 if node is None:raise ValueError('emoticon_unavailable')
 url=node.get('cdnurl','');u=urllib.parse.urlsplit(url)
 host=(u.hostname or '').lower()
 if u.scheme not in ('http','https') or u.username or u.password or u.port not in (None,80 if u.scheme=='http' else 443) or u.fragment or '\\' in url or any(ord(c)<=32 or ord(c)==127 for c in url) or not (host in LEGACY_CDN or host.endswith('.qpic.cn') or host.endswith('.weixin.qq.com')) or len(url)>3000:raise ValueError('emoticon_unavailable')
 # Older dedicated CDN origins may require their advertised HTTP transport.
 # They require a declared content hash. No redirect or protocol fallback.
 url=urllib.parse.urlunsplit((u.scheme if host in LEGACY_CDN else 'https',host,u.path,u.query,''));md5=node.get('md5','')
 if (not md5 and u.scheme=='http' and host in LEGACY_CDN) or (md5 and not re.fullmatch('[a-fA-F0-9]{32}',md5)):raise ValueError('emoticon_unavailable')
 return url,md5.lower()
def metadata_report(raw):
 result={'length':len(raw) if isinstance(raw,str) else 0,'hasEmoji':False,'hasCdn':False,'hasEncrypted':False,'hasThumbnail':False,'hasMd5':False,'originAllowed':False,'cdnFamily':'unknown'}
 if not isinstance(raw,str) or len(raw)>20000 or '<!DOCTYPE' in raw.upper() or '<!ENTITY' in raw.upper():return result
 try:
  root=ET.fromstring(raw);node=root if root.tag=='emoji' else root.find('.//emoji')
  if node is not None:
   host=(urllib.parse.urlsplit(node.get('cdnurl','')).hostname or '').lower()
   result['cdnFamily']=host.split('.')[0] if host in LEGACY_CDN else 'qpic' if host.endswith('.qpic.cn') else 'weixin' if host.endswith('.weixin.qq.com') else 'other'
   result.update(hasEmoji=True,hasCdn=bool(node.get('cdnurl')),hasEncrypted=bool(node.get('encrypturl')),hasThumbnail=bool(node.get('thumburl')),hasMd5=bool(node.get('md5')))
  resource(raw);result['originAllowed']=True
 except Exception:pass
 return result
class NoRedirect(urllib.request.HTTPRedirectHandler):
 def redirect_request(self,*args,**kwargs):return None

def download(raw,destination,report=lambda **data:None):
 report(stage='metadata',**metadata_report(raw))
 url,md5=resource(raw)
 report(stage='request')
 opener=urllib.request.build_opener(NoRedirect(),urllib.request.ProxyHandler({}),urllib.request.HTTPSHandler(context=ssl.create_default_context()))
 try:
  with opener.open(urllib.request.Request(url,headers={'User-Agent':'Wendi/0.8'}),timeout=3) as response:
   report(stage='response',httpStatus=response.status)
   if response.status!=200:raise ValueError('emoticon_unavailable')
   chunks=[];size=0;deadline=time.monotonic()+8
   while size<=MAX_BYTES:
    if time.monotonic()>deadline:raise ValueError('emoticon_unavailable')
    chunk=response.read1(min(65536,MAX_BYTES+1-size))
    if not chunk:break
    chunks.append(chunk);size+=len(chunk)
   data=b''.join(chunks)
  report(stage='bytes',bytes=len(data))
  if len(data)>MAX_BYTES or len(data)<14 or not (data.startswith((b'GIF87a',b'GIF89a',b'\x89PNG\r\n\x1a\n',b'\xff\xd8\xff'))):raise ValueError('emoticon_unavailable')
  if md5 and hashlib.md5(data).hexdigest()!=md5:
   report(stage='integrity',matches=False);raise ValueError('emoticon_unavailable')
  destination.write_bytes(data);report(stage='downloaded',bytes=len(data))
 except urllib.error.HTTPError as e:
  report(stage='http_error',httpStatus=e.code);raise ValueError('emoticon_unavailable') from None
 except Exception:raise ValueError('emoticon_unavailable') from None
class EmoticonOffers:
 def __init__(self,clock=time.monotonic):self.clock=clock;self.armed={};self.offers=OrderedDict()
 def arm(self,chat,sender,text,name):
  if group(chat) and person(sender) and name in text and re.search(r'(?:看|识别).{0,6}表情|表情.{0,6}(?:看|意思)',text):self.armed[(chat,sender)]=(self.clock(),text[:500])
  if len(self.armed)>100:self.armed.pop(next(iter(self.armed)))
 def offer(self,gate,sender,receiver,mid,raw):
  if not gate.active or receiver!=gate.account or sender==gate.account or not isinstance(raw,str) or len(raw)>20000:return None
  if group(sender):
   author,sep,xml=raw.partition(':\n');armed=self.armed.pop((sender,author),None)
   if not sep or not armed or not 0<=self.clock()-armed[0]<=90:return None
   text=armed[1];body=author+':\n'+gate.name+' '+text
  else:author=sender;xml=raw;text='[对方发来一个表情]';body=text
  value=gate.accept(sender,receiver,mid,body)
  if not value:return None
  value.update(text=text,mediaType='emoticon');self.offers[str(mid)]=(self.clock(),xml)
  if len(self.offers)>32:key,_=self.offers.popitem(last=False);gate.discard(key)
  return value
 def take(self,key):
  row=self.offers.pop(str(key),None)
  if not row or not 0<=self.clock()-row[0]<=120:raise ValueError('emoticon_unavailable')
  return row[1]
 def discard(self,key):self.offers.pop(str(key),None)
