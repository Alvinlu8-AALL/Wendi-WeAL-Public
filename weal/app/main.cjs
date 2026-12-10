const {app,BrowserWindow,ipcMain,Menu,Tray,nativeImage,dialog}=require('electron');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const fs=require('node:fs');
const {createAppearanceStore}=require('./appearance-store.cjs');
// Keep the existing local profile across the product rename. Respect isolated test profiles.
if (!app.commandLine.hasSwitch('user-data-dir')) {
 const profile=path.join(app.getPath('appData'),'WeALPublic');
 fs.mkdirSync(profile,{recursive:true});
 app.setPath('userData',fs.realpathSync(profile));
}
app.setName('WeAL 公开版');if(process.platform==='win32')app.setAppUserModelId('local.weal.public');
const settings=createAppearanceStore(app.getPath('userData'));
let win,tray,quitting=false,stopped=false,stopLive,stopPromise;
let startup,startupAbort,migrationWindow;
let closeBehavior='tray',closePrompt=false;
function chromeColors(theme){return theme==='dark'?{color:'#132c37',symbolColor:'#e7f1ee',background:'#152b36'}:{color:'#e7f6f8',symbolColor:'#244c59',background:'#e8f5f5'};}
function syncChrome(theme){if(!win||win.isDestroyed())return;const colors=chromeColors(theme);if(process.platform==='win32')win.setTitleBarOverlay({color:colors.color,symbolColor:colors.symbolColor,height:68});win.setBackgroundColor(colors.background);}
function show(){
 if(!stopLive){migrationWindow?.focus();return;}
 if(!win||win.isDestroyed())open();if(win.isMinimized())win.restore();win.show();win.focus();
}
function open(){
 const colors=chromeColors(settings.load().theme);
 win=new BrowserWindow({title:'WeAL 公开版',...(process.platform==='win32'?{titleBarStyle:'hidden',titleBarOverlay:{color:colors.color,symbolColor:colors.symbolColor,height:68}}:{}),width:1210,height:836,minWidth:800,minHeight:590,backgroundColor:colors.background,icon:path.join(__dirname,process.platform==='darwin'?'assets/alwe-icon.png':'assets/alwe.ico'),webPreferences:{additionalArguments:['--weal-public-version='+app.getVersion()],preload:path.join(__dirname,'preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true}});
 win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
 win.webContents.on('will-navigate',event=>event.preventDefault());
 const managementUrl=pathToFileURL(path.join(__dirname,'management/index.html')).href;
 win.webContents.on('will-frame-navigate',event=>{if(event.url!==managementUrl)event.preventDefault();});
 win.loadFile(path.join(__dirname,'index.html'));
 win.on('close',event=>{if(!quitting){
  event.preventDefault();
  if(closeBehavior==='exit'){app.quit();return;}
  if(closeBehavior==='ask'){
   if(closePrompt)return;closePrompt=true;
   void dialog.showMessageBox(win,{type:'question',title:'WeAL',message:'关闭 WeAL 窗口',buttons:['留在托盘继续运行','退出并停止服务','取消'],defaultId:0,cancelId:2,noLink:true}).then(r=>{if(r.response===0)win.hide();if(r.response===1)app.quit();}).finally(()=>{closePrompt=false;});
   return;
  }
  win.hide();
 }});
}
function migrationProgress(controller){
 let update,lastPaint=0,phase,finishing=false;
 const labels={inventory:'正在统计待迁移资料',copying:'正在复制资料',verifying:'正在校验副本'};
 const contents='<!doctype html><html lang="zh"><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'"><style>:root{color-scheme:light dark}body{font:14px -apple-system,BlinkMacSystemFont,sans-serif;margin:26px}h1{font-size:19px}progress{width:100%}</style><title>WeAL 资料迁移</title><h1>WeAL 资料迁移</h1><p id="phase" aria-live="polite">正在统计待迁移资料</p><progress id="progress" aria-label="资料迁移进度"></progress><p>关闭此窗口或按 Esc 可以取消迁移。</p></html>';
 function paint(){
  if(!update||!migrationWindow||migrationWindow.isDestroyed()||migrationWindow.webContents.isLoading())return;
  const label=controller.signal.aborted?'正在取消迁移':labels[update.phase];
  const counts=update.total_files===null?'':` · ${update.files} / ${update.total_files} 项`;
  const fraction=update.total_bytes ? Math.min(1,update.bytes/update.total_bytes) : (update.total_files===0?1:null);
  migrationWindow.setProgressBar(fraction??2);
  void migrationWindow.webContents.executeJavaScript(
   `document.getElementById('phase').textContent=${JSON.stringify(label+counts)}; `+
   (fraction===null?"document.getElementById('progress').removeAttribute('value')":
    `document.getElementById('progress').value=${fraction}`)).catch(()=>{});
 }
 function cancel(){controller.abort();paint();}
 return {
  update(value){
   update=value;
   if(!migrationWindow){
    migrationWindow=new BrowserWindow({width:440,height:230,resizable:false,maximizable:false,show:false,title:'WeAL 资料迁移',
     webPreferences:{contextIsolation:true,nodeIntegration:false,sandbox:true}});
    migrationWindow.webContents.setWindowOpenHandler(()=>({action:'deny'}));
    migrationWindow.webContents.on('will-navigate',event=>event.preventDefault());
    migrationWindow.on('close',event=>{if(!finishing){event.preventDefault();cancel();}});
    migrationWindow.webContents.on('before-input-event',(event,input)=>{if(input.key==='Escape'){event.preventDefault();cancel();}});
    migrationWindow.once('ready-to-show',()=>{migrationWindow.show();paint();});
    void migrationWindow.loadURL('data:text/html;charset=utf-8,'+encodeURIComponent(contents)).catch(()=>{});
   }
   if(phase!==value.phase||Date.now()-lastPaint>=100){phase=value.phase;lastPaint=Date.now();paint();}
  },
  close(){finishing=true;migrationWindow?.close();migrationWindow=null;}
 };
}
if(!app.requestSingleInstanceLock())app.quit();
else{
 app.on('second-instance',show);
 app.on('activate',()=>{if(app.isReady()&&win)show();});
 startup=app.whenReady().then(async()=>{
  if(process.platform==='darwin')app.dock?.setIcon(path.join(__dirname,'assets/alwe-icon.png'));
  Menu.setApplicationMenu(process.platform==='darwin'?Menu.buildFromTemplate([{role:'appMenu'},{role:'editMenu'},{role:'windowMenu'}]):null);
  for(const key of ['load','save'])ipcMain.handle('appearance:'+key,(event,value)=>{
   if(event.sender!==win?.webContents||event.senderFrame!==win.webContents.mainFrame)throw Error('Invalid view');
   const current=key==='load'?settings.load():settings.save(value);
   if(key==='save')syncChrome(current.theme);
   return current;
  });
  const workspace=path.join(app.getPath('userData'),'workspace');
  const options={onPreferences:p=>{if(['tray','ask','exit'].includes(p.close_behavior))closeBehavior=p.close_behavior;}};
  if(process.platform==='darwin'){
   startupAbort=new AbortController();
   const progress=migrationProgress(startupAbort);
   try{
    const {directory,control}=await require('./mac/management-storage.cjs').prepareWorkspace(workspace,{
     signal:startupAbort.signal,progress:progress.update,chooseDirectory:async()=>{
      const selected=await dialog.showOpenDialog(win,{title:'选择 WeAL 资料保存位置',properties:['openDirectory','createDirectory']});
      return selected.canceled?null:selected.filePaths[0];
     }});
    if(quitting)return;
    stopLive=require('./mac/service.cjs').install(directory,()=>win,{...options,storageControl:control});
   }finally{progress.close();startupAbort=null;}
  }else{
   stopLive=require('./service-ipc.cjs').install(workspace,()=>win,options);
  }
  tray=new Tray(process.platform==='darwin'?nativeImage.createFromPath(path.join(__dirname,'assets/alwe-icon.png')).resize({height:18}):path.join(__dirname,'assets/alwe.ico'));
  tray.setToolTip('WeAL 公开版');
  tray.setContextMenu(Menu.buildFromTemplate([{label:'WeAL · Open',click:show},{type:'separator'},{label:'Exit WeAL',click:()=>app.quit()}]));
  tray.on('click',show);
  open();
 }).catch(error=>{
  if(quitting)return;
  dialog.showErrorBox('WeAL 无法启动',String(error?.message??'无法打开本机资料目录'));
  app.quit();
 });
 app.on('before-quit',event=>{
  quitting=true;if(stopped)return;
  event.preventDefault();
  startupAbort?.abort();
  stopPromise??=Promise.resolve(startup).then(()=>stopLive?.()).catch(()=>{}).finally(()=>{stopped=true;tray?.destroy();app.quit();});
 });
}
