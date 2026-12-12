'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const app=path.resolve(__dirname,'../app');
const source=name=>fs.readFileSync(path.join(app,name),'utf8');

test('sidebar groups persist folds, expose management, and keep Mac connection first',()=>{
 const saved=new Map([['weal.sidebar.closed-groups.v1','["messages"]']]);
 const listeners={};
 class Details{constructor(id,open){this.dataset={navGroup:id};this.open=open;this.isConnected=true;}matches(){return true;}}
 const document={addEventListener:(name,fn)=>{listeners[name]=fn;},querySelectorAll:()=>[]};
 const context={window:{backend:{mac:true}},document,HTMLDetailsElement:Details,
  localStorage:{getItem:key=>saved.get(key),setItem:(key,value)=>saved.set(key,value)}};
 vm.runInNewContext(source('sidebar-groups.js'),context);
 let html=context.window.wealSidebar.html(key=>'<a href="#'+key+'">'+key+'</a>',key=>key);
 assert(html.indexOf('#connection')<html.indexOf('#overview'));
 assert.match(html,/data-nav-group="messages" ><summary/);assert.match(html,/#management/);
 context.window.wealSidebar.reveal('management');
 assert.equal(saved.get('weal.sidebar.closed-groups.v1'),'[]');
 listeners.toggle({target:new Details('system',false)});
 assert.equal(saved.get('weal.sidebar.closed-groups.v1'),'["system"]');
 vm.runInNewContext(source('sidebar-groups.js'),context);
 html=context.window.wealSidebar.html(key=>key,key=>key);assert.match(html,/data-nav-group="system" ><summary/);
});

test('management iframe bridges appearance, commands and service events without replacing the view',async()=>{
 const events={},posts=[],calls=[];let serviceEvent,appearance;
 const target={postMessage:(data,origin)=>posts.push({data,origin})};
 const frame={contentWindow:target,isConnected:true};
 const document={documentElement:{dataset:{theme:'light',motion:'false'}},querySelector:()=>frame};
 const window={management:{onEvent:fn=>{serviceEvent=fn;},command:async(name,args)=>{calls.push({name,args});return {ok:true,value:{online:false}};}},
  addEventListener:(name,fn)=>{events[name]=fn;}};
 const context={window,document,location:{protocol:'file:'},MutationObserver:class{constructor(fn){appearance=fn;}observe(){}}};
 vm.runInNewContext(source('management-frame.js'),context);
 await events.message({source:target,origin:'null',data:{channel:'weal-management',kind:'ready'}});
 assert.equal(posts[0].data.theme,'light');assert.equal(posts[0].data.motion,false);
 document.documentElement.dataset.theme='dark';appearance();assert.equal(posts.at(-1).data.theme,'dark');
 await events.message({source:target,origin:'null',data:{channel:'weal-management',kind:'request',id:'1',command:'bootstrap',args:{}}});
 assert.equal(calls[0].name,'bootstrap');assert.equal(posts.at(-1).data.value.online,false);
 assert.equal(posts.at(-1).data.id,'1');
 serviceEvent({name:'werc-lock-changed',value:{locked:true}});assert.equal(posts.at(-1).data.kind,'event');
 assert.equal(frame.contentWindow,target);
});

test('Mac renderer keeps recovery labels and native controls alongside received summaries and management',()=>{
 const context=vm.createContext({window:{backend:{mac:true,version:'0.4.7-public-preview'}},
  macLocalView:()=>'<div>mac-local</div>',macNativeView:()=>'<div>native-setup</div>',macSelectionView:()=>'<div>selection</div>',macBridgeView:()=>'<div>bridge</div>'});
 vm.runInContext(source('locales.js'),context);
 vm.runInContext(source('ui.js').split('function choice(')[0]+';prefs={locale:"zh-CN"};',context);
 const html=vm.runInContext("renderReceived({chat:'owned chat',at:'now',kind:49,body:'reply',author:'owned member',quote:{text:'earlier message'},fileName:'owned.pdf',direction:'outgoing'})",context);
 assert.match(html,/owned member/);assert.match(html,/owned\.pdf/);assert.match(html,/earlier message/);assert.match(html,/本人发件|已发送|发件/);
 const connection=vm.runInContext("view('connection',{online:false,port:5041})",context);
 for(const section of ['mac-local','native-setup','selection','bridge'])assert(connection.includes(section));
 assert.match(vm.runInContext("view('management',{})",context),/src="management\/index\.html"/);
 const outbox=vm.runInContext("view('outbox',{receiveAccount:'owned',outbox:[{id:'owned-receipt',state:'unknown',evidence:'native_queued',canReconcile:true}]})",context);
 assert.match(outbox,/data-reconcile="owned-receipt"/);
 assert(source('ui.js').includes("if(page()==='management'||!prefs||busy||polling"));
 const entry=source('index.html');
 for(const script of ['mac/ui.js','mac/bridge-ui.js','sidebar-groups.js','management-frame.js'])assert(entry.includes(script));
 assert.equal(JSON.parse(source('package.json')).version,'0.4.7-public-preview');
});

test('Mac connection separates API readiness, account status and delivery evidence',()=>{
 const ctx=vm.createContext({window:{backend:{mac:true}},document:{addEventListener(){}},
  macLocalView:()=>'',macNativeView:()=>'',macSelectionView:()=>''});
 vm.runInContext(source('locales.js'),ctx);
 vm.runInContext(source('ui.js').split('function choice(')[0]+';prefs={locale:"zh-CN"};',ctx);
 vm.runInContext(source('mac/bridge-ui.js'),ctx);
 const render=bridge=>ctx.view('connection',{online:true,port:5043,messageBridge:{personalBundled:true,nativeSetup:{},...bridge}});
 const detected=ctx.view('connection',{online:true,localClient:{installed:true},messageBridge:{personalBundled:true,nativeSetup:{}}});
 assert.match(detected,/data-act="macNativeReviewClient"[^>]*>检查已安装的微信/);
 assert.doesNotMatch(detected,/data-act="macNativePrepareClient"/);
 const idle=render({phase:'idle'});
 assert.match(idle,/微信未连接/);
 assert(idle.indexOf('127.0.0.1:5043')<idle.indexOf('选择微信应用'));
 ctx.window.wealMode={get:()=> 'simple'};
 const simple=render({phase:'idle'});
 assert(simple.indexOf('service-banner')<simple.indexOf('微信未连接'));
 assert.match(simple,/data-act="stop"/);
 ctx.window.wealMode.get=()=> 'professional';
 assert.doesNotMatch(idle,/已允许发送|本次接收记录|微信通道已绑定/);
 assert.match(render({phase:'idle',nativeSetup:{source:'app',reviewed:true}}),/2 \/ 3/);
 assert.match(render({phase:'idle',nativeSetup:{source:'app',prepared:'copy'}}),/3 \/ 3/);
 const connected={phase:'connected',personal:true,received:0};
 assert.match(render(connected),/在线状态未知/);
 const online=render({...connected,onlineReported:true});
 assert.match(online,/本次接收记录 · 0/);
 assert.match(online,/未启用发送/);
 assert.match(render({...connected,onlineReported:true,sendEnabled:true,received:2}),/本次接收记录 · 2.*已允许发送/);
 assert.doesNotMatch(render({phase:'waitingLogin',personal:true}),/微信通道已绑定|已允许发送/);
});

test('account transport connects without a WeAL chat list and leaves reply policy to Wendi',()=>{
 const ctx=vm.createContext({strings:{},document:{addEventListener(){}},esc:s=>s,t:k=>k,
  btn:(key,act,disabled)=>'<button data-act="'+act+'" '+(disabled?'disabled':'')+'>'+key+'</button>',busy:false});
 vm.runInContext(source('mac/bridge-ui.js'),ctx);
 const html=ctx.macBridgeView({messageBridge:{phase:'confirm',personal:true,personalBundled:true,accountWide:true,
  nativeSetup:{prepared:'/Applications/WeChat.app',accountWide:true,conversations:[]}}});
 assert.match(html,/wxPolicy/);
 assert.doesNotMatch(html,/data-act="macNativeUseContacts"|data-act="macNativeLoadContacts"|id="nativeChats"/);
 assert.match(html,/<button data-act="macBridgeBind" >wxAccountLink/);
});

test('interface modes persist presentation without authorizing or disconnecting anything',()=>{
 const saved=new Map(),listeners={};let backendCalls=0;
 const window={backend:{mac:true,action(){backendCalls++;}}};
 const context=vm.createContext({window,localStorage:{getItem:k=>saved.get(k),setItem:(k,v)=>saved.set(k,v)},
  document:{addEventListener:(k,v)=>{listeners[k]=v;},querySelectorAll:()=>[]},HTMLDetailsElement:class{}});
 vm.runInContext(source('interface-mode.js'),context);
 assert.equal(window.wealMode.get(),'simple');
 assert.deepEqual([...window.wealMode.pages(['connection','bots','management','diagnostics','appearance'])],['connection','bots','appearance']);
 window.wealMode.set('professional');
 vm.runInContext(source('interface-mode.js'),context);
 assert.equal(window.wealMode.get(),'professional');
 assert.equal(window.wealMode.set('unknown'),false);
 assert.equal(backendCalls,0);
 vm.runInContext(source('sidebar-groups.js'),context);
 const nav=window.wealSidebar.html(k=>'<a href="#'+k+'">'+k+'</a>',k=>k,['connection','bots','appearance']);
 assert.doesNotMatch(nav,/#management|#diagnostics|#outbox/);
});

test('Bot screen exposes a usable preset without typing a name and explains offline prerequisites',()=>{
 const ctx=vm.createContext({window:{backend:{mac:true},wealMode:{get:()=> 'simple'}},
  macBridgeView:()=>'',macLocalView:()=>'',macNativeView:()=>'',macSelectionView:()=>''});
 vm.runInContext(source('locales.js'),ctx);
 vm.runInContext(source('ui.js').split('function choice(')[0]+';prefs={locale:"zh-CN"};',ctx);
 const ready=ctx.view('bots',{online:true,receiveAccount:'owned',canSend:true,canReadChatNames:true,bots:[]});
 assert.match(ready,/<button class="primary" data-act="grantWendi" >生成温迪连接授权/);
 assert.doesNotMatch(ready,/id="botName"|id="botAccess"/);
 const offline=ctx.view('bots',{online:false,bots:[]});
 assert.match(offline,/data-act="grantWendi" disabled/);
 assert.match(offline,/请先在微信连接页完成账号连接/);
 ctx.window.wealMode.get=()=> 'professional';
 const pro=ctx.view('bots',{online:true,receiveAccount:'owned',canSend:true,bots:[]});
 assert.match(pro,/value="温迪"/);assert.match(pro,/value="reply" selected/);
 assert.match(pro,/data-act="grant" >签发并复制连接配置/);
});
