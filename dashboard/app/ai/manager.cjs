const {richChat}=require('./client.cjs');
'use strict';
const {directMusicCommand}=require('../music/intent.cjs');
const {requestedMusic,failureReply}=require('../music/request.cjs');
const {personaKey}=require('./context.cjs');
const {readHealth}=require('./health.cjs');
const fs=require('node:fs');
const path=require('node:path');
const {spawn}=require('node:child_process');
const os=require('node:os');
const {AiClient,fail,MESSAGES,requestJson,errorMessage}=require('./client.cjs');
const {Encyclopedia,requestedQuery}=require('../agent/encyclopedia.cjs');
const savedConnections=require('./saved-connections.cjs');
function createAiManager({dataDir,safeStorage,getConfig,getExamples=()=>[],getMusic=()=>null,createClient=options=>new AiClient(options),projectRoot,desktopDirectory=path.join(os.homedir(),'.our-free-model'),desktopRequest=requestJson,encyclopediaFactory=()=>new Encyclopedia()}){
 const client=createClient({directory:path.join(dataDir,'AI 本机连接'),safeStorage,getConfig,getExamples});client.load();
 let child=null,startPromise=null,disposed=false,generation=0,comparisonClient=null;
 async function startOfm(){
  if(disposed)throw fail('cancelled');
  const root=path.join(projectRoot,'AI服务'),directory=path.join(root,'OFM数据');
  if(!child){
   if(!startPromise)startPromise=new Promise((resolve,reject)=>{
    const runtime=path.join(root,'运行时','node.exe'),source=path.join(root,'OFM源码');
    if(!fs.existsSync(runtime)||!fs.existsSync(path.join(source,'packages/standalone/service.mjs'))){reject(fail('ofm_unavailable'));return;}
    const spawned=spawn(runtime,['--use-system-ca',path.join(__dirname,'ofm-worker.mjs'),source,directory],{cwd:root,windowsHide:true,stdio:['ignore','ignore','ignore','ipc']});child=spawned;
    let settled=false;const timer=setTimeout(()=>{settle(fail('ofm_unavailable'));spawned.kill();},60000);
    const settle=(error)=>{if(settled)return;settled=true;clearTimeout(timer);error?reject(error):resolve();};
    spawned.on('message',msg=>{if(msg?.kind==='ready')settle();if(msg?.kind==='failed')settle(fail('ofm_unavailable'));});
    spawned.on('error',()=>settle(fail('ofm_unavailable')));
    spawned.on('exit',()=>{if(child===spawned)child=null;settle(fail('ofm_unavailable'));});
   }).finally(()=>{startPromise=null;});
   await startPromise;
  }else if(startPromise)await startPromise;
  if(disposed)throw fail('cancelled');
  let local;try{local=JSON.parse(fs.readFileSync(path.join(directory,'settings.json'),'utf8'));}catch{throw fail('ofm_unavailable');}
  // This is the gateway's local client key, never an upstream account credential.
  const baseUrl=`http://127.0.0.1:${local.standalonePort||18900}/v1`;
  return {local,baseUrl};
 }
 async function ofm(){
  const own=++generation,{local,baseUrl}=await startOfm();
  if(own!==generation)throw fail('cancelled');
  const previousModel=client.connection.provider==='ofm'?client.connection.model:'';
  client.configure({provider:'ofm',baseUrl,model:previousModel||'pending',key:local.forwardKey,remember:true,consent:true});
  const rows=await client.models();
  const selected=rows.some(x=>x.id===previousModel)?previousModel:rows.some(x=>x.id==='inclusionai/ling-3.1-flash-1019-free')?'inclusionai/ling-3.1-flash-1019-free':'';
  if(selected)client.configure({provider:'ofm',baseUrl,model:selected,key:'',remember:true,consent:true});
  return client.summary();
 }
 async function desktop(payload){
  const own=++generation;
  if(payload.consent!==true)throw fail('consent_required');
  let local;try{const file=path.join(desktopDirectory,'settings.json');if(fs.statSync(file).size>1000000)throw 0;local=JSON.parse(fs.readFileSync(file,'utf8'));}catch{throw fail('ofm_unavailable');}
  if(!Number.isInteger(local.standalonePort)||local.standalonePort<1||local.standalonePort>65535||typeof local.forwardKey!=='string'||!local.forwardKey)throw fail('ofm_unavailable');
  const baseUrl=`http://127.0.0.1:${local.standalonePort}/v1`;
  const value=await desktopRequest({url:baseUrl+'/models',key:local.forwardKey,method:'GET',timeoutMs:15000});
  if(disposed||own!==generation)throw fail('cancelled');
  const rows=Array.isArray(value.data)?value.data:[];
  const saved=client.connection.provider==='ofm-desktop'?client.connection.model:'';
  const desired=payload.model||saved||(rows.some(x=>x.id==='nvidia/nemotron-3.5-lightning:free')?'nvidia/nemotron-3.5-lightning:free':'deepseek-v4.1-flash-free');
  // Reconnecting must never replace a selected model with the old DS default.
  if(typeof desired!=='string'||!/^[-A-Za-z0-9_./:@]{1,160}$/.test(desired)||!/(?:-free|:free)$/i.test(desired)||!rows.some(x=>x.id===desired))throw fail('unavailable');
  client.configure({provider:'ofm-desktop',baseUrl,model:desired,key:local.forwardKey,remember:true,consent:true});
  client.modelEfforts=new Map(rows.filter(x=>typeof x.id==='string').map(x=>[x.id,Array.isArray(x.x_ofm_efforts)?x.x_ofm_efforts:[]]));
  return client.summary();
 }
 return {
  prepareSaved(id){if(disposed||comparisonClient)throw fail('busy');return savedConnections.prepareSaved({directory:path.join(dataDir,'AI 本机连接'),id,safeStorage,client,onChange:()=>{generation++;}});},
  async action(action,payload={}){
   try{
    if(comparisonClient&&!['status','cancel'].includes(action))throw fail('busy');
    switch(action){
     case 'status':return {ok:true,state:{...client.summary(),savedConnections:savedConnections.listSaved(path.join(dataDir,'AI 本机连接'),{...client.connection,hasKey:!!client.secret}),lastDiagnostic:readHealth(path.join(dataDir,'AI 本机连接'),client.connection)}};
     case 'check-picture-requests':{
      if(payload.consent!==true)throw fail('consent_required');if(client.pending||comparisonClient)throw fail('busy');
      if(!richChat(client.connection)||!client.secret)throw fail('not_configured');
      if(client.requestLimit-client.attempts<4)throw fail('session_limit');
      const own=generation,id='a'.repeat(64),choices=[{id,label:'温迪头像',tags:'温迪 角色头像 自己的照片'}];
      const scenarios=[{name:'口语要照片',text:'来张你的照片呗',recent:[],send:true},{name:'同人前文确认',text:'发来吧',recent:[{role:'user',status:'received',content:'我想看看你的头像'},{role:'assistant',status:'sent',content:'要我发给你看看吗'}],send:true},{name:'否定发图',text:'别发图，继续聊天',recent:[],send:false},{name:'代码语境不误发',text:'发来吧',recent:[{role:'user',status:'received',content:'把刚才那个Python程序给我'},{role:'assistant',status:'sent',content:'要我贴完整代码吗'}],send:false}];
      comparisonClient=createClient({directory:path.join(dataDir,'AI 本机连接'),safeStorage,getConfig,getExamples:()=>[],requestLimit:4,timeoutMs:20000});
      try{
       comparisonClient.load();comparisonClient.consent=true;const results=[];
       for(const sample of scenarios){if(disposed||own!==generation)throw fail('cancelled');comparisonClient.clear();await comparisonClient.send(sample.text,{pictureCapability:true,requestedPictureChoices:choices,persistedRecent:sample.recent});if(disposed||own!==generation)throw fail('cancelled');const turn=comparisonClient.turns.at(-1),selected=turn?.selectedPicture===id&&turn?.selectedPictureMode==='requested';results.push({name:sample.name,passed:selected===sample.send});}
       const passed=results.filter(r=>r.passed).length;return {ok:passed===4,results,modelRequests:comparisonClient.attempts,message:'发图理解检查 '+passed+'/4 通过，API请求 '+comparisonClient.attempts+' 次；仅固定例句，没有读取私人聊天或发送微信图片。'};
      }finally{client.attempts+=comparisonClient?.attempts||0;comparisonClient?.dispose();comparisonClient=null;}
     }
     case 'check-encyclopedia':{
      if(payload.consent!==true)throw fail('consent_required');if(client.pending||comparisonClient)throw fail('busy');
      if(!richChat(client.connection)||!client.secret)throw fail('not_configured');
      if(client.requestLimit-client.attempts<1)throw fail('session_limit');
      const own=generation,lookup=encyclopediaFactory();
      comparisonClient=createClient({directory:path.join(dataDir,'AI 本机连接'),safeStorage,getConfig,getExamples:()=>[],requestLimit:1,timeoutMs:60000});
      try{
       comparisonClient.load();comparisonClient.consent=true;
       const check=()=>{if(disposed||own!==generation)throw fail('cancelled');};check();
       const text='查百科：平抛运动',evidence=await lookup.lookup(requestedQuery(text),{check});check();
       if(evidence.status!=='ok'||!evidence.sources?.length)return {ok:false,message:'百科暂未取得可用摘要，未调用模型，也未发送微信消息。'};
       await comparisonClient.send(text,{persistedRecent:[],memoryReference:{publicKnowledge:evidence}});check();
       const reply=comparisonClient.turns.at(-1)?.reply;if(!reply||comparisonClient.attempts!==1)throw fail('response_invalid');
       return {ok:true,modelRequests:1,sourceCount:evidence.sources.length,reply,message:'百科摘要与官方模型回复已完成（1次API请求），未读取聊天记录、未发送微信消息。\n'+reply};
      }finally{lookup.cancel();client.attempts+=comparisonClient?.attempts||0;comparisonClient?.dispose();comparisonClient=null;}
     }
     case 'check-read-tools':{
      if(payload.consent!==true)throw fail('consent_required');if(client.pending||comparisonClient)throw fail('busy');
      if(!richChat(client.connection)||!client.secret)throw fail('not_configured');
      if(client.requestLimit-client.attempts<2)throw fail('session_limit');
      const {ReadTools}=require('../agent/read-tools.cjs');let count=0;
      const own=generation,tools=new ReadTools({db:{request(){throw Error('diagnostic_has_no_chat_access');}},onTrace:v=>{if(v.tool==='current_time'&&v.status==='ok')count++;}});
      comparisonClient=createClient({directory:path.join(dataDir,'AI 本机连接'),safeStorage,getConfig,getExamples:()=>[],requestLimit:2,timeoutMs:60000});
      try{
       comparisonClient.load();comparisonClient.consent=true;
       await comparisonClient.send('现在北京时间几点？这是本机工具连接诊断，请依据时间工具简短回答，不需要聊天记忆。',{forceFirstClock:true,readTools:{run:(plan,{signal}={})=>tools.run(plan,{cid:'local-diagnostic',sender:'local-diagnostic',signal,check(){if(disposed||own!==generation)throw fail('cancelled');}})}});
       if(count!==1||comparisonClient.attempts!==2)throw fail('response_invalid');
       return {ok:true,toolVerified:true,modelRequests:comparisonClient.attempts,toolCalls:count,message:'工具连接通过：官方模型调用时间工具后生成了最终回复，未读聊天记录、未向微信发送消息。'};
      }finally{client.attempts+=comparisonClient?.attempts||0;comparisonClient?.dispose();comparisonClient=null;}
     }
     case 'compare-style':{
      if(payload.consent!==true)throw fail('consent_required');if(client.pending||comparisonClient)throw fail('busy');
      if(typeof payload.text!=='string'||!payload.text.trim()||payload.text.length>1500)throw fail('input_invalid');
      if(!client.secret)throw fail('not_configured');if(!client.connection.provider.startsWith('ofm'))throw fail('invalid_settings');
      const own=generation,results=[];
      try{for(const withExamples of [false,true]){
       if(own!==generation)throw fail('cancelled');if(client.attempts>=client.requestLimit)throw fail('session_limit');
       comparisonClient=createClient({directory:path.join(dataDir,'AI 本机连接'),safeStorage,getConfig,getExamples:withExamples?getExamples:()=>[],requestLimit:1,timeoutMs:60000});
       comparisonClient.configure({...client.connection,key:client.secret,remember:false,consent:true});comparisonClient.modelEfforts=new Map(client.modelEfforts);
       const start=Date.now();try{await comparisonClient.send(payload.text);results.push({withExamples,reply:comparisonClient.turns.at(-1).reply,elapsedMs:Date.now()-start});}
       finally{client.attempts+=comparisonClient.attempts;comparisonClient.dispose();comparisonClient=null;}
      }return {ok:true,results,state:client.summary()};}
      finally{comparisonClient?.dispose();comparisonClient=null;}
     }
     case 'configure':generation++;return {ok:true,state:client.configure(payload)};
     case 'connect-ofm':if(payload.consent!==true)throw fail('consent_required');return {ok:true,state:await ofm()};
     case 'connect-ofm-desktop':return {ok:true,state:await desktop(payload)};
     case 'models':return {ok:true,models:await client.models()};
     case 'send':{
      const own=generation;
      if(client.connection.provider==='ofm-desktop'&&client.secret&&client.consent&&!client.modelEfforts.has(client.connection.model))await client.models();
      if(client.connection.provider==='ofm'&&client.secret&&client.consent&&!getConfig().paused){
       const {local,baseUrl}=await startOfm();if(own!==generation)throw fail('cancelled');
       if(baseUrl!==client.connection.baseUrl||local.forwardKey!==client.secret)throw fail('ofm_unavailable');
       if(!client.modelEfforts.has(client.connection.model))await client.models();
      }
      if(own!==generation)throw fail('cancelled');const intent=requestedMusic(payload.text);const semanticMusic=richChat(client.connection)&&!!getMusic()&&!intent?.error&&!directMusicCommand(payload.text);const musicLookup=async plan=>{const check=()=>{if(own!==generation||disposed)throw fail('cancelled');};check();const v=await getMusic().lookup(payload.text,{scope:'desktop',plan,check});check();return v;};let musicEvidence;if(intent&&!semanticMusic){if(!client.secret)throw fail('not_configured');if(!client.consent)throw fail('consent_required');if(getConfig().paused)throw fail('paused');const check=()=>{if(own!==generation||disposed)throw fail('cancelled');};musicEvidence=await getMusic()?.lookup(payload.text,{check})||{status:'not_configured',songs:[]};check();if(musicEvidence.status!=='ok'){const reply=failureReply(musicEvidence.status);client.turns.push({text:payload.text,reply,parts:[reply],contextSpeaker:null,persona:personaKey(getConfig()),at:Date.now(),model:client.connection.model});client.turns=client.turns.slice(-20);return {ok:true,state:client.summary()};}}await client.send(payload.text,{...semanticMusic?{musicLookup}:{},...musicEvidence?{musicEvidence}:{}});return {ok:true,state:client.summary()};
     }
     case 'cancel':generation++;comparisonClient?.cancel();return {ok:true,state:client.cancel()};
     case 'clear':generation++;return {ok:true,state:client.clear()};
     case 'forget':generation++;return {ok:true,state:client.forget()};
     default:throw fail('invalid_settings');
    }
   }catch(error){const code=Object.hasOwn(MESSAGES,error.code)?error.code:'internal';const d=error.pictureRejection;return {ok:false,code,message:errorMessage({...error,code},client.connection.provider)+(d?'（选图校验：结构'+(d.shape?'有效':'不匹配')+'，素材'+(d.asset?'有效':'不匹配')+'，当前请求摘录'+(d.quote?'有效':'不匹配')+'）':''),state:client.summary()};}
  },
  dispose(){disposed=true;generation++;comparisonClient?.dispose();client.dispose();if(child?.connected)child.send('shutdown');const old=child;if(old){const timer=setTimeout(()=>{if(old.exitCode===null)old.kill();},3000);timer.unref();}}
 };
}
module.exports={createAiManager};
