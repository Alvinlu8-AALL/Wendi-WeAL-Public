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
