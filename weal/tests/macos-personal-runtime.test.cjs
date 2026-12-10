'use strict';

const assert = require('node:assert/strict');
const {EventEmitter, once} = require('node:events');
const test = require('node:test');
const {PersonalRuntime} = require('../app/mac/personal-runtime.cjs');

const approved = {version:1, bundle:'/example/approved.app', main_sha256:'0'.repeat(64), conversations:['example_chat']};
const instance = {pid:123, started_us:456};

function runtimeFixture() {
  const drivers = [];
  class FakeDriver extends EventEmitter {
    constructor(timeout, configuration) {
      super();
      this.configuration = configuration;
      this.child = Object.assign(new EventEmitter(), {pid:100 + drivers.length, exitCode:null, signalCode:null});
      this.pending = new Map();
      drivers.push(this);
    }
    reportReady(desktopInstance, recoveryDirectory = null) {
      this.desktopInstance = desktopInstance;
      this.recoveryDirectory = recoveryDirectory;
      this.ready = true;
      this.emit('open');
    }
    finish() {
      if (this.closed) return;
      this.closed = true;
      this.emit('close');
    }
    exit() {
      this.child.exitCode = 0;
      this.child.emit('exit');
    }
  }
  return {drivers, approve:(recoverInstance,recoveryDirectory = null) =>
    new PersonalRuntime(approved, {Driver:FakeDriver,recoverInstance,recoveryDirectory})};
}

test('pre-ready host failure gates a new launch on a fresh approval and prior host exit', async () => {
  const {drivers, approve} = runtimeFixture();
  const runtime = approve();
  const first = runtime.open(5000);
  const failed = once(first, 'unavailable');
  await Promise.resolve();
  drivers[0].finish();
  assert.deepEqual(await failed, ['bridgeNativeTryAgain']);
  assert.equal(runtime.needsNewApproval, true);
  assert.deepEqual(await once(runtime.open(5000), 'unavailable'), ['bridgeNativeTryAgain']);
  assert.equal(drivers.length, 1);

  let exited = false;
  const closed = runtime.closeForReplacement().then(() => { exited = true; });
  await Promise.resolve();
  assert.equal(exited, false);
  drivers[0].exit();
  await closed;

  const replacement = approve();
  const lease = replacement.open(5000);
  const ready = once(lease, 'open');
  await Promise.resolve();
  assert.deepEqual(drivers[1].configuration, approved);
  drivers[1].reportReady(instance);
  await ready;
  assert.equal(replacement.verifyDesktop(instance), true);
  replacement.close();
});

test('a ready-frame followed by host loss only recovers the pinned desktop after host exit', async () => {
  const {drivers, approve} = runtimeFixture();
  const runtime = approve();
  const first = runtime.open(5000);
  const lost = once(first, 'close');
  await Promise.resolve();
  drivers[0].reportReady(instance);
  drivers[0].finish();
  await lost;
  assert.equal(runtime.needsNewApproval, false);

  const attempt = runtime.open(5000);
  const mismatch = once(attempt, 'unavailable');
  await Promise.resolve();
  assert.equal(drivers.length, 1);
  drivers[0].exit();
  await Promise.resolve();
  assert.deepEqual(drivers[1].configuration, {...approved, recover_instance:instance});
  drivers[1].reportReady({...instance, started_us:instance.started_us + 1});
  assert.deepEqual(await mismatch, ['bridgeDesktopChanged']);
  assert.equal(runtime.verifyDesktop(instance), false);
  assert.equal(runtime.needsNewApproval, true);
  runtime.close();
});

test('an authenticated first connection carries its AppGroup directory into same-process host recovery',async()=>{
  const {drivers,approve}=runtimeFixture(),runtime=approve();
  const directory='/private/tmp/owned/5A4RE8SF68.com.tencent.xinWeChat';
  const first=runtime.open(5000),opened=once(first,'open');
  await Promise.resolve();drivers[0].reportReady(instance,directory);await opened;
  assert.equal(runtime.recoveryDirectory,directory);
  const lost=once(first,'close');drivers[0].finish();drivers[0].exit();await lost;
  const recovered=runtime.open(5000),ready=once(recovered,'open');
  await new Promise(setImmediate);
  assert.deepEqual(drivers[1].configuration,{...approved,recover_instance:instance,recovery_directory:directory});
  drivers[1].reportReady(instance,directory);await ready;
  assert.equal(runtime.verifyDesktop(instance),true);
  assert.equal(runtime.matchesRecovery({desktop_instance:instance,conversations:approved.conversations,
    recovery_directory:directory}),true);
  assert.equal(runtime.matchesRecovery({desktop_instance:instance,conversations:approved.conversations,
    recovery_directory:'/private/tmp/other/5A4RE8SF68.com.tencent.xinWeChat'}),false);
  runtime.close();
});

test('personal directory returns its verified source and requires the same completeness across pages', async t => {
  const {drivers, approve} = runtimeFixture();
  const runtime = approve();
  t.after(() => runtime.close());
  const lease = runtime.open(5000), ready = once(lease,'open');
  await Promise.resolve();
  const driver = drivers[0];
  driver.reportReady(instance);
  await ready;
  const scope = {self_id:'wxid_fixture_owner',login_session_id:'fixture-login',desktop_instance:instance};
  const cursor = '5d42eb86-d8d2-4e32-a16a-42289de815ae';
  const first = {id:'wxid_fixture_peer',kind:'private',nickname:'同名'};
  const second = {id:'fixture_room@chatroom',kind:'group',remark:'同名'};
  const withRelation = {...first, relation:{local_type:1,contact_flag:0,delete_flag:0,has_alias:false}};
  for (const [source,complete] of [['native_local_database',true],['loaded_cache',false]]) {
    const calls = [];
    driver.request = async (op,args) => {
      assert.equal(op,'get_contacts');
      calls.push(args);
      return {scope,source,complete,entries:args.cursor?[second]:[withRelation],next:args.cursor?null:cursor};
    };
    assert.deepEqual(await runtime.contacts(scope),{source,complete,entries:[complete?withRelation:first,second]});
    assert.deepEqual(calls,[scope,{...scope,cursor}]);
  }
  for (const changed of [{source:'loaded_cache',complete:false},{complete:false},{scope:{...scope,login_session_id:'other'}}]) {
    let calls = 0;
    driver.request = async (op,args) => {
      calls++;
      const page = {scope,source:'native_local_database',complete:true,
        entries:args.cursor?[second]:[first],next:args.cursor?null:cursor};
      return args.cursor ? {...page,...changed} : page;
    };
    await assert.rejects(runtime.contacts(scope), /bridgeProtocol/);
    assert.equal(calls,2);
  }
  let calls = 0;
  driver.request = async () => { calls++; throw Error('bridgeTimeout'); };
  await assert.rejects(runtime.contacts(scope), /bridgeTimeout/);
  assert.equal(calls,1);
});

test('personal local contact grants expose classification without selecting additional chats', async t => {
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
  const {Backend} = require('../app/backend.cjs');
  const {OneBotChannel} = require('../app/mac/onebot-channel.cjs');
  const {drivers, approve} = runtimeFixture();
  const runtime = approve();
  const directory = fs.mkdtempSync(path.join(os.tmpdir(),'weal-native-directory-'));
  const backend = new Backend(directory,0);
  const channel = new OneBotChannel(backend.receive,{personal:true,personalRuntime:runtime});
  t.after(async () => { channel.stop(); runtime.close(); await backend.close(); fs.rmSync(directory,{recursive:true,force:true}); });
  const self = 'wxid_fixture_owner', selected = approved.conversations[0], other = 'other_private';
  const group = 'fixture_room@chatroom', removed = 'removed_room@chatroom', history = 'prior_private';
  const scope = {self_id:self,login_session_id:'9f1ff15b-567c-44f8-a66a-8bb533c79af1',desktop_instance:instance};
  const rows = [
    {id:selected,kind:'private',nickname:'好友',alias:'never-published',relation:{local_type:1,contact_flag:0}},
    {id:other,kind:'private',nickname:'未知关系'},
    {id:history,kind:'private',nickname:'以前的联系人',relation:{local_type:3,contact_flag:2,has_alias:true}},
    {id:group,kind:'group',remark:' 群备注 ',nickname:'群名称'},
    {id:removed,kind:'other',nickname:'已删除群',relation:{delete_flag:1}},
    {id:'gh_fixture',kind:'other',nickname:'订阅号',relation:{business_type:0}},
    {id:'blocked_fixture',kind:'other',relation:{local_type:1,contact_flag:8}},
  ];
  const connecting = channel.connect();
  await Promise.resolve();
  const driver = drivers[0];
  driver.request = async (op,args) => {
    if(op==='get_status')return {online:true,good:true};
    if(op==='get_login_info')return {user_id:self,weal:{version:1,login_session_id:scope.login_session_id,desktop_instance:instance}};
    if(op==='get_contacts')return {scope,source:'native_local_database',complete:true,entries:rows,next:null};
    if(op==='subscribe')return scope;
    throw Error('Unexpected fixture request: '+op);
  };
  driver.reportReady(instance);
  await connecting;
  const read = await runtime.contacts(scope);
  channel.setContactDirectory([selected],read.entries);
  // The actual confirmation and identity refresh keep the approved contacts.
  await channel.confirm(self,false);
  await backend.start();

  const ordinary = backend.grant('Messages only',{receive:true});
  const named = backend.grant('Local contact directory',{receive:true,directory:true});
  assert.deepEqual(named.scope.slice(-3),['directory:read','friends:read','group-names:read']);
  const get = async (grant, endpoint, account=grant.account_id) => {
    const response = await fetch(grant.api_url+'/contacts/'+endpoint+'?account_id='+account,{headers:grant.headers});
    return {status:response.status,...await response.json()};
  };
  for (const endpoint of ['directory','friends','group-names']) {
    assert.equal((await get(ordinary,endpoint)).status,403);
    assert.equal((await get(named,endpoint,'different_account')).status,403);
  }
  assert.deepEqual(await get(named,'friends'),{status:200,account_id:named.account_id,data_mode:'local_friend_directory',
    data:[{username:selected,nickname:'好友',remark:null}]});
  assert.deepEqual(await get(named,'group-names'),{status:200,account_id:named.account_id,data:{[group]:'群备注'}});
  const categorized = await get(named,'directory');
  assert.equal(categorized.status,200);
  assert.equal(categorized.data_mode,'local_categorized_directory');
  assert.deepEqual(Object.fromEntries(categorized.data.map(row=>[row.username,row.category])),{
    [selected]:'friend', [other]:'other', [history]:'former', [group]:'group', [removed]:'deleted',
    gh_fixture:'subscription', blocked_fixture:'blocked'
  });
  assert(categorized.data.every(row=>Object.keys(row).sort().join(',')==='category,nickname,remark,username'));
  assert.deepEqual(runtime.configuration.conversations,[selected]);

  const id = backend.state().bots.find(bot=>bot.label==='Local contact directory').id;
  backend.db.prepare('UPDATE receive_permissions SET directory=1 WHERE grant_id=?').run(id);
  assert.deepEqual((await get(named,'directory')).data,[{username:selected,nickname:'好友',remark:''}]);
  assert.equal((await get(named,'friends')).status,403);
  assert.equal((await get(named,'group-names')).status,403);

  const statusOnly = backend.grant('Account list only');
  const accounts = async grant => (await fetch(grant.api_url+'/accounts',{headers:grant.headers})).json();
  const identity = async (grant,account) => {
    const response = await fetch(grant.api_url+'/connections/native-identity?account_id='+account,{headers:grant.headers});
    return {status:response.status,...await response.json()};
  };
  const listed = (await accounts(statusOnly)).data;
  assert.equal(listed.length,1);
  assert.deepEqual(Object.keys(listed[0]).sort(),['created_at','id','label','state']);
  assert.equal(listed[0].id,ordinary.account_id);
  assert.equal(listed[0].state,'ready');
  assert(Number.isFinite(Date.parse(listed[0].created_at)));
  assert.equal((await identity(statusOnly,ordinary.account_id)).status,403);
  assert.equal((await identity(ordinary,'ungranted')).status,403);
  assert.deepEqual(await identity(ordinary,ordinary.account_id),
    {status:200,data:{version:1,account_id:ordinary.account_id,self}});
  const {WercTransport}=require('../../dashboard/app/wechat-native/werc-transport.cjs');
  const {createWercClient}=require('../../dashboard/app/wechat-native/werc-client.cjs');
  const {parseConnection}=require('../../dashboard/app/public-setup.cjs');
  const resolver=Object.create(WercTransport.prototype);
  Object.assign(resolver,{api:createWercClient(parseConnection(JSON.stringify(ordinary))),accountId:ordinary.account_id});
  assert.equal(await resolver.sessionSelf({}),self);
  channel.suspend();
  assert.equal((await accounts(statusOnly)).data[0].state,'registered');
  assert.equal((await identity(ordinary,ordinary.account_id)).status,503);
});

test('reopening recovers only the sealed and explicitly confirmed running instance', async t => {
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
  const {Backend} = require('../app/backend.cjs');
  const {OneBotChannel} = require('../app/mac/onebot-channel.cjs');
  const {BridgeConfig} = require('../app/mac/onebot-config.cjs');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(),'weal-native-resume-'));
  const backend = new Backend(directory,0);
  t.after(async()=>{await backend.close();fs.rmSync(directory,{recursive:true,force:true});});
  const self = 'wxid_fixture_owner', login = '9f1ff15b-567c-44f8-a66a-8bb533c79af1';
  const recoveryDirectory = '/private/tmp/owned/5A4RE8SF68.com.tencent.xinWeChat';
  const scope = {self_id:self,login_session_id:login,desktop_instance:instance,conversations:approved.conversations,
    recovery_directory:recoveryDirectory,
    permissions:{text:true,quote:false,kinds:['emoticon'],quote_media_kinds:[],recover_history:true,native_history:true,
      sync_sent_text:false,sync_sent_messages:true},selected_account:null};
  const copy = 'a'.repeat(64);
  const {randomBytes,createCipheriv,createDecipheriv} = require('node:crypto');
  const key = randomBytes(32);
  const storage = {isEncryptionAvailable:()=>true,encryptString:text=>{
    const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,iv);
    const bytes=Buffer.concat([cipher.update(text,'utf8'),cipher.final()]);
    return Buffer.concat([iv,cipher.getAuthTag(),bytes]);
  },decryptString:bytes=>{
    const cipher=createDecipheriv('aes-256-gcm',key,bytes.subarray(0,12));
    cipher.setAuthTag(bytes.subarray(12,28));
    return Buffer.concat([cipher.update(bytes.subarray(28)),cipher.final()]).toString('utf8');
  }};
  new BridgeConfig(directory,storage,{personal:true}).saveResume(copy,scope);
  const reopened = new BridgeConfig(directory,storage,{personal:true});
  assert.deepEqual(reopened.readResume(copy),scope);
  assert.equal(reopened.readResume('b'.repeat(64)),null);
  assert.equal(fs.readFileSync(reopened.resumeFile).includes(Buffer.from(recoveryDirectory)),false);
  assert.throws(()=>reopened.saveResume(copy,{...scope,recovery_directory:'/private/tmp/unrelated'}),/bridgeConfirm/);

  async function attempt(kind) {
    const {approve,drivers} = runtimeFixture();
    const runtime = approve(scope.desktop_instance,scope.recovery_directory);
    let invalidations = 0;
    const channel = new OneBotChannel(backend.receive,{personal:true,personalRuntime:runtime,
      onResumeInvalidated:()=>invalidations++});
    const calls = [];
    const starting = channel.connect(undefined,null,reopened.readResume(copy));
    await Promise.resolve();
    const driver = drivers[0];
    assert.deepEqual(driver.configuration,{...approved,recover_instance:instance,recovery_directory:recoveryDirectory});
    driver.request = async (op,args) => {
      calls.push({op,args});
      if(op==='get_status')return {online:kind!=='offline',good:kind!=='offline'};
      if(op==='get_login_info')return {user_id:self,weal:{version:1,login_session_id:kind==='changed'
        ?'4385ec14-1a08-4c9f-a628-8b356bb5a517':login,desktop_instance:instance,scoped_text:true,
        sent_messages_v1:true,history_replay_v1:true,read_attachments:true,attachment_kinds:['emoticon']}};
      if(op==='subscribe')return {self_id:self,login_session_id:login,desktop_instance:instance};
      if(op==='reset_connection')return {reset:true,desktop_instance:instance};
      throw Error('Unexpected fixture request: '+op);
    };
    if(kind==='missing'){
      driver.emit('unavailable','bridgeNativeRecoveryUnavailable');
      driver.finish();
    }else driver.reportReady(kind==='another_process'?{...instance,started_us:instance.started_us+1}:instance,
      kind==='another_directory'?'/private/tmp/other/5A4RE8SF68.com.tencent.xinWeChat':recoveryDirectory);
    try {
      const result = await starting;
      assert(calls.every(call=>!/^send/.test(call.op)),'restoration must never replay a send');
      if(kind==='matching'){
        assert.equal(result.phase,'connected');
        const subscriptions = calls.filter(call=>call.op==='subscribe');
        assert.deepEqual(subscriptions,[{op:'subscribe',args:{self_id:self,desktop_instance:instance,login_session_id:login,
          permissions:{text:true,quote:false,attachment_kinds:['emoticon'],recover_history:true,sync_sent_messages:true}}}]);
        assert.deepEqual(await channel.confirmedResumeScope(),scope);
      }else{
        assert.equal(result.phase,'error');
        assert.equal(channel.autoResume,false);
        assert.equal(invalidations,1);
        assert(calls.every(call=>call.op!=='subscribe'));
        assert.equal(drivers.length,1);
      }
    }finally{channel.stop();runtime.close();}
  }
  for(const kind of ['matching','missing','another_process','another_directory','offline','changed'])await attempt(kind);
});
