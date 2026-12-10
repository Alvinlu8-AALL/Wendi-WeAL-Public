'use strict';
const {ipcMain,clipboard,dialog,Notification}=require('electron');
const {chooseArchive}=require('./archive-files.cjs');
const {Backend}=require('./backend.cjs');
const {NativeRuntime}=require('./native-runtime.cjs');
function install(dir,windowFor,options={}){
  let instance,busy=false,closing=false,archiveError=null,nextArchiveRetry=0;
  function archive(required=false){
    if(instance)return instance;
    if(!required&&Date.now()<nextArchiveRetry)return null;
    try{instance=new Backend(dir);archiveError=null;return instance;}
    catch(e){archiveError=e.code||'ARCHIVE_UNAVAILABLE';nextArchiveRetry=Date.now()+30000;if(required)throw e;return null;}
  }
  function archiveState(query){try{return {archiveRows:archive()?.rows(query)||[],archiveUnavailable:!!archiveError};}catch{archiveError='ARCHIVE_UNAVAILABLE';return {archiveRows:[],archiveUnavailable:true};}}
  const native=new NativeRuntime(dir);
  const closeManagement=require('./management-ipc.cjs').install(native,windowFor,options.onPreferences);
  if(options.onPreferences)void native.core.call('desktop_preferences').then(options.onPreferences).catch(()=>{});
  const stopMonitor=require('./connection-monitor.cjs').startConnectionMonitor(native,{canRun:()=>!closing&&!busy});
  let lastNotice='';
  native.core.on('notification',value=>{
    const n=value?.notice;if(!n||n.id===lastNotice)return;lastNotice=n.id;
    if(Notification.isSupported()){
      const notice=new Notification({title:'WeAL · '+String(n.title).slice(0,120),body:String(n.body).slice(0,500),silent:true});
      notice.on('click',()=>{const win=windowFor();if(win&&!win.isDestroyed()){win.show();win.focus();win.webContents.send('backend:navigate','messages');}});notice.show();
    }
  });
  const stopSpeech=require('./speech-ipc.cjs').installSpeech(windowFor);
  ipcMain.handle('backend:action',async(e,op,data={})=>{
    const win=windowFor();
    if(closing||!win||e.sender!==win.webContents||e.senderFrame!==win.webContents.mainFrame||busy)return {ok:false,error:'busy'};
    busy=true;
    try{
      switch(op){
        case 'state':break;
        case 'unlock':await native.unlock(data.password);break;
        case 'autoConnect':native.setAutoConnect(data.enabled);break;
        case 'detectWechat':await native.detect();break;
        case 'connect':await native.connect(data.installationId);break;
        case 'disconnect':await native.disconnect();break;
        case 'start':await native.start(data.port);break;
        case 'stop':await native.stop();break;
        case 'grant':{
          await native.grant(data,text=>clipboard.writeText(text));break;
        }
        case 'revoke':{
          const current=await native.state();const bot=current.bots.find(b=>b.id===data.id);if(!bot)throw Error('unknown_bot');
          const choice=await dialog.showMessageBox(win,{type:'warning',title:'撤销 Bot 授权',message:'撤销「'+bot.label+'」的连接授权？',detail:'这个 Bot 将无法连接微信。恢复使用需要重新授权。',buttons:['取消','撤销授权'],defaultId:0,cancelId:0,noLink:true});
          if(choice.response!==1)break;
          await native.revoke(data.id);break;
        }
        case 'diagnostic':return {ok:true,...await native.state(),diagnostic:await native.diagnostic()};
        case 'import':case 'export':
          await chooseArchive(win,op,dialog,()=>archive(true));
          break;
        default:throw Error('op');
      }
      return {ok:true,...await native.state(data.query||''),...archiveState(data.query||'')};
    }catch(e){return {ok:false,error:/^[A-Z][A-Z_0-9]{1,70}$/.test(e.code||'')?e.code:e.message==='format'?'format':'unavailable'};}
    finally{busy=false;}
  });
  return async()=>{closing=true;const managementDrained=closeManagement();stopSpeech();await stopMonitor();await native.close();await managementDrained;if(instance)await instance.close();};
}
module.exports={install};
