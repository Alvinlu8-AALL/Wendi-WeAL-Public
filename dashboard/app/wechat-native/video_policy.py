"""Ordinary video bubbles currently have no verified original-media download."""
from policy import group,person

def unavailable_offer(gate,sender,receiver,message_id,raw,documents):
    if receiver!=gate.account or sender==gate.account or not isinstance(raw,str) or len(raw)>20000:return None
    text='收到一段普通视频，原片尚未获取'
    if group(sender):
        author,sep,_=raw.partition(':\n')
        if not sep or not person(author):return None
        armed=documents.armed.get((sender,author))
        if not armed or not 0<=documents.clock()-armed[0]<=90:return None
        value=gate.accept(sender,receiver,message_id,author+':\n'+gate.name+' '+text)
        if value:documents.armed.pop((sender,author),None)
    else:value=gate.accept(sender,receiver,message_id,text)
    if value:value.update(text=text,mediaType='video_notice')
    return value
