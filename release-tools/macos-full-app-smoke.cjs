// Run with an unpackaged Electron runtime and a built app's Resources/app.
// Uses the real main process, preload, renderer and backend with an empty profile.
'use strict';
const {app,BrowserWindow}=require('electron');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const assert=require('node:assert/strict');
const source=path.resolve(process.env.WENDI_SMOKE_APP);
const output=path.resolve(process.env.WENDI_SMOKE_REPORT);
const kind=process.env.WENDI_SMOKE_KIND;
assert.ok(['dashboard','weal'].includes(kind));
assert.ok(fs.existsSync(path.join(source,'main.cjs')));
const scratch=fs.mkdtempSync(path.join(os.tmpdir(),'wendi-full-app-'));
app.setPath('appData',scratch);
app.setPath('userData',path.join(scratch,'profile'));
app.setPath('sessionData',path.join(scratch,'session'));
Object.defineProperty(process,'resourcesPath',{value:path.dirname(source)});
app.setAppPath(source);
app.commandLine.appendSwitch('disable-gpu');
const errors=[],pages=[];
let step='startup',win;
process.on('unhandledRejection',e=>errors.push('rejection: '+String(e?.message||e)));
process.on('uncaughtException',e=>finish(e));
app.on('browser-window-created',(_event,window)=>{
  win=window;
  window.once('ready-to-show',()=>window.hide());
  window.webContents.on('console-message',(_event,detail)=>{
    if(detail.level==='error')errors.push(detail.message);
  });
  window.webContents.on('render-process-gone',(_event,detail)=>errors.push('renderer: '+detail.reason));
  window.webContents.on('did-fail-load',(_event,code,description)=>errors.push('load: '+code+' '+description));
});
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(read){
  for(let i=0;i<100;i++){
    const value=await read();if(value)return value;
    await delay(100);
  }
  throw Error('Timed out at '+step);
}
const evaluate=code=>win.webContents.executeJavaScript(code);
let finished=false;
function finish(error,result){
  if(finished)return;finished=true;
  fs.mkdirSync(path.dirname(output),{recursive:true});
  fs.writeFileSync(output,JSON.stringify({kind,step,source,scratch,pages,errors,
    ...(error?{error:error.stack}:{result}),wechat_actions:false},null,2)+'\n');
  app.exit(error?1:0);
}
const timer=setTimeout(()=>finish(Error('Overall timeout')),60000);
async function run(){
  require(path.join(source,'main.cjs'));
  await app.whenReady();
  step='first window';await until(()=>win&&!win.webContents.isLoading());
  step='real preload';await until(()=>evaluate(kind==='weal'?'!!window.backend':'!!window.desktopBridge').catch(()=>false));
  step='first render';await until(()=>evaluate("!!document.querySelector('main')?.innerText.trim()").catch(()=>false));
  if(kind==='weal'){
    step='initial state';await until(()=>evaluate("!!prefs && !busy && !polling").catch(()=>false));
    step='simple mode and public authorization entry';
    assert.equal(await evaluate('window.wealMode.get()'),'simple');
    assert.equal(await evaluate("document.querySelectorAll('.side-nav a[href^=\"#\"]').length"),4);
    await evaluate("location.hash='bots'");
    await until(()=>evaluate("!!document.querySelector('[data-act=grantWendi]')"));
    assert.equal(await evaluate("document.querySelector('[data-act=grantWendi]').disabled"),true);
    step='professional mode';
    await evaluate("document.querySelector('[data-interface-mode=professional]').click()");
    await until(()=>evaluate("window.wealMode.get()==='professional' && document.querySelectorAll('.side-nav a[href^=\"#\"]').length>=9"));
  }
  if(kind==='dashboard'){
    step='first-run setup';
    await until(()=>evaluate("location.hash==='#setup' && !!document.querySelector('a.button[href=\"#playground\"]')"));
    const status=await evaluate("window.desktopBridge.publicSetup.action('status')");
    assert.equal(status.configured,false);
  }
  const routes=await evaluate(kind==='weal'
    ?"Array.from(document.querySelectorAll('.side-nav a[href^=\"#\"]'),a=>a.hash.slice(1))"
    :"Array.from(document.querySelectorAll('#nav a[data-page]'),a=>a.dataset.page)");
  assert.ok(routes.length>=9,'Expected the full navigation');
  for(const route of [...new Set(routes)]){
    step='page '+route;
    await evaluate('location.hash='+JSON.stringify(route));
    await delay(200);
    const page=await until(()=>evaluate(`(()=>{const m=document.querySelector('main');return m?.innerText.trim()?{route:location.hash,title:m.querySelector('h1,h2')?.textContent||'',chars:m.innerText.length}:null})()`));
    assert.equal(page.route,'#'+route);
    assert.ok(page.chars>10||(kind==='weal'&&route==='management'));
    pages.push(page);
    if(kind==='weal'&&route==='management'){
      step='management iframe';
      // A cold first state read may replace the iframe once. Resolve the current
      // frame on each poll instead of waiting forever on a detached predecessor.
      await until(async()=>{
        const current=win.webContents.mainFrame.frames.find(f=>f.url.includes('/management/index.html'));
        return current ? Promise.race([current.executeJavaScript("!!document.querySelector('.weal-tabs') && !document.body.innerText.includes('正在读取 WeAL 服务')").catch(()=>false),delay(200).then(()=>false)]) : false;
      });
      const frame=win.webContents.mainFrame.frames.find(f=>f.url.includes('/management/index.html'));
      assert.ok(frame);
      const account=await evaluate("window.management.command('register_account',{label:'Owned smoke workspace'})");
      assert.equal(account.ok,true);
      const bootstrap=await evaluate("window.management.command('bootstrap')");
      assert.equal(bootstrap.ok,true);assert.equal(bootstrap.value.current_connection.identity_verified,false);
      assert.equal(bootstrap.value.current_connection.account_id,account.value.id);
      const preferences=await evaluate("window.management.command('desktop_preferences')");
      assert.equal(preferences.ok,true);
      step='management form submission';
      await frame.executeJavaScript("Array.from(document.querySelectorAll('button')).find(b=>b.textContent==='刷新').click()");
      await until(()=>frame.executeJavaScript("!!document.querySelector('button[aria-label=\"完整发送队列\"]') || Array.from(document.querySelectorAll('button')).some(b=>b.textContent==='完整发送队列')"));
      await frame.executeJavaScript("Array.from(document.querySelectorAll('button')).find(b=>b.textContent==='完整发送队列').click()");
      await until(()=>frame.executeJavaScript("!!document.querySelector('[aria-label=\"草稿收件标识\"]')"));
      await frame.executeJavaScript(`(()=>{
        for(const [label,value,prototype] of [['草稿收件标识','wxid_owned_form_recipient',HTMLInputElement.prototype],['草稿文字','Owned offline form test',HTMLTextAreaElement.prototype]]){
          const field=document.querySelector('[aria-label="'+label+'"]');
          Object.getOwnPropertyDescriptor(prototype,'value').set.call(field,value);
          field.dispatchEvent(new Event('input',{bubbles:true}));
        }
      })()`);
      step='management state refresh preserves draft';
      await frame.executeJavaScript("window.__ownedFrameMarker='owned-refresh-marker'");
      await evaluate("action('state')");
      assert.equal(await frame.executeJavaScript("window.__ownedFrameMarker"),'owned-refresh-marker');
      assert.equal(await frame.executeJavaScript("document.querySelector('[aria-label=\"草稿文字\"]').value"),'Owned offline form test');
      await until(()=>frame.executeJavaScript("Array.from(document.querySelectorAll('button')).some(b=>b.textContent==='保存并预览'&&!b.disabled)"));
      await frame.executeJavaScript("Array.from(document.querySelectorAll('button')).find(b=>b.textContent==='保存并预览').click()");
      await until(()=>frame.executeJavaScript("document.body.innerText.includes('确认发送内容')"));
      const drafts=await evaluate('window.management.command("list_sends",{accountId:'+JSON.stringify(account.value.id)+'})');
      assert.equal(drafts.ok,true);assert.equal(drafts.value.length,1);
      assert.equal(drafts.value[0].state,'awaiting_approval');assert.equal(drafts.value[0].attempt_id,null);
      page.management={loaded:true,offline_slot:true,preferences:true,form_saved_draft:true,native_send_attempted:false};
    }
  }
  step='appearance persistence';
  await evaluate("window."+(kind==='weal'?'appearance':'desktopBridge.appearance')+".save({theme:'dark',locale:'zh-CN',scenery:'plain',motion:false,decoration:false})");
  const saved=await evaluate("window."+(kind==='weal'?'appearance':'desktopBridge.appearance')+".load()");
  assert.equal(saved.theme,'dark');assert.equal(saved.scenery,'plain');
  if(kind==='weal')assert.equal(saved.motion,false);
  let api=null;
  if(kind==='weal'){
    const net=require('node:net');
    async function reservePort(){
      const probe=net.createServer();
      await new Promise((resolve,reject)=>probe.once('error',reject).listen(0,'127.0.0.1',resolve));
      return {port:probe.address().port,release:()=>new Promise(resolve=>probe.close(resolve))};
    }
    const primary=await reservePort();
    const occupied=await reservePort();
    const {port}=primary;
    step='local API port in use';
    try{
      const result=await evaluate('window.backend.action("start",{port:'+occupied.port+'})');
      assert.deepEqual(result,{ok:false,error:'portBusy'});
    }finally{await Promise.all([primary.release(),occupied.release()]);}
    step='local API start';
    const started=await evaluate('window.backend.action("start",{port:'+port+'})');
    assert.equal(started.ok,true);
    const origin='http://127.0.0.1:'+port;
    const health=await fetch(origin+'/health');
    assert.equal(health.status,200);assert.equal((await health.json()).service,'WeAL');
    assert.equal((await fetch(origin+'/api/v1/status')).status,401);
    const readPreferences=()=>JSON.parse(fs.readFileSync(path.join(app.getPath('userData'),'workspace','mac-api.json'),'utf8'));
    assert.deepEqual(readPreferences(),{version:1,port,resume:true});
    step='management cannot persist a different live port';
    const reconfigure=await evaluate('window.management.command("set_api_enabled",{enabled:true,port:'+occupied.port+'})');
    assert.equal(reconfigure.ok,false);
    assert.equal(reconfigure.error.code,'API_ALREADY_RUNNING');
    assert.deepEqual(readPreferences(),{version:1,port,resume:true});
    step='local API stop';
    const stopped=await evaluate('window.management.command("set_api_enabled",{enabled:false,port:'+occupied.port+'})');
    assert.equal(stopped.ok,true);
    assert.deepEqual(readPreferences(),{version:1,port,resume:false});
    await assert.rejects(fetch(origin+'/health'));
    step='concurrent API start from both views';
    const [connectionResult,managementResult]=await evaluate(`Promise.all([
      window.backend.action('start',{port:${port}}),
      window.management.command('set_api_enabled',{enabled:true,port:${occupied.port}})
    ])`);
    assert.notEqual(connectionResult.ok,managementResult.ok);
    const winner=connectionResult.ok?port:occupied.port;
    if(connectionResult.ok)assert.equal(managementResult.error.code,'API_ALREADY_RUNNING');
    else assert.equal(connectionResult.error,'apiAlreadyRunning');
    assert.deepEqual(readPreferences(),{version:1,port:winner,resume:true});
    assert.equal((await fetch('http://127.0.0.1:'+winner+'/health')).status,200);
    assert.equal((await evaluate('window.backend.action("stop")')).ok,true);
    assert.deepEqual(readPreferences(),{version:1,port:winner,resume:false});
    api={port_conflict:true,started:true,health:true,requires_auth:true,live_port_preserved:true,
      concurrent_start_serialized:true,stopped:true};
  }
  await delay(300);assert.deepEqual(errors,[]);
  step='complete';clearTimeout(timer);
  finish(null,{real_main:true,real_preload:true,real_renderer:true,real_backend:kind==='weal',appearance:saved,api});
}
run().catch(error=>finish(error));
