const {richChat}=require('../ai/client.cjs');
'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {LearnedStyle,stylePolicy}=require('../ai/learned-style.cjs');
const {shouldLeaveAcknowledgementQuiet}=require('../ai/turn-taking.cjs');
const PHOTO_JOIN_MS=8000;
const PHOTO_POLL_GRACE_MS=900; // Match on message timestamps; allow one poll for a photo in transit.
const {localBase}=require('../wechat-test/alpha-client.cjs');
const {createReceiverMonitor}=require('./receiver-monitor.cjs');
const {SendJournal}=require('./send-journal.cjs');
const {DailyBudget}=require('./daily-budget.cjs');
const {MediaLibrary}=require('../agent/media-library.cjs');
const {directMusicCommand}=require('../music/intent.cjs');
const {selectedByUser}=require('../music/feedback.cjs');
const {requestedMusic,failureReply}=require('../music/request.cjs');
const {personaKey}=require('../ai/context.cjs');
const {requestPictureChoices}=require('../agent/picture-intent.cjs');
const {ContextPictures,readSettings}=require('../agent/context-pictures.cjs');
const {pictureRequest,choosePicture}=require('../agent/picture-reply.cjs');
const {AiClient,errorMessage}=require('../ai/client.cjs');
const {ConversationScheduler}=require('./scheduler.cjs');
const {ChatAccess}=require('./access.cjs');
const {isOverrideRequest}=require('../ai/instruction-guard.cjs');
const {MAX_BYTES,stickerVision,stickerReading}=require('../ai/vision.cjs');
const stickerLink=Symbol('adjacent sticker'), submittedReply=Symbol('reply submitted');
const {readImage}=require('./image-file.cjs');
const {emoticonFrames}=require('./emoticon-frames.cjs');
const {readDocument,memoryObservation}=require('../documents/reader.cjs');
const {videoFrames}=require('../video/frames.cjs');
const TESTER='应用管理员';
const backendProfiles=require('./backend-provider.cjs');
const ERRORS={ai_not_configured:'AI 模型尚未配置，请先在聊天测试页保存模型连接，再开启自动回复。微信后端连接独立保留。',werc_receiver_offline:'WeRC 已断开微信原生接收，请在 WeRC 的连接页连接当前微信，再开启温迪监听。',werc_status_unavailable:'暂时无法核实 WeRC 的微信接收状态，请检查 WeRC 本机服务后再开启监听。',send_journal_unavailable:'发送记录无法安全保存，已停止；不会继续发送或自动清空记录。',send_already_recorded:'这条气泡已有发送记录，已阻止再次提交；请先核对原结果。',send_journal_conflict:'发送内容与原记录不一致，已阻止再次提交。',daily_budget_unavailable:'每日额度记录不可用，已停止；请检查本机备份，不会自动清零额度。',pair_missing:'未找到原来绑定的小号和管理员私聊，请先恢复本机加密的 Alpha 绑定。',native_unavailable:'没有找到与已绑定小号匹配的受支持微信，请确认电脑版微信已登录。',native_operation_failed:'原生微信连接没有完成，已停止。请查看本机诊断；不会改用屏幕点击。',account_not_unique:'没有找到唯一匹配的小号进程，已停止。',account_mismatch:'当前微信账号与绑定小号不同，已停止。',native_timeout:'原生操作等待超时，结果尚未确认，已停止且不会重发。',native_exited:'原生连接已退出，已停止自动回复。',send_unconfirmed:'原生发送结果未确认，已停止，不会自动重发。',cleanup_pending:'原生任务尚在清理，请保持微信打开，清理完成前不要重新连接。',native_queue_overflow:'微信事件队列溢出，已停止，避免漏认或重复回复。',ai_settings_changed:'AI 设置发生变化，请重新连接原生微信通道。',consent_required:'请先确认当前回复范围并使用已保存的 AI 设置。',paused:'回复规则已暂停或关闭私聊，请先恢复。',session_limit:'本次连接已处理200条，已停止；需要时重新开启。',reply_capability_expired:'该消息的回复时限已过，已停止且不会重发。'};
Object.assign(ERRORS,require('./werc-client.cjs').replyAccessErrors);
const error=code=>Object.assign(Error(ERRORS[code]||ERRORS.native_operation_failed),{code});
const validId=x=>typeof x==='string'&&/^[A-Za-z0-9_.-]{1,127}$/.test(x)&&!['filehelper','weixin','fmessage'].includes(x);
function legacyPeer(dataDir,safeStorage){
 const bytes=fs.readFileSync(path.join(dataDir,'Alpha 本机连接','alpha-connection.json'));
 const record=JSON.parse(bytes),secret=JSON.parse(safeStorage.decryptString(Buffer.from(record.protected,'base64'))),b=secret.binding;secret.token='';
 if(!b||b.peerName!==TESTER||!validId(b.peerId))throw error('pair_missing');
 return {peer:b.peerId,alphaHash:crypto.createHash('sha256').update(bytes).digest('hex')};
}
function loadPair(dataDir,safeStorage){return require('../public-setup.cjs').loadBinding(dataDir,safeStorage);}
function legacyPrivatePair(dataDir,safeStorage){
 let diagnostic={recordRead:false,decrypted:false};
 try{
  const file=path.join(dataDir,'Alpha 本机连接','alpha-connection.json');const record=JSON.parse(fs.readFileSync(file,'utf8'));
  diagnostic.recordRead=true;
  const secret=JSON.parse(safeStorage.decryptString(Buffer.from(record.protected,'base64'))),b=secret.binding;secret.token='';
  const valid=x=>typeof x==='string'&&/^[A-Za-z0-9_.-]{1,127}$/.test(x)&&!['filehelper','weixin','fmessage'].includes(x);
  diagnostic={...diagnostic,decrypted:true,hasBinding:!!b,nameMatches:b?.peerName===TESTER,selfIdValid:valid(b?.selfId),accountIdIsWxid:typeof b?.accountId==='string'&&/^wxid_[A-Za-z0-9_.-]+$/.test(b.accountId),peerValid:valid(b?.peerId)};
  let account=valid(b?.selfId)?b.selfId:diagnostic.accountIdIsWxid?b.accountId:null;
  if(!account&&b&&b.peerName===TESTER&&valid(b.peerId)){
   try{const saved=JSON.parse(fs.readFileSync(path.join(dataDir,'微信原生连接','binding.json'),'utf8'));const n=JSON.parse(safeStorage.decryptString(Buffer.from(saved.protected,'base64')));const old=legacyPeer(dataDir,safeStorage);if(n.alphaHash===old.alphaHash&&n.peer===old.peer&&valid(n.account))account=n.account;}catch{}
  }
  if(!b||b.peerName!==TESTER||!account||!valid(b.peerId)||account===b.peerId)throw 0;
  return {account,peer:b.peerId};
 }catch{const e=error('pair_missing');e.pairDiagnostic=diagnostic;throw e;}
}
function createNativeManager({window,dataDir,contentDir=dataDir,contextRouter=null,safeStorage,getConfig,notice=()=>{},makeTransport=o=>process.platform==='darwin'?require('./werc-transport.cjs').createWechatTransport(o):new (require('./transport.cjs').NativeTransport)(o),getPair=()=>loadPair(dataDir,safeStorage),getLegacyPeer=()=>legacyPeer(dataDir,safeStorage),getExamples=()=>[],getMemory=()=>null,getMusic=()=>null,makeAi=()=>new AiClient({directory:path.join(dataDir,'AI 本机连接'),safeStorage,getConfig,getExamples,requestLimit:200}),now=Date.now,accessDefault='selected',makeReceiverMonitor=createReceiverMonitor,scheduleReconnect=setTimeout,clearReconnect=clearTimeout}){
 const recordStage=require('../runtime-log.cjs').trackConnection(path.join(dataDir,'微信原生连接'),ERRORS);
 let state={stage:'idle',transport:'native',tester:TESTER,connected:false,mode:null,received:0,replied:0,skipped:0,message:'使用免费原生通道连接温迪小号。',error:null,backendName:backendProfiles.selectedBackend(dataDir)==='weal'?'WeAL':'WeRC',backendChoices:backendProfiles.backendChoices(dataDir)};
 let backendSwitching=false;
 const chanceRevision=new Map(),styleByRoot=new Map();
 const contentRoot=()=>contextRouter?contextRouter.directory():contentDir;
 const learned=new Proxy({}, {get(_o,key){const root=contentRoot();if(!styleByRoot.has(root))styleByRoot.set(root,new LearnedStyle(root));const v=styleByRoot.get(root);return typeof v[key]==='function'?v[key].bind(v):v[key];}});
 function syncStyle(force=false){if(pair&&access)return learned.refresh(stylePolicy(access,pair.account),now(),force);}
 let transport=null,ai=null,pair=null,epoch=0,queue=[],processingEpoch=null,stopping=null,settingsHash=null,seen=new Set(),seenFile=null,guard=null,fixedTimer=null,candidate=null,scheduler=null,clients=new Map(),modelMetadata=null,rulesHash=null,access=null,budget=null;
 let receiverMonitor=null,journal=null,journalAccount=null;
 let recovery=null,retryTimer=null;
 let contextPictures=null,pictureAccount=null;
 let pendingSticker=null,activeSticker=null,stickerReport='';
 const captureKey=Symbol('developer selected sticker');
 function stickerCapture(){
  if(activeSticker&&(activeSticker.until<=now()||!pair||replyPermit({kind:'private',chatId:pair.peer})!==activeSticker.grant)){activeSticker.cancelled=true;activeSticker=null;stickerReport='授权已变化或接收已到期，未导入。';}
  if(pendingSticker&&(pendingSticker.until<=now()||!pair||replyPermit({kind:'private',chatId:pair.peer})!==pendingSticker.grant)){pendingSticker.cancelled=true;pendingSticker=null;stickerReport='接收已到期或授权已变化，可以重新开启。';}
  return {waiting:!!pendingSticker||!!activeSticker,batch:!!(pendingSticker||activeSticker)?.batch,finishing:!!pendingSticker?.finishing,message:stickerReport};
 }
 const picturePolicy=()=>{if(!contextPictures||pictureAccount!==pair.account+contentRoot()){pictureAccount=pair.account+contentRoot();contextPictures=new ContextPictures(path.join(contentRoot(),'素材库'),pair.account,{now});}return contextPictures;};
 const profile=path.join(dataDir,'AI 本机连接','ai-connection.json');
 const routingConfig=()=>contextRouter?contextRouter.personas.config('wendi'):getConfig();
 const routing=()=>JSON.stringify([routingConfig().privateReply,routingConfig().groupReply,routingConfig().nativeScope,routingConfig().name]);
 const digest=()=>crypto.createHash('sha256').update(fs.readFileSync(profile)).digest('hex');
 const consentFile=path.join(dataDir,'微信原生连接','listen-consent.json');
 function consentStamp(binding,profileHash){
  return crypto.createHash('sha256').update(JSON.stringify([binding.account,binding.peer,profileHash])).digest('hex');
 }
 function remembered(stamp){
  try{return JSON.parse(fs.readFileSync(consentFile,'utf8')).stamp===stamp;}catch{return false;}
 }
 function rememberConsent(stamp){
  fs.writeFileSync(consentFile+'.writing',JSON.stringify({version:1,stamp}));
  fs.renameSync(consentFile+'.writing',consentFile);
 }
 function ensureAccess(){if(!access){pair=pair||getPair();access=new ChatAccess({directory:path.join(dataDir,'微信原生连接'),account:pair.account,tester:pair.peer,defaultMode:accessDefault});}return access;}
 function daily(){pair=pair||getPair();return budget||(budget=new DailyBudget(path.join(dataDir,'微信原生连接','daily-budget-'+crypto.createHash('sha256').update(pair.account).digest('hex').slice(0,16)+'.json'),{now}));}
 function update(patch){state={...state,...patch,...access?{permissions:access.snapshot(),styleLearning:learned.status()}:{}};if(state.backendName==='WeAL'&&typeof state.message==='string')state.message=state.message.replace(/WeRC/g,'WeAL');recordStage(state,now());if(state.error&&['paused','reconnecting','cleanup_pending'].includes(state.stage)&&(/^(werc_|native_)/.test(state.error)||['pair_missing','account_mismatch','account_not_unique','cleanup_pending'].includes(state.error)))state.message='无法连接到微信';if(!window.isDestroyed())window.webContents.send('wechat:status',state);const {lastIncoming,lastReply,permissions,sendRecords,...report}=state;try{const d=path.join(dataDir,'微信原生连接');fs.mkdirSync(d,{recursive:true});fs.writeFileSync(path.join(d,'latest.json'),JSON.stringify({...report,time:new Date(now()).toISOString()}));}catch{}return {...state};}
 function sendJournal(){pair=pair||getPair();if(!journal||journalAccount!==pair.account){journal=new SendJournal(path.join(dataDir,'微信原生连接'),pair.account,{now});journalAccount=pair.account;}return journal;}
 function receiptRows(){return sendJournal().snapshot().map(r=>{const names=ensureAccess().snapshot();const chat=[...names.chats,...names.recent].find(c=>sendJournal().matchesChat(r.chatHash,c.id));const {chatHash,...safe}=r;return {...safe,chatName:chat?.name&&chat.name!==chat.id?chat.name:'聊天名称暂未获取'};});}
 let receiptRefresh=null;
 async function refreshReceipts(){
  const worker=transport,book=sendJournal(),g=epoch;
  if(!state.connected||!worker?.reconcileReceipt)return {ok:true,state:update({sendRecords:receiptRows()})};
  if(receiptRefresh)return receiptRefresh;
  const work=async()=>{
   const jobs=book.pendingReceipts();let unavailable=false;
   async function next(){
    while(jobs.length&&transport===worker&&epoch===g){
     const {key,id}=jobs.shift();let result;
     try{result=await worker.reconcileReceipt(id);}catch{unavailable=true;continue;}
     if(transport===worker&&epoch===g)book.applyReceipt(key,id,result);
    }
   }
   await Promise.all([next(),next()]);
   return {ok:true,...unavailable?{message:'部分回执暂时无法回查，已保留原状态。'}:{},state:update({sendRecords:receiptRows()})};
  };
  try{receiptRefresh=work();return await receiptRefresh;}finally{receiptRefresh=null;}
 }
 async function requestSend(action,payload,item){
  if(state.mode==='collection')throw error('paused');
  const book=sendJournal(),worker=transport,grant=action==='send-image'&&worker?.backend==='werc'?replyPermit(item):null;
  const check=()=>{
   const cfg=getConfig();
   if(transport!==worker||!state.connected||!grant||replyPermit(item)!==grant||cfg.paused||
      (item.kind==='group'?cfg.groupReply!==true:cfg.privateReply===false)||digest()!==settingsHash)throw error('picture_unavailable');
  };
  try{const result=await book.send({chatId:item.chatId,messageId:item.messageId,kind:action==='send-image'?'image':action==='send-quote'?'quote':'text',partIndex:payload.partIndex||0,partCount:payload.partCount||1,payload:action==='send-image'?[payload.assetId,payload.caption||null]:payload.text},bindReceipt=>worker.backend==='werc'?worker.request(action,payload,undefined,{check,bindReceipt}):worker.request(action,payload));
   if(result?.nativeConfirmed||result?.queuedUnconfirmed)item[submittedReply]=true;
   const multipartText=payload.partCount>1&&(action==='send-part'||(action==='send-quote'&&payload.partIndex===0));
   if(worker.backend==='werc'&&multipartText&&result?.textPartQueued===true&&result.queuedUnconfirmed===true)return result;
   if(result?.queuedUnconfirmed===true){
    await getMemory()?.uncertain?.(item);
    clients.get(item.chatId)?.clear?.();
    await worker.request('discard',{messageId:item.messageId}).catch(()=>{});
    throw Object.assign(Error('werc_queued_unconfirmed'),{code:'werc_queued_unconfirmed'});
   }
   return result;
  }catch(e){
   if(e.code==='reply_origin_changed'){
    clients.get(item.chatId)?.clear?.();
    await worker.request('discard',{messageId:item.messageId}).catch(()=>{});
   }
   if(worker?.backend==='werc'&&e.code==='werc_send_unconfirmed'){
    await getMemory()?.uncertain?.(item);
    clients.get(item.chatId)?.clear?.();
    await worker.request('discard',{messageId:item.messageId}).catch(()=>{});
   }
   if(action==='send-image'&&e.code==='picture_channel_unavailable'){
    clients.get(item.chatId)?.clear?.();await worker.request('discard',{messageId:item.messageId}).catch(()=>{});
   }
   if(action==='send-quote'&&['quote_source_unavailable','quote_result_unknown','quote_rejected'].includes(e.code)){
    await getMemory()?.uncertain?.(item);clients.get(item.chatId)?.clear?.();await worker.request('discard',{messageId:item.messageId}).catch(()=>{});
   }
   throw e;
  }
  finally{try{if(journal===book)update({sendRecords:receiptRows()});}catch{}}
 }
 function allowed(){const c=getConfig();if(c.paused||(c.privateReply===false&&c.groupReply!==true))throw error('paused');}
 function active(g){allowed();if(g!==epoch||!transport||!state.connected)throw error('paused');}
 function remember(id,chat=pair.peer){const key=crypto.createHash('sha256').update(pair.account+'\0'+chat+'\0'+id).digest('hex');if(seen.has(key))return false;seen.add(key);if(seen.size>4096)seen.delete(seen.values().next().value);fs.writeFileSync(seenFile,JSON.stringify([...seen]));return true;}
 function cancelRecovery(){
  recovery=null;
  if(retryTimer!==null){clearReconnect(retryTimer);retryTimer=null;}
 }
 function waitForWerc(intent,code){
  // These retries only reopen the local receive stream. Native attachment and
  // uncertain sends retain their own guards; do not miss a recovered channel
  // for two minutes merely because an earlier health read failed.
  const gaps=[10000,30000];
  const ms=gaps[Math.min(intent.attempts++,gaps.length-1)];
  intent.offlineSince??=now();
  update({receiveInterruption:{start:intent.offlineSince,end:null},stage:'reconnecting',connected:false,error:code,retryAt:now()+ms,
   message:'微信接收暂时中断，'+ms/1000+' 秒后复查。通道恢复后，温迪会接收新消息。可在此停止重连。'});
  retryTimer=scheduleReconnect(async()=>{
   if(recovery!==intent)return;
   retryTimer=null;
   try{
    allowed();
    if(!remembered(intent.stamp)||intent.stamp!==consentStamp(getPair(),digest())||intent.rules!==routing())throw error('consent_required');
    await connect('ai',{},intent);
   }catch(e){
    if(recovery===intent&&retryTimer===null){cancelRecovery();update({stage:'paused',connected:false,retryAt:null,error:e.code||'native_operation_failed',message:ERRORS[e.code]||'自动恢复已停止，请检查连接与授权。'});}
   }
  },ms);
  retryTimer?.unref?.();
 }
 async function stop(message='原生微信自动回复已停止。',keepRecovery=false){
  pendingSticker=null;if(activeSticker)activeSticker.cancelled=true;activeSticker=null;stickerReport='';learned.reset();
  if(!keepRecovery)cancelRecovery();
  if(stopping)return stopping;
  epoch++;receiverMonitor?.close();receiverMonitor=null;queue=[];scheduler?.close();scheduler=null;for(const client of clients.values())client.dispose();clients.clear();modelMetadata=null;ai?.dispose();ai=null;if(guard)clearInterval(guard);guard=null;if(fixedTimer)clearTimeout(fixedTimer);fixedTimer=null;notice(null);
  const old=transport;transport=null;update({stage:old?'stopping':'paused',connected:false,retryAt:null,activeChats:0,queued:0,message});
  stopping=(async()=>{try{await old?.stop();update({stage:'paused',message});}catch{update({stage:'cleanup_pending',error:'cleanup_pending',message:ERRORS.cleanup_pending});}finally{stopping=null;}})();return stopping;
 }
 async function fail(e){
  if(stopping)return stopping;
  const code=e.code||e.message||'native_operation_failed',message=ERRORS[code]||ERRORS.native_operation_failed;
  const intent=['werc_receiver_offline','werc_status_unavailable'].includes(code)?recovery:null;
  const checkpoint=intent && transport?.receiveCheckpoint?.();
  if(checkpoint)intent.receiveCheckpoint=checkpoint;
  await stop(message,!!intent);
  if(intent&&recovery===intent&&state.stage==='paused'){waitForWerc(intent,code);return;}
  if(state.stage==='paused'&&!transport)update({error:code in ERRORS?code:'native_operation_failed',message,...code==='send_journal_unavailable'&&journal?.lastFailure?{lastIssue:{phase:'send_journal',...journal.lastFailure,at:now()}}:{}});
 }
 function checkAlphaSwitch(){
  // Examine the installed adapter before opening a second receiver or touching a credential.
  const blockers=['免费 Alpha 采用只读模式，向好友或群后台发送文字需激活。其公开接口未提供原生引用发送。','逐群概率回复尚未接到 Alpha 的消息接收流程。'];
  let savedOrigin;
  try{
   const file=path.join(dataDir,'Alpha 本机连接','alpha-connection.json');
   const profile=JSON.parse(fs.readFileSync(file,'utf8'));
   savedOrigin=localBase(profile.baseUrl);
   if(typeof profile.protected!=='string'||!profile.protected)blockers.push('本机未保存 Alpha 的加密授权。');
  }catch(e){blockers.push(e.code==='ENOENT'?'本机没有已保存的 Alpha 连接配置。':'Alpha 本机配置或地址无法读取。');}
  if(savedOrigin&&state.connected&&savedOrigin===transport?.api?.origin)blockers.push('Alpha 保存的地址与正在监听的 WeRC 相同，需要给两个服务配置独立地址。');
  return {ok:true,backendCheck:{switched:false,checkedAt:now(),blockers}};
 }
 function replyPermit(item){
  const access=ensureAccess(), ticket=access.ticket(item.chatId,item.kind);
  if(ticket===null||item.groupTrigger!=='probability')return ticket;
  const chance=access.groupChance(item.chatId);
  return chance>0?ticket+':chance:'+chance+':'+(chanceRevision.get(item.chatId)||0):null;
 }
 // Only adjacent, admitted messages from the same speaker may share a reply.
 function stickerNeighbour(item){
  const next=scheduler?.queues.get(item.chatId)?.[0];
  if(!next||item.kind!==next.kind||item.senderId!==next.senderId||item.chatId!==next.chatId||
     next.receivedAtMs<item.receivedAtMs||next.receivedAtMs-item.receivedAtMs>8000||
     !item.stickerGrant||next.stickerGrant!==item.stickerGrant||replyPermit(next)!==item.stickerGrant)return null;
  const [sticker,words]=item.mediaType==='emoticon'?[item,next]:[next,item];
  if(sticker[captureKey]||sticker.mediaType!=='emoticon'||words.mediaType||words.groupTrigger==='probability'||words.imagePurposeCandidate||words.documentPurposeCandidate||words.pendingDocument)return null;
  return next;
 }
 function runItem(item,g,observeOnly=false){return contextRouter?contextRouter.run(item,()=>runScopedItem(item,g,observeOnly)):runScopedItem(item,g,observeOnly);}
 async function runScopedItem(item,g,observeOnly=false){
  active(g);if(state.mode==='collection'&&!item[captureKey]){clientDiscard(item);return;}
  const permit=state.mode==='fixed'?'fixed':replyPermit(item);if(permit===null||(item.groupTrigger==='probability'&&item.groupChanceTicket!==permit)){void transport.request('discard',{messageId:item.messageId}).catch(()=>{});return;}if(state.mode==='ai'&&digest()!==settingsHash)throw error('ai_settings_changed');
  const cfg=getConfig();if((item.kind==='private'&&cfg.privateReply===false)||(item.kind==='group'&&cfg.groupReply!==true))return;
  if(item[captureKey]){
   const opt=item[captureKey],worker=transport;
   if(opt.batch&&!opt.cancelled)activeSticker=opt;
   const authorized=()=>g===epoch&&permit===opt.grant&&replyPermit(item)===permit&&item.kind==='private'&&item.senderId===pair.peer&&item.chatId===pair.peer&&worker===transport&&opt.until>now()&&!opt.cancelled;
   try{if(!authorized())return;
    const got=await worker.request('fetch-emoticon',{messageId:item.messageId},60000);active(g);if(!authorized())return;
    const bytes=require('./emoticon-frames.cjs').gifPayload(readImage(path.join(dataDir,'微信原生连接','images'),got.imagePath));
    const info=require('../agent/media-library.cjs').identify(bytes),library=new MediaLibrary(path.join(opt.contentDir||contentRoot(),'素材库'));
    let sendable=true;if(info.kind==='gif')try{require('../agent/sticker-file.cjs').checkSticker(bytes);}catch(e){if(!opt.batch)throw e;sendable=false;}
    if(opt.batch){
     const result=library.addNumbered(bytes,sendable);
     stickerReport=result.duplicate?'重复表情，保留「'+result.name+'」，不占新号。':'已保存「'+result.name+'」'+(result.enabled?'。':'，已保留原图，当前停用。');
     if(!result.duplicate)opt.added++;
     opt.next=library.nextCollectionNumber();
    }else{
     const result=library.addBytes(bytes,opt.name,opt.name,true);
     stickerReport=result.duplicate?'这张已经在素材库里，沿用已有名称和启用状态。':'已加入素材库并启用：'+opt.name;
    }
   }catch(e){if(g===epoch&&!opt.cancelled&&opt.batch){
     opt.cancelled=true;opt.paused=true;stickerReport='读取失败，已暂停编号，请先结束本批接收，下一个仍是「收藏栏目'+opt.next+'」。请从失败的那张重新开启。';
    }else if(g===epoch&&!opt.cancelled)stickerReport=e.message==='invalid_sticker'?'原 GIF 超出 WeRC 发送规格，未导入。':e.message==='library_full'?'素材库已满，未导入。':'未能读取这张表情的原文件，未导入。';}
   finally{if(opt.batch){opt.queued--;if(pendingSticker===opt){
      if(!authorized()&&!opt.paused){opt.cancelled=true;pendingSticker=null;stickerReport='接收已到期或授权已变化，批次结束。';}
      else if(opt.finishing&&!opt.queued){pendingSticker=null;stickerReport+=' 本批次结束，新增 '+opt.added+' 张。';}
     }}
     if(activeSticker===opt){activeSticker=null;if(!opt.batch&&!authorized())stickerReport='授权已变化或接收已到期，未导入。';}await worker.request('release-emoticon',{messageId:item.messageId}).catch(()=>{});await worker.request('discard',{messageId:item.messageId}).catch(()=>{});}
   return;
  }
  let reply='温迪原生接入成功',parts=null,partLimit=150;
  let memorySession=null;
  try{
  if(state.mode==='ai'&&item.mediaType==='voice'){
   update({voiceStage:'transcribing',voiceError:null});
   let transcript;
   try{transcript=await transport.request('transcribe-voice',{messageId:item.messageId},95000);}
   catch(e){active(g);clientDiscard(item);update({voiceStage:'failed',voiceError:['voice_busy','voice_model_unavailable','voice_empty','voice_cancelled','voice_timeout','voice_permission','voice_missing'].includes(e.code)?e.code:'voice_unavailable',stage:'listening',skipped:state.skipped+1,message:'这条语音未能转写，未猜测内容；文字接收仍正常。'});return;}
   active(g);if(replyPermit(item)!==permit){clientDiscard(item);return;}if(digest()!==settingsHash)throw error('ai_settings_changed');
   if(typeof transcript?.text!=='string'||!transcript.text.trim()||transcript.text.length>2000){clientDiscard(item);update({voiceStage:'failed',voiceError:'voice_empty',skipped:state.skipped+1});return;}
   if(isOverrideRequest(transcript.text)){clientDiscard(item);update({voiceStage:'blocked',blocked:(state.blocked||0)+1});return;}
   item={...item,text:transcript.text,mediaType:undefined,voiceTranscribed:true};update({voiceStage:'transcribed',voiceError:null});
   // This already-authorized event may take longer than the normal 10-second ingestion window.
   if(item.kind==='group'&&transport.scene&&now()-item.receivedAtMs<=120000)transport.scene.observe({chatId:item.chatId,senderId:item.senderId,text:item.text,at:item.receivedAtMs,key:'voice:'+item.messageId},transport.groupSceneGrant?.(item.chatId),false,item.receivedAtMs);
  }
  if(state.mode==='ai'){try{memorySession=await getMemory()?.prepare({...item,...item.joinedPhotoTask?{text:'[对方发来一张图片]'}:{},languageSince:getConfig().chatLanguage?.since||0},()=>{
   active(g);if(replyPermit(item)!==permit)throw error('permission_revoked');if(digest()!==settingsHash)throw error('ai_settings_changed');
  },transport.backend==='werc'?(id,text,asOf,status)=>sendJournal().contextText(item.chatId,id,text,asOf,status):undefined);active(g);update({memoryError:null,memoryPhase:null,memoryOperation:null});}catch(e){active(g);const code=e.code||e.message;
   if(code==='permission_revoked'){clientDiscard(item);return;}
   if(code==='ai_settings_changed')throw e;
   if(code==='memory_start_timeout'&&e.memoryPhase==='open_space'){
    await transport.request('discard',{messageId:item.messageId},5000).catch(()=>{});active(g);
    update({stage:'listening',skipped:state.skipped+1,memoryError:code,memoryPhase:e.memoryPhase,memoryOperation:null,lastIssue:{phase:'memory_start',code,at:now()},message:'本机聊天记忆启动超时，这条消息未提交发送，继续监听新消息。'});return;
   }
   update({memoryError:['memory_closed','memory_busy','memory_timeout','memory_start_timeout','memory_unavailable','memory_protocol','tool_timeout','memory_operation_failed','permission_revoked','memory_stale'].includes(code)?code:'memory_unavailable',memoryPhase:['open_space','reset_sender','recent','revision','append','read_context'].includes(e.memoryPhase)?e.memoryPhase:null,memoryOperation:['open_space','append','receipt','recent','search','revision','reference','snapshot','close'].includes(e.operation)?e.operation:null});throw error('native_operation_failed');}}
  if(state.mode==='ai'&&(item.pairedWithIncomingPhoto||item.photoWaitCancelled)){
   // prepare() already saved this text. The photo or the cancellation owns the reply.
   await transport.request('discard',{messageId:item.messageId},5000).catch(()=>{});active(g);return;
  }
  if(item.mediaType==='image'&&item.joinedPhotoTask)item={...item,text:item.joinedPhotoTask};
  if(state.mode==='ai'&&item.kind==='private'&&!item.mediaType&&item.documentPurposeCandidate===true){
   await new Promise(resolve=>setTimeout(resolve,1000));active(g);
   if(replyPermit(item)!==permit){clientDiscard(item);return;}
   const attached=scheduler?.queues.get(item.chatId)?.some(next=>['document','video'].includes(next.mediaType)&&next.documentTaskKnown===true&&next.senderId===item.senderId&&next.text===item.text);
   if(attached){await transport.request('discard',{messageId:item.messageId});active(g);update({mergedDocumentRequests:(state.mergedDocumentRequests||0)+1});return;}
  }
  if(state.mode==='ai'&&item.kind==='private'&&['document','video'].includes(item.mediaType)&&item.documentTaskKnown===false&&memorySession?.recent?.length){
   const candidates=memorySession.recent.filter(r=>r.role==='user'&&typeof r.content==='string'&&r.content.length<=2000&&!isOverrideRequest(r.content)).slice(-24).map(r=>({role:r.role,sender:r.sender,content:r.content,at:r.at,documentBoundary:r.content==='收到一份文档，尚未说明用途'||typeof r.image_description==='string'&&/^\[(?:文档|视频)/u.test(r.image_description)}));
   let resolved;try{resolved=await transport.request('resolve-document-task',{messageId:item.messageId,chatId:item.chatId,senderId:item.senderId,currentAt:item.receivedAtMs,candidates},5000);}catch{active(g);}
   active(g);if(replyPermit(item)!==permit){clientDiscard(item);return;}
   if(typeof resolved?.task==='string'&&resolved.task.trim()&&resolved.task.length<=2000)item={...item,text:resolved.task,documentTaskKnown:true};
  }
  let accent=item[stickerLink]?.grant===permit?item[stickerLink]:null;
  if(state.mode==='ai'&&!observeOnly&&!accent&&!stickerNeighbour(item)&&shouldLeaveAcknowledgementQuiet(item,memorySession?.recent)){
   await transport.request('discard',{messageId:item.messageId},5000).catch(()=>{});active(g);
   update({stage:'listening',quietAcknowledgements:(state.quietAcknowledgements||0)+1});return;
  }
  if(state.mode==='ai'){
   if(!observeOnly&&!accent?.prepaid&&!daily().reserve()){await transport.request('discard',{messageId:item.messageId},5000).catch(()=>{});active(g);update({stage:'listening',dailyBudget:daily().snapshot(),skipped:state.skipped+1,message:'今日处理额度已用完；微信接收保留，次日自动处理新消息，不补发已跳过的消息。'});return;}
   update({dailyBudget:daily().snapshot()});
  }
  if(state.mode==='ai'&&!item.mediaType&&!accent&&item.groupTrigger!=='probability'&&!item.documentPurposeCandidate){
   // Most of this window overlaps WeRC polling and reading recent history.
   const wait=transport.backend==='werc'&&memorySession?Math.min(650,650-(now()-item.receivedAtMs)):0;
   if(wait>0&&!scheduler?.queues.get(item.chatId)?.length)await new Promise(resolve=>setTimeout(resolve,wait));
   active(g);if(replyPermit(item)!==permit){clientDiscard(item);return;}
   const sticker=stickerNeighbour(item);
   if(sticker){scheduler.queues.get(item.chatId).shift();
    const cue=await runItem(sticker,g,true);active(g);
    if(replyPermit(item)!==permit){clientDiscard(item);return;}
    if(typeof cue==='string')accent={cue,grant:permit};
   }
  }
  const incidental=item.groupTrigger==='probability';
  const pictureQuery=state.mode==='ai'&&!incidental&&!item.mediaType&&!item.imagePurposeCandidate?pictureRequest(item.text,cfg.name||'温迪'):null;
  if(pictureQuery!==null){
   let asset;try{asset=choosePicture(new MediaLibrary(path.join(contentRoot(),'素材库')).list(),pictureQuery,transport.backend==='werc');}catch{}
   if(asset){
    active(g);if(replyPermit(item)!==permit){clientDiscard(item);return;}if(digest()!==settingsHash)throw error('ai_settings_changed');
    const record='[温迪发送图片，素材名：'+asset.label+'；这是发送记录，不是画面描述]';
    await getMemory()?.draft(memorySession,record);active(g);
    if(replyPermit(item)!==permit){clientDiscard(item);return;}
    if(digest()!==settingsHash)throw error('ai_settings_changed');
    const sendingRules=getConfig();if(item.kind==='private'&&sendingRules.privateReply===false||item.kind==='group'&&sendingRules.groupReply!==true){clientDiscard(item);return;}
    update({stage:'sending',pictureStage:'sending',message:'正在向本聊天发送已启用的本机图片。'});
    let result;try{result=await requestSend('send-image',{messageId:item.messageId,assetId:asset.id},item);}catch(e){if(e.code!=='picture_unavailable')throw e;active(g);await transport.request('discard',{messageId:item.messageId},5000).catch(()=>{});active(g);update({stage:'listening',pictureStage:'unavailable',skipped:state.skipped+1,lastIssue:{phase:'picture_asset',code:'picture_unavailable',at:now()},message:'图片素材刚刚变更或停用，本条已跳过，未调用发送。'});return;}active(g);if(result.nativeConfirmed!==true)throw error('send_unconfirmed');
    picturePolicy().pictureSent(item.chatId);await getMemory()?.delivered(memorySession);active(g);update({stage:'listening',pictureStage:'sent',replied:state.replied+1,nativeConfirmed:true,message:'图片已通过原生通道确认发送。'});return;
   }
   reply='素材库里还没有匹配的已启用图片';parts=[reply];await getMemory()?.draft(memorySession,reply);active(g);
  }else if(state.mode==='ai'&&item.mediaType==='video_notice'){
   reply='这类视频暂时取不到原片，改用文件发送MP4吧';parts=[reply];await getMemory()?.draft(memorySession,reply);active(g);
  }else if(state.mode==='ai'&&['document','video'].includes(item.mediaType)&&item.kind==='private'&&item.documentTaskKnown===false){
   reply=item.mediaType==='video'?'这段视频，你想让我看什么？':'这份文档，你想让我帮你做什么？';parts=[reply];
   update({documentStage:'awaiting_task',documentError:null,...item.mediaType==='video'?{videoStage:'awaiting_task'}:{},message:'已收到附件，先确认用途；尚未下载、解析或调用模型分析。'});
   await getMemory()?.draft(memorySession,reply);active(g);
  }else if(state.mode==='ai'){
   let client=clients.get(item.chatId);
   if(client&&client.attempts>=client.requestLimit-8){if(client===ai)ai=null;client.dispose();clients.delete(item.chatId);client=null;}
   if(!client){
    if(clients.size>=40){const old=[...clients.keys()].find(k=>!scheduler.busy(k));if(old){clients.get(old).dispose();clients.delete(old);}}
    client=clients.size===0&&ai?ai:makeAi();client.load();client.consent=true;clients.set(item.chatId,client);
   }
   update({stage:'thinking',message:'正在处理聊天消息，最多五个会话同时生成。'});
   if(!client.modelEfforts.has(client.connection.model)&&client.connection.provider.startsWith('ofm')){
    modelMetadata??=client.models().then(()=>new Map(client.modelEfforts));client.modelEfforts=new Map(await modelMetadata);active(g);
   }
   const speaker=item.kind==='group'?crypto.createHash('sha256').update(item.chatId+'\0'+item.senderId).digest('hex').slice(0,8):undefined;
   let offeredPictures=[],requestedPictures=[],musicEvidence;const musicRequest=!incidental&&!item.mediaType&&!item.imagePurposeCandidate?requestedMusic(item.text):null;
   let stickerCue,stickerFacts,stickerUnavailable=false;
   const consumeSticker=async(silent=false)=>{
    if(item.mediaType!=='emoticon')return false;
    const words=observeOnly||accent?.answered?null:stickerNeighbour(item);
    if(!silent&&!observeOnly&&!words&&!accent?.answered)return false;
    active(g);if(replyPermit(item)!==permit)throw error('permission_revoked');
    if(words)words[stickerLink]={cue:stickerCue,grant:permit,prepaid:true};
    await transport.request('discard',{messageId:item.messageId},5000).catch(()=>{});active(g);
    const counter=silent&&!words?'silentStickers':'joinedStickers';
    update({stage:'listening',[counter]:(state[counter]||0)+1});
    return true;
   };
   try{
    let imageDescription,documentObservation;
    if(item.mediaType==='document'){
     const worker=transport;update({documentStage:'download',documentError:null,documentMetadata:{cdnPresent:item.documentMetadata?.cdnPresent===true,aesPresent:item.documentMetadata?.aesPresent===true,md5Present:item.documentMetadata?.md5Present===true},message:'正在下载已授权文档，使用本机只读解析器提取文字。'});
     try{
      if(item.documentExpired)throw Object.assign(Error('document_expired'),{code:'document_expired'});
      const downloaded=await worker.request('fetch-document',{messageId:item.messageId},60000);active(g);
      if(replyPermit(item)!==permit){clientDiscard(item);return;}
      update({documentStage:'extract'});
      documentObservation=await readDocument(path.join(dataDir,'微信原生连接','documents'),downloaded.documentPath,item.documentKind);active(g);
     }catch(e){active(g);documentObservation={ok:false,error:['unsupported_document','document_too_large','document_expired'].includes(e.code)?e.code:'document_unavailable'};}
     finally{await worker.request('release-document',{messageId:item.messageId},10000).catch(()=>{});}
     if(replyPermit(item)!==permit){clientDiscard(item);return;}
     await getMemory()?.document(memorySession,memoryObservation(documentObservation,item.documentName,item.text));active(g);
     update({documentStage:'reply',documentError:documentObservation.ok?(documentObservation.text.trim()?null:'document_no_text'):documentObservation.error,documentTruncated:documentObservation.truncated===true});
    }
    if(item.mediaType==='video'){
     const worker=transport;let report;
     update({videoStage:'download',videoError:null,message:'正在获取MP4文件，随后只抽取有限画面，不处理声音。'});
     try{
      if(item.documentExpired)throw Object.assign(Error('document_expired'),{code:'document_expired'});
      const downloaded=await worker.request('fetch-document',{messageId:item.messageId},60000);active(g);
      if(replyPermit(item)!==permit){clientDiscard(item);return;}
      update({videoStage:'frames'});report=await videoFrames(path.join(dataDir,'微信原生连接','documents'),downloaded.documentPath);active(g);
      if(replyPermit(item)!==permit){clientDiscard(item);return;}
      if(report.ok){
       const {bytes,...facts}=report;update({videoStage:'vision',videoFrames:facts.frames,videoDuration:facts.duration,videoAudioRead:false});
       const visible=await client.describeImage(bytes,'这是一段视频按时间顺序抽样的拼图，编号与秒数是程序标签，不是原片文字。只描述可见内容及变化，不猜未抽到的情节、动作或声音。没有读取音频，不推测对白或音乐。抽样信息：'+JSON.stringify({duration:facts.duration,timestamps:facts.timestamps})+'；用户要求：'+item.text);active(g);
       imageDescription='[视频抽帧观察，不是完整观看；未读取声音]\n'+JSON.stringify({name:item.documentName,duration:facts.duration,frames:facts.frames,timestamps:facts.timestamps,audioPresent:facts.audioPresent,audioRead:false})+'\n可见观察：'+visible.slice(0,3200);
      }else imageDescription=(report.error==='video_runtime_missing'?'[当前公开版未附视频运行库，尚未观看任何画面；需软件使用者在本机按VIDEO-SETUP说明安装，不得猜测内容]\n':'[视频抽帧未完成；未观看原片、未读取声音]\n')+JSON.stringify({name:item.documentName,error:report.error,limits:'本机可解码时长60秒以内、最大4K的MP4，每次最多6帧；原片大小另受接入通道限制，未读取音频'});
     }catch(e){active(g);report={ok:false,error:['document_too_large','document_expired','balance','rate_limited','network','timeout'].includes(e.code)?e.code:'video_unavailable'};imageDescription='[视频抽帧未完成；不能凭文件名猜内容；未读取声音] '+JSON.stringify({name:item.documentName,error:report.error});}
     finally{await worker.request('release-document',{messageId:item.messageId},10000).catch(()=>{});}
     if(replyPermit(item)!==permit){clientDiscard(item);return;}
     update({videoStage:report?.ok?'reply':'failed',videoError:report?.ok?null:report?.error||'video_unavailable'});
    }
    if(item.mediaType==='image'||item.mediaType==='emoticon'){
     active(g);if(replyPermit(item)!==permit){clientDiscard(item);return;}
     update({imageStage:'download',imageError:null,message:'正在下载已授权图片并交给已配置视觉通道识别。'});
     const worker=transport;
     let stickerPhase='download';
     try{
      if(item.mediaType==='emoticon')update({emoticonStage:'download',emoticonDiagnostic:{},emoticonFailurePhase:null});
      const downloaded=await worker.request(item.mediaType==='emoticon'?'fetch-emoticon':'fetch-image',{messageId:item.messageId},60000);active(g);
      if(replyPermit(item)!==permit){clientDiscard(item);return;}
      if(item.mediaType==='emoticon'){stickerPhase='decode';update({emoticonStage:stickerPhase});}
      const frames=item.mediaType==='emoticon'?await emoticonFrames(path.join(dataDir,'微信原生连接','images'),downloaded.imagePath):null;
      const bytes=frames?frames.bytes:readImage(path.join(dataDir,'微信原生连接','images'),downloaded.imagePath,info=>update({imageFileCheck:info}));active(g);
      if(replyPermit(item)!==permit){clientDiscard(item);return;}
      update({imageStage:'vision',imageBytes:bytes.length});
      if(item.mediaType==='emoticon'){stickerPhase='vision';update({emoticonStage:stickerPhase});}
      if(item.mediaType==='emoticon'){
       const motion=frames.totalFrames>1?'这是按顺序从 '+frames.totalFrames+' 帧中抽出的 '+frames.frames+' 帧，注意前后动作、字幕变化和反转，只说能看到的变化。':'原文件只有一帧，不推断动作过程。';
       const reading=stickerReading(await client.describeImage(bytes,stickerVision+motion,true));
       update({emoticonReading:{format:reading.format,hasVisible:reading.available}});
       if(!reading.available)throw error('sticker_observation_empty');
       stickerFacts=reading.observed;imageDescription=reading.cue;
      }else imageDescription=await client.describeImage(bytes,item.text);
      active(g);
      if(replyPermit(item)!==permit){clientDiscard(item);return;}
      if(item.mediaType==='emoticon')update({emoticonStage:'recognized'});
     }catch(e){if(item.mediaType!=='emoticon')throw e;stickerUnavailable=true;active(g);if(replyPermit(item)!==permit){clientDiscard(item);return;}imageDescription='程序确认收到一个表情包，但资源获取或识别未完成。不能判断画面、文字、动作或梗。对方明确问图里是什么时，简短说明暂时看不到；随手发表情时，结合眼前的话题自然接话，没有足够线索时不猜含义。';update({imageError:'emoticon_unavailable',emoticonFailurePhase:stickerPhase,emoticonStage:'failed'});}
     finally{await worker.request(item.mediaType==='emoticon'?'release-emoticon':'release-image',{messageId:item.messageId}).catch(()=>{});}
    }
    if(imageDescription){await getMemory()?.image(memorySession,stickerFacts||(item.mediaType==='emoticon'?'[表情画面未读到]':imageDescription));active(g);update({imageStage:'reply'});}
    if(item.mediaType==='emoticon'){
     stickerCue=imageDescription;
     // An unread casual reaction is not a request for a failure announcement
     // or a guessed emotion. Nearby text still receives its own ordinary reply.
     const unread=stickerUnavailable;
     if(await consumeSticker(unread&&item.mediaPurposeKnown===false))return stickerCue;
    }
    let speakerName,conversationName;
    if(item.kind==='group'||item.kind==='private'){
     active(g);if(replyPermit(item)!==permit){clientDiscard(item);return;}
     try{const metadata=await transport.request('sender-name',{messageId:item.messageId},5000);speakerName=metadata.senderName;conversationName=metadata.conversationName;}catch{}
     active(g);if(replyPermit(item)!==permit){clientDiscard(item);return;}
    }
    if(speakerName)await getMemory()?.name(memorySession,speakerName);active(g);
    const readTools=!incidental&&item.mediaType!=='emoticon'&&getMemory()?.agentTools?.(memorySession,()=>{active(g);if(replyPermit(item)!==permit)throw Error('permission_revoked');if(digest()!==settingsHash)throw Error('cancelled');});
    const musicScope=JSON.stringify([pair.account,item.kind,item.chatId,item.senderId]);
    const semanticMusic=!item.imagePurposeCandidate&&!incidental&&!item.mediaType&&!item.pendingDocument&&richChat(client.connection)&&!!getMusic()&&!musicRequest?.error&&!directMusicCommand(item.text);
    const musicCheck=()=>{active(g);if(replyPermit(item)!==permit)throw Object.assign(Error('permission_revoked'),{code:'permission_revoked'});if(digest()!==settingsHash)throw Object.assign(Error('cancelled'),{code:'cancelled'});};
    const feedback=!item.mediaType&&selectedByUser(item.text,memorySession?.recent,now(),item.quote);
    if(feedback&&memorySession){musicCheck();await getMemory()?.rememberSong?.(memorySession,feedback);musicCheck();}
    const lookup=async plan=>{
     musicCheck();const choices=await getMemory()?.musicChoices?.(memorySession)||[];musicCheck();
     const result=await getMusic()?.lookup(item.text,{check:musicCheck,scope:musicScope,plan,choices})||{status:'not_configured',songs:[]};
     musicCheck();update({musicStatus:result.status,musicResults:result.songs?.length||0});return result;
    };
    if(musicRequest&&!semanticMusic)musicEvidence=await lookup();
    if(!item.imagePurposeCandidate&&!incidental&&!musicRequest&&readTools&&richChat(client.connection)){try{offeredPictures=picturePolicy().offer(item.chatId,item,new MediaLibrary(path.join(contentRoot(),'素材库')).list(),memorySession?.recent||[],transport.backend==='werc');}catch{}}
    if(!item.imagePurposeCandidate&&!incidental&&!musicRequest&&richChat(client.connection)){try{requestedPictures=requestPictureChoices(item,new MediaLibrary(path.join(contentRoot(),'素材库')).list(),transport.backend==='werc');}catch{}}
    active(g);if(replyPermit(item)!==permit){clientDiscard(item);return;}
    // Only advertise image tools which this live backend can actually execute.
    // A model change must not route a normal greeting into an unavailable sender.
    let pictureCapability=!item.imagePurposeCandidate&&!incidental,gifCapability=transport.backend==='werc';
    if(typeof transport.pictureSupport==='function'){
     const support=await transport.pictureSupport().catch(()=>({image:false,gif:false}));
     active(g);if(replyPermit(item)!==permit){clientDiscard(item);return;}
     pictureCapability=!item.imagePurposeCandidate&&!incidental&&(support.image===true||support.gif===true);gifCapability=support.gif===true;
     const kinds=new Map(new MediaLibrary(path.join(contentRoot(),'素材库')).list().map(p=>[p.id,p.kind]));
     const usable=p=>kinds.get(p.id)==='gif'?support.gif===true:['png','jpeg'].includes(kinds.get(p.id))&&support.image===true;
     offeredPictures=offeredPictures.filter(usable);requestedPictures=requestedPictures.filter(usable);
    }
    syncStyle();
    let outcome;
    if(musicRequest&&!semanticMusic&&musicEvidence?.status!=='ok'){const local=failureReply(musicEvidence?.status,memorySession?.replyLanguage||getConfig().chatLanguage?.locale);client.turns.push({text:item.text,reply:local,parts:[local],contextSpeaker:speaker||null,persona:personaKey(getConfig()),at:now(),model:client.connection.model});client.turns=client.turns.slice(-20);}else outcome=await client.send(item.text,{awaitingPhoto:item.imagePurposeCandidate===true,...memorySession?{savedLanguage:memorySession.replyLanguage,saveLanguage:locale=>{active(g);if(replyPermit(item)!==permit)throw error('permission_revoked');return getMemory()?.saveReplyLanguage?.(memorySession,locale);}}:{},learnedStyle:learned.hint(),stickerAccent:!item.mediaType?accent?.cue:undefined,quote:item.quote,incidentalGroupTurn:incidental,pictureCapability,wechatFaces:true,gifCapability,...semanticMusic?{musicLookup:lookup}:{},...musicEvidence?{musicEvidence}:{},requestedPictureChoices:requestedPictures,pictureChoices:offeredPictures,speaker,messageAt:item.receivedAtMs,...incidental?{persistedRecent:item.groupScene||[]}:
      memorySession?{persistedRecent:memorySession.recent,memoryReference:memorySession.reference}:item.kind==='group'?{persistedRecent:item.groupScene||[]}: {},...readTools?{readTools}:{},...speakerName?{speakerName}:{},...conversationName?{conversationName}:{},...imageDescription?{imageDescription}:{},...item.mediaType==='emoticon'?{emoticonTurn:true}:{},...item.mediaType==='video'?{videoTurn:true}:{},...documentObservation?{documentObservation,documentName:item.documentName}:{},...item.pendingDocument?{pendingDocument:item.pendingDocument}:{}});
    if(item.mediaType==='emoticon'&&await consumeSticker(outcome?.stickerAcknowledgedSilently===true)){if(!outcome?.stickerAcknowledgedSilently)client.turns.pop();return stickerCue;}
   }catch(e){
    // A reply which failed before sending cannot invalidate the WeChat receiver.
    const localError=['memory_context_overflow','memory_context_invalid','input_budget','input_invalid'].includes(e.code||e.message);
    if(localError||(!e.code&&['Error','ReferenceError','TypeError','RangeError'].includes(e.name)&&!['permission_revoked','cancelled','memory_stale','paused','account_mismatch','ai_settings_changed','consent_required'].includes(e.message))){
     active(g);if(replyPermit(item)!==permit)return;
     const line=String(e.stack||'').split('\n').slice(1).find(s=>/[\\/](?:ai|agent|music|memory|wechat-native)[\\/][\w-]+\.cjs:\d+:\d+/u.test(s));
     const atSource=line?.match(/[\\/]((?:ai|agent|music|memory|wechat-native)[\\/][\w-]+\.cjs:\d+):\d+/u)?.[1]?.replace(/\\/g,'/')||null;
     const code=localError?(e.code||e.message):'reply_preparation_failed';
     await transport.request('discard',{messageId:item.messageId},5000).catch(()=>{});active(g);
     update({stage:'listening',skipped:state.skipped+1,lastIssue:{phase:'generation',code,source:atSource,at:now()},message:'本条回复准备失败，已跳过，继续接收其他消息。'});return;
    }
    if(item.mediaType==='image'&&g===epoch)update({imageError:['image_unavailable','image_invalid','rate_limited','unavailable','network','timeout','balance','response_invalid','empty'].includes(e.code)?e.code:'image_failed'});if(g===epoch&&replyPermit(item)!==permit)return;if((item.mediaType==='image'&&e.code==='native_timeout'&&e.operation==='fetch-image')||(item.mediaType==='image'&&['rate_limited','balance'].includes(e.code))||['input_blocked','unavailable','network','timeout','empty','image_invalid','image_unavailable','vision_not_configured','response_invalid','rate_limited','response_large'].includes(e.code)){active(g);await transport.request('discard',{messageId:item.messageId},5000).catch(()=>{});active(g);update({lastIssue:{phase:item.mediaType==='image'?'image':'generation',code:['native_timeout','input_blocked','unavailable','network','timeout','empty','image_invalid','image_unavailable','vision_not_configured','response_invalid','rate_limited','response_large','balance'].includes(e.code)?e.code:'operation_failed',at:now()},stage:'listening',skipped:state.skipped+1,message:item.mediaType==='image'?'这一张图片未能识别，已跳过；文字聊天仍保留，不会自动重试图片。':'这一条模型未能生成回复，已跳过；聊天记忆和微信接收仍保留，不会自动重发。'});return;}e.nativeAiMessage=errorMessage(e,client.connection.provider);throw e;}
   active(g);const turn=client.turns.at(-1);reply=turn.reply;parts=turn.parts||[reply];partLimit=turn.partLimit||150;
   let contextualAsset;
   const requested=turn.selectedPictureMode==='requested'&&requestedPictures.some(p=>p.id===turn.selectedPicture);
   if(requested||offeredPictures.some(p=>p.id===turn.selectedPicture)&&picturePolicy().allowed(item.chatId)){
    try{contextualAsset=new MediaLibrary(path.join(contentRoot(),'素材库')).list().find(p=>p.id===turn.selectedPicture&&p.enabled&&(['png','jpeg'].includes(p.kind)||transport.backend==='werc'&&p.kind==='gif'));}catch{}
   }
   if(contextualAsset&&(requested||picturePolicy().claim(item.chatId))){try{
    if(replyPermit(item)!==permit){clientDiscard(item);return;}
    if(digest()!==settingsHash)throw error('ai_settings_changed');
    const caption=requested&&typeof turn.pictureCaption==='string'&&turn.pictureCaption.trim()&&turn.pictureCaption.length<=80&&!/[\r\n\p{Cc}]/u.test(turn.pictureCaption)?turn.pictureCaption:null;
    const record='[温迪发送图片，素材名：'+contextualAsset.label+'；这是发送记录，不是画面描述]'+(caption?'\n[图片配文]'+caption:'');
    await getMemory()?.draft(memorySession,record);active(g);
    if(replyPermit(item)!==permit){clientDiscard(item);return;}
    if(digest()!==settingsHash)throw error('ai_settings_changed');
    if(!requested&&!readSettings(path.join(contentRoot(),'素材库')).enabled){clientDiscard(item);return;}
    const sendingRules=getConfig();if(item.kind==='private'&&sendingRules.privateReply===false||item.kind==='group'&&sendingRules.groupReply!==true){clientDiscard(item);return;}
    update({stage:'sending',pictureStage:'sending',message:requested?'正在按本聊天的发图要求发送已启用素材。':'正在以一张合适图片回应本聊天。'});
    let result;try{result=await requestSend('send-image',{messageId:item.messageId,assetId:contextualAsset.id,...caption?{caption,partCount:2}:{}},item);}
    catch(e){if(e.code!=='picture_unavailable')throw e;active(g);client.clear?.();await transport.request('discard',{messageId:item.messageId},5000).catch(()=>{});active(g);update({stage:'listening',pictureStage:'unavailable',skipped:state.skipped+1,lastIssue:{phase:'picture_asset',code:'picture_unavailable',at:now()},message:'素材在发送前发生变化，本条已跳过，没有重发。'});return;}
    active(g);if(result.nativeConfirmed!==true)throw error('send_unconfirmed');
    picturePolicy().pictureSent(item.chatId);
    if(caption){
     active(g);if(replyPermit(item)!==permit){clientDiscard(item);return;}if(digest()!==settingsHash)throw error('ai_settings_changed');
     const rules=getConfig();if(item.kind==='private'&&rules.privateReply===false||item.kind==='group'&&rules.groupReply!==true){clientDiscard(item);return;}
     const textResult=await requestSend('send-picture-caption',{messageId:item.messageId,text:caption,partIndex:1,partCount:2},item);active(g);if(textResult.nativeConfirmed!==true)throw error('send_unconfirmed');
    }
    turn.reply=record;turn.parts=[record];
    await getMemory()?.delivered(memorySession);active(g);
    update({stage:'listening',pictureStage:'sent',contextualPicture:!requested,requestedPicture:requested,replied:state.replied+1,nativeConfirmed:true,message:requested?'已按发图要求取得原生确认，手机送达仍未核实。':'本次已用一张图片接话，后续优先文字。'});return;
   }finally{if(!requested)picturePolicy().release();}}
   await getMemory()?.draft(memorySession,(parts||[reply]).join('\n\n'));active(g);
  }
  active(g);if(state.mode==='ai'&&replyPermit(item)!==permit){clientDiscard(item);return;}if(state.mode==='ai'&&digest()!==settingsHash)throw error('ai_settings_changed');const current=getConfig();if((item.kind==='private'&&current.privateReply===false)||(item.kind==='group'&&current.groupReply!==true))return;
  update({stage:'sending',message:'正在通过原生接口发送回复。'});
  parts=parts||[reply];
  const quoteWorker=transport;
  const canPrepare=state.mode==='ai' && (quoteWorker?.wantsNativeQuote?.(item) ||
    !item.quote && !item.mediaType && !!quoteWorker?.quoteBinding && quoteWorker.quoteBinding.chatId===item.chatId && quoteWorker.quoteBinding.expiresAt>now());
  let readyQuote=false;
  if(canPrepare){
   active(g);
   if(replyPermit(item)!==permit){clientDiscard(item);return;}
   readyQuote=await quoteWorker.prepareNativeQuote(item.messageId);
   if(g===epoch)update({quoteLookup:readyQuote?'matched':'unavailable'});
   active(g);
  }
  let pendingTextDelivery=false;
  for(let index=0;index<parts.length;index++){
   active(g);
   if(state.mode==='ai'&&replyPermit(item)!==permit){clientDiscard(item);return;}
   if(state.mode==='ai'&&digest()!==settingsHash)throw error('ai_settings_changed');
   const rules=getConfig();if((item.kind==='private'&&rules.privateReply===false)||(item.kind==='group'&&rules.groupReply!==true)){clientDiscard(item);return;}
   const useQuote=index===0&&readyQuote || parts.length===1&&state.mode==='ai'&&!!item.quote&&state.backgroundQuote===true;
   const result=await requestSend(useQuote?'send-quote':parts.length===1?'send':'send-part',{messageId:item.messageId,text:parts[index],...(parts.length>1?{partIndex:index,partCount:parts.length,limit:partLimit}:{})},item);active(g);
   if(result.nativeConfirmed!==true){
    if(quoteWorker.backend!=='werc'||result.textPartQueued!==true||!result.queuedUnconfirmed||parts.length<2)throw error('send_unconfirmed');
    if(!pendingTextDelivery){
     pendingTextDelivery=true;
     await getMemory()?.uncertain?.(item);active(g);
     clients.get(item.chatId)?.clear?.();
    }
   }
   if(index+1<parts.length)await new Promise(resolve=>setTimeout(resolve,200));
  }
  if(pendingTextDelivery){
   update({stage:'listening',nativeConfirmed:false,uncertainSends:(state.uncertainSends||0)+1,lastIssue:{phase:'send',code:'werc_queued_unconfirmed',at:now()},message:'本轮 '+parts.length+' 个文字气泡已依次提交，部分送达回执仍待确认。'});
   return;
  }
  await getMemory()?.delivered(memorySession);active(g);
  if(item.kind==='group'&&!item.mediaType&&transport.scene){
   const at=now();transport.scene.observe({chatId:item.chatId,senderId:pair.account,text:reply,replyTo:item.senderId,replyToText:item.text,at,key:'a:'+item.messageId,role:'assistant'},transport.groupSceneGrant?.(item.chatId),false,at);
  }
  if(state.mode==='ai')picturePolicy().textSent(item.chatId);
  update({stage:'listening',replied:state.replied+1,lastReplyHadQuote:!!item.quote,lastReplyHadQuoteText:!!item.quote?.text,nativeConfirmed:true,message:'自动回复已开启：按私聊、群聊的授权及触发规则回复。',...(item.chatId===pair.peer?{lastIncoming:item.text,lastReply:reply}:{})});
  if(state.mode==='fixed'){await stop('原生固定回复已确认，请在大号查看是否收到。');update({stage:'fixed_sent',message:'已发出“温迪原生接入成功”，请在大号确认。'});notice({kind:'sent',text:'固定回复已发出，请在手机查看。'});}
  }finally{getMemory()?.observed?.(memorySession);}
 }
 function clientDiscard(item){clients.get(item.chatId)?.clear?.();void transport?.request('discard',{messageId:item.messageId}).catch(()=>{});}
 function incoming(value,g){return contextRouter?contextRouter.run(value,()=>incomingScoped(value,g)):incomingScoped(value,g);}
 function incomingScoped(value,g){
  if(g!==epoch||!state.connected||!/^\d{1,20}$/.test(value.messageId)||typeof value.text!=='string'||!value.text.trim()||value.text.length>2000||!Number.isFinite(value.receivedAtMs)||Math.abs(now()-value.receivedAtMs)>10000)return;
  if(contextRouter&&getConfig().paused){clientDiscard(value);return;}
  try{
   allowed();const item={...value,chatId:value.chatId||pair.peer,kind:value.kind||'private',senderId:value.senderId||pair.peer};
   if(item.mediaType==='emoticon'&&['对方发来一个表情，结合这段聊天自然接话','看看这个表情包的画面和含义，自然回应'].includes(item.text))item.text='[对方发来一个表情]';
   const all=state.mode==='ai'&&state.scope==='all';
   if(item.kind==='private'){if(!validId(item.chatId)||item.chatId===pair.account||item.senderId!==item.chatId||item.chatId.startsWith('gh_')||getConfig().privateReply===false||(!all&&item.chatId!==pair.peer))return;}
   else if(item.kind==='group'){if(!all||getConfig().groupReply!==true||!/^[-A-Za-z0-9_.]{1,118}@chatroom$/.test(item.chatId)||!validId(item.senderId)||item.senderId===pair.account)return;}
   else return;
   if(state.mode==='ai'&&!ensureAccess().allowed(item.chatId,item.kind)){clientDiscard(item);update({skipped:state.skipped+1});return;}
   if(state.mode==='fixed'&&state.received>=200){void fail(error('session_limit'));return;}
   if(state.mode==='ai'&&isOverrideRequest(item.text)){
    remember(item.messageId,item.chatId);void transport.request('discard',{messageId:item.messageId}).catch(()=>{});update({blocked:(state.blocked||0)+1});return;
   }
   if(item.groupTrigger==='probability'){
    if(item.kind!=='group'||state.mode!=='ai'||!(item.groupChanceTicket=replyPermit(item))){clientDiscard(item);return;}
   }
   if(state.mode==='ai')item.stickerGrant=replyPermit(item);
   const offer=pendingSticker&&!pendingSticker.finishing&&item.mediaType==='emoticon'&&item.kind==='private'&&item.chatId===pair.peer&&item.senderId===pair.peer&&
      (state.mode==='collection'||item.receivedAtMs>=pendingSticker.from)&&now()<pendingSticker.until&&replyPermit(item)===pendingSticker.grant?pendingSticker:null;
   if(state.mode==='collection'&&!offer){clientDiscard(item);return;}
   const fresh=remember(item.messageId,item.chatId);
   if(offer?.paused){void transport.request('discard',{messageId:item.messageId}).catch(()=>{});return;}
   const queue=scheduler.queues.get(item.chatId);
   const waiting=queue?.findLast(previous=>previous.photoWaitOpen&&previous.senderId===item.senderId);
   const waitForPhoto=state.mode==='ai'&&item.imagePurposeCandidate===true&&!item.quote&&!item.mediaType&&item.groupTrigger!=='probability';
   if(waitForPhoto){item.photoWaitOpen=true;item.photoScope=contentRoot();}
   const holdMs=waitForPhoto?Math.max(0,Math.min(PHOTO_JOIN_MS+PHOTO_POLL_GRACE_MS,item.receivedAtMs+PHOTO_JOIN_MS+PHOTO_POLL_GRACE_MS-now())):0;
   if(!fresh||!scheduler.enqueue(item.chatId,item,offer?.batch?Math.max(64,scheduler.perChatLimit):scheduler.perChatLimit,holdMs)){
    if(fresh&&offer?.batch){offer.paused=true;stickerReport='接收队列已满，已排队的继续编号，结束本批后可从遗漏处续编。';}
    update({skipped:state.skipped+1});void transport.request('discard',{messageId:item.messageId}).catch(()=>{});return;
   }
   if(waiting){
    const interval=item.receivedAtMs-waiting.receivedAtMs;
    if(waiting.stickerGrant===item.stickerGrant&&waiting.photoScope===contentRoot()&&interval>=0&&interval<=PHOTO_JOIN_MS){
     if(item.mediaType==='image'&&!item.quote){waiting.pairedWithIncomingPhoto=true;item.joinedPhotoTask=waiting.text;}
     else if(item.cancelPendingPhoto)waiting.photoWaitCancelled=true;
    }
    waiting.photoWaitOpen=false;scheduler.release(waiting);
   }
   if(offer){
    item[captureKey]=offer;
    if(offer.batch){offer.queued++;offer.until=now()+20*60000;}
    else{activeSticker=offer;pendingSticker=null;}
    stickerReport='正在读取表情原文件。';
   }
   if(state.mode==='ai')transport.rememberMediaRequest?.(item,replyPermit(item));
   update({received:state.received+1,...(['name','mention','probability'].includes(item.groupTrigger)?{lastGroupTrigger:item.groupTrigger}:{})});notice(null);
  }catch(e){void fail(e);}
 }
 async function bindQuoteView(p) {
  const worker=transport,g=epoch,access=ensureAccess();
  if(!state.connected||state.mode!=='ai'||typeof worker?.bindQuoteView!=='function')return {ok:false,message:'请先开启 WeRC 监听。'};
  const chat=access.snapshot().chats.find(r=>r.id===p.chatId&&r.enabled);
  if(!chat||(state.scope!=='all'&&chat.id!==pair.peer))return {ok:false,message:'请选择已授权且在监听范围内的聊天。'};
  const ticket=access.ticket(chat.id,chat.kind);
  try {
   const expiresAt=await worker.bindQuoteView(chat.id,p.parentViewId);
   if(g!==epoch||transport!==worker||access.ticket(chat.id,chat.kind)!==ticket){worker.clearQuoteView();throw error('paused');}
   return {ok:true,state:update({quoteViewExpiresAt:expiresAt,message:'WeRC 已核验此聊天的临时视图。有效期内将尝试引用新收到的普通文字。'})};
  }catch{return {ok:false,message:'WeRC 未能绑定此会话视图，请核对来源和有效期。'};}
 }
 async function refreshNames(){
  if(stopping||['connecting','stopping','cleanup_pending'].includes(state.stage))return {ok:false,message:'连接状态正在变化，请稍后刷新。'};
  const groupIds=()=>{const a=ensureAccess().snapshot();return new Set([...a.chats,...a.recent].filter(r=>r.kind==='group'||r.kind==='private').map(r=>r.id));};
  const ids=[...groupIds()].slice(0,500),g=epoch;
  let result;
  if(transport&&state.connected){result=await transport.request('chat-names',{ids},15000);active(g);}
  else {
   result=await require('./werc-transport.cjs').readGroupDirectory(dataDir,getPair().account,ids);
   if(!result)return {ok:false,message:'请先连接微信再刷新群名称。'};
   if(epoch!==g)return {ok:false,message:'连接状态已变化，请重新刷新。'};
   for(const row of result.discovered)ensureAccess().observe(row);
  }
  const known=groupIds();
  const saved=ensureAccess().snapshot();
  const named=new Set([...saved.chats,...saved.recent].filter(r=>r.name&&r.name!==r.id).map(r=>r.id));
  for(const row of result.names||[])if(known.has(row.chatId))ensureAccess().observe(row);
  const d=result.nameDiagnostics||{};
  const message='本次查到 '+(d.resolved??result.names?.length??0)+' 个聊天名称。'+(d.directoryError||d.directoryUnavailable||d.cacheDenied?'部分名称暂未读到，保留已有名称并稍后重试。':'')+(d.discoveryUnavailable?'近期聊天列表暂未刷新。':'');
  return {ok:true,message,state:update({groupNameDiagnostics:d,message})};
 }
 async function probe(){
  if(state.stage==='cleanup_pending')throw error('cleanup_pending');if(transport||stopping)throw error('native_operation_failed');candidate=null;let legacy;
  try{pair=getPair();}catch(e){if(e.code!=='pair_missing')throw e;legacy=getLegacyPeer();pair=null;}
  update({stage:'probing',message:'正在只读核对微信版本和小号账号。',error:null});
  const worker=makeTransport({dataDir});try{const r=await worker.request('probe',{},30000);const matches=r.profiles.filter(x=>x.compatible&&validId(x.account)&&(!pair||x.account===pair.account));if(matches.length!==1)throw error('native_unavailable');const found=matches[0];if(legacy){if(found.account===legacy.peer)throw error('account_mismatch');candidate={account:found.account,...legacy,checkedAt:now()};}return update({stage:'available',available:true,accountName:found.name||'当前唯一已登录微信',needsNativeBinding:!!legacy,message:legacy?'已读取当前唯一微信「'+(found.name||'名称未提供')+'」。旧 Alpha 未保存小号微信ID；请核对这是温迪小号，再勾选确认并连接。':'已找到精确匹配的微信版本和温迪小号，可连接免费原生通道。'});}finally{await worker.stop();}
 }
 async function connect(mode,payload,retryIntent=null){
  let stamp=null;
  if(mode==='ai'){try{stamp=consentStamp(getPair(),digest());}catch{}}
  if(mode!=='collection'&&payload.consent!==true&&!(stamp&&remembered(stamp)))throw error('consent_required');if(state.stage==='cleanup_pending')throw error('cleanup_pending');if(transport||stopping)throw error('native_operation_failed');if(!retryIntent)cancelRecovery();allowed();
  try{pair=getPair();}catch(e){if(e.code!=='pair_missing'||!candidate||now()-candidate.checkedAt>300000)throw e;const old=getLegacyPeer();if(old.peer!==candidate.peer||old.alphaHash!==candidate.alphaHash)throw error('pair_missing');if(!safeStorage.isEncryptionAvailable())throw error('pair_missing');pair={account:candidate.account,peer:candidate.peer};const dir=path.join(dataDir,'微信原生连接');fs.mkdirSync(dir,{recursive:true});fs.writeFileSync(path.join(dir,'binding.json'),JSON.stringify({version:1,protected:safeStorage.encryptString(JSON.stringify({...pair,alphaHash:old.alphaHash})).toString('base64')}));candidate=null;}
  ensureAccess();
  if(journal?.broken&&fs.existsSync(journal.file))journal=null;
  sendJournal().snapshot();if(mode==='ai')daily();rulesHash=routing();const g=++epoch;const scope=mode==='ai'&&getConfig().nativeScope==='all'?'all':'tester';
  scheduler=new ConversationScheduler({...(mode==='collection'?{limit:1,perChatLimit:90,totalLimit:90}:{limit:mode==='fixed'?1:5}),run:async item=>{try{await runItem(item,g);}finally{
   if(g===epoch&&!item.mediaType&&item[submittedReply]&&!/表情|这个梗|这张|sticker|meme|スタンプ/iu.test(item.text)){
    const sticker=stickerNeighbour(item);
    if(sticker)sticker[stickerLink]={answered:true,grant:item.stickerGrant,prepaid:true};
   }
  }},onError:async e=>{if(g!==epoch)return;
   if(e.code==='reply_origin_changed'){
    update({stage:'listening',skipped:state.skipped+1,lastIssue:{phase:'send',code:e.code,at:now()},message:'WeAL 已无法核对这条来信与当前连接，本条回复未提交。继续监听新消息。'});return;
   }
   if(mode==='ai'&&e.code==='picture_channel_unavailable'){update({stage:'listening',pictureStage:'unavailable',skipped:state.skipped+1,lastIssue:{phase:'picture_channel',code:e.code,at:now()},message:'WeRC 当前连接未提供可用的后台发图能力，本条没有发送图片或配文。'});return;}
   if(mode==='ai'&&['quote_source_unavailable','quote_result_unknown','quote_rejected'].includes(e.code)){
    update({stage:'listening',skipped:state.skipped+1,lastIssue:{phase:'quote',code:e.code,at:now()},message:e.code==='quote_source_unavailable'?'引用视图已失效，本条未提交。':e.code==='quote_rejected'?'WeRC 拒绝了本次引用，继续监听。':'引用发送结果未知，本条不重发，继续监听。'});return;
   }
   if(['werc_queued_unconfirmed','werc_send_unconfirmed'].includes(e.code) && mode==='ai'){
    update({stage:'listening',uncertainSends:(state.uncertainSends||0)+1,lastIssue:{phase:'send',code:e.code,at:now()},message:e.code==='werc_send_unconfirmed'?'本条发送未及时取得结果，已保留记录且不会重发，继续监听新消息。':'WeRC 已受理本条，送达待确认。本条不会重发，继续监听新消息。'});return;
   }
   const msg=e.nativeAiMessage;await fail(e);if(msg)update({message:'AI 未能回复：'+msg+' 自动回复已停止。'});},onChange:()=>{if(g===epoch&&state.connected)update({activeChats:scheduler?.active.size||0,queued:scheduler?.pending||0});}});seenFile=path.join(dataDir,'微信原生连接','seen-'+crypto.createHash('sha256').update(pair.account+'\0'+pair.peer).digest('hex').slice(0,16)+'.json');fs.mkdirSync(path.dirname(seenFile),{recursive:true});
  try{const bytes=fs.readFileSync(seenFile);if(bytes.length>1000000)throw 0;const ids=JSON.parse(bytes);seen=new Set(ids.filter(x=>/^[a-f0-9]{64}$/.test(x)).slice(-4096));}catch{seen=new Set();}
  if(mode==='ai'){try{ai=makeAi();ai.load();if(!ai.secret)throw error('ai_not_configured');ai.consent=true;settingsHash=digest();const currentStamp=consentStamp(pair,settingsHash);if(payload.consent!==true&&!remembered(currentStamp))throw error('consent_required');stamp=currentStamp;}catch(e){ai?.dispose();ai=null;throw e;}}
  update({...(!retryIntent?{receiveInterruption:null,receiveGaps:null}:{}),stage:'connecting',connected:false,quoteViewExpiresAt:0,quoteLookup:null,error:null,mode,scope,parallelLimit:mode==='collection'?1:5,sessionLimit:mode==='fixed'?200:null,...mode==='ai'?{dailyBudget:daily().snapshot()}:{},activeChats:0,queued:0,received:0,replied:0,skipped:0,receiverHealth:{status:'not_checked',checks:0,failures:0},sendRecords:receiptRows(),nativeConfirmed:false,model:ai?.connection.model||null,lastIncoming:'',lastReply:'',message:'正在连接原生微信并建立实时接收通道。'});
  const worker=makeTransport({dataDir,contentDir});transport=worker;
  if(contextRouter){worker.nameForChat=id=>contextRouter.name(id);worker.libraryFor=id=>path.join(contextRouter.personas.directory(contextRouter.selected(id)),'素材库');}
  if((mode==='collection'||retryIntent)&&worker.backend!=='werc'){await stop('WeRC 配置发生变化，请重新选择连接。');throw error('consent_required');}
  if(worker.backend==='werc'&&mode==='ai'&&stamp&&remembered(stamp)&&!recovery)recovery={stamp,rules:rulesHash,attempts:0};
  if(mode==='ai')void Promise.resolve().then(()=>{if(g===epoch)return getMemory()?.warmup?.();}).catch(()=>{});
  worker.on('receive-gaps',info=>{if(g===epoch&&transport===worker)update({receiveGaps:{gaps:info.gaps,dropped:info.dropped}});});
  worker.mediaTicket=item=>{
   if(g!==epoch||transport!==worker||!state.connected)return null;
   if(mode==='collection'){
    const cfg=getConfig();return !cfg.paused&&cfg.privateReply!==false&&item.kind==='private'&&item.chatId===pair.peer&&item.senderId===pair.peer?ensureAccess().ticket(pair.peer,'private'):null;
   }
   if(mode!=='ai')return null;
   const cfg=getConfig();if(cfg.paused||(item.kind==='group'?cfg.groupReply!==true:cfg.privateReply===false)||routing()!==rulesHash||digest()!==settingsHash)return null;
   return ensureAccess().ticket(item.chatId,item.kind);
  };
  syncStyle();worker.observeUnanswered=(chat,sender,text,key)=>{const observe=()=>{if(g!==epoch||mode!=='ai'||!state.connected||getConfig().paused||!getConfig().groupReply||!ensureAccess().learns(chat,'group'))return;syncStyle();learned.observeUnanswered(chat,sender,text,key);};return contextRouter?contextRouter.run({chatId:chat,senderId:sender},observe):observe();};
  worker.groupSceneGrant=id=>g===epoch&&mode==='ai'&&state.connected&&!getConfig().paused&&getConfig().groupReply===true&&routing()===rulesHash&&digest()===settingsHash?ensureAccess().ticket(id,'group'):null;
  if(contextRouter){
   const mediaTicket=worker.mediaTicket,sceneGrant=worker.groupSceneGrant;
   worker.mediaTicket=item=>contextRouter.run(item,()=>mediaTicket(item));
   worker.groupSceneGrant=id=>contextRouter.run({chatId:id},()=>sceneGrant(id));
  }
  worker.groupChanceFor=id=>g===epoch&&mode==='ai'?ensureAccess().groupChance(id):0;worker.on('chat-seen',v=>{if(g===epoch){ensureAccess().observe(v);update({});}});worker.on('image-diagnostic',v=>{if(g===epoch)update({imageDownload:{code:v.code,success:v.success,report:v.report}});});worker.on('emoticon-diagnostic',v=>{if(g!==epoch)return;const d={};if(['sticker_hash_mismatch','invalid_gif','invalid_media','unexpected_media_type','asset_mismatch','too_large','empty_response','sticker_source_unavailable','invalid_attachment','download_timeout','download_failed'].includes(v.reason))d.reason=v.reason;if(['wxapp','vweixinf','vweixin','qpic','weixin','other','unknown'].includes(v.cdnFamily))d.cdnFamily=v.cdnFamily;if(['metadata','request','response','bytes','integrity','downloaded','http_error','original_request'].includes(v.stage))d.stage=v.stage;for(const k of ['length','bytes','httpStatus','nativeHttpStatus'])if(Number.isInteger(v[k])&&v[k]>=0&&v[k]<=2097153)d[k]=v[k];for(const k of ['hasEmoji','hasCdn','hasEncrypted','hasThumbnail','hasMd5','originAllowed','matches'])if(typeof v[k]==='boolean')d[k]=v[k];update({emoticonDiagnostic:{...state.emoticonDiagnostic,...d}});});worker.on('document-diagnostic',v=>{if(g===epoch)update({documentDownload:{code:v.code,success:v.success,report:v.report}});});worker.on('incoming',v=>incoming(v,g));worker.on('failure',code=>{if(g===epoch)void fail(error(code));});
  const resumeReceive=retryIntent?.receiveCheckpoint;
  try{const result=await worker.request('connect',{account:pair.account,peer:pair.peer,scope,...(resumeReceive?{resumeReceive}:{}),...(worker.backend==='werc'?{requireReply:mode!=='collection'}:{}),private:mode==='fixed'||getConfig().privateReply!==false,groups:mode==='ai'&&getConfig().groupReply===true,name:getConfig().name||'温迪'},45000);if(g!==epoch)throw error('paused');if(mode==='ai'&&payload.consent===true)rememberConsent(stamp);if(worker.backend==='werc'&&mode==='ai'&&remembered(stamp))recovery={stamp,rules:rulesHash,attempts:0};update({...(retryIntent?.offlineSince?{receiveInterruption:{start:retryIntent.offlineSince,end:now()}}:{}),stage:'listening',connected:true,retryAt:null,...(mode==='ai'?{rememberedConsent:true}:{}),backgroundQuote:result.backgroundQuote===true,positionQuotes:result.positionQuotes===true,version:result.version,backendName:result.backendName||null,message:mode==='collection'?'正在静默接收绑定大号的收藏表情。':mode==='fixed'?'原生通道已就绪。请在五分钟内从手机大号给温迪发一句普通消息。':'AI 已连接微信：按当前授权和触发规则回复；群聊真正 @ 按微信账号判断，最多五路并行。'});void refreshNames().catch(()=>{});
   if(mode==='ai')receiverMonitor=makeReceiverMonitor({request:()=>worker.request('health',{},5000),isIdle:()=>g===epoch&&transport===worker&&state.connected===true&&state.activeChats===0&&!(worker.pending?.size>0),onResult:result=>{if(g===epoch&&transport===worker&&state.connected)update({receiverHealth:result});},now});
   notice({kind:'ready',text:'温迪已连接'});guard=setInterval(()=>{try{allowed();if(mode==='collection'&&!stickerCapture().waiting){void stop('收藏接收已结束，自动回复仍关闭。');return;}if(mode==='ai'&&routing()!==rulesHash){void stop('回复范围已更改，请重新开启以应用新规则。');return;}}catch(e){void fail(e);}},500);if(mode==='fixed')fixedTimer=setTimeout(()=>{if(g===epoch)void stop('五分钟内未完成固定回复，已停止。下次可直接发送普通消息，无需口令。');},300000);}
  catch(e){if(g===epoch)await fail(e);throw e;}
  return {...state};
 }
 return {stickerCapture,status:()=>({...state}),async action(action,payload={}){try{
  if(action==='select-backend'){
   const target=payload.provider;if(target===backendProfiles.selectedBackend(dataDir)&&state.connected)return {ok:true,state:{...state}};if(!['weal','werc'].includes(target))return {ok:false,message:'无法连接到微信',state:{...state}};
   if(backendSwitching||state.activeChats||state.queued)return {ok:false,message:'正在处理消息，请稍后切换',state:{...state}};
   backendSwitching=true;const previous=backendProfiles.selectedBackend(dataDir),resume=state.connected&&state.mode==='ai';let candidate;
   try{
    const expected=getPair();candidate=makeTransport({dataDir,contentDir,backend:target});
    const check=await candidate.request('probe',{},30000);
    if(!check.profiles.some(p=>p.compatible&&p.account===expected.account))throw error('account_mismatch');
    await candidate.stop();candidate=null;
    await stop();backendProfiles.saveSelection(dataDir,target);
    update({backendName:target==='weal'?'WeAL':'WeRC',backendChoices:backendProfiles.backendChoices(dataDir),error:null,message:'已选择 '+(target==='weal'?'WeAL':'WeRC')});
    if(resume)await connect('ai',{});
    return {ok:true,state:{...state}};
   }catch(e){
    if(backendProfiles.selectedBackend(dataDir)!==previous){backendProfiles.saveSelection(dataDir,previous);update({backendName:previous==='weal'?'WeAL':'WeRC'});if(resume&&!transport)try{await connect('ai',{});}catch{}}
    try{fs.appendFileSync(path.join(dataDir,'微信原生连接','backend-switch.jsonl'),JSON.stringify({time:new Date(now()).toISOString(),target,code:/^[a-zA-Z0-9_]+$/.test(e.code||'')?e.code:'backend_switch_failed',selectionPreserved:backendProfiles.selectedBackend(dataDir)===previous})+'\n');}catch{}
    return {ok:false,message:'无法连接到微信',state:{...state}};
   }finally{await candidate?.stop().catch(()=>{});backendSwitching=false;}
  }
  if(action==='finish-numbered-stickers'&&pendingSticker?.batch){const opt=pendingSticker;opt.finishing=true;if(!opt.queued)pendingSticker=null;stickerReport=opt.queued?'正在处理已经收到的表情。':'本批次结束，新增 '+opt.added+' 张。';return {ok:true,stickerCapture:stickerCapture()};}
  if(action==='cancel-wechat-sticker'){if(pendingSticker)pendingSticker.cancelled=true;pendingSticker=null;if(activeSticker)activeSticker.cancelled=true;activeSticker=null;stickerReport='已取消接收。';return {ok:true,stickerCapture:stickerCapture()};}
  if(action==='arm-wechat-sticker'||action==='arm-numbered-stickers'){
   const batch=action==='arm-numbered-stickers';
   if(stickerCapture().waiting)return {ok:false,message:'已有一次接收在等待或处理中。'};
   const name=typeof payload.name==='string'?payload.name.trim():'';
   if(!batch&&(!name||name.length>60||/[\p{C}]/u.test(name)))return {ok:false,message:'请填写 1 至 60 字的素材名称。'};
   const quietStart=batch&&!transport&&!stopping&&!state.connected;
   if(quietStart){allowed();ensureAccess();}
   if((!quietStart&&(!state.connected||!['ai','collection'].includes(state.mode)||transport?.backend!=='werc'))||!pair||getConfig().privateReply===false||!ensureAccess().allowed(pair.peer,'private'))return {ok:false,message:'请确认 WeRC 可用，并允许绑定大号私聊。'};
   const from=now(),next=batch?new MediaLibrary(path.join(contentDir,'素材库')).nextCollectionNumber():null;
   pendingSticker={name,batch,next,contentDir,queued:0,added:0,from,until:from+(batch?20*60000:120000),grant:replyPermit({chatId:pair.peer,kind:'private'})};
   if(quietStart){try{await connect('collection',{});}catch(e){pendingSticker=null;throw e;}}
   stickerReport=batch?(state.mode==='collection'?'已开启静默收藏，聊天回复已关闭。':'')+'从最早的开始，一张一张单独发给温迪，从「收藏栏目'+next+'」起编号。20分钟没收到新表情会结束。':'两分钟内，请用绑定的大号从微信爱心栏给温迪私聊发一张表情。';if(batch)notice({kind:'test',text:stickerReport});return {ok:true,stickerCapture:stickerCapture()};
  }if(action==='check-alpha-switch')return checkAlphaSwitch();if(action==='bind-quote-view')return await bindQuoteView(payload);if(action==='clear-quote-view'){transport?.clearQuoteView?.();return {ok:true,state:update({quoteViewExpiresAt:0})};}if(action==='send-records')return await refreshReceipts();if(action==='quote-test-reminder'&&state.connected&&state.positionQuotes){notice({kind:'test',text:'请用手机给温迪发：温迪，请引用这条消息回复我。收到后可点引用查看原文。'});return {ok:true};}if(action==='picture-test-reminder'){notice({kind:'test',text:'请用手机给温迪发：发图：温迪头像'});return {ok:true};}if(action==='set-daily-limit'){try{const row=daily().setLimit(payload.limit);return {ok:true,state:update({dailyBudget:row,message:'每日处理上限已保存；已用次数不会清零。'})};}catch{return {ok:false,message:'每日上限未保存：请输入1至2000的整数；记录损坏时请检查备份，不会自动清零。',state:{...state}};}}if(action==='check-health'){
 if(!transport||!state.connected)return {ok:false,message:'请先开启微信接收。'};
 const g=epoch;let ok=false;if(receiverMonitor){const r=await receiverMonitor.check();if(g!==epoch)return {ok:false,message:'检查期间连接已停止。'};if(!r)return {ok:true,state:update({message:'当前正在处理请求，本次不插入检查；空闲后会继续巡检。'})};ok=r.status==='responsive';}else{try{const r=await transport.request('health',{},5000);ok=r.connected===true;}catch{}}
 if(g!==epoch)return {ok:false,message:'检查期间连接已停止。'};
 return {ok:true,state:update({lastHealth:{ok,at:now()},...!receiverMonitor?{receiverHealth:{status:ok?'responsive':'unconfirmed',checks:1,failures:ok?0:1,checkedAt:now()}}:{},message:ok?'接收进程有响应；本次未调用模型、未发送微信消息。':'接收进程暂未确认响应；本次未重连或重发消息。'})};
 }if(action==='incoming-image-reminder'){if(!state.connected||state.mode!=='ai')return {ok:false,message:'请先开启微信 AI 监听。'};notice({kind:'test',text:'请用手机给温迪私聊发一张不含隐私的普通图片。不用口令，仍按原模型用量计费。'});return {ok:true};}if(action==='emoticon-test-reminder'){notice({kind:'test',text:'请用手机给温迪发送一张不含隐私的动画表情。电脑不用操作；仍用原DeepSeek，按原用量计费。'});return {ok:true};}if(action==='notice-check'){notice({kind:'check',text:'右下角提醒显示正常。本次无需发送消息。'});return {ok:true};}if(action==='status'){let saved=false;try{saved=remembered(consentStamp(getPair(),digest()));}catch{}state.rememberedConsent=saved;try{ensureAccess();return {ok:true,state:update({dailyBudget:daily().snapshot()})};}catch(e){if(e.code==='daily_budget_unavailable')throw e;return {ok:true,state:update({})};}}if(action==='style-refresh'){ensureAccess();await syncStyle(true);return {ok:true,state:update({message:'已核对当前学习来源。'})};}if(action==='style-sources-all'||action==='style-source'){
   try{ensureAccess().change(action==='style-source'?'style-source':'style-all',payload);learned.reset();await syncStyle();return {ok:true,state:update({message:'表达学习的来源已保存。'})};}catch{return {ok:false,message:'保存失败，请先授权这个聊天。'};}
  }if(action==='chat-remark'){try{ensureAccess().change('remark',payload);return {ok:true,state:update({message:payload.remark.trim()?'私聊备注已保存。':'私聊备注已清空，恢复显示微信名称。'})};}catch{return {ok:false,message:'备注未保存：请选择已有私聊，输入100字以内的名称，不含换行或隐藏字符。'};}}if(action==='set-group-chance'){
   try{ensureAccess().change('chance',payload);chanceRevision.set(payload.id,(chanceRevision.get(payload.id)||0)+1);transport?.scene?.clear(payload.id);return {ok:true,state:update({message:'这个群的接话概率已保存，即时生效。'})};}
   catch{return {ok:false,message:'保存失败，请选择已明确授权的群，并输入 0 到 100 的整数。'};}
  }if(['access-grant','access-revoke','access-mode'].includes(action)){try{ensureAccess().change(action.slice(7),payload);learned.reset();syncStyle();transport?.scene?.clear(action==='access-mode'?undefined:payload.id);if(transport?.quoteBinding&&(action==='access-mode'||transport.quoteBinding.chatId===payload.id)){transport.clearQuoteView();state.quoteViewExpiresAt=0;}for(const [chat,client] of clients){const kind=chat.endsWith('@chatroom')?'group':'private';if(chat===payload.id||!ensureAccess().allowed(chat,kind))client.clear?.();}}catch{return {ok:false,message:'授权未保存：请检查聊天类型及微信内部 ID，或本机数据目录写入权限。',state:{...state}};}return {ok:true,state:update({message:'聊天权限已保存，即时生效；新授权从下一条消息开始。'})};}if(action==='refresh-names')return await refreshNames();if(action==='probe')return {ok:true,state:await probe()};if(action==='connect-fixed'||action==='connect-ai')return {ok:true,state:await connect(action==='connect-fixed'?'fixed':'ai',payload)};if(action==='stop'){await stop();return {ok:true,state:{...state}};}if(action==='received'&&state.stage==='fixed_sent')return {ok:true,state:update({deliveryVerified:true,message:'你已确认大号收到，原生固定收发验证通过。现在可以开启 AI 自动回复。'})};throw error('native_operation_failed');}catch(e){if(!transport&&!stopping&&state.stage!=='reconnecting')update({stage:e.code==='cleanup_pending'?'cleanup_pending':'paused',error:e.code||'native_operation_failed',message:ERRORS[e.code]||ERRORS.native_operation_failed,...e.pairDiagnostic?{pairDiagnostic:e.pairDiagnostic}:{}});return {ok:false,message:state.message,state:{...state}};}},dispose:()=>stop()};
}
module.exports={createNativeManager,loadPair};

