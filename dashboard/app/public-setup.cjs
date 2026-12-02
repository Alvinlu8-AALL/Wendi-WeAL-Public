'use strict';
const fs=require('node:fs'),path=require('node:path'),{spawn}=require('node:child_process');
function validAccount(id){return typeof id==='string'&&/^[A-Za-z0-9_.-]{1,127}$/.test(id)&&!['filehelper','weixin','fmessage','newsapp','medianote','notification_messages'].includes(id)&&!id.startsWith('gh_');}
function parseConnection(text){
 if(typeof text!=='string'||text.length>32768)throw Error('连接配置格式不正确');
 let v;try{v=JSON.parse(text);}catch{throw Error('请粘贴 WeAL 复制的完整连接配置');}
 const url=new URL(v.api_url);if(url.protocol!=='http:'||!['127.0.0.1','[::1]'].includes(url.hostname)||url.username||url.password||url.search||url.hash||url.pathname!=='/api/v1')throw Error('只允许本机 WeAL 地址');
 const bearer=v.headers?.Authorization;if(typeof bearer!=='string'||!/^Bearer [!-~]{16,4096}$/.test(bearer)||typeof v.account_id!=='string'||!/^[a-zA-Z0-9_-]{1,128}$/.test(v.account_id))throw Error('连接凭据格式不正确');
 return {origin:url.origin,accountId:v.account_id,token:bearer.slice(7)};
}
async function protect(value,file){const code="Add-Type -AssemblyName System.Security; $ErrorActionPreference='Stop'; [IO.File]::WriteAllBytes($env:WENDI_CONFIG_OUTPUT,[Security.Cryptography.ProtectedData]::Protect([Text.Encoding]::UTF8.GetBytes([Console]::In.ReadToEnd()),$null,'CurrentUser'))";
 await new Promise((resolve,reject)=>{const child=spawn(path.join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe'),['-NoProfile','-NonInteractive','-Command',code],{windowsHide:true,stdio:['pipe','ignore','ignore'],env:{...process.env,WENDI_CONFIG_OUTPUT:file}});child.on('error',()=>reject(Error('无法加密保存连接')));child.on('exit',n=>n===0?resolve():reject(Error('无法加密保存连接')));child.stdin.end(JSON.stringify(value));});}
function loadBinding(dir,safeStorage){try{const v=JSON.parse(safeStorage.decryptString(fs.readFileSync(path.join(dir,'public-binding.dpapi'))));if(!validAccount(v.account))throw 0;return {account:v.account,peer:'public_owner_unassigned'};}catch{throw Object.assign(Error('请先在首次设置导入 WeAL 连接'),{code:'pair_missing'});}}
function createSetup({dataDir,safeStorage,stop,shell,createClient=require('./wechat-native/werc-client.cjs').createWercClient}){return async function action(op,value){
 if(op==='ofm-download'){await shell.openExternal('https://github.com/Ebony-Vinyl/dsh-our-free-model/releases');return {ok:true};}
 if(op==='status')return {ok:true,configured:fs.existsSync(path.join(dataDir,'public-binding.dpapi'))};
 if(op!=='import')return {ok:false,message:'不支持的操作'};
 try{const config=parseConnection(value);const client=createClient(config);const {WercTransport}=require('./wechat-native/werc-transport.cjs');const worker=new WercTransport('unused');worker.api=client;worker.accountId=config.accountId;let profile;try{profile=await worker.profile();}finally{await worker.stop();}
  // Account identity must come from the authenticated backend, never the pasted display name.
  const self=profile?.account;if(!validAccount(self))throw Error('无法确认微信账号，请先在 WeAL 连接微信');
  await stop();
  const folder=path.join(dataDir,'WeAL 本机连接');fs.mkdirSync(folder,{recursive:true});const file=path.join(folder,'bot-config.dpapi');await protect(config,file+'.writing');
  const binding=safeStorage.encryptString(JSON.stringify({account:self}));fs.writeFileSync(path.join(dataDir,'public-binding.dpapi.writing'),binding);fs.renameSync(file+'.writing',file);fs.renameSync(path.join(dataDir,'public-binding.dpapi.writing'),path.join(dataDir,'public-binding.dpapi'));require('./wechat-native/backend-provider.cjs').saveSelection(dataDir,'weal');return {ok:true,message:'连接已保存，接下来选择允许回复的聊天'};
 }catch(e){return {ok:false,message:'无法连接到微信'};}
};}
module.exports={parseConnection,loadBinding,createSetup,validAccount};
