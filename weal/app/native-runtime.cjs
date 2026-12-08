'use strict';
const path=require('node:path');
const fs=require('node:fs');
const {NativeService,fault}=require('./native-service.cjs');
const {projectReceivedRow,matchesReceivedRow}=require('./received-row.cjs');
const readScopes=['wechat:settings:read','accounts:read','connections:read','sources:read','contacts:read','sessions:read','moments:read','media:read','operations:read','capabilities:read','events:read','messages:read','openapi:read'];
const botScopes=[...readScopes,'group-names:read','friends:read','directory:read','media:write','operations:create','messages:execute','messages:send','messages:send_voice','messages:send_image','messages:send_file','messages:send_video','messages:send_emoticon'];
class NativeRuntime{
 constructor(dir,{core,port=5043}={}){this.core=core||new NativeService(path.join(dir,'native-core-profile'));this.port=port;this.settings=core?null:path.join(dir,'native-service.json');this.installations=[];this.events=[];this.preferences={resumeApi:false,resumeWechat:false};this.resuming=null;this.resumeError=null;
  if(this.settings)try{const v=JSON.parse(fs.readFileSync(this.settings,'utf8'));if(Number.isInteger(v.port)&&v.port>=1024&&v.port<=65535)this.port=v.port;this.preferences={resumeApi:v.resumeApi===true,resumeWechat:v.resumeWechat===true};}catch{}
  this.resumePreferences={...this.preferences};this.connecting=null;this.lastDetection=0;this.nextAttempt=0;this.autoFailures=0;this.detectionKey="";this.closed=false;this.preferenceRevision=0;
 }
 save(values={}){this.preferences={...this.preferences,...values};if(this.settings){fs.mkdirSync(path.dirname(this.settings),{recursive:true});fs.writeFileSync(this.settings+'.tmp',JSON.stringify({port:this.port,...this.preferences}));fs.renameSync(this.settings+'.tmp',this.settings);}}
 resume(){
  if(!this.resuming)this.resuming=(async()=>{
   if(this.resumePreferences.resumeApi)try{await this.start(this.port);}catch(e){this.resumeError=e.code||'API_START_FAILED';}
   // Connection recovery is scheduled by state() after checking the current client build.
  })();return this.resuming;
 }
 event(kind){this.events.unshift({id:Date.now()+'-'+this.events.length,kind,at:new Date().toISOString()});this.events.length=Math.min(this.events.length,30);}
 async maintainConnection(){
  if(this.closed||this.connecting)return;
  await this.resume();
  if(this.closed||!this.preferences.resumeWechat)return;
  const lock=await this.core.call('app_lock_status');
  if(this.closed||lock.locked)return;
  const n=await this.core.call('native_status');
  if(this.closed)return;
  await this.refreshConnection(n.connected);
 }
 async refreshConnection(connected){
  if(this.closed)return;
  if(!this.connecting&&Date.now()-this.lastDetection>=15000)try{await this.detect();}catch(e){this.lastDetection=Date.now();this.installations=[];this.resumeError=e.code||'DETECTION_FAILED';}
  this.scheduleConnection(connected);
 }
 async state(query=''){
  if(typeof query!=='string'||query.length>200)throw fault('INVALID_ARGUMENT');
  await this.resume();
  const lock=await this.core.call('app_lock_status');
  if(lock.locked)return {locked:true,online:false,port:this.port,bots:[],rows:[],outbox:[],events:[],total:0,native:{connected:false},capabilities:[],installations:[]};
  const b=await this.core.call('bootstrap');const n=await this.core.call('native_status');
  await this.refreshConnection(n.connected);
  const account=b.current_connection.account_id;
  let rows=[],outbox=[],messagesUnavailable=false,receiptsUnavailable=false;
  if(account){
   const [messages,receipts]=await Promise.allSettled([
    this.core.call('native_messages',{accountId:account,after:-1,limit:100},5000),
    this.core.call('list_send_history',{accountId:account,before:null},5000)
   ]);
   messagesUnavailable=messages.status==='rejected'||!Array.isArray(messages.value?.data);
   receiptsUnavailable=receipts.status==='rejected'||!Array.isArray(receipts.value?.data);
   if(!messagesUnavailable)rows=messages.value.data.map(row=>projectReceivedRow(row,account)).filter(Boolean).reverse();
   if(!receiptsUnavailable)outbox=receipts.value.data.filter(r=>r?.metadata?.id)
    .map(r=>({id:r.metadata.id,state:r.state,updatedAt:r.updated_at}));
  }
  const api=b.api_address;const selected=b.accounts.find(a=>a.id===account);
  const snapshot={online:!!b.status.api_enabled&&!!api,port:api?Number(new URL(api).port):this.port,apiAddress:api,
   native:{available:n.component_available,connected:n.connected,error:n.error_code||null,processId:n.process_id||null},
   receiveAccount:account,accountLabel:selected?.label||'',canSend:!!n.connected,
   bots:b.tokens.map(x=>({id:x.id,label:x.label,created:x.created_at,expires:x.expires_at,scopes:x.scopes,revoked:x.revoked===true})),
   total:rows.length,rows:rows.filter(row=>matchesReceivedRow(row,query)),outbox,messagesUnavailable,receiptsUnavailable,events:this.events,
   capabilities:b.capabilities,installations:this.installations,resumeError:this.resumeError,autoConnect:this.preferences.resumeWechat,connecting:!!this.connecting,nextAttempt:this.nextAttempt};
  if(this.settings)try{fs.writeFileSync(path.join(path.dirname(this.settings),'native-runtime-status.json'),JSON.stringify({at:new Date().toISOString(),online:snapshot.online,port:snapshot.port,native:snapshot.native,botCount:snapshot.bots.filter(x=>!x.revoked).length,receiveCount:rows.length,resumeError:this.resumeError}));}catch{}
  return snapshot;
 }
 detect(){
  if(this.detecting)return this.detecting;
  this.detecting=this.detectOnce().finally(()=>{this.detecting=null;});return this.detecting;
 }
 async detectOnce(){
  const r=await this.core.call('discover_clients');
  if(this.closed)throw fault('CORE_CLOSED');
  this.installations=r.installations;this.lastDetection=Date.now();
  const key=JSON.stringify(this.installations.map(i=>[i.id,i.version,i.sha256,i.compatibility,i.process_ids]));
  if(key!==this.detectionKey){this.detectionKey=key;this.nextAttempt=0;this.autoFailures=0;this.resumeError=null;}
  return this.installations;
 }
 setAutoConnect(enabled){if(typeof enabled!=='boolean')throw fault('INVALID_ARGUMENT');this.preferenceRevision++;this.save({resumeWechat:enabled});this.nextAttempt=0;this.autoFailures=0;}
 scheduleConnection(connected){
  if(connected){this.autoFailures=0;this.resumeError=null;return;}
  if(this.closed||this.connecting||!this.preferences.resumeWechat||Date.now()<this.nextAttempt)return;
  const running=this.installations.filter(i=>i.process_ids?.length);
  if(running.length!==1){this.resumeError=running.length?'CHOOSE_CLIENT':'WECHAT_NOT_RUNNING';return;}
  if(running[0].compatibility!=='native_check_required'){this.resumeError='NATIVE_ADAPTER_PENDING';return;}
  this.connect(running[0].id).catch(e=>{this.resumeError=e.code||'NATIVE_CONNECT_FAILED';this.nextAttempt=Date.now()+Math.min(300000,30000*2**Math.min(this.autoFailures++,4));});
 }
 connect(installationId){
  if(this.closed)return Promise.reject(fault('CORE_CLOSED'));
  if(this.connecting)return this.connecting;
  this.connecting=this.connectSelected(installationId).finally(()=>{this.connecting=null;});return this.connecting;
 }
 async connectSelected(installationId){
  const preferenceRevision=this.preferenceRevision;
  // Resolve paths and process IDs from the trusted native discovery, never renderer input.
  const installations=await this.detect();
  const candidates=installations.filter(i=>i.process_ids?.length&&(!installationId||i.id===installationId));
  if(candidates.length!==1)throw fault(candidates.length?'CHOOSE_CLIENT':'WECHAT_NOT_RUNNING');
  const installation=candidates[0];
  if(installation.compatibility!=='native_check_required')throw fault('NATIVE_ADAPTER_PENDING');
  let b=await this.core.call('bootstrap');
  let account=b.current_connection.account_id;
  if(!account){
   if(b.accounts.length>1)throw fault('CHOOSE_ACCOUNT');
   account=b.accounts[0]?.id||(await this.core.call('register_account',{label:'WeAL'})).id;
   b=await this.core.call('bootstrap');
   if(b.current_connection.account_id!==account)await this.core.call('select_current_connection',{accountId:account,revision:b.current_connection.revision,confirmed:true});
  }
  b=await this.core.call('bootstrap');
  const binding=b.bindings.find(x=>x.account_id===account);
  if(!binding||binding.installation.executable_path!==installation.executable_path)await this.core.call('bind_client',{accountId:account,path:installation.executable_path});
  const ids=await this.core.call('native_processes',{accountId:account});
  if(ids.length!==1)throw fault(ids.length?'CHOOSE_PROCESS':'WECHAT_NOT_RUNNING');
  b=await this.core.call('bootstrap');
  const began=Date.now();let connectionError;
  try{await this.core.call('native_connect',{accountId:account,revision:b.current_connection.revision,processId:ids[0]},90000);}catch(e){connectionError=e;throw e;}
  finally{if(this.settings)try{fs.writeFileSync(path.join(path.dirname(this.settings),'native-connection-result.json'),JSON.stringify({at:new Date().toISOString(),processId:ids[0],elapsedMs:Date.now()-began,connected:!connectionError,error:connectionError?.code||null,windowsStatus:connectionError?.windowsStatus??null}));}catch{}}
  if(preferenceRevision===this.preferenceRevision)this.save({resumeWechat:true});this.resumeError=null;
  this.event('connect');
 }
 async start(port){
  port=port??this.port;if(!Number.isInteger(port)||port<1024||port>65535)throw fault('INVALID_PORT');
  await this.core.call('set_api_enabled',{enabled:true,port});this.port=port;
  this.save({resumeApi:true});
  this.event('start');
 }
 async stop(){await this.core.call('set_api_enabled',{enabled:false,port:this.port});this.save({resumeApi:false});this.event('stop');}
 async disconnect(){this.preferenceRevision++;this.save({resumeWechat:false});await this.connecting?.catch(()=>{});await this.core.call('native_disconnect');this.nextAttempt=0;this.event('disconnect');}
 async grant(data,copy){
  if(typeof data.label!=='string'||!data.label.trim()||data.label.length>60)throw fault('INVALID_LABEL');
  if(!['status','read','reply'].includes(data.access))throw fault('INVALID_ACCESS');
  const b=await this.core.call('bootstrap');const a=b.current_connection.account_id;
  if(!b.status.api_enabled||!b.api_address)throw fault('API_OFFLINE');
  if(!a||a!==data.account)throw fault('CONNECTION_CHANGED');
  const scopes=data.access==='reply'?botScopes:data.access==='read'?readScopes:['accounts:read','connections:read','capabilities:read','openapi:read'];
  const result=await this.core.call('issue_token',{label:data.label.trim(),accountIds:[a],scopes,validity:{kind:'permanent'}});
  const base=b.api_address.replace(/\/$/,'');const headers={Authorization:'Bearer '+result.secret};
  // Wire compatibility with Wendi's existing adapter; secret stays in main process/clipboard.
  copy(JSON.stringify({platform:'WeRC',api_url:base+'/api/v1',account_id:a,headers,messages_url:base+'/api/v1/messages/native/stream?account_id='+encodeURIComponent(a),events_url:base+'/api/v1/events/stream?account_id='+encodeURIComponent(a),mcp:{type:'http',url:base+'/mcp',headers}},null,2));
  this.event('grant');
 }
 async revoke(id){if(typeof id!=='string'||id.length>100)throw fault('INVALID_ARGUMENT');await this.core.call('revoke_token',{id});this.event('revoke');}
 async diagnostic(){return this.core.call('diagnostic_report');}
 async unlock(password){if(typeof password!=='string'||password.length>1024)throw fault('INVALID_ARGUMENT');await this.core.call('unlock_desktop',{password});}
 close(){this.closed=true;return this.core.stop();}
}
module.exports={NativeRuntime,readScopes,botScopes};
