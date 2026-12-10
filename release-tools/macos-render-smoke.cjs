// Run with desktop Electron against an isolated, freshly unpacked pair of app payloads.
'use strict';
const {app,BrowserWindow,ipcMain}=require('electron');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
const fixture=process.env.WENDI_SMOKE_FIXTURE;
if(!fixture||!fs.existsSync(path.join(fixture,'dashboard','main.cjs')))throw Error('Unpacked public payload required');
const scratch=fs.mkdtempSync(path.join(os.tmpdir(),'wendi-mac-ui-'));
app.setPath('appData',scratch);
app.setPath('sessionData',scratch);
app.setPath('userData',scratch);
process.env.WENDI_PUBLIC_TEST_DATA=path.join(scratch,'wendi');
const output=process.env.WENDI_SMOKE_REPORT;
let step='initialization',lastError='';
process.on('unhandledRejection',e=>{lastError=String(e.message||e).slice(0,180);});
async function until(get){
  for(let i=0;i<120;i++){const value=await get();if(value)return value;await new Promise(r=>setTimeout(r,120));}
  throw Error('Timed out waiting for app renderer');
}
async function run(){
  app.commandLine.appendSwitch('disable-gpu');
  const errors=[];
  const capture=win=>{win.webContents.on('console-message',(_e,detail)=>{if(detail.level==='error')errors.push(String(detail.message).slice(0,180));});win.webContents.on('did-fail-load',(_e,c,desc)=>{lastError=c+' '+desc;});};
  app.on('browser-window-created',(_e,w)=>capture(w));
  // The real main process, seed, storage and sand-boxed preload run from the distribution.
  require(path.join(fixture,'dashboard/main.cjs'));
  step='app readiness';await app.whenReady();step='dashboard window';
  const dashboard=await until(()=>BrowserWindow.getAllWindows()[0]);dashboard.hide();step='dashboard first-run form';
  await until(()=>dashboard.webContents.executeJavaScript("location.hash==='#setup' && !!document.querySelector('a.button[href=\"#playground\"]')").catch(()=>false));
  step='dashboard IPC';const setup=await dashboard.webContents.executeJavaScript("window.desktopBridge.publicSetup.action('status')");
  assert.equal(setup.configured,false);
  // Inject only the macOS flag and an offline service; all rendering comes from the packaged WeAL.
  const helper=path.join(scratch,'mock-preload.cjs');
  const src=fs.readFileSync(path.join(fixture,'weal/preload.cjs'),'utf8');
  fs.writeFileSync(helper,src.replace("mac:process.platform==='darwin'","mac:true"));
  ipcMain.handle('backend:action',()=>({ok:true,phase:'idle',port:5042,events:[],bots:[],rows:[],total:0}));
  ipcMain.removeHandler('appearance:load');
  ipcMain.handle('appearance:load',()=>({theme:'light',locale:'zh-CN',scenery:'city',motion:false,decoration:true}));
  const weal=new BrowserWindow({show:false,webPreferences:{preload:helper,contextIsolation:true,sandbox:true,nodeIntegration:false}});
  step='WeAL HTML';await weal.loadFile(path.join(fixture,'weal/index.html'));
  step='WeAL local view';await until(()=>weal.webContents.executeJavaScript("!!document.querySelector('[data-act=macInspect]')"));
  assert.match(await weal.webContents.executeJavaScript("document.querySelector('article').innerText"),/后台收发/);
  step='WeAL appearance';await weal.webContents.executeJavaScript("location.hash='appearance'");
  await until(()=>weal.webContents.executeJavaScript("!!document.querySelector('[data-setting]')"));
  assert.deepEqual(errors,[]);
  return {dashboard:'first-run form and main-process IPC',weal:'Mac local inspection and appearance pages rendered',host:process.platform};
}
const timer=setTimeout(()=>{if(output)fs.writeFileSync(output,JSON.stringify({error:'timeout',step,lastError}));app.exit(1);},90000);
run().then(report=>{clearTimeout(timer);fs.writeFileSync(output,JSON.stringify(report));app.exit(0);},e=>{clearTimeout(timer);fs.writeFileSync(output,JSON.stringify({error:e.message,step,lastError}));app.exit(1);});
