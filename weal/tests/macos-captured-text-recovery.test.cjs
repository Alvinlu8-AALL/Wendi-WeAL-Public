'use strict';

const {test} = require('node:test');
const assert = require('node:assert/strict');
const {EventEmitter} = require('node:events');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const {setTimeout:delay} = require('node:timers/promises');
const {Backend} = require('../app/backend.cjs');
const {OneBotChannel} = require('../app/mac/onebot-channel.cjs');
const {CapturedTextRecovery} = require('../app/mac/captured-text-recovery.cjs');
const {createWercClient} = require('../../dashboard/app/wechat-native/werc-client.cjs');
const {parseConnection} = require('../../dashboard/app/public-setup.cjs');

const self = 'wxid_fixture_self', peer = 'wxid_fixture_peer', room = 'fixture_room@chatroom';
const desktop = {pid:2853, started_us:1780000000000001};
const login = '4dd10504-7a08-41ff-9438-a7d13f363582';
const wireScope = {self_id:self, desktop_instance:desktop, login_session_id:login};
const exactId = '18446744073709551615';

function event(id = exactId, changed = {}) {
  return {...wireScope, post_type:'message', message_type:'private', user_id:peer, sender:{user_id:peer},
    time:Date.now(), message_id:id, message:[{type:'text', data:{text:'已收到的合成文字'}}], ...changed};
}

async function until(check) {
  const limit = performance.now() + 2000;
  while (!check()) {
    if (performance.now() >= limit) throw Error('fixture condition timed out');
    await delay(5);
  }
}

test('personal reconnect preserves only app-received text and cannot create live reply positions', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'weal-captured-recovery-'));
  const backend = new Backend(directory, 0);
  let socket, holdIdentity;
  const identity = {user_id:self, weal:{version:1, ...wireScope}};
  const runtime = {
    configuration:{conversations:[peer,room]},
    verifyDesktop: value => value?.pid === desktop.pid && value?.started_us === desktop.started_us,
    open() {
      const lease = socket = new EventEmitter();
      lease.desktopInstance = desktop;
      lease.terminate = () => {};
      lease.request = async action => {
        if (action === 'get_status') return {online:true};
        if (action === 'subscribe') return wireScope;
        if (action === 'get_login_info') {
          if (holdIdentity) {
            const hold = holdIdentity;
            holdIdentity = null;
            hold.entered.resolve();
            await hold.resume.promise;
          }
          return identity;
        }
        throw Error('unexpected fixture operation: ' + action);
      };
      queueMicrotask(() => lease.emit('open'));
      return lease;
    }
  };
  const channel = new OneBotChannel(backend.receive, {personal:true, personalRuntime:runtime, heartbeat:100000});
  t.after(async () => { channel.stop(); await backend.close(); fs.rmSync(directory,{force:true,recursive:true}); });
  const emit = value => socket.emit('message', Buffer.from(JSON.stringify(value)), false);

  await channel.connect();
  assert.equal(channel.snapshot().historyAvailable,true);
  assert.equal(channel.snapshot().sentTextAvailable,false);
  await channel.confirm(self,false,undefined,false,true);
  await backend.start();
  const api = createWercClient(parseConnection(JSON.stringify(backend.grant('Recovery fixture',{receive:true}))));
  const blocked = holdIdentity = {entered:Promise.withResolvers(), resume:Promise.withResolvers()};
  emit(event());
  await blocked.entered.promise;
  emit(event('81',{message_type:'group',group_id:room}));
  emit(event('82',{user_id:'wxid_unselected',sender:{user_id:'wxid_unselected'}}));
  emit(event('83',{post_type:'weal_sent_text',conversation_id:peer,sender_id:self}));
  channel.suspend();
  assert.equal(channel.snapshot().historyStatus,'captured_pending');
  blocked.resume.resolve();

  channel.resume();
  await until(() => channel.phase === 'connected');
  assert.equal(channel.snapshot().historyStatus,'captured_restored');
  assert.equal(channel.snapshot().recoveredText,2);
  const recovered = (await backend.desktopMessages('messages')).rows;
  assert.deepEqual(recovered.map(row => [row.chat,row.messageId,row.direction,row.captured]).sort(),[
    [room,'81','incoming',true], [peer,exactId,'incoming',true]
  ]);
  assert.deepEqual((await api.readMessages(0)).data,[]);

  emit(event()); // A repeated provider event still has no Wendi reply position.
  await until(() => channel.counts.duplicates === 1);
  assert.deepEqual((await api.readMessages(0)).data,[]);
  emit(event('84'));
  await until(() => channel.counts.received === 1);
  assert.equal((await api.readMessages(0)).data[0].payload.message.native_message_id,'84');
});

test('captured text cannot cross a selected conversation, login, desktop, or recovery window', () => {
  const store = new CapturedTextRecovery();
  const scope = {account:'fixture-slot',self,login,desktop}, selected = [peer];
  const candidate = event(), receivedAt = candidate.time;
  for (const different of [
    {...scope,account:'other-slot'},
    {...scope,login:'different-login'},
    {...scope,desktop:{...desktop,started_us:desktop.started_us+1}}
  ]) {
    assert(store.retain(scope,selected,[{event:candidate,receivedAt}]));
    assert.deepEqual(store.take(different,selected,receivedAt),[]);
    assert.deepEqual(store.take(scope,selected,receivedAt),[]);
  }
  assert(store.retain(scope,selected,[{event:candidate,receivedAt}]));
  assert.deepEqual(store.take(scope,[room],receivedAt),[]);
  assert(store.retain(scope,selected,[{event:candidate,receivedAt}]));
  assert.deepEqual(store.take(scope,selected,receivedAt+300001),[]);
  assert(store.retain(scope,selected,[{event:candidate,receivedAt}]));
  const [record] = store.take(scope,selected,receivedAt);
  assert.equal(record.serverId,exactId);
  assert.equal(record.direction,'incoming');
});

async function nativeHistoryFixture(t, {nativeHistory = true, sentText = false, syncSentText = false,
  sentMessages = false, syncSentMessages = false} = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'weal-native-history-'));
  const backend = new Backend(directory, 0);
  const requests = [], subscriptions = [];
  let socket, reply, ready = true, sentTextAvailable = sentText, sentMessagesAvailable = sentMessages;
  const runtime = {
    configuration:{conversations:[peer,room,'wxid_removed']},
    verifyDesktop: value => value?.pid === desktop.pid && value?.started_us === desktop.started_us,
    open() {
      const lease = socket = new EventEmitter();
      lease.desktopInstance = desktop;
      lease.terminate = () => {};
      lease.request = async (action,args) => {
        if (action === 'get_status') return {online:true};
        if (action === 'get_login_info') return {user_id:self,weal:{version:1,...wireScope,
          history_replay_v1:ready,sent_text_v1:sentTextAvailable,sent_messages_v1:sentMessagesAvailable}};
        if (action === 'subscribe') { subscriptions.push(args.permissions); return wireScope; }
        if (action === 'history_text') { requests.push(args); return reply(args); }
        throw Error('unexpected fixture operation: ' + action);
      };
      queueMicrotask(() => lease.emit('open'));
      return lease;
    }
  };
  const channel = new OneBotChannel(backend.receive,{personal:true,personalRuntime:runtime,heartbeat:100000});
  t.after(async () => { channel.stop(); await backend.close(); fs.rmSync(directory,{force:true,recursive:true}); });
  await channel.connect();
  assert.equal(channel.snapshot().nativeHistoryAvailable,true);
  await channel.confirm(self,false,{text:false,quote:false,nativeHistory,syncSentText,syncSentMessages},false,true);
  await backend.start();
  const api = createWercClient(parseConnection(JSON.stringify(backend.grant('Native history fixture',{receive:true}))));
  return {backend,channel,api,requests,subscriptions, respond:value=>{reply=value;}, loseCapability:()=>{ready=false;},
    loseSentText:()=>{sentTextAvailable=false;},
    loseSentMessages:()=>{sentMessagesAvailable=false;},
    select:conversations=>{runtime.configuration.conversations=conversations;},
    emit:value=>socket.emit('message',Buffer.from(JSON.stringify(value)),false)};
}

test('native history recovers exact scoped text after an observed anchor without exposing it to Wendi', async t => {
  const f = await nativeHistoryFixture(t);
  const outgoing = '18446744073709551613';
  f.emit(event());
  f.emit(event('81',{message_type:'group',group_id:room}));
  f.emit(event('82',{user_id:'wxid_removed',sender:{user_id:'wxid_removed'}}));
  await until(() => f.channel.counts.received === 3);
  f.select([peer,room]);
  f.respond(args => ({...wireScope,complete:false,from_ms:args.from_ms,to_ms:args.to_ms,rows:[
    {conversation_id:peer,sender_id:self,server_id:outgoing,time_ms:args.to_ms-1,text:'已发出的历史文字'},
    {conversation_id:room,sender_id:peer,server_id:'84',time_ms:args.to_ms-1,text:'群收件历史文字'}
  ]}));
  f.channel.suspend();
  f.channel.resume();
  await until(() => f.channel.snapshot().historyStatus === 'anchored');
  assert.equal(f.requests.length,1);
  const request = f.requests[0];
  assert.deepEqual(request.anchors,{[peer]:exactId,[room]:'81'});
  assert.deepEqual([...request.conversation_ids].sort(),[peer,room].sort());
  assert.equal(request.self_id,self);
  assert.equal(request.login_session_id,login);
  assert.deepEqual(request.desktop_instance,desktop);
  assert.equal(request.limit,64);
  assert(request.to_ms > request.from_ms && request.to_ms - request.from_ms <= 300000);
  assert.deepEqual(f.subscriptions.map(scope=>scope.recover_history),[true,true]);
  assert.equal(f.channel.snapshot().recoveredText,2);
  const rows = (await f.backend.desktopMessages('messages')).rows;
  assert.equal(rows.find(row=>row.messageId===outgoing)?.direction,'outgoing');
  assert.equal(rows.find(row=>row.messageId==='84')?.direction,'incoming');
  assert.equal((await f.api.readMessages(0)).data.length,3);

  f.respond(args => {
    f.loseCapability();
    return {...wireScope,complete:false,from_ms:args.from_ms,to_ms:args.to_ms,rows:[
      {conversation_id:peer,sender_id:peer,server_id:'85',time_ms:args.to_ms-1,text:'不再授权的返回'}
    ]};
  });
  f.channel.suspend();
  f.channel.resume();
  await until(() => f.channel.snapshot().historyStatus === 'unavailable');
  assert.equal(f.requests[1].anchors[peer],outgoing);
  assert.equal(f.channel.snapshot().recoveredText,2);
  assert(!(await f.backend.desktopMessages('messages')).rows.some(row=>row.messageId==='85'));
  assert.equal(f.channel.phase,'connected');
});

test('native history keeps capture-only authorization when the expanded case was not confirmed', async t => {
  const f = await nativeHistoryFixture(t,{nativeHistory:false,sentText:true});
  f.emit(sentEvent());
  f.emit(event());
  await until(() => f.channel.counts.received === 1);
  f.channel.suspend();
  f.channel.resume();
  await until(() => f.channel.phase === 'connected');
  assert.deepEqual(f.requests,[]);
  assert(f.subscriptions.every(options=>!Object.hasOwn(options,'recover_history')));
  assert(f.subscriptions.every(options=>!Object.hasOwn(options,'sync_sent_text')));
  assert.equal(f.backend.recentMessages().rows.length,1);
});

function sentEvent(changes = {}) {
  return {...wireScope,post_type:'weal_sent_text',conversation_id:peer,sender_id:self,
    server_id:exactId,time_ms:Date.now(),text:'本人发出的文字',...changes};
}

test('personal sent text requires independent permission and never becomes a live delivery', async t => {
  const f = await nativeHistoryFixture(t,{nativeHistory:false,sentText:true,syncSentText:true});
  f.select([peer,room]);
  assert.equal(f.subscriptions[0].sync_sent_text,true);
  assert.equal(f.subscriptions[0].text,false);
  f.emit(sentEvent());
  f.emit(sentEvent());
  f.emit(sentEvent({conversation_id:room,server_id:'93'}));
  f.emit(sentEvent({conversation_id:'wxid_removed',server_id:'94'}));
  f.emit(sentEvent({sender_id:peer,server_id:'95'}));
  f.emit(sentEvent({login_session_id:'e6dbfb05-0a08-4d33-a188-3cddaded7350',server_id:'96'}));
  f.emit(sentEvent({post_type:'message_sent',server_id:'97'}));
  await until(() => f.backend.recentMessages().rows.length === 2);
  assert.deepEqual(f.backend.recentMessages().rows.map(r=>[r.chat,r.messageId,r.direction]).sort(),
    [[room,'93','outgoing'],[peer,exactId,'outgoing']]);
  assert.deepEqual((await f.api.readMessages(0)).data,[]);

  f.loseSentText();
  f.emit(sentEvent({server_id:'98'}));
  await until(() => !f.channel.snapshot().sentTextAvailable);
  assert.equal(f.channel.snapshot().syncSentText,false);
  assert.equal(f.backend.recentMessages().rows.length,2);
  assert.deepEqual((await f.api.readMessages(0)).data,[]);
});

test('typed own-sent records preserve the Windows observed types without live inbox rows or media reads', async t => {
  const f = await nativeHistoryFixture(t,{nativeHistory:false,sentText:true,sentMessages:true,syncSentMessages:true});
  f.select([peer,room]);
  assert.equal(f.subscriptions[0].sync_sent_messages,true);
  assert.equal(f.subscriptions[0].sync_sent_text,undefined);
  const types=[1,3,34,37,42,43,47,48,49,50,62,10000,10002];
  const own=(kind,id,extra={})=>sentEvent({post_type:'weal_sent_message',native_type:kind,
    server_id:String(id),text:kind===1?'本人文字':kind===49?'owned.pdf':'',...extra});
  for(const [i,kind] of types.entries())f.emit(own(kind,200+i));
  f.emit(own(47,300,{conversation_id:room}));
  f.emit(own(47,300,{conversation_id:room}));
  f.emit(sentEvent({server_id:'301'})); // Existing mode-2 text observer is covered by the broader opt-in.
  for(const extra of [{sender_id:peer},{conversation_id:'wxid_removed'},
    {login_session_id:'e6dbfb05-0a08-4d33-a188-3cddaded7350'},{native_type:999},{native_type:'3'}])
    f.emit(own(3,999,extra));
  await until(()=>f.backend.recentMessages().rows.length===15);
  const rows=f.backend.recentMessages().rows;
  assert.deepEqual(rows.filter(r=>Number(r.messageId)>=200&&Number(r.messageId)<213).map(r=>r.kind).sort((a,b)=>a-b),types);
  assert(rows.every(r=>r.direction==='outgoing'&&r.id.startsWith('recovered:')));
  assert.equal(rows.find(r=>r.messageId==='208').body,'owned.pdf');
  assert.deepEqual((await f.api.readMessages(0)).data,[]);
  assert.equal(f.backend.db.prepare('SELECT COUNT(*) AS n FROM receive_messages').get().n,0);
  assert.equal(f.channel.counts.received,0);
  assert.equal(f.requests.length,0);
  f.loseSentMessages();
  f.emit(own(3,302));
  await until(()=>!f.channel.snapshot().syncSentMessages);
  assert.equal(f.backend.recentMessages().rows.length,15);
});

test('previous text-only permission cannot admit typed own-sent media', async t => {
  const f=await nativeHistoryFixture(t,{nativeHistory:false,sentText:true,syncSentText:true,sentMessages:true});
  assert.equal(f.subscriptions[0].sync_sent_messages,undefined);
  f.emit(sentEvent({post_type:'weal_sent_message',native_type:3,text:''}));
  f.emit(sentEvent({server_id:'401'}));
  await until(()=>f.backend.recentMessages().rows.length===1);
  assert.equal(f.backend.recentMessages().rows[0].messageId,'401');
  assert.equal(f.backend.recentMessages().rows[0].kind,1);
  assert.deepEqual((await f.api.readMessages(0)).data,[]);
});
