"""One-use file offers. XML/CDN credentials stay inside the native worker."""
import time,re
from collections import OrderedDict
from policy import person,group
MAX_DOCUMENT_BYTES=20*1024*1024
def purpose(text,short=False):
 if not isinstance(text,str) or re.search(r'(?:不要|不用|别|暂不|先不).{0,5}(?:分析|总结|读取|检查|翻译|处理|提取)',text):return False
 if re.search(r'(?:总结|分析|翻译|解释|整理|检查).{0,3}(?:得不错|得很好|得挺好|好了|完了)',text):return False
 if re.search(r'(?:我|你).{0,8}(?:刚才|之前|先前|刚刚|上次).{0,16}(?:让|要求|叫|说|检查|分析|重点)|(?:还记得|记不记得).{0,20}(?:要求|检查|分析|重点)',text):return False
 if short:
  # This is a reply to our explicit document-purpose question, not a global
  # keyword trigger. Imperative requests need no repeated word "document".
  related=re.search(r'文档|文件|课件|附件|表格|幻灯片|材料|资料|视频|短片|MP4|里面|这份',text)
  if not related and re.search(r'你是谁|你叫什么|你的名字|自我介绍|你(?:还)?在吗|在不在|现在几点|今天几号|今天天气|换个话题|聊点别的',text):return False
  if re.search(r'帮我|请你|麻烦|我想让你|我要你|能不能|能否|可以帮',text) and len(text.strip())>=5:return True
  if re.match(r'^\s*(?:请|看看|看下|看一下|找找|查查|改改|做完|做一下|解一下|把).{3,}',text):return True
 task=re.search(r'总结|概括|摘要|提炼|提取|翻译|检查|核对|校对|纠错|找.{0,4}(?:错误|问题|重点)|分析|解释|解答|回答|解题|比较|对比|评估|评价|复习计划|整理|改写|润色|\b(?:summari[sz]e|translate|extract|review|explain|analy[sz]e)\b',text,re.I)
 related=re.search(r'文档|文件|课件|附件|表格|幻灯片|材料|资料|视频|短片|MP4|里面|这份|\b(?:docx?|pptx?|xlsx?|word|excel|document|file)\b',text,re.I)
 question=re.search(r'什么|哪些|怎么|如何|有没有|是否|\b(?:what|how|does|which)\b',text,re.I)
 request=re.search(r'帮我|请|麻烦|我想|我要|能不能|能否|可以|[?？]|吗',text) or re.match(r'^\s*(?:总结|概括|提取|翻译|检查|核对|校对|分析|解释|比较|对比|整理|改写|润色|summari[sz]e|translate|extract|review|explain)',text,re.I)
 return bool((task and request or question and (related or short and re.search(r'主要|重点|讲了|讲的|内容|错误|公式|结论|数据|作者|结构|漏洞|论证|论据|论点|矛盾|语病|推理|排版',text))) and (short or related))
def cancelled(text):return bool(re.fullmatch(r'\s*(?:算了|取消|不用(?:看|分析|处理)?了?|先别(?:看|分析|处理)了?|等会再说)[吧啊呀了，。！？!?\s]*',text))
class DocumentOffers:
 def __init__(self,clock=time.monotonic,parse_metadata=None):
  if parse_metadata is None:
   from wxbot_framework.file_metadata import parse_file_metadata
   parse_metadata=parse_file_metadata
  self.clock=clock;self.parse_metadata=parse_metadata;self.armed={};self.offers=OrderedDict();self.pending={};self.purposes={}
 def clear(self):self.offers.clear();self.armed.clear();self.pending.clear();self.purposes.clear()
 def resolve_recent(self,gate,key,chat,sender,candidates,current_at):
  row=self.offers.get(str(key))
  if not gate.active or not row or row.get('chat')!=chat or row.get('sender')!=sender or chat!=sender or not person(sender) or not 0<=self.clock()-row['at']<=300:raise ValueError('document_unavailable')
  if not isinstance(candidates,list) or len(candidates)>24 or type(current_at) is not int:raise ValueError('document_unavailable')
  additions=[]
  for candidate in reversed(candidates):
   if not isinstance(candidate,dict) or candidate.get('role')!='user' or candidate.get('sender')!=sender:continue
   if candidate.get('documentBoundary') is True:break
   text=candidate.get('content');at=candidate.get('at')
   if not isinstance(text,str) or not 1<=len(text)<=2000 or type(at) is not int or not 0<=current_at-at<=300000:continue
   if cancelled(text) or re.search(r'(?:不要|不用|别|暂不|先不).{0,5}(?:分析|读取|处理)',text):break
   if purpose(text,short=True):
    task=text
    for extra in reversed(additions):
     if len(task)+len(extra)+8<=2000:task+='\n补充要求：'+extra
    row['waiting']=False;row['at']=self.clock();self.pending.pop(sender,None)
    return {'task':task}
   if len(additions)<3 and re.match(r'^\s*(?:重点|尤其|主要|只看|只要|不要|别|保留|按照|顺便|另外|用中文|用英文)',text):additions.append(text)
  return {}
 def accept_text(self,gate,sender,receiver,message_id,text,at_members=()):
  value=gate.accept(sender,receiver,message_id,text,at_members)
  if not value or value['kind']!='private':return value
  old=self.pending.get(sender);row=self.offers.get(old) if old else None
  if row and not 0<=self.clock()-row['at']<=300:
   self.discard(old);gate.discard(old)
   if purpose(text,short=True):value.update(row['fields'],documentTaskKnown=True,documentExpired=True);return value
   row=None
  if cancelled(text):
   if old:self.discard(old)
   self.purposes.pop(sender,None);return value
  pending_answer=bool(row and re.fullmatch(r'\s*(?:请)?(?:找|查|看|改|修改|审查|检查|分析|总结|翻译|润色|提取|整理|概括).{1,60}[。！？!?]?\s*',text) and not re.search(r'(?:刚才|之前|上次|记得|不要|不用|先不|别|好了|完了|不错)',text))
  if row and (purpose(text,short=True) or pending_answer):
   self.offers.pop(old,None);self.pending.pop(sender,None)
   row={**row,'at':self.clock(),'waiting':False};self.offers[str(message_id)]=row
   value.update(row['fields'],documentTaskKnown=True)
   return value
  if row:value['pendingDocument']={'name':row['fields']['documentName'],'kind':row['fields']['documentKind']}
  if purpose(text,short=True):
   value['documentPurposeCandidate']=True
   self.purposes[sender]=(self.clock(),text[:2000],str(message_id))
   if len(self.purposes)>32:self.purposes.pop(next(iter(self.purposes)))
  else:self.purposes.pop(sender,None)
  return value
 def arm(self,chat,author,text,name,mentioned=False):
  # Only trusted native mention metadata can arm a group document request.
  # A typed nickname or literal "@温迪" is not evidence of a real mention.
  if group(chat) and person(author) and mentioned is True:
   self.armed[(chat,author)]=(self.clock(),text[:500])
   if len(self.armed)>100:self.armed.pop(next(iter(self.armed)))
 def offer(self,gate,sender,receiver,message_id,raw,sequence):
  if receiver!=gate.account or sender==gate.account or not gate.active or not isinstance(raw,str) or len(raw)>20000:return None
  if group(sender):
   author,sep,xml=raw.partition(':\n');armed=self.armed.get((sender,author))
   if not sep or not armed or not 0<=self.clock()-armed[0]<=90:return None
   text=armed[1];body=author+':\n'+gate.name+' '+text
  else:
   author=sender;xml=raw;prior=self.purposes.get(sender)
   text=prior[1] if prior and 0<=self.clock()-prior[0]<=90 else '收到一份文档，尚未说明用途'
   body=text
  try:metadata=self.parse_metadata(xml)
  except Exception:return None
  if metadata is None:return None
  title=re.split(r'[/\\]',metadata.title)[-1];title=''.join(c for c in title if ord(c)>=32 and ord(c)!=127)[:150]
  ext=title.rsplit('.',1)[-1].lower() if '.' in title else metadata.extension.lower().lstrip('.')
  problem='unsupported_document' if ext not in ('docx','pptx','xlsx','mp4') else 'document_too_large' if type(metadata.size) is not int or not 1<=metadata.size<=MAX_DOCUMENT_BYTES else None
  value=gate.accept(sender,receiver,message_id,body)
  if not value:return None
  if group(sender):self.armed.pop((sender,author),None)
  known=group(sender) or text!='收到一份文档，尚未说明用途'
  fields=dict(mediaType='video' if ext=='mp4' else 'document',documentName=title or '未命名文档',documentKind=ext if ext in ('docx','pptx','xlsx','mp4') else '',documentBytes=metadata.size if type(metadata.size) is int else None,documentMetadata={'cdnPresent':bool(getattr(metadata,'cdnattachurl','')),'aesPresent':bool(getattr(metadata,'aeskey','')),'md5Present':bool(getattr(metadata,'md5',''))})
  value.update(text=text,**fields,documentTaskKnown=known)
  self.offers[str(message_id)]={'at':self.clock(),'raw_content':xml,'sequence':sequence,'problem':problem,'kind':ext,'name':title,'fields':fields,'waiting':not known,'chat':value['chatId'],'sender':value['senderId']}
  if not group(sender):
   old=self.pending.pop(sender,None)
   if old:self.discard(old)
   self.purposes.pop(sender,None)
   if not known:self.pending[sender]=str(message_id)
  if len(self.offers)>32:old=next(iter(self.offers));self.discard(old);gate.discard(old)
  return value
 def take(self,key):
  row=self.offers.get(str(key))
  if not row or row.get('waiting') or not 0<=self.clock()-row['at']<=120:raise ValueError('document_unavailable')
  self.offers.pop(str(key),None)
  return row
 def discard(self,key):
  key=str(key);self.offers.pop(key,None)
  for sender,mid in list(self.pending.items()):
   if mid==key:self.pending.pop(sender,None)
  for sender,prior in list(self.purposes.items()):
   if prior[2]==key:self.purposes.pop(sender,None)
