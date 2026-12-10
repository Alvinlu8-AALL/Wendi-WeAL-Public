'use strict';
const {ipcMain,app,shell}=require('electron');
const {requestLimit}=require('./management-limits.cjs');
const allowed=new Set(require('./management-commands.json'));
const denied=new Set(['weal_bridge_ready','weal_bridge_reply','smoke_shutdown','exit_failed_startup','close_desktop','install_update','download_update']);
function install(native,windowFor,onPreferences){
 let closing=false,count=0;
 let finishClose;
 const drained=new Promise(resolve=>{finishClose=resolve;});
 const onEvent=value=>{const win=windowFor();if(!closing&&win&&!win.isDestroyed()&&['key-scan-progress','werc-lock-changed'].includes(value.name))win.webContents.send('management:event',value);};
 native.core.on('service-event',onEvent);
 ipcMain.handle('management:command',async(event,command,args={})=>{
  const win=windowFor();
  if(closing||!win||event.sender!==win.webContents||event.senderFrame!==win.webContents.mainFrame)throw Object.assign(Error('Invalid view'),{code:'FORBIDDEN'});
  if(!allowed.has(command)||denied.has(command)||!args||typeof args!=='object'||Array.isArray(args))return {ok:false,error:{code:'FORBIDDEN',message:'此操作不在 WeAL 管理接口范围内'}};
  try{if(Buffer.byteLength(JSON.stringify(args))>requestLimit(command,args))return {ok:false,error:{code:'REQUEST_TOO_LARGE',message:'管理请求超过限制'}};}catch{return {ok:false,error:{code:'INVALID_ARGUMENT',message:'媒体内容或大小不符合要求'}};}
  if(count>=6)return {ok:false,error:{code:'BUSY',message:'操作较多，请等待当前任务完成'}};
  count++;
  try{
   if(command==='open_release_page'){await shell.openExternal('https://github.com/Alvinlu8-AALL/Wendi-WeAL-Public/releases');return {ok:true,value:null};}
   if(command==='check_for_update')return {ok:false,error:{code:'UPDATE_NOT_CONFIGURED',message:'WeAL 使用自己的更新包，请在 WeAL 发布页获取更新'}};
   const autoStart=command==='save_desktop_preferences'?args.value?.launch_on_login:undefined;
   if(command==='save_desktop_preferences'){
    if(typeof autoStart!=='boolean')throw Object.assign(Error('无效的设置'),{code:'INVALID_ARGUMENT'});
    args={...args,value:{...args.value,launch_on_login:false}};
   }
   // These preferences belong to the visible WeAL application, never its child host.
   const result=await native.core.call(command,args,180000);
   if(command==='save_desktop_preferences'){
    app.setLoginItemSettings({openAtLogin:autoStart,path:app.getPath('exe'),args:[]});
    onPreferences?.(result);
   }
   if(['save_desktop_preferences','desktop_preferences'].includes(command)){
    result.launch_on_login=app.getLoginItemSettings().openAtLogin;
   }
   // The Windows runtime persists its own restore settings after a service command.
   if(command==='set_api_enabled' && typeof native.save==='function'){
    native.port=args.port;native.save({resumeApi:args.enabled===true});
   }
   if(command==='native_disconnect'){native.setAutoConnect(false);}
   return {ok:true,value:result};
  }catch(error){return {ok:false,error:{code:/^[A-Z][A-Z0-9_]{1,70}$/.test(error.code||'')?error.code:'CORE_ERROR',message:'本机操作未完成，请查看错误码和原任务状态'}};}
  finally{count--;if(closing&&count===0)finishClose();}
 });
 return ()=>{closing=true;native.core.off('service-event',onEvent);ipcMain.removeHandler('management:command');if(count===0)finishClose();return drained;};
}
module.exports={install};
