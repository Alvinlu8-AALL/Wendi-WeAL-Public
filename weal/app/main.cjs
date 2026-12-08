const {app,BrowserWindow,ipcMain,Menu,Tray}=require('electron');
const path=require('node:path');
const fs=require('node:fs');
const {createAppearanceStore}=require('./appearance-store.cjs');
// Keep the existing local profile across the product rename. Respect isolated test profiles.
if (!app.commandLine.hasSwitch('user-data-dir')) {
 const profile=path.join(app.getPath('appData'),'WeALPublic');
 fs.mkdirSync(profile,{recursive:true});
 app.setPath('userData',profile);
}
app.setName('WeAL 公开版');app.setAppUserModelId('local.weal.public');
const settings=createAppearanceStore(app.getPath('userData'));
let win,tray,quitting=false,stopped=false,stopLive,stopPromise;
function chromeColors(theme){return theme==='dark'?{color:'#132c37',symbolColor:'#e7f1ee',background:'#152b36'}:{color:'#e7f6f8',symbolColor:'#244c59',background:'#e8f5f5'};}
function syncChrome(theme){if(!win||win.isDestroyed())return;const colors=chromeColors(theme);win.setTitleBarOverlay({color:colors.color,symbolColor:colors.symbolColor,height:68});win.setBackgroundColor(colors.background);}
function show(){if(!win||win.isDestroyed())open();if(win.isMinimized())win.restore();win.show();win.focus();}
function open(){
 const colors=chromeColors(settings.load().theme);
 win=new BrowserWindow({title:'WeAL 公开版',titleBarStyle:'hidden',titleBarOverlay:{color:colors.color,symbolColor:colors.symbolColor,height:68},width:1210,height:836,minWidth:800,minHeight:590,backgroundColor:colors.background,icon:path.join(__dirname,'assets/alwe.ico'),webPreferences:{preload:path.join(__dirname,'preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true}});
 win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
 win.webContents.on('will-navigate',event=>event.preventDefault());
 win.loadFile(path.join(__dirname,'index.html'));
 win.on('close',event=>{if(!quitting){event.preventDefault();win.hide();}});
}
if(!app.requestSingleInstanceLock())app.quit();
else{
 app.on('second-instance',show);
 app.whenReady().then(()=>{
  Menu.setApplicationMenu(null);
  for(const key of ['load','save'])ipcMain.handle('appearance:'+key,(event,value)=>{
   if(event.sender!==win?.webContents||event.senderFrame!==win.webContents.mainFrame)throw Error('Invalid view');
   const current=key==='load'?settings.load():settings.save(value);
   if(key==='save')syncChrome(current.theme);
   return current;
  });
  stopLive=require('./service-ipc.cjs').install(path.join(app.getPath('userData'),'workspace'),()=>win);
  tray=new Tray(path.join(__dirname,'assets/alwe.ico'));
  tray.setToolTip('WeAL 公开版');
  tray.setContextMenu(Menu.buildFromTemplate([{label:'WeAL · Open',click:show},{type:'separator'},{label:'Exit WeAL',click:()=>app.quit()}]));
  tray.on('click',show);
  open();
 });
 app.on('before-quit',event=>{
  quitting=true;if(stopped)return;
  event.preventDefault();
  stopPromise??=Promise.resolve(stopLive?.()).catch(()=>{}).finally(()=>{stopped=true;tray?.destroy();app.quit();});
 });
}
