"""Wendi's private-chat gate. Pure code; no desktop or native DLL access."""
import re, time
from collections import OrderedDict

def wxid(value):
    if not isinstance(value,str) or not re.fullmatch(r'[A-Za-z0-9_.-]{1,127}',value) or value in {'filehelper','weixin','fmessage'}:
        raise ValueError('invalid_private_identity')
    return value

def chunks(text,limit=900):
    if not isinstance(text,str) or not text.strip() or '\0' in text or len(text.encode('utf-8'))>48000:
        raise ValueError('invalid_reply')
    result=[]; current=''; size=0
    for char in text:
        length=len(char.encode('utf-8'))
        if size+length>limit: result.append(current); current=''; size=0
        current+=char; size+=length
    if current: result.append(current)
    return result

class PrivateGate:
    def __init__(self,account,peer,clock=time.monotonic):
        self.account=wxid(account); self.peer=wxid(peer)
        if account==peer: raise ValueError('same_identity')
        self.clock=clock; self.seen=OrderedDict(); self.pending={}; self.deliveries={}; self.active=True
    def accept(self,sender,receiver,message_id,text):
        if not self.active or sender!=self.peer or receiver!=self.account: return None
        if not re.fullmatch(r'[1-9][0-9]{0,19}',str(message_id)): return None
        if not isinstance(text,str) or not text.strip() or len(text)>2000 or '\0' in text: return None
        key=str(message_id)
        if key in self.seen: return None
        self.seen[key]=True
        if len(self.seen)>4096: self.seen.popitem(last=False)
        if len(self.pending)>=8: return None
        self.pending[key]=self.clock()
        return {'messageId':key,'text':text}
    def consume(self,message_id,text):
        pieces=chunks(text)
        at=self.pending.pop(str(message_id),None)
        if not self.active or at is None or not 0<=self.clock()-at<=300:
            raise ValueError('reply_capability_expired')
        return pieces
    def stop(self): self.active=False; self.pending.clear()

SYSTEM_PEERS={'filehelper','weixin','fmessage','newsapp','floatbottle','medianote','qmessage','qqmail','tmessage','weibo','feedsapp','brandsessionholder','notification_messages','exmail_tool'}
def person(value):
    return isinstance(value,str) and re.fullmatch(r'[A-Za-z0-9_.-]{1,127}',value) is not None and value not in SYSTEM_PEERS and not value.startswith('gh_')
def group(value):
    return isinstance(value,str) and re.fullmatch(r'[A-Za-z0-9_.-]{1,118}@chatroom',value) is not None

class ConversationGate:
    """Native identity and one-use destination capability. No nickname routing."""
    def __init__(self,account,tester,scope='tester',private=True,groups=False,name='温迪',clock=time.monotonic):
        self.account=wxid(account); self.peer=wxid(tester); self.scope=scope
        if scope not in {'tester','all'} or account==tester: raise ValueError('invalid_scope')
        self.private=private is True; self.groups=groups is True; self.name=name if isinstance(name,str) and 1<=len(name)<=20 else '温迪'
        self.clock=clock; self.seen=OrderedDict(); self.pending={}; self.deliveries={}; self.picture_captions={}; self.active=True
    def accept(self,sender,receiver,message_id,text,at_members=()):
        if not self.active or receiver!=self.account or sender==self.account: return None
        if not re.fullmatch(r'[1-9][0-9]{0,19}',str(message_id)): return None
        if not isinstance(text,str) or '\0' in text: return None
        if group(sender):
            if self.scope!='all' or not self.groups: return None
            author,sep,body=text.partition(':\n')
            if not sep or not person(author) or author==self.account: return None
            if self.account not in at_members and self.name not in body: return None
            kind='group'; target=sender
        else:
            if not self.private or not person(sender) or (self.scope=='tester' and sender!=self.peer): return None
            author=sender;body=text;kind='private';target=sender
        if not body.strip() or len(body)>2000: return None
        key=str(message_id)
        if key in self.seen: return None
        self.seen[key]=True
        if len(self.seen)>4096:self.seen.popitem(last=False)
        if len(self.pending)>=96:return None
        self.pending[key]={'at':self.clock(),'target':target,'kind':kind,'sender':author}
        return {'messageId':key,'text':body,'chatId':target,'senderId':author,'kind':kind}
    def consume(self,message_id,text):
        pieces=chunks(text); permit=self.pending.pop(str(message_id),None)
        if not self.active or permit is None or not 0<=self.clock()-permit['at']<=300:raise ValueError('reply_capability_expired')
        return permit['target'],pieces
    def consume_part(self,message_id,text,index,total,limit):
        if type(index) is not int or type(total) is not int or type(limit) is not int or not 2<=total<=512 or not 0<=index<total or limit not in (30,150,900):raise ValueError('invalid_reply')
        if not isinstance(text,str) or not text.strip() or '\0' in text or (len(text.encode('utf-8'))>900 if limit==900 else len(text)>limit):raise ValueError('invalid_reply')
        key=str(message_id);delivery=self.deliveries.get(key)
        if delivery is None:
            if index!=0:raise ValueError('reply_capability_expired')
            permit=self.pending.pop(key,None)
            if not self.active or permit is None or not 0<=self.clock()-permit['at']<=300:raise ValueError('reply_capability_expired')
            delivery={**permit,'next':0,'total':total,'limit':limit};self.deliveries[key]=delivery
        if not self.active or index!=delivery['next'] or total!=delivery['total'] or limit!=delivery['limit'] or not 0<=self.clock()-delivery['at']<=300:raise ValueError('reply_capability_expired')
        delivery['next']+=1
        if delivery['next']==total:self.deliveries.pop(key,None)
        return delivery['target'],text
    def discard(self,message_id):
        key=str(message_id);self.pending.pop(key,None);self.deliveries.pop(key,None);self.picture_captions.pop(key,None)
    def consume_picture(self,message_id,caption):
        if not isinstance(caption,str) or not caption.strip() or len(caption)>80 or any(ord(c)<32 or ord(c)==127 for c in caption):raise ValueError('invalid_reply')
        self.picture_captions={k:v for k,v in self.picture_captions.items() if 0<=self.clock()-v['at']<=300}
        if len(self.picture_captions)>=96:raise ValueError('invalid_reply')
        key=str(message_id);permit=self.pending.pop(key,None)
        if not self.active or permit is None or not 0<=self.clock()-permit['at']<=300:raise ValueError('reply_capability_expired')
        self.picture_captions[key]={**permit,'caption':caption,'confirmed':False}
        return permit['target']
    def confirm_picture(self,message_id):
        permit=self.picture_captions.get(str(message_id))
        if not self.active or permit is None or not 0<=self.clock()-permit['at']<=300:raise ValueError('reply_capability_expired')
        permit['confirmed']=True;permit['confirmed_at']=self.clock()
    def consume_picture_caption(self,message_id,text):
        permit=self.picture_captions.pop(str(message_id),None)
        if not self.active or permit is None or not permit['confirmed'] or not 0<=self.clock()-permit['confirmed_at']<=30:raise ValueError('reply_capability_expired')
        if text!=permit['caption']:raise ValueError('invalid_reply')
        return permit['target']
    def stop(self):self.active=False;self.pending.clear();self.deliveries.clear();self.picture_captions.clear()
