const {test}=require('node:test'),assert=require('node:assert/strict'),{EventEmitter}=require('node:events');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createNativeManager}=require('../app/wechat-native/manager.cjs');
const tick=()=>new Promise(r=>setImmediate(r));

async function until(predicate){for(let i=0;i<500;i++){if(predicate())return;await new Promise(r=>setTimeout(r,2));}assert.fail('condition did not settle');}
function setup(t,overrides={}){
 const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'wendi-native-'));fs.mkdirSync(path.join(dataDir,'AI 本机连接'));fs.writeFileSync(path.join(dataDir,'AI 本机连接','ai-connection.json'),'sealed-test-profile');
 const workers=[],calls=[],updates=[],aiCalls=[];let paused=false,hold=false,release,sendFailure=false;
 const ai={secret:'test-only',connection:{model:'example-model',provider:'custom'},modelEfforts:new Map([['example-model',[]]]),turns:[],load(){},dispose(){this.cancelled=true;},async send(text){aiCalls.push(text);if(hold)await new Promise(r=>release=r);this.turns.push({reply:'reply:'+text});}};
 const makeTransport=()=>{const worker=new EventEmitter();worker.request=async(action,payload)=>{calls.push({action,payload});if(action==='probe')return {profiles:[{account:'wxid_self',compatible:true}]};if(action==='connect')return {version:'4.2.0.12',accountMatched:true};if(action==='send'||action==='send-part'){if(sendFailure)throw Object.assign(Error('send_unconfirmed'),{code:'send_unconfirmed'});return {nativeConfirmed:true,parts:1};}return {ok:true};};worker.stop=async()=>{worker.stopped=true;};workers.push(worker);return worker;};
 const manager=createNativeManager({dataDir,window:{isDestroyed:()=>false,webContents:{send:(_,s)=>updates.push({...s})}},safeStorage:{},getConfig:()=>({paused,privateReply:true}),makeTransport,accessDefault:'all',makeAi:()=>ai,getPair:()=>({account:'wxid_self',peer:'wxid_peer'}),...overrides});
 t.after(async()=>{await manager.dispose();fs.rmSync(dataDir,{recursive:true,force:true});});
 return {manager,workers,calls,updates,aiCalls,ai,dataDir,hold(){hold=true;},release(){release?.();},pause(){paused=true;},failSend(){sendFailure=true;},incoming(id='101',text='hello'){workers.at(-1).emit('incoming',{messageId:id,text,receivedAtMs:Date.now()});}};
}
test('missing AI configuration reports the model prerequisite after a successful read-only WeChat probe',async t=>{
 const h=setup(t,{makeAi:()=>({secret:null,load(){},dispose(){}})});
 const probe=await h.manager.action('probe');
 assert.equal(probe.ok,true);assert.equal(probe.state.stage,'available');
 const result=await h.manager.action('connect-ai',{consent:true});
 assert.equal(result.ok,false);assert.equal(result.state.error,'ai_not_configured');
 assert.match(result.message,/AI 模型尚未配置/);
 assert(!h.calls.some(c=>['connect','send','send-part'].includes(c.action)));
});
test('a quiet acknowledgement is observed without a model request, outgoing bubble or daily charge',async t=>{
 const observed=[],drafts=[];
 const memory={async prepare(item){return {id:item.messageId,recent:[{role:'assistant',content:'上午好呀，小林',at:item.receivedAtMs-500}]};},
  observed(session){observed.push(session.id);},async draft(_session,text){drafts.push(text);},async delivered(){}};
 const h=setup(t,{getMemory:()=>memory});
 await h.manager.action('connect-ai',{consent:true});
 const used=h.manager.status().dailyBudget.used;
 h.incoming('3371','嗯呢');
 await until(()=>observed.includes('3371'));
 assert(h.calls.some(c=>c.action==='discard'&&c.payload?.messageId==='3371'));
 assert(!h.calls.some(c=>['send','send-part'].includes(c.action)));
 assert.equal(h.aiCalls.length,0);assert.equal(drafts.length,0);
 assert.equal(h.manager.status().dailyBudget.used,used);assert.equal(h.manager.status().connected,true);
 h.incoming('3372','嗯，我还想问另一件事');
 await until(()=>h.manager.status().replied===1);
 assert.equal(h.aiCalls.length,1);assert.equal(h.manager.status().dailyBudget.used,used+1);
});
test('close photo and instructions create one vision-backed reply, preserving both inbound messages',async t=>{
 const seen=[],drafts=[],vision=[],turns=[];
 const memory={async prepare(item){seen.push([item.messageId,item.text]);return {recent:[]};},async draft(_s,v){drafts.push(v);},async delivered(){},async image(){}};
 const h=setup(t,{getMemory:()=>memory});
 const task='截图里第二行哪里错了';
 const folder=path.join(h.dataDir,'微信原生连接','images');fs.mkdirSync(folder,{recursive:true});
 const file=path.join(folder,'photo.png');fs.writeFileSync(file,Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a6kAAAAAASUVORK5CYII=','base64'));
 h.ai.describeImage=async(bytes,text)=>{assert(bytes.length>12);vision.push(text);return '第二行漏了负号';};
 h.ai.send=async function(text,meta){turns.push({text,meta});this.turns.push({reply:'第二行漏了负号'});};
 await h.manager.action('connect-ai',{consent:true});
 const worker=h.workers.at(-1),base=worker.request;
 worker.request=async(a,p)=>a==='fetch-image'?{imagePath:file}:base(a,p);
 const at=Date.now()-7000;
 worker.emit('incoming',{messageId:'21001',text:task,imagePurposeCandidate:true,receivedAtMs:at});
 await tick();assert.equal(h.manager.status().activeChats,0);assert.equal(h.manager.status().queued,1);
 worker.emit('incoming',{messageId:'21002',text:'[对方发来一张图片]',mediaType:'image',receivedAtMs:at+7000});
 await until(()=>h.manager.status().replied===1);
 assert.deepEqual(vision,[task]);assert.equal(turns.length,1);assert.equal(turns[0].text,task);assert.equal(turns[0].meta.imageDescription,'第二行漏了负号');
 assert.deepEqual(seen,[['21001',task],['21002','[对方发来一张图片]']]);assert.equal(drafts.length,1);
 assert.deepEqual(h.calls.filter(c=>c.action==='send').map(c=>c.payload.messageId),['21002']);
 assert.equal(h.manager.status().dailyBudget.used,1);
});
test('photo wait expires without blocking other chats; no duplicate reply or charge without an image',async t=>{
 const h=setup(t,{getConfig:()=>({privateReply:true,nativeScope:'all'})}),meta=[],send=h.ai.send;
 h.ai.send=async function(text,m){meta.push([text,m.awaitingPhoto]);await send.call(this,text);};
 await h.manager.action('connect-ai',{consent:true});
 const worker=h.workers.at(-1);
 worker.emit('incoming',{messageId:'22001',text:'看看图片里的数字',imagePurposeCandidate:true,receivedAtMs:Date.now()-8600});
 worker.emit('incoming',{messageId:'22002',chatId:'wxid_else',senderId:'wxid_else',kind:'private',text:'晚上好',receivedAtMs:Date.now()});
 await until(()=>h.manager.status().replied===2);
 assert.deepEqual(meta,[['晚上好',false],['看看图片里的数字',true]]);
 assert.equal(h.manager.status().dailyBudget.used,2);
 assert(!h.calls.some(c=>c.action==='fetch-image'));assert.equal(h.manager.status().queued,0);
});
test('photo beyond the eight second boundary cannot retroactively silence its text, even within polling grace',async t=>{
 const h=setup(t);await h.manager.action('connect-ai',{consent:true});const w=h.workers.at(-1),normal=w.request;
 w.request=async(a,p)=>{if(a==='fetch-image')throw Object.assign(Error('timeout'),{code:'native_timeout',operation:'fetch-image'});return normal(a,p);};
 const now=Date.now(),task='这张图里写了什么';
 w.emit('incoming',{messageId:'23001',text:task,imagePurposeCandidate:true,receivedAtMs:now-8100});
 w.emit('incoming',{messageId:'23002',text:'图片',mediaType:'image',receivedAtMs:now});
 await until(()=>h.manager.status().skipped===1);
 assert.deepEqual(h.aiCalls,[task]);
 assert.deepEqual(h.calls.filter(c=>c.action==='send').map(c=>c.payload.messageId),['23001']);
});
test('a received cancellation releases a waiting request without sending its stale acknowledgement',async t=>{
 const h=setup(t);await h.manager.action('connect-ai',{consent:true});const w=h.workers.at(-1);
 w.emit('incoming',{messageId:'24001',text:'帮我看看截图',imagePurposeCandidate:true,receivedAtMs:Date.now()-1000});
 w.emit('incoming',{messageId:'24002',text:'先不发了',cancelPendingPhoto:true,receivedAtMs:Date.now()});
 await until(()=>h.manager.status().replied===1);
 assert.deepEqual(h.aiCalls,['先不发了']);assert.equal(h.manager.status().dailyBudget.used,1);
});
