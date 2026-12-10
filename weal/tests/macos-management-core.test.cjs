'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {Backend}=require('../app/backend.cjs');
const {MacManagementCore}=require('../app/mac/management-core.cjs');
const {MacManagementStore}=require('../app/mac/management-store.cjs');
const {MacManagementHistory}=require('../app/mac/management-history.cjs');
async function fixture(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'weal-management-core-'));
  const safeStorage={isEncryptionAvailable:()=>true,encryptString:s=>Buffer.from(s),decryptString:b=>b.toString()};
  const backend=new Backend(dir,0,null,{voiceStorage:safeStorage});
  const store=new MacManagementStore(dir,{backend,safeStorage});let core;
  const history=new MacManagementHistory({backend:()=>backend,accountExists:id=>core.accounts().some(a=>a.id===id)});
  core=new MacManagementCore({dir,safeStorage,backend:()=>backend,store:()=>store,history:()=>history,
    api:async args=>{if(args.enabled){await backend.start();return 'http://127.0.0.1:'+backend.server.address().port;}await backend.stop();return null;},
    disconnect:()=>{},diagnostic:()=>backend.desktopDiagnostic()});
  t.after(async()=>{await core.close();await backend.close();fs.rmSync(dir,{recursive:true,force:true});});
  return {core,backend,dir};
}
test('the real management dispatcher creates offline library slots without a WeChat identity',async t=>{
  const {core,backend}=await fixture(t);
  assert.equal((await core.call('startup_status')).phase,'ready');
  assert.equal((await core.call('bootstrap')).accounts.length,0);
  const row=await core.call('register_account',{label:'Owned offline notes'});
  const state=await core.call('bootstrap');assert.equal(state.current_connection.account_id,row.id);
  assert.equal(state.current_connection.identity_verified,false);
  assert.equal(backend.db.prepare('SELECT COUNT(*) n FROM receive_identities').get().n,0);
  assert.equal(backend.receive.session,null);
  await assert.rejects(core.call('select_current_connection',{accountId:'weal-local-imports',revision:state.current_connection.revision}),{code:'ARCHIVE_READ_ONLY'});
  await assert.rejects(core.call('native_connect',{}),{code:'UNSUPPORTED_PLATFORM'});
});
test('legacy imports remain separate and cannot break media or become the current login',async t=>{
  const {core,backend}=await fixture(t);
  backend.db.prepare('INSERT INTO archive VALUES(?,?,?,?)').run('owned-chat','2026-12-09T00:00:00Z',1,'Owned imported row');
  const state=await core.call('bootstrap');
  assert.equal(state.accounts.length,1);assert.equal(state.accounts[0].id,'weal-local-imports');
  assert.equal(state.current_connection.account_id,null);assert.deepEqual(state.audio_assets,[]);
  assert.ok(state.history_sources.length);
  await assert.rejects(core.call('issue_token',{accountIds:['weal-local-imports']}),{code:'ARCHIVE_READ_ONLY'});
});
test('desktop sends remain available on a bound native session without starting the HTTP API',async t=>{
  const {core,backend}=await fixture(t);
  const capability=async id=>(await core.call('bootstrap')).capabilities.find(row=>row.id===id).availability;
  assert.equal(await capability('messages.send_text'),'needs_setup');
  const binding=backend.receive.bind('owned-account','wxid_owned_self','mac-personal-wechat',
    {text:async()=>{throw Error('This capability test must not send');}},null,async()=>true,null,'owned-login');
  assert.equal(await capability('messages.send_text'),'ready');
  assert.equal(await capability('api.http'),'needs_setup');
  assert.equal(backend.desktopCapabilities().find(row=>row.id==='sendText').availability,'unavailable');
  binding.close();
  assert.equal(await capability('messages.send_text'),'needs_setup');
});
test('locked management leaves the separately authorized local API running',async t=>{
  const {core,backend}=await fixture(t);
  const account=await core.call('register_account',{label:'Owned slot'});
  await core.call('set_api_enabled',{enabled:true});
  const health=await fetch('http://127.0.0.1:'+backend.server.address().port+'/health');assert.equal(health.status,200);
  await core.call('configure_app_lock',{password:'Owned test password',currentPassword:'',hello:false,idleMinutes:0});
  await core.call('lock_desktop');
  await assert.rejects(core.call('bootstrap'),{code:'APP_LOCKED'});
  await assert.rejects(core.call('register_account',{label:'Blocked'}),{code:'APP_LOCKED'});
  assert.equal((await fetch('http://127.0.0.1:'+backend.server.address().port+'/health')).status,200);
  await core.call('unlock_desktop',{password:'Owned test password'});
  assert.equal((await core.call('bootstrap')).current_connection.account_id,account.id);
});
