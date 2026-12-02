"""Offers retain metadata locally; only an authorized fetch can download an image."""
import re,time
from collections import OrderedDict
from policy import person,group

class ImageOffers:
    def __init__(self,clock=time.monotonic):
        self.clock=clock;self.armed={};self.offers=OrderedDict()
    def arm(self,chat,author,body,name):
        if group(chat) and person(author) and name in body and re.search(r'看.{0,4}[图照]|[图照].{0,4}看|识别.{0,4}[图照]',body):
            self.armed[(chat,author)]=(self.clock(),body[:500])
            if len(self.armed)>100:self.armed.pop(next(iter(self.armed)))
    def offer(self,gate,sender,receiver,message_id,raw,sequence):
        if receiver!=gate.account or sender==gate.account or not isinstance(raw,str) or len(raw)>100000:return None
        if group(sender):
            author,sep,xml=raw.partition(':\n')
            armed=self.armed.pop((sender,author),None)
            if not sep or not armed or not 0<=self.clock()-armed[0]<=90:return None
            text=armed[1];body=author+':\n'+gate.name+' '+text
        else:author=sender;xml=raw;text='请看看这张图片，自然回应图片内容';body=text
        value=gate.accept(sender,receiver,message_id,body)
        if not value:return None
        # Keep the original group request, without the artificial trigger, as the visible input.
        value['text']=text;value['mediaType']='image'
        self.offers[str(message_id)]={'at':self.clock(),'value':value,'raw_content':xml,'sequence':sequence}
        if len(self.offers)>32:
            old,_=self.offers.popitem(last=False);gate.discard(old)
        return value
    def take(self,message_id):
        row=self.offers.pop(str(message_id),None)
        if not row or not 0<=self.clock()-row['at']<=120:raise ValueError('image_unavailable')
        return row
    def discard(self,message_id):self.offers.pop(str(message_id),None)
