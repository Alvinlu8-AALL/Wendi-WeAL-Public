'use strict';
const fs=require('node:fs'),path=require('node:path'),{spawn}=require('node:child_process');
function validAccount(id){return typeof id==='string'&&/^[A-Za-z0-9_.-]{1,127}$/.test(id)&&!['filehelper','weixin','fmessage','newsapp','medianote','notification_messages'].includes(id)&&!id.startsWith('gh_');}
function parseConnection(text,serviceCheck=false){
 if(typeof text!=='string'||text.length>32768)throw Error('连接配置格式不正确');
 let v;try{v=JSON.parse(text);}catch{throw Error('请粘贴 WeAL 复制的完整连接配置');}
 if(!serviceCheck && v?.platform==='WeAL' && !v.account_id && Array.isArray(v.scope) && !v.scope.includes('messages:read'))
   throw Object.assign(Error('当前授权只能查看 WeAL 服务状态。自动回复需要该微信账号的收发授权。'),{code:'status_grant'});
 if(!v || typeof v.api_url!=='string')throw Error('连接配置格式不正确');
 const url=new URL(v.api_url);if(url.protocol!=='http:'||!['127.0.0.1','[::1]'].includes(url.hostname)||url.username||url.password||url.search||url.hash||url.pathname!=='/api/v1')throw Error('只允许本机 WeAL 地址');
 const bearer=v.headers?.Authorization;if(typeof bearer!=='string'||!/^Bearer [!-~]{16,4096}$/.test(bearer)||(!serviceCheck && (typeof v.account_id!=='string'||!/^[a-zA-Z0-9_-]{1,128}$/.test(v.account_id))))throw Error('连接凭据格式不正确');
 return {origin:url.origin,accountId:v.account_id,token:bearer.slice(7)};
}
async function checkService(text) {
 const config=parseConnection(text,true);
 const response=await fetch(new URL('/api/v1/status',config.origin),{
  headers:{Authorization:'Bearer '+config.token},redirect:'error',signal:AbortSignal.timeout(4000)
 });
 if(!response.ok)throw Object.assign(Error('service_status'),{status:response.status});
 const result=await response.json();
 if(result?.backend!=='WeAL')return {ok:false,message:'当前端口没有返回 WeAL 状态。请核对连接配置。'};
 const ui=result.wechat_interface;
 const version=typeof ui?.version==='string'&&/^[0-9.]{1,30}$/.test(ui.version)?' '+ui.version:'';
 const status=ui?.observation_active===true?'已连接微信'+version+'的界面通知':
  ui?.last_checked&&ui.running_at_last_check===true?'上次检测到微信'+version:'尚未确认微信界面连接';
 let messages='微信消息通道尚未连接。';
 if(result.wechat_connected===true){
  messages=result.message_source==='local_development_bridge'
   ?'已连接开发消息接口。官方微信原会话收发尚未验证。'
   :result.message_source==='mac_personal_wechat'?'WeAL 已绑定本机微信登录会话，并已订阅新消息。'
   :'WeAL 报告消息接口已连接。当前状态未核实官方微信原会话收发。';
 }
 return {ok:true,message:'已连接本机 WeAL。'+status+'。'+messages};
}
async function protect(value,file,safeStorage){
 if(process.platform==='darwin')return require('./platform-services.cjs').writeCredential(file,value,safeStorage);
 const code="Add-Type -AssemblyName System.Security; $ErrorActionPreference='Stop'; [IO.File]::WriteAllBytes($env:WENDI_CONFIG_OUTPUT,[Security.Cryptography.ProtectedData]::Protect([Text.Encoding]::UTF8.GetBytes([Console]::In.ReadToEnd()),$null,'CurrentUser'))";
 await new Promise((resolve,reject)=>{const child=spawn(path.join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe'),['-NoProfile','-NonInteractive','-Command',code],{windowsHide:true,stdio:['pipe','ignore','ignore'],env:{...process.env,WENDI_CONFIG_OUTPUT:file}});child.on('error',()=>reject(Error('无法加密保存连接')));child.on('exit',n=>n===0?resolve():reject(Error('无法加密保存连接')));child.stdin.end(JSON.stringify(value));});}
function loadBinding(dir,safeStorage){
 try{
  if(process.platform==='darwin'){
   const file=path.join(dir,'WeAL 本机连接','bot-config.dpapi');
   if(fs.existsSync(file)){
    const record=require('./platform-services.cjs').readCredential(file,safeStorage);
    if(record.bindingVersion!==undefined){
     if(record.bindingVersion!==2||!validAccount(record.self))throw Error('invalid_binding');
     return {account:record.self,peer:'public_owner_unassigned'};
    }
   }
  }
  const legacy=JSON.parse(safeStorage.decryptString(fs.readFileSync(path.join(dir,'public-binding.dpapi'))));
  if(!validAccount(legacy.account))throw Error('invalid_binding');
  return {account:legacy.account,peer:'public_owner_unassigned'};
 }catch{throw Object.assign(Error('请先在首次设置导入 WeAL 连接'),{code:'pair_missing'});}
}
function createSetup({dataDir,safeStorage,stop,shell,createClient=require('./wechat-native/werc-client.cjs').createWercClient}){return async function action(op,value){
 if(op==='ofm-download'){await shell.openExternal('https://github.com/Ebony-Vinyl/dsh-our-free-model/releases');return {ok:true};}
 if(op==='status'){
  if(process.platform!=='darwin')return {ok:true,configured:fs.existsSync(path.join(dataDir,'public-binding.dpapi'))};
  try{loadBinding(dataDir,safeStorage);return {ok:true,configured:true};}
  catch{return {ok:true,configured:false};}
 }
 if(op==='check-service' && process.platform==='darwin'){
  try{return await checkService(value);}catch(e){return {ok:false,message:[401,403].includes(e.status)?'授权已失效。请在 WeAL 重新复制连接配置。':'无法读取 WeAL 状态。请确认本机服务已启动，再粘贴完整配置。'};}
 }
 if(op!=='import')return {ok:false,message:'不支持的操作'};
 try{
  const config=parseConnection(value),client=createClient(config);
  const {WercTransport}=require('./wechat-native/werc-transport.cjs');
  const worker=new WercTransport('unused');
  worker.api=client;worker.accountId=config.accountId;
  let self;
  try{
   const signal=worker.abort.signal;
   const binding=await worker.currentBinding(signal);
   self=await worker.sessionSelf(binding,signal);
   if(!validAccount(self))throw Object.assign(Error('account_mismatch'),{code:'account_mismatch'});
   await worker.confirmReplyAccess(self);
  }finally{await worker.stop();}
  await stop();
  const folder=path.join(dataDir,'WeAL 本机连接');
  fs.mkdirSync(folder,{recursive:true,mode:0o700});
  const file=path.join(folder,'bot-config.dpapi'), providers=require('./wechat-native/backend-provider.cjs');
  if(process.platform==='darwin'){
   // Replace the account identity and its token in one atomic rename.
   const previous=providers.selectedBackend(dataDir);
   try{
    await protect({...config,bindingVersion:2,self},file+'.writing',safeStorage);
    providers.saveSelection(dataDir,'weal');
    try{fs.renameSync(file+'.writing',file);}
    catch(e){if(previous!=='weal')providers.saveSelection(dataDir,previous);throw e;}
   }finally{fs.rmSync(file+'.writing',{force:true});}
  }else{
   await protect(config,file+'.writing',safeStorage);
   const binding=safeStorage.encryptString(JSON.stringify({account:self}));
   fs.writeFileSync(path.join(dataDir,'public-binding.dpapi.writing'),binding);
   fs.renameSync(file+'.writing',file);
   fs.renameSync(path.join(dataDir,'public-binding.dpapi.writing'),path.join(dataDir,'public-binding.dpapi'));
   providers.saveSelection(dataDir,'weal');
  }
  return {ok:true,message:'已核对当前账号的读取和后台文字回复权限。请选择允许回复的聊天。'};
 }catch(e){
   const replyError=require('./wechat-native/werc-client.cjs').replyAccessErrors[e.code];
   if(typeof replyError==='string')return {ok:false,message:replyError};
   if(e.code==='status_grant')return {ok:false,message:e.message};
   if(e.status===401||e.status===403)return {ok:false,message:'请在 WeAL 核对当前账号，并重新复制该账号的收发授权。'};
   if(e.code==='account_mismatch')return {ok:false,message:'微信账号已变化。请在 WeAL 重新为当前账号授权。'};
   if([404,405,501].includes(e.status))return {ok:false,message:'当前 WeAL 版本缺少连接核验接口。请更新 WeAL，再重新导入。'};
   if(e.status===503)return {ok:false,message:'WeAL 正在运行，但微信收发通道离线。请在 WeAL 查看微信连接状态。'};
   return {ok:false,message:'无法导入连接。请确认 WeAL 本机服务正在运行，再复制完整的连接配置。'};
 }
};}
module.exports={parseConnection,loadBinding,createSetup,validAccount};
