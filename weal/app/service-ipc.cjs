'use strict';
const {ipcMain,clipboard,dialog,Notification}=require('electron');
const fs=require('node:fs');
const {Backend}=require('./backend.cjs');
const {NativeRuntime}=require('./native-runtime.cjs');
function install(dir,windowFor,options={}){
  let instance,busy=false,speechJob=null,closing=false,archiveError=null,nextArchiveRetry=0;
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
  ipcMain.handle('speech:choose',async(event)=>{
    const win=windowFor();
    if(closing||!win||event.sender!==win.webContents||event.senderFrame!==win.webContents.mainFrame||speechJob)return {ok:false,error:'liveError'};
    speechJob=new AbortController();
    try{
      const r=await dialog.showOpenDialog(win,{properties:['openFile'],filters:[{name:'PCM WAV',extensions:['wav']}]});
      if(r.canceled)return {ok:true,canceled:true};
      const text=await require('./asr.cjs').transcribe(r.filePaths[0],speechJob.signal);
      return {ok:true,text};
    }catch(e){return {ok:false,error:['wavFormat','asrMissing'].includes(e.message)?e.message:'liveError'};}
    finally{speechJob=null;}
  });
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
        case 'import':{
          const r=await dialog.showOpenDialog(win,{properties:['openFile'],filters:[{name:'WeAL JSON',extensions:['json']}]});
          if(!r.canceled){const file=r.filePaths[0];if((await fs.promises.stat(file)).size>16*1024*1024)throw Error('format');archive(true).importArchive(JSON.parse(await fs.promises.readFile(file,'utf8')));}
          break;
        }
        case 'export':{
          const r=await dialog.showSaveDialog(win,{defaultPath:'WeAL-messages.json',filters:[{name:'JSON',extensions:['json']}]});
          if(!r.canceled){const rows=archive(true).db.prepare('SELECT chat,at,kind,body FROM archive ORDER BY at').all();await fs.promises.writeFile(r.filePath,JSON.stringify({format:'alwe-messages-v1',rows},null,2),'utf8');}
          break;
        }
        default:throw Error('op');
      }
      return {ok:true,...await native.state(data.query||''),...archiveState(data.query||'')};
    }catch(e){return {ok:false,error:/^[A-Z][A-Z_0-9]{1,70}$/.test(e.code||'')?e.code:e.message==='format'?'format':'unavailable'};}
    finally{busy=false;}
  });
  return async()=>{closing=true;closeManagement();speechJob?.abort();await stopMonitor();await native.close();if(instance)await instance.close();};
}
module.exports={install};
