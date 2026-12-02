"""Local JSONL transport owned by Wendi. No UI automation, web server or plugins."""
from pathlib import Path
import sys, json, hashlib, shutil, threading, queue, time, logging
HERE=Path(__file__).resolve().parent
sys.path.insert(0,str(HERE))
from policy import ConversationGate,person,group
from picture_policy import approved_picture
from picture_delivery import send_picture,send_caption
from image_policy import ImageOffers
from emoticon_policy import EmoticonOffers,download as download_emoticon
from quote_delivery import provider_for, send_current_quote
from quote_policy import offer_quote
from document_policy import DocumentOffers
from video_policy import unavailable_offer
from sender_name import sender_name
from group_name import group_name
logging.disable(logging.CRITICAL)

def prepare_sdk(data_directory):
    manifest=json.loads((HERE/'sdk-manifest.json').read_text(encoding='utf-8'))
    destination=Path(data_directory)/('sdk-'+manifest['commit'][:12]+'-wendi2')
    source=HERE/'vendor/helper'
    for relative,digest in manifest['files'].items():
        original=(source/relative).resolve(); target=(destination/relative).resolve()
        if not original.is_relative_to(source.resolve()) or not target.is_relative_to(destination.resolve()): raise ValueError('sdk_path')
        if hashlib.sha256(original.read_bytes()).hexdigest()!=digest: raise ValueError('sdk_integrity')
        if not target.exists() or hashlib.sha256(target.read_bytes()).hexdigest()!=digest:
            target.parent.mkdir(parents=True,exist_ok=True); shutil.copy2(original,target)
    sys.path[:0]=[str(destination/'native'),str(destination)]
    return destination

def main():
    if len(sys.argv)!=2: return 2
    data=Path(sys.argv[1]).resolve(); data.mkdir(parents=True,exist_ok=True)
    prepare_sdk(data)
    from text_service import NativeTextService,inspect_profile
    from run_selftest import wechat_candidates,modules,compatible_core
    from wxbot_framework.mentions import parse_at_members
    baseline=json.loads((Path(sys.modules['run_selftest'].__file__).parent/'compatibility.json').read_text(encoding='utf-8'))
    def discover():
        profiles=[]
        for pid in wechat_candidates():
            core=modules(pid).get('weixin.dll')
            if not core or not compatible_core(core[1],baseline): continue
            profile=inspect_profile(pid)
            if profile: profiles.append({'pid':pid,'account':profile['wxid'],'name':profile.get('name','')[:100],'compatible':True})
        return profiles
    output_lock=threading.Lock(); stop=threading.Event(); requests=queue.Queue()
    seen_chats={}; service=None; gate=None; activate_after=float('inf'); last_sequence=0
    images=ImageOffers();image_requests={};image_files={};image_lock=threading.RLock()
    emoticons=EmoticonOffers();emoticon_files={}
    documents=DocumentOffers();document_requests={};document_files={};document_lock=threading.RLock()
    def emit(value):
        with output_lock:
            sys.stdout.write(json.dumps(value,ensure_ascii=True)+'\n'); sys.stdout.flush()
    def reader():
        try:
            for line in sys.stdin:
                if len(line)>180000: stop.set(); break
                try: request=json.loads(line)
                except ValueError: stop.set(); break
                if request.get('action')=='stop': stop.set()
                requests.put(request)
        finally: stop.set(); requests.put({'action':'stop','id':'eof'})
    class RestrictedService(NativeTextService):
        def _run(self,*args,**kwargs):
            result=NativeTextService._run(*args,**kwargs)
            if args and args[0] in ('--download-image','--download-file'):
                report=result.get('report',{})
                safe={k:report[k] for k in ('stage','exception','native_status','status','byte_count','completion_success') if type(report.get(k)) in (int,bool)}
                emit({'event':'document-diagnostic' if args[0]=='--download-file' else 'image-diagnostic','code':result.get('code') if type(result.get('code')) is int else None,'success':result.get('success') is True,'report':safe})
            return result
        def _map_message(self,message):
            nonlocal last_sequence
            if stop.is_set() or gate is None or time.monotonic()<activate_after or message.type not in (1,3,43,47,49,62): return None
            if message.dropped: stop.set(); emit({'event':'failure','error':'native_queue_overflow'}); return None
            if message.sequence<=last_sequence: return None
            last_sequence=message.sequence
            try:
                sender=message.sender.decode('utf-8'); receiver=message.receiver.decode('utf-8')
                if message.reserved&8: return None
                raw=message.image_xml if message.type in (3,43,47,49,62) or message.reserved&4 else message.text
                if message.type in (43,62):
                    with document_lock:value=unavailable_offer(gate,sender,receiver,message.native_message_id,raw.decode('utf-8'),documents)
                    if value:emit({'event':'incoming',**value,'receivedAtMs':int(time.time()*1000)})
                    return None
                if message.type==47:
                    with image_lock:value=emoticons.offer(gate,sender,receiver,message.native_message_id,raw.decode('utf-8'))
                    if value:emit({'event':'incoming',**value,'receivedAtMs':int(time.time()*1000)})
                    return None
                if message.type==49:
                    xml=raw.decode('utf-8')
                    members=parse_at_members(message.mention_source.decode('utf-8',errors='replace'))
                    with document_lock:
                        value=offer_quote(gate,sender,receiver,message.native_message_id,xml,members)
                        if value is None:
                            value=documents.offer(gate,sender,receiver,message.native_message_id,xml,message.sequence)
                    if value:emit({'event':'incoming',**value,'receivedAtMs':int(time.time()*1000)})
                    return None
                if message.type==3:
                    with image_lock:value=images.offer(gate,sender,receiver,message.native_message_id,raw.decode('utf-8'),message.sequence)
                    if value:emit({'event':'incoming',**value,'receivedAtMs':int(time.time()*1000)})
                    return None
                # Discover only identity and name; never publish message text to this list.
                if receiver==gate.account and sender!=gate.account:
                    kind='group' if group(sender) else 'private'
                    body=raw.decode('utf-8')
                    author,sep,_=body.partition(':\n') if kind=='group' else ('', '', '')
                    valid_chat=(kind=='private' and person(sender)) or (kind=='group' and sep and person(author) and author!=gate.account)
                    if valid_chat and (sender not in seen_chats or time.monotonic()-seen_chats[sender]>60) and len(seen_chats)<200:
                        try: name=(group_name(self,gate,sender) if kind=='group' else self._sender_wechat_name(sender)) or sender
                        except Exception: name=sender
                        seen_chats[sender]=time.monotonic()
                        emit({'event':'chat-seen','chatId':sender,'kind':kind,'name':name[:100]})
                members=parse_at_members(message.mention_source.decode('utf-8',errors='replace'))
                if group(sender) and receiver==gate.account:
                    author,sep,body=raw.decode('utf-8').partition(':\n')
                    if sep:
                        with image_lock:
                            images.arm(sender,author,body,gate.name);emoticons.arm(sender,author,body,gate.name)
                        with document_lock:documents.arm(sender,author,body,gate.name,mentioned=gate.account in members)
                with document_lock:value=documents.accept_text(gate,sender,receiver,message.native_message_id,raw.decode('utf-8'),members)
                if value: emit({'event':'incoming',**value,'receivedAtMs':int(time.time()*1000)})
            except (ValueError,UnicodeError): return None
            return None
        def _deliver_file(self,value):
            key=str(value.get('wendi_message_id',''))
            with document_lock:request_id=document_requests.pop(key,None)
            file=Path(value.get('file_path','')) if value.get('file_status')=='ready' else None
            if file and file.is_file() and file.resolve().is_relative_to((data/'documents').resolve()):
                if stop.is_set() or request_id is None:file.unlink(missing_ok=True);return
                with document_lock:document_files[key]=file
                emit({'id':request_id,'ok':True,'documentPath':str(file)})
            elif request_id is not None:emit({'id':request_id,'ok':False,'error':'document_unavailable'})
        def _deliver_image(self,value):
            key=str(value.get('wendi_message_id',''))
            with image_lock:request_id=image_requests.pop(key,None)
            file=Path(value.get('image_path','')) if value.get('image_status')=='ready' else None
            if file and file.is_file() and file.resolve().is_relative_to((data/'images').resolve()):
                if stop.is_set() or request_id is None:
                    file.unlink(missing_ok=True);return
                with image_lock:image_files[key]=file
                emit({'id':request_id,'ok':True,'imagePath':str(file)})
            elif request_id is not None:emit({'id':request_id,'ok':False,'error':'image_unavailable'})
    def disconnect():
        nonlocal service,gate
        if gate: gate.stop()
        if service: service.stop(); service=None
        with image_lock:
            files=list(image_files.values())+[p for target in emoticon_files.values() for p in (target,Path(str(target)+'.png'))];emoticon_files.clear();emoticons.offers.clear();emoticons.armed.clear();image_files.clear();image_requests.clear();images.offers.clear();images.armed.clear()
        for file in files:
            if file.resolve().is_relative_to((data/'images').resolve()):file.unlink(missing_ok=True)
        with document_lock:
            files=list(document_files.values());document_files.clear();document_requests.clear();documents.clear()
        for file in files:
            if file.resolve().is_relative_to((data/'documents').resolve()):file.unlink(missing_ok=True)
    threading.Thread(target=reader,daemon=True).start()
    def health():
        while not stop.wait(.5):
            current=service
            if current is not None and current.last_error is not None:
                emit({'event':'failure','error':'native_receiver_stopped'})
                stop.set(); requests.put({'action':'stop','id':'health'}); return
    threading.Thread(target=health,daemon=True).start()
    emit({'event':'ready','version':1})
    try:
        while True:
            request=requests.get(); identifier=request.get('id'); action=request.get('action')
            try:
                if action=='probe':
                    emit({'id':identifier,'ok':True,'profiles':discover()})
                elif action=='connect':
                    if service or stop.is_set(): raise ValueError('connection_not_allowed')
                    gate=ConversationGate(request['account'],request['peer'],scope=request.get('scope','tester'),private=request.get('private',True),groups=request.get('groups',False),name=request.get('name','温迪'))
                    profiles=[p['pid'] for p in discover() if p['account']==gate.account]
                    if len(profiles)!=1: raise ValueError('account_not_unique')
                    service=RestrictedService(account=gate.account,pid=profiles[0],media_directory=data/'images',file_directory=data/'documents',preserve_reports=False)
                    service.start()
                    if service.self_wxid!=gate.account: raise ValueError('account_mismatch')
                    activate_after=time.monotonic()+3
                    if stop.wait(3): raise ValueError('cancelled')
                    if service.last_error is not None: raise ValueError('receiver_stopped')
                    emit({'id':identifier,'ok':True,'version':service.wechat_version,'accountMatched':True,'backgroundQuote':provider_for(service) is not None})
                elif action=='health':
                    emit({'id':identifier,'ok':True,'connected':bool(service and gate and gate.active and not stop.is_set() and service.last_error is None)})
                elif action=='discard':
                    if gate: gate.discard(request.get('messageId'))
                    with document_lock:
                        documents.discard(request.get('messageId'));document_requests.pop(str(request.get('messageId')),None);document_file=document_files.pop(str(request.get('messageId')),None)
                    if document_file and document_file.resolve().is_relative_to((data/'documents').resolve()):document_file.unlink(missing_ok=True)
                    with image_lock:
                        images.discard(request.get('messageId'));emoticons.discard(request.get('messageId'))
                        file=image_files.pop(str(request.get('messageId')),None)
                    if file and file.resolve().is_relative_to((data/'images').resolve()):file.unlink(missing_ok=True)
                    emit({'id':identifier,'ok':True})
                elif action=='resolve-document-task':
                    if not service or stop.is_set() or not gate:raise ValueError('not_connected')
                    with document_lock:result=documents.resolve_recent(gate,request.get('messageId'),request.get('chatId'),request.get('senderId'),request.get('candidates'),request.get('currentAt'))
                    emit({'id':identifier,'ok':True,**result})
                elif action=='fetch-document':
                    if not service or stop.is_set():raise ValueError('not_connected')
                    key=str(request.get('messageId'))
                    with document_lock:
                        row=documents.take(key)
                        if row['problem']:raise ValueError(row['problem'])
                        document_requests[key]=identifier
                    submitted=service._file_receiver.submit({'raw_content':row['raw_content'],'sequence':row['sequence'],'wendi_message_id':key})
                    if not submitted:
                        with document_lock:pending_id=document_requests.pop(key,None)
                        if pending_id is not None:emit({'id':pending_id,'ok':False,'error':'document_unavailable'})
                elif action=='release-document':
                    with document_lock:
                        document_requests.pop(str(request.get('messageId')),None);file=document_files.pop(str(request.get('messageId')),None)
                    if file and file.resolve().is_relative_to((data/'documents').resolve()):file.unlink(missing_ok=True)
                    emit({'id':identifier,'ok':True})
                elif action=='fetch-emoticon':
                    if not service or stop.is_set() or not gate or not gate.active:raise ValueError('not_connected')
                    key=str(request.get('messageId'))
                    with image_lock:raw=emoticons.take(key)
                    target=data/'images'/('emoticon-'+key+'.bin');target.parent.mkdir(parents=True,exist_ok=True)
                    emoticon_files[key]=target
                    download_emoticon(raw,target,lambda **values:emit({'event':'emoticon-diagnostic',**values}))
                    emit({'id':identifier,'ok':True,'imagePath':str(target)})
                elif action=='release-emoticon':
                    target=emoticon_files.pop(str(request.get('messageId')),None)
                    if target:
                        target.unlink(missing_ok=True);Path(str(target)+'.png').unlink(missing_ok=True)
                    emit({'id':identifier,'ok':True})
                elif action=='fetch-image':
                    if not service or stop.is_set():raise ValueError('not_connected')
                    key=str(request.get('messageId'))
                    with image_lock:
                        row=images.take(key);image_requests[key]=identifier
                    service._image_receiver.submit({'raw_content':row['raw_content'],'sequence':row['sequence'],'wendi_message_id':key})
                elif action=='chat-names':
                    if not service or stop.is_set() or not gate or not gate.active:raise ValueError('not_connected')
                    ids=request.get('ids')
                    if not isinstance(ids,list) or len(ids)>30 or any(not group(v) for v in ids):raise ValueError('invalid_reply')
                    names=[];diagnostics={}
                    for chat in ids:
                        try:
                            diag={};name=group_name(service,gate,chat,diag);stage=diag.get('stage','unknown');diagnostics[stage]=diagnostics.get(stage,0)+1
                        except Exception:name=None
                        if isinstance(name,str) and name.strip() and name!=chat:names.append({'chatId':chat,'kind':'group','name':''.join(c for c in name if ord(c)>=32 and ord(c)!=127)[:100]})
                    emit({'id':identifier,'ok':True,'names':names,'nameDiagnostics':diagnostics})
                elif action=='sender-name':
                    if not service or stop.is_set():raise ValueError('not_connected')
                    emit({'id':identifier,'ok':True,'senderName':sender_name(service,gate,request.get('messageId'))})
                elif action=='release-image':
                    with image_lock:file=image_files.pop(str(request.get('messageId')),None)
                    if file and file.resolve().is_relative_to((data/'images').resolve()):file.unlink(missing_ok=True)
                    emit({'id':identifier,'ok':True})
                elif action=='send-image':
                    if not service or stop.is_set() or not gate or not gate.active:raise ValueError('not_connected')
                    try:file=approved_picture(data.parent/'素材库',request.get('assetId'))
                    except Exception:raise ValueError('picture_unavailable') from None
                    send_picture(service,gate,request['messageId'],file,request.get('caption'))
                    emit({'id':identifier,'ok':True,'nativeConfirmed':True})
                elif action=='send-picture-caption':
                    if not service or stop.is_set() or not gate or not gate.active:raise ValueError('not_connected')
                    send_caption(service,gate,request['messageId'],request['text'])
                    emit({'id':identifier,'ok':True,'nativeConfirmed':True})
                elif action=='send-quote':
                    if not service or stop.is_set() or not gate or not gate.active:raise ValueError('not_connected')
                    send_current_quote(service,gate,request['messageId'],request['text'])
                    emit({'id':identifier,'ok':True,'nativeConfirmed':True})
                elif action=='send-part':
                    if not service or stop.is_set(): raise ValueError('not_connected')
                    target,piece=gate.consume_part(request['messageId'],request['text'],request['partIndex'],request['partCount'],request['limit'])
                    if service.send_text(target,piece) is not True: raise ValueError('send_unconfirmed')
                    emit({'id':identifier,'ok':True,'nativeConfirmed':True,'parts':1})
                elif action=='send':
                    if not service or stop.is_set(): raise ValueError('not_connected')
                    target,pieces=gate.consume(request['messageId'],request['text']); completed=0
                    for piece in pieces:
                        if stop.is_set(): raise ValueError('cancelled')
                        if service.send_text(target,piece) is not True: raise ValueError('send_unconfirmed')
                        completed+=1
                        if completed<len(pieces) and stop.wait(.15): raise ValueError('cancelled')
                    emit({'id':identifier,'ok':True,'nativeConfirmed':True,'parts':completed})
                elif action=='stop':
                    disconnect(); emit({'id':identifier,'ok':True,'unloaded':True}); break
                else: raise ValueError('unknown_action')
            except Exception as error:
                code=str(error) if isinstance(error,ValueError) and str(error) in {'quote_unavailable','picture_unavailable','emoticon_unavailable','document_unavailable','unsupported_document','document_too_large','image_unavailable','account_not_unique','account_mismatch','send_unconfirmed','reply_capability_expired','invalid_reply','cancelled','not_connected'} else 'native_operation_failed'
                emit({'id':identifier,'ok':False,'error':code,'exceptionType':type(error).__name__})
                if action in {'connect','send','send-quote','send-part','send-picture-caption','stop'} or action=='send-image' and code!='picture_unavailable':
                    stop.set()
                    try: disconnect()
                    except Exception: emit({'event':'failure','error':'cleanup_pending'})
                    break
    finally:
        for target in emoticon_files.values():
            target.unlink(missing_ok=True);Path(str(target)+'.png').unlink(missing_ok=True)
        stop.set(); disconnect()
    return 0
if __name__=='__main__':
    try: raise SystemExit(main())
    except Exception:
        print(json.dumps({'event':'failure','error':'worker_start_failed'}),flush=True); raise SystemExit(1)
