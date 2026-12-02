const {test}=require('node:test'),assert=require('node:assert/strict');
const {startConnectionMonitor}=require('../app/connection-monitor.cjs');
const {NativeRuntime}=require('../app/native-runtime.cjs');
const flush=()=>new Promise(resolve=>setImmediate(resolve));
test('hidden renderer is unnecessary; ticks never overlap and stopping prevents future calls',async()=>{
 let tick,calls=0,release,cleared=0;
 const native={maintainConnection(){calls++;return new Promise(r=>release=r);}};
 const stop=startConnectionMonitor(native,{setTimer:f=>(tick=f,1),clearTimer:()=>cleared++});
 tick();await flush();tick();tick();assert.equal(calls,1);
 release();await flush();tick();await flush();assert.equal(calls,2);
 const ending=stop();tick();release();await ending;tick();await flush();assert.equal(calls,2);assert.equal(cleared,1);
});
test('UI actions suppress new background checks and errors do not become unhandled rejections',async()=>{
 let tick,allowed=false,calls=0;
 const native={async maintainConnection(){calls++;throw Object.assign(Error('private detail'),{code:'NATIVE_BUSY'});}};
 const stop=startConnectionMonitor(native,{canRun:()=>allowed,setTimer:f=>(tick=f,1),clearTimer:()=>{}});
 tick();await flush();assert.equal(calls,0);allowed=true;tick();await flush();assert.equal(native.resumeError,'NATIVE_BUSY');tick();await flush();assert.equal(calls,2);await stop();
});
test('background maintenance uses only health and discovery, honors lock, auto-connect and close',async()=>{
 const calls=[];let locked=false,connected=false;
 const runtime=new NativeRuntime('',{core:{async call(op){calls.push(op);if(op==='app_lock_status')return {locked};if(op==='native_status')return {connected};if(op==='discover_clients')return {installations:[{id:'test',process_ids:[123],compatibility:'native_check_required'}]};throw Error('Unexpected operation '+op);},stop:async()=>{}}});
 let attempts=0;runtime.connect=async()=>{attempts++;};runtime.preferences.resumeWechat=true;
 await runtime.maintainConnection();assert.equal(attempts,1);assert.deepEqual(calls,['app_lock_status','native_status','discover_clients']);
 runtime.nextAttempt=Date.now()+60000;await runtime.maintainConnection();assert.equal(attempts,1);
 runtime.setAutoConnect(false);await runtime.maintainConnection();assert.equal(attempts,1);
 runtime.setAutoConnect(true);locked=true;await runtime.maintainConnection();assert.equal(attempts,1);
 locked=false;connected=true;await runtime.maintainConnection();assert.equal(attempts,1);
 await runtime.close();connected=false;await runtime.maintainConnection();assert.equal(attempts,1);
});
test('disabling auto-connect while detection is running prevents a later attachment',async()=>{
 let release;
 const runtime=new NativeRuntime('',{core:{async call(op){if(op==='app_lock_status')return {locked:false};if(op==='native_status')return {connected:false};if(op==='discover_clients')return new Promise(r=>release=r);},stop:async()=>{}}});
 let attempts=0;runtime.connect=async()=>{attempts++;};runtime.preferences.resumeWechat=true;
 const running=runtime.maintainConnection();await flush();runtime.setAutoConnect(false);
 release({installations:[{id:'test',process_ids:[123],compatibility:'native_check_required'}]});await running;assert.equal(attempts,0);await runtime.close();
});
