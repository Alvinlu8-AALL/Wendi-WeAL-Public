'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const {randomBytes, createHash, createCipheriv, createDecipheriv} = require('node:crypto');
const {setTimeout: delay} = require('node:timers/promises');
const {WebSocketServer} = require('../app/mac/vendor/ws-8.23.1');
const {Backend} = require('../app/backend.cjs');
const {OneBotChannel} = require('../app/mac/onebot-channel.cjs');
const {normalize, accountKey} = require('../app/mac/onebot-message.cjs');
const {BridgeConfig, validateConfig} = require('../app/mac/onebot-config.cjs');
const {incomingRow, WercTransport} = require('../../dashboard/app/wechat-native/werc-transport.cjs');
const {createWercClient} = require('../../dashboard/app/wechat-native/werc-client.cjs');
const {parseConnection} = require('../../dashboard/app/public-setup.cjs');
const self = 'wxid_example_self', peer = 'wxid_example_peer', group = 'example_group@chatroom';
const event = (extra = {}) => ({self_id: self, user_id: peer, sender: {user_id: peer}, message_type: 'private',
  time: Date.now(), message_id: '12345678901234567890', message: [{type: 'text', data: {text: '测试消息'}}], ...extra});
async function until(check, timeout = 10000) {
  const end = performance.now() + timeout;
  while (!check()) { if (performance.now() > end) throw Error('fixture condition timed out'); await delay(10); }
}
async function fixture(t, options = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'weal-onebot-fixture-'));
  const state = {identity: self, weal: {version: 1, scoped_text: true}, posts: [], auth: [], replyStatus: 200, reply: {status: 'ok'}};
  const token = randomBytes(32).toString('hex');
  const ws = new WebSocketServer({noServer: true});
  const server = http.createServer(async (req, res) => {
    if (req.headers.authorization !== 'Bearer ' + token) return res.writeHead(401).end();
    const chunks = []; for await (const chunk of req) chunks.push(chunk);
    const post = {path: req.url, body: JSON.parse(Buffer.concat(chunks))};
    state.posts.push(post);
    if (state.beforeReply) await state.beforeReply();
    if (state.reset) { req.socket.destroy(); return; }
    if (post.path === '/weal/v1/attachments/read' && state.asset) {
      const asset = state.asset(post.body);
      if (!asset) return res.writeHead(404).end();
      res.writeHead(200, {'Content-Type': asset.mime, 'Content-Length': asset.bytes.length});
      res.end(asset.bytes);
      return;
    }
    if (state.deliver) {
      const accepted = state.deliver(post);
      res.writeHead(accepted ? 200 : 409, {'Content-Type': 'application/json'});
      res.end(JSON.stringify({status: accepted ? 'ok' : 'failed'}));
      return;
    }
    res.writeHead(state.replyStatus, {'Content-Type': 'application/json', Location: 'http://127.0.0.1:1/never'});
    res.end(JSON.stringify(state.respond ? state.respond(post) : state.reply));
  });
  server.on('upgrade', (req, socket, head) => {
    state.auth.push({url: req.url, authenticated: req.headers.authorization === 'Bearer ' + token});
    if (req.url !== '/ws' || req.headers.authorization !== 'Bearer ' + token) {
      socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n'); return;
    }
    if (state.unavailableUpgrades > 0) {
      state.unavailableUpgrades--;
      socket.end('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\nContent-Length: 0\r\n\r\n'); return;
    }
    ws.handleUpgrade(req, socket, head, client => ws.emit('connection', client));
  });
  ws.on('connection', client => client.on('message', raw => {
    const req = JSON.parse(raw);
    if (req.action === 'get_status') {
      state.statusRequests = (state.statusRequests || 0) + 1;
      if (state.getStatus) state.getStatus(data => client.send(JSON.stringify({echo:req.echo,status:'ok',data})));
      else if (!state.silentStatus) client.send(JSON.stringify({echo:req.echo,status:'failed',retcode:1404}));
      return;
    }
    if (req.action !== 'get_login_info') return;
    if (state.missedIdentityReplies > 0) { state.missedIdentityReplies--; return; }
    const reply = (user = state.identity) => client.send(JSON.stringify({
      echo: req.echo, status: 'ok', data: {user_id: user, weal: state.weal}}));
    if (state.holdIdentity) state.holdIdentity(reply);
    else reply();
  }));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const config = {url: 'http://127.0.0.1:' + server.address().port, token};
  const backend = new Backend(dir, 0);
  const channel = new OneBotChannel(backend.receive, {retryDelay: 20, heartbeat: 100000, ...options});
  t.after(async () => {
    channel.stop(); for (const client of ws.clients) client.terminate(); ws.close();
    if (backend.db.isOpen) await backend.close();
    await new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
    fs.rmSync(dir, {recursive: true, force: true});
  });
  const emit = value => { for (const client of ws.clients) client.send(JSON.stringify(value)); };
  const emitRaw = value => { for (const client of ws.clients) client.send(value); };
  const connect = async (send = true) => {
    await channel.connect(config); await channel.confirm(self, send); await backend.start();
    return backend.grant('Local fixture', {receive: true, send});
  };
  const post = async (grant, key, target = peer) => {
    const res = await fetch(grant.api_url + '/messages/send-text', {method: 'POST',
      headers: {...grant.headers, 'Content-Type': 'application/json', 'Idempotency-Key': key},
      body: JSON.stringify({account_id: grant.account_id, username: target, text: '本地测试回复'})});
    return {status: res.status, body: await res.json()};
  };
  return {dir, state, config, channel, backend, ws, connect, emit, emitRaw, post};
}

test('opt-in loopback directory verifies each page and applies exact chat IDs to live delivery', async t => {
  const f = await fixture(t);
  const session = '230c0341-760b-49be-a2ff-25852857d040';
  const otherSession = '2f7dd121-83a0-42b5-aa76-d57b680e5f48';
  const scope = {self_id:self, login_session_id:session};
  f.state.weal = {version:1, login_session_id:session, contact_directory_v1:true, scoped_text:true};
  let wrongScope = false;
  f.state.respond = ({path, body}) => {
    if (path !== '/weal/v1/contacts/list') return {status:'ok'};
    const page = body.cursor ? {entries:[{id:group, kind:'group', nickname:'同名'}], next:null}
      : {entries:[{id:peer, kind:'private', nickname:'同名', remark:''}], next:'next_fixture'};
    return {status:'ok', data:{source:'provider', complete:true, ...page,
      scope: wrongScope ? {...scope, login_session_id:otherSession} : scope}};
  };
  await f.channel.connect(f.config);
  assert.equal(f.channel.snapshot().directoryAvailable, true);
  assert.deepEqual(f.state.posts, []); // Discovering the capability does not read contacts.
  await assert.rejects(f.channel.contacts({...scope, login_session_id:otherSession}), /bridgeConfirm/);
  assert.deepEqual(f.state.posts, []);
  assert.deepEqual(await f.channel.contacts(scope), {source:'provider', complete:true, entries:[
    {id:peer, kind:'private', nickname:'同名', remark:''}, {id:group, kind:'group', nickname:'同名'}]});
  assert.deepEqual(f.state.posts.map(post => post.body), [{...scope, limit:64}, {...scope, limit:64, cursor:'next_fixture'}]);
  wrongScope = true;
  await assert.rejects(f.channel.contacts(scope), /bridgeProtocol/);
  await f.channel.selectDirectoryConversations([peer], scope);
  await f.channel.confirm(self, true);
  await f.backend.start();
  const grant = f.backend.grant('Directory fixture', {receive:true, send:true});
  f.emit(event({login_session_id:session, message_id:'101', message_type:'group', group_id:group}));
  f.emit(event({login_session_id:session, message_id:'102'}));
  await until(() => f.channel.counts.received === 1 && f.channel.counts.ignored === 1);
  const messages = (await createWercClient(parseConnection(JSON.stringify(grant))).readMessages(0)).data;
  assert.deepEqual(messages.map(row => row.payload.target_id), [peer]);
  await f.post(grant, 'directory-wrong-target', group);
  assert.ok(f.state.posts.every(post => post.path === '/weal/v1/contacts/list'));
  assert.equal((await f.post(grant, 'directory-right-target', peer)).status, 200);
  assert.equal(f.state.posts.at(-1).body.conversation_id, peer);
});

test('Wendi resolves only selected chat names through an independently authorized directory', async t => {
  const f = await fixture(t);
  const hidden = 'wxid_unselected_fixture';
  const entries = [
    {id:peer, kind:'private', nickname:'同名', remark:'朋友备注', alias:'private_fixture_alias'},
    {id:group, kind:'group', nickname:'同名'},
    {id:hidden, kind:'private', nickname:'未选联系人'}
  ];
  const scope = {self_id:self, login_session_id:firstLogin};
  Object.assign(f.state.weal, {login_session_id:firstLogin, contact_directory_v1:true});
  f.state.respond = ({path, body}) => {
    assert.equal(path, '/weal/v1/contacts/list');
    assert.deepEqual(body, {...scope, limit:64});
    return {status:'ok', data:{scope, source:'provider', complete:true, entries, next:null}};
  };
  async function applySelectedNames() {
    await f.channel.connect(f.config);
    const directory = await f.channel.contacts(scope);
    await f.channel.selectDirectoryConversations([peer,group], scope, directory.entries);
    await f.channel.confirm(self, true);
  }
  await applySelectedNames();
  await f.backend.start();
  assert.equal(f.backend.state().canReadChatNames, true);
  const client = grant => createWercClient(parseConnection(JSON.stringify(grant)));
  const ordinaryGrant = f.backend.grant('Messages only', {receive:true,send:true});
  const ordinary = client(ordinaryGrant);
  await assert.rejects(ordinary.getContactDirectory(), {status:403});
  assert.equal((await ordinary.getConnection()).data.weal_binding.self, self);
  assert.throws(() => f.backend.grant('Status plus directory', {directory:true}), /unavailable/);

  const named = f.backend.grant('Wendi with names', {receive:true,send:true,directory:true});
  const api = client(named);
  const labels = [
    {username:group, nickname:'同名', remark:null, category:'group'},
    {username:peer, nickname:'同名', remark:'朋友备注', category:'other'}
  ];
  assert.ok(named.scope.includes('directory:read'));
  assert.deepEqual(await api.getContactDirectory(), labels);
  assert.deepEqual(await api.getCachedGroupNames([group]), new Map([[group,'同名']]));
  assert.equal(f.state.posts.length, 1);
  const unauthorized = createWercClient({...parseConnection(JSON.stringify(named)), accountId:'another_account'});
  await assert.rejects(unauthorized.getContactDirectory(), {status:403});

  const worker = new WercTransport(path.join(f.dir, 'mock-wendi-connection'));
  t.after(() => worker.stop());
  Object.assign(worker, {api, accountId:named.account_id});
  const profile = await worker.profile(true);
  Object.assign(worker, {cursor:profile.cursor, options:{account:profile.account, scope:'all', groups:true}});
  const displayed = await worker.request('chat-names', {ids:[peer,group,hidden]});
  assert.deepEqual(displayed.names, [
    {chatId:group, kind:'group', name:'同名'},
    {chatId:peer, kind:'private', name:'朋友备注'}
  ]);
  assert.equal(displayed.nameDiagnostics.directoryError, null);
  await worker.stop();

  f.channel.suspend();
  await assert.rejects(api.getContactDirectory(), {status:503});
  f.channel.resume();
  await until(() => f.channel.phase === 'connected');
  assert.deepEqual(await api.getContactDirectory(), labels);

  const revoked = f.backend.grant('Revoked during check', {receive:true,directory:true});
  let releaseIdentity;
  f.state.holdIdentity = reply => { releaseIdentity = reply; };
  const denied = assert.rejects(client(revoked).getContactDirectory(), {status:403});
  await until(() => !!releaseIdentity);
  f.backend.revoke(f.backend.state().bots.find(row => row.label === 'Revoked during check').id);
  delete f.state.holdIdentity;
  releaseIdentity();
  await denied;
  await assert.rejects(client(revoked).getContactDirectory(), {status:401});

  f.state.weal.contact_directory_v1 = false;
  assert.deepEqual(await api.getContactDirectory(), []);
  assert.equal(f.backend.state().canReadChatNames, false);
  f.state.weal.contact_directory_v1 = true;
  assert.deepEqual(await api.getContactDirectory(), []);

  await applySelectedNames();
  assert.deepEqual(await api.getContactDirectory(), labels);
  f.state.weal.login_session_id = nextLogin;
  await assert.rejects(api.getContactDirectory(), {status:503});
  assert.equal(f.channel.error, 'bridgeLoginSessionChanged');
  await f.channel.connect(f.config);
  await f.channel.confirm(self, true);
  assert.deepEqual(await api.getContactDirectory(), []);
  assert.equal(f.state.posts.length, 2);
});

test('the inbox checks event age at arrival and Wendi checks reply age at consumption', async t => {
  const f=await fixture(t);
  const grant=await f.connect(false);
  const api=createWercClient(parseConnection(JSON.stringify(grant)));
  const start=Date.now();
  let clock=start, releaseIdentity;
  t.mock.method(Date,'now',()=>clock);
  f.state.holdIdentity=reply=>{releaseIdentity=reply;};
  const emit=(id,offset)=>f.emit(event({time:start+offset,message_id:id}));
  emit('801',-9500);
  await until(()=>Boolean(releaseIdentity));
  // This later batch arrives after the first identity query; it has its own arrival time.
  clock=start+1200;
  emit('802',11700);   // 10.5 s in the future at arrival
  emit('803',-8700);   // 9.9 s old at arrival
  emit('804',1200);    // current
  await until(()=>f.channel.inbox.count===4);
  clock=start+3200;
  delete f.state.holdIdentity;
  releaseIdentity();
  await until(()=>f.channel.counts.received+f.channel.counts.ignored===4);
  const history=(await api.readMessages(0)).data;
  assert.deepEqual(history.map(r=>r.payload.message.native_message_id),['801','803','804']);
  assert.deepEqual(history.map(r=>Date.parse(r.payload.observed_at)),[start-9500,start-8700,start+1200]);
  const options={account:self,scope:'all',private:true,groups:true,name:'温迪'};
  assert.deepEqual(history.map(r=>!!incomingRow(r,grant.account_id,options,clock)),[false,false,true]);
  assert.deepEqual((await api.readMessages(0,undefined,true,true)).data.map(r=>r.payload.message.native_message_id),['804']);
});

test('structured group text keeps pasted member headers through the inbox and Wendi', async t => {
  const f=await fixture(t);
  const grant=await f.connect(false);
  const api=createWercClient(parseConnection(JSON.stringify(grant)));
  const opts={account:self,scope:'all',private:true,groups:true,name:'温迪'};
  const bodies=['wxid_another:\n原话',peer+':\r\n原样保留','note:\n说明'];
  for(const [i,body] of bodies.entries()) {
    f.emit(event({post_type:'message',message_type:'group',group_id:group,message_id:String(810+i),
      message:[{type:'at',data:{qq:self}},{type:'text',data:{text:body}}]}));
  }
  // A native adapter's sender envelope is distinct from the actual text.
  const native={message_type:'group',group_id:group,from_wxid:group,to_wxid:self,sender_wxid:peer,
    msgsource:'<msgsource><atuserlist>'+self+'</atuserlist></msgsource>'};
  f.emit(event({...native,message_id:'813',message:[{type:'text',data:{text:peer+':\n'+bodies[0]}}]}));
  f.emit(event({...native,post_type:'message',message_id:'814',message:[{type:'text',data:{text:'wxid_wrong:\n尚无一致的原生成员'}}]}));
  // A sender-shaped first line cannot override the separately supplied sender.
  f.emit(event({post_type:'message',message_type:'group',group_id:group,user_id:'wxid_other',message_id:'815',
    message:[{type:'text',data:{text:peer+':\n温迪'}}]}));
  await until(()=>f.channel.counts.received+f.channel.counts.ignored===6);
  const history=(await api.readMessages(0)).data;
  const items=history.map(row=>incomingRow(row,grant.account_id,opts,Date.now()));
  assert.deepEqual(history.map(r=>r.payload.message.native_message_id),['810','811','812','813']);
  assert.deepEqual(items.map(i=>i.text),[...bodies,bodies[0]]);
  assert.ok(items.every(i=>i.senderId===peer&&i.chatId===group&&i.groupTrigger==='mention'));
});

const firstLogin = '3ce10433-7a08-41ff-9438-a7d13f363582';
const nextLogin = 'e6b31daa-0800-42e7-978d-bd752915ce49';

for (const operation of ['incoming', 'outgoing']) {
  test('a different visible account blocks ' + operation + ' even when the service retains the original login', async t => {
    const desktop = {pid: 2803, started_us: 1780000000000003};
    const selection = {desktop_instance: desktop, display_wechat_id: 'example-account'};
    let visible = 'match';
    const f = await fixture(t, {verifyDesktopInstance: () => true, observeAccountPane: async (instance, alias) => {
      assert.deepEqual(instance, desktop);
      assert.equal(alias, selection.display_wechat_id);
      return visible;
    }});
    Object.assign(f.state.weal, {...selection, login_session_id: firstLogin});
    await f.channel.connect(f.config, selection);
    await f.channel.confirm(self, true);
    await f.backend.start();
    const grant = f.backend.grant('Fixture', {receive: true, send: true});
    const emit = message_id => f.emit(event({message_id, desktop_instance: desktop, login_session_id: firstLogin}));
    visible = 'unavailable'; // Returning to a conversation leaves the account pane unreadable.
    emit('4101');
    await until(() => f.channel.counts.received === 1);
    visible = 'different';
    if (operation === 'incoming') emit('4102');
    else await f.post(grant, 'fixture-visible-account-changed');
    await until(() => f.channel.phase === 'error');
    assert.equal(f.channel.error, 'bridgeVisibleAccountChanged');
    assert.equal(f.backend.receive.session, null);
    assert.equal(f.channel.counts.received, 1);
    assert.equal(f.state.posts.length, 0);
    visible = 'unavailable';
    await assert.rejects(f.channel.connect(f.config, selection), /bridgeVisibleAccountChanged/);
    await f.channel.connect(f.config, {...selection}); // An explicitly renewed selection is distinct.
    assert.equal(f.channel.phase, 'confirm');
  });
}

test('a late account pane result cannot disconnect a new connection', async t => {
  const desktop = {pid: 2804, started_us: 1780000000000004};
  const selection = {desktop_instance: desktop, display_wechat_id: self};
  let delayed = null, hold = false;
  const f = await fixture(t, {verifyDesktopInstance: () => true, observeAccountPane: (_instance, _alias, signal) =>
    hold ? new Promise(resolve => { delayed = {resolve, signal}; }) : Promise.resolve('match')});
  Object.assign(f.state.weal, {...selection, login_session_id: firstLogin});
  await f.channel.connect(f.config, selection);
  await f.channel.confirm(self, false);
  hold = true;
  const generation = f.channel.generation;
  const checks = [f.channel.verifyLogin(generation, self), f.channel.verifyLogin(generation, self)];
  await until(() => delayed !== null);
  f.channel.stop();
  assert.equal(delayed.signal.aborted, true);
  hold = false;
  await f.channel.connect(f.config, selection);
  await f.channel.confirm(self, false);
  delayed.resolve('different');
  assert.deepEqual(await Promise.all(checks), [false, false]);
  assert.equal(f.channel.phase, 'connected');
});

test('account pane comparison is opt-in and a changed display ID cannot confirm the connection', async t => {
  const desktop = {pid: 2803, started_us: 1780000000000003};
  const alias = 'personal-example';
  let checks = 0, changeAlias = true;
  const f = await fixture(t, {verifyDesktopInstance: () => true, matchAccountPane: async (instance, id, signal) => {
    assert.deepEqual(instance, desktop);
    assert.equal(id, alias);
    assert.equal(signal.aborted, false);
    checks++;
    if (changeAlias) f.state.weal.display_wechat_id = 'different-example';
    return true;
  }});
  Object.assign(f.state.weal, {desktop_instance: desktop, login_session_id: firstLogin, display_wechat_id: alias});
  await f.channel.connect(f.config);
  assert.equal(f.channel.snapshot().canCompareAccountPane, true);
  assert.equal(checks, 0);
  await assert.rejects(f.channel.confirm(self, false, undefined, true), /bridgePaneUnconfirmed/);
  assert.equal(f.backend.receive.session, null);
  assert.equal(f.channel.snapshot().accountPaneMatched, false);
  changeAlias = false;
  f.state.weal.display_wechat_id = alias;
  await f.channel.confirm(self, false, undefined, true);
  assert.equal(f.channel.snapshot().accountPaneMatched, true);
  assert.equal(checks, 2);
  await f.channel.connect(f.config);
  await f.channel.confirm(self, false);
  assert.equal(f.channel.snapshot().accountPaneMatched, false);
  assert.equal(checks, 2);
});

test('the personal driver remembers a confirmed login replacement across restarts', async t => {
  const {DatabaseSync} = require('node:sqlite');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'weal-login-end-'));
  const file = path.join(dir, 'weal.sqlite');
  const desktop = {pid: 2803, started_us: 1780000000000003};
  let reportedLogin = firstLogin;
  let db = new DatabaseSync(file);
  t.after(() => { db.close(); fs.rmSync(dir, {recursive: true, force: true}); });
  function channel() {
    const connection = new OneBotChannel({db}, {personal: true, verifyDesktopInstance: () => true});
    connection.inbox = {pending: []};
    connection.rpc = async () => ({user_id: self, weal: {
      version: 1, desktop_instance: desktop, login_session_id: reportedLogin
    }});
    return connection;
  }

  const bound = channel();
  await bound.identity(false);
  bound.expected = self;
  // Manually closing the channel does not establish a logout.
  bound.stop();
  const reconnect = channel();
  await reconnect.identity(false);
  reconnect.expected = self;
  reportedLogin = nextLogin;
  await assert.rejects(reconnect.identity(false), /bridgeLoginSessionChanged/);
  assert.equal(reconnect.phase, 'error');

  db.close();
  db = new DatabaseSync(file);
  reportedLogin = firstLogin;
  await assert.rejects(channel().identity(false), /bridgeLoginSessionChanged/);
  reportedLogin = nextLogin;
  assert.equal((await channel().identity(false)).self, self);
});

test('a new login of the same account in the same process invalidates the original confirmation', async t => {
  const f = await fixture(t, {verifyDesktopInstance: () => true});
  const stamp = {pid:2803, started_us:1780000000000003};
  Object.assign(f.state.weal, {desktop_instance:stamp, login_session_id:firstLogin});
  await f.channel.connect(f.config);
  f.state.weal.login_session_id = nextLogin;
  await assert.rejects(f.channel.confirm(self, true), /bridgeLoginSessionChanged/);
  assert.equal(f.backend.receive.session, null);
  await f.connect();
  delete f.state.weal.login_session_id;
  f.channel.suspend(); f.channel.resume();
  await until(() => ['connected','error'].includes(f.channel.phase));
  assert.equal(f.channel.error, 'bridgeLoginSessionChanged');
  assert.equal(f.state.posts.length, 0);
});

test('messages and heartbeats from an earlier login cannot change a current login binding', async t => {
  const f = await fixture(t);
  f.state.weal.login_session_id = firstLogin;
  await f.connect(false);
  f.emit(event({message_id:'121', login_session_id:nextLogin}));
  f.emit(event({message_id:'122'}));
  f.emit({post_type:'meta_event', meta_event_type:'heartbeat', self_id:'wxid_previous', login_session_id:nextLogin, status:{online:false}});
  f.emit(event({message_id:'123', login_session_id:firstLogin}));
  await until(() => f.channel.phase === 'error' || f.channel.counts.received > 0);
  assert.equal(f.channel.phase, 'connected');
  assert.deepEqual(f.backend.db.prepare('SELECT message_id FROM receive_messages ORDER BY position').all().map(row=>row.message_id), ['123']);
});

test('old media and file-card completion stay with their original login after manual rebind', async t => {
  const f = await fixture(t);
  Object.assign(f.state.weal,{login_session_id:firstLogin,read_attachments:true});
  const grant = await f.connect(), api=createWercClient(parseConnection(JSON.stringify(grant)));
  const bytes=Buffer.from('%PDF synthetic login attachment');
  const title='data.pdf', desc={kind:'file',name:title,size:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')};
  const file=(id,segment) => event({message_id:id,login_session_id:f.state.weal.login_session_id,
    from_wxid:peer,to_wxid:self,sender_wxid:peer,message:[segment]});
  const media={type:'weal_attachment',data:desc};
  f.state.asset=()=>({bytes,mime:'application/octet-stream'});
  f.emit(file('124',media)); f.emit(file('125',{type:'weal_file_card',data:{title}}));
  await until(()=>f.channel.counts.received===2);
  const [old]=(await api.readMessages(0)).data;
  await f.channel.connect(f.config); await f.channel.confirm(self,true);
  const read=pos=>api.readNativeMedia(pos,'file',new AbortController().signal,()=>{});
  assert.deepEqual(await read(old.position),bytes);
  assert.equal(f.state.posts.at(-1).body.login_session_id,firstLogin);
  f.state.weal.login_session_id=nextLogin;
  await f.channel.connect(f.config); await f.channel.confirm(self,true);
  f.emit(file('125',media)); f.emit(file('126',media));
  await until(()=>f.channel.counts.received+f.channel.counts.duplicates===2);
  await assert.rejects(read(old.position));
  const rows=(await api.readMessages(0)).data;
  assert.equal(rows[1].payload.message.file_name_only,true);
  assert.deepEqual(await read(rows[2].position),bytes);
  assert.deepEqual(f.state.posts.map(p=>p.body.login_session_id),[firstLogin,nextLogin]);
  assert.ok(!JSON.stringify(rows).includes(firstLogin));
});

test('send receipts cannot be attributed to a different login of the same account', async t => {
  const f=await fixture(t);
  Object.assign(f.state.weal,{login_session_id:firstLogin,send_receipts:true});
  const grant=await f.connect(), api=createWercClient(parseConnection(JSON.stringify(grant)));
  let evidence;
  f.state.respond=p=>{
    evidence=simulatedReceipt(p,'431');
    return withReceipt({...evidence,login_session_id:nextLogin});
  };
  const first=(await f.post(grant,'login-session-receipt-case')).body.data;
  assert.notEqual(first.evidence,'native_queued');
  const task=first.metadata.id;
  f.state.respond=()=>withReceipt({...evidence,login_session_id:firstLogin});
  assert.equal((await api.reconcile(task)).data.evidence,'native_queued');
  assert.deepEqual(f.state.posts.map(p=>p.body.login_session_id),[firstLogin,firstLogin]);
  f.state.weal.login_session_id=nextLogin;
  await f.channel.connect(f.config); await f.channel.confirm(self,true);
  await api.reconcile(task);
  assert.equal(f.state.posts.length,2);
});

test('an earlier login cannot deliver media or add a receipt after the provider changes login during the read', async t => {
  for (const kind of ['attachment','receipt']) {
    const f = await fixture(t);
    Object.assign(f.state.weal, {login_session_id:firstLogin, read_attachments:true, send_receipts:true});
    const grant = await f.connect(), api = createWercClient(parseConnection(JSON.stringify(grant)));
    if (kind === 'attachment') {
      const bytes = Buffer.from('%PDF same digest, different login');
      f.emit(event({message_id:'812',login_session_id:firstLogin,from_wxid:peer,to_wxid:self,sender_wxid:peer,
        message:[{type:'weal_attachment',data:{kind:'file',name:'合成.pdf',size:bytes.length,
          sha256:createHash('sha256').update(bytes).digest('hex')}}]}));
      await until(() => f.channel.counts.received === 1);
      const [row] = (await api.readMessages(0)).data;
      f.state.asset = () => ({bytes,mime:'application/octet-stream'});
      f.state.beforeReply = () => { f.state.weal.login_session_id = nextLogin; };
      await assert.rejects(api.readNativeMedia(row.position,'file',new AbortController().signal,() => {}));
      assert.equal(f.state.posts.length,1);
    } else {
      let receipt;
      f.state.respond = post => {
        receipt = simulatedReceipt(post,'814');
        return {status:'ok'};
      };
      const sent = (await f.post(grant,'fixture-scope-at-receipt-return')).body.data;
      assert.equal(sent.evidence,'local_accepted');
      f.state.respond = () => withReceipt({...receipt,login_session_id:firstLogin,state:'server_accepted',server_id:'815'});
      f.state.beforeReply = () => { f.state.weal.login_session_id = nextLogin; };
      const reconciled = (await api.reconcile(sent.metadata.id)).data;
      assert.equal(reconciled.evidence,'local_accepted');
      assert.equal(f.state.posts.filter(post => post.path.endsWith('/send')).length,1);
    }
    assert.equal(f.channel.error,'bridgeLoginSessionChanged');
  }
});

test('a malformed login-session claim never authorizes receiving or sending', async t => {
  for (const claim of [null, '', 'ordinary-account', {nested:firstLogin}]) {
    const f=await fixture(t);
    f.state.weal.login_session_id=claim;
    const snapshot=await f.channel.connect(f.config);
    assert.equal(snapshot.error,'bridgeLoginSessionChanged');
    assert.equal(f.backend.receive.session,null);
  }
});


test('database upgrade preserves untagged attachments without granting old bots directory access', () => {
  const {DatabaseSync}=require('node:sqlite');
  const {ReceiveChannel}=require('../app/receive-channel.cjs');
  const db=new DatabaseSync(':memory:');
  try {
    db.exec('CREATE TABLE receive_messages(position INTEGER PRIMARY KEY AUTOINCREMENT, account TEXT NOT NULL, conversation TEXT NOT NULL, message_id TEXT NOT NULL, payload TEXT NOT NULL, UNIQUE(account,conversation,message_id))');
    db.exec('CREATE TABLE receive_permissions(grant_id TEXT PRIMARY KEY, account TEXT NOT NULL)');
    db.prepare('INSERT INTO receive_permissions(grant_id,account) VALUES(?,?)').run('old-grant','old');
    const payload={message:{message_type:49}};
    db.prepare('INSERT INTO receive_messages(account,conversation,message_id,payload) VALUES(?,?,?,?)')
      .run('old',peer,'54',JSON.stringify(payload));
    const receiver=new ReceiveChannel(db);
    const permission=db.prepare('SELECT account,directory FROM receive_permissions WHERE grant_id=?').get('old-grant');
    assert.equal(permission.account,'old');
    assert.equal(permission.directory,0);
    receiver.bind('old',self,'legacy');
    assert.deepEqual(receiver.mediaPayload(receiver.session,1),payload);
    receiver.bind('old',self,'mac-onebot-development',null,null,null,null,createHash('sha256').update(firstLogin).digest('hex'));
    assert.equal(receiver.mediaPayload(receiver.session,1),null);
    assert.doesNotThrow(()=>new ReceiveChannel(db));
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM receive_messages').get().n,1);
  } finally { db.close(); }
});

test('matching login survives an automatic reconnect and stale offline heartbeats do not revoke it', async t => {
  const f=await fixture(t,{verifyDesktopInstance:()=>true});
  const stamp={pid:2804,started_us:1780000000000004};
  Object.assign(f.state.weal,{desktop_instance:stamp,login_session_id:firstLogin});
  const grant=await f.connect();
  const api=createWercClient(parseConnection(JSON.stringify(grant)));
  f.emit(event({message_id:'493',desktop_instance:stamp,login_session_id:firstLogin}));
  await until(()=>f.channel.counts.received===1);
  const [row]=(await api.readMessages(0)).data;
  f.channel.suspend(); f.channel.resume();
  await until(()=>f.channel.phase==='connected');
  f.emit({post_type:'meta_event',meta_event_type:'heartbeat',status:{online:false},self_id:self,desktop_instance:stamp,login_session_id:nextLogin});
  await api.sendText(peer,'same login','fixture-same-login-resume',undefined,{position:row.position,server_id:'493'});
  assert.equal(f.channel.phase,'connected');
  assert.deepEqual(f.state.posts.map(p=>p.body.login_session_id),[firstLogin]);
});

test('app startup resumes only the confirmed login, conversations and permissions', async t => {
  const stamp = {pid:2804, started_us:1780000000000004};
  const verifyDesktopInstance = instance => instance.pid === stamp.pid && instance.started_us === stamp.started_us;
  const f = await fixture(t, {verifyDesktopInstance});
  const scope = {self_id:self, login_session_id:firstLogin, desktop_instance:stamp};
  Object.assign(f.state.weal, {desktop_instance:stamp, login_session_id:firstLogin,
    contact_directory_v1:true, read_attachments:true, attachment_kinds:['image']});
  await f.channel.connect(f.config);
  await f.channel.selectDirectoryConversations([peer], scope);
  await f.channel.confirm(self, false);
  const saved = await f.channel.confirmedResumeScope();
  assert.deepEqual(saved, {...scope, conversations:[peer], selected_account:null,
    permissions:{text:false,quote:false,kinds:['image'],quote_media_kinds:[],recover_history:false,sync_sent_text:false}});
  f.channel.stop();

  let invalidated = 0;
  const reopened = new OneBotChannel(f.backend.receive, {verifyDesktopInstance, onResumeInvalidated:() => invalidated++});
  t.after(() => reopened.stop());
  f.state.weal.attachment_kinds.push('file');
  let restored = await reopened.connect(f.config, null, saved);
  assert.equal(restored.phase,'connected');
  assert.equal(restored.sendEnabled,false);
  assert.deepEqual(restored.attachmentKinds,['image']);
  await f.backend.start();
  const grant = f.backend.grant('Restored reader', {receive:true});
  const api = createWercClient(parseConnection(JSON.stringify(grant)));
  f.emit(event({...scope, message_id:'512', message_type:'group', group_id:group}));
  f.emit(event({...scope, message_id:'513'}));
  await until(() => reopened.counts.received === 1 && reopened.counts.ignored === 1);
  assert.deepEqual((await api.readMessages(0)).data.map(row => row.payload.target_id),[peer]);
  const capabilities = Object.fromEntries(f.backend.desktopCapabilities().map(row => [row.id,row.availability]));
  assert.equal(capabilities.receive,'ready');
  assert.equal(capabilities.sendText,'unavailable');

  f.state.weal.login_session_id = nextLogin;
  await assert.rejects(api.getConnection(), {status:503});
  assert.equal(reopened.error,'bridgeLoginSessionChanged');
  assert.equal(invalidated,1);
  assert.equal(f.backend.desktopDiagnostic().messaging.bound,false);

  const oldProcess = new OneBotChannel(f.backend.receive, {verifyDesktopInstance:() => false});
  t.after(() => oldProcess.stop());
  const connections = f.state.auth.length;
  restored = await oldProcess.connect(f.config, null, saved);
  assert.equal(restored.error,'bridgeDesktopUnverified');
  assert.equal(f.state.auth.length,connections);
});

for (const scenario of ['replaced desktop', 'same verified desktop', 'unverified reconnect', 'manual reconfirmation', 'observed logout']) {
  test('delayed Wendi text and quote after ' + scenario, async t => {
    const f = await fixture(t, {verifyDesktopInstance: stamp => stamp.pid === 2800});
    const instance = {pid:2800, started_us:1780000000000000};
    if (scenario !== 'unverified reconnect') f.state.weal.desktop_instance = instance;
    f.state.weal.native_quote = true;
    const grant = await f.connect();
    const wendi = new WercTransport(path.join(f.dir, 'reply-origin'));
    wendi.accountId = grant.account_id;
    wendi.api = createWercClient(parseConnection(JSON.stringify(grant)));
    const incoming = [], delivered = [];
    wendi.on('incoming', e => incoming.push(e));
    f.state.deliver = ({body}) => { delivered.push(body.text); return true; };
    t.after(() => wendi.stop());
    await wendi.request('connect', {account:self, name:'温迪', scope:'all', groups:true, private:true, requireReply:true});
    const emit = details => f.emit(event({...details, ...(f.state.weal.desktop_instance ?
      {desktop_instance:f.state.weal.desktop_instance} : {})}));
    emit({message_id:'201'});
    emit({message_id:'202', message_type:'group', group_id:group,
      message:[{type:'text',data:{text:'温迪帮忙'}}]});
    await until(() => incoming.length === 2);
    assert.equal(await wendi.prepareNativeQuote(incoming[1].messageId), true);
    // The model still owns its two reply permits. The local service is rebound before the answers arrive.
    if (scenario === 'replaced desktop')
      f.state.weal.desktop_instance = {...instance, started_us:instance.started_us + 5};
    if (scenario === 'replaced desktop' || scenario === 'manual reconfirmation') {
      await f.channel.connect(f.config);
      await f.channel.confirm(self, true);
    } else if (scenario === 'observed logout') {
      const heartbeat = online => ({post_type:'meta_event', meta_event_type:'heartbeat', self_id:self,
        desktop_instance:instance, status:{online,good:online}});
      f.emit(heartbeat(false));
      await until(() => f.channel.phase === 'waitingLogin');
      f.emit(heartbeat(true));
      await until(() => f.channel.phase === 'connected');
    } else {
      f.channel.suspend();
      f.channel.resume();
      await until(() => f.channel.phase === 'connected');
    }
    const old = await Promise.allSettled([
      wendi.request('send', {messageId:incoming[0].messageId, text:'old private answer'}),
      wendi.request('send-quote', {messageId:incoming[1].messageId, text:'old group answer'}),
    ]);
    const accepted = scenario === 'same verified desktop';
    assert.deepEqual(delivered.slice().sort(), accepted ? ['old group answer','old private answer'] : []);
    assert.deepEqual(old.map(x => x.status), Array(2).fill(accepted ? 'fulfilled' : 'rejected'));
    emit({message_id:'203'});
    await until(() => incoming.length === 3);
    await wendi.request('send', {messageId:incoming[2].messageId, text:'fresh answer'});
    assert.equal(delivered.at(-1), 'fresh answer');
  });
}

test('guarded replies require the stored chat, position and exact native ID and keep idempotent evidence', async t => {
  const f = await fixture(t);
  f.state.weal.native_quote = true;
  const grant = await f.connect(), api = createWercClient(parseConnection(JSON.stringify(grant)));
  const id='18446744073709551615';
  f.emit(event({message_id:id}));
  await until(() => f.channel.counts.received === 1);
  const row = (await api.readMessages(0)).data[0];
  const origin={position:row.position, server_id:id};
  const direct = (route, body, key='fixture-origin-check') => fetch(grant.api_url + route, {
    method:'POST', headers:{...grant.headers,'Content-Type':'application/json','Idempotency-Key':key},
    body:JSON.stringify({account_id:grant.account_id,...body})
  });
  const text = {username:peer,text:'bound answer'};
  const quote = {username:peer,text:'bound quote',...origin,idempotency_key:'fixture-origin-quote'};
  const pathText='/messages/send-text/from-message', pathQuote='/messages/send/quote/from-message';
  assert.equal((await direct(pathText,text)).status,400);
  assert.equal((await direct(pathQuote,{message:quote})).status,400);
  for (const bad of [null,{...origin,position:'1'},{...origin,server_id:'18446744073709551616'}])
    assert.equal((await direct(pathText,{...text,reply_origin:bad})).status,400);
  for (const bad of [{...origin,position:row.position+1},{...origin,server_id:'18446744073709551614'}]) {
    assert.equal((await direct(pathText,{...text,reply_origin:bad})).status,412);
    assert.equal((await direct(pathQuote,{message:quote,reply_origin:bad})).status,409);
  }
  assert.equal((await direct(pathText,{...text,username:group,reply_origin:origin})).status,412);
  assert.equal(f.state.posts.length,0);
  const first=await (await direct(pathText,{...text,reply_origin:origin})).json();
  assert.equal(first.data.evidence,'local_accepted');
  f.channel.suspend(); f.channel.resume();
  await until(() => f.channel.phase==='connected');
  assert.deepEqual(await (await direct(pathText,{...text,reply_origin:origin})).json(),first);
  assert.equal((await direct(pathText,{...text,reply_origin:origin},'fixture-new-origin-key')).status,412);
  assert.equal(f.state.posts.length,1);
});

test('guarded replies keep their endpoint if a service does not implement it', async () => {
  const calls = [];
  const accountId='fixture-slot';
  const api=createWercClient({accountId,token:'fixture-token',fetchImpl:async (url,init) => {
    calls.push([new URL(url).pathname,JSON.parse(init.body)]);
    return new Response('{}',{status:404});
  }});
  const origin={position:4,server_id:'18446744073709551615'};
  const quoted={position:4,serverId:origin.server_id,username:peer,accountId};
  await assert.rejects(api.sendText(peer,'answer','fixture-text-origin',undefined,origin),e=>e.status===404);
  await assert.rejects(api.sendQuote(peer,'quote','fixture-quote-origin',quoted,undefined,origin),e=>e.status===404);
  const selection={accountId,username:peer,serverId:origin.server_id,localId:'local',viewId:'view'};
  assert.throws(()=>api.sendQuote(peer,'quote','fixture-quote-origin',selection,undefined,origin),/invalid_quote_source/);
  assert.deepEqual(calls.map(([path,body])=>[path,body.reply_origin]),[
    ['/api/v1/messages/send-text/from-message',origin],['/api/v1/messages/send/quote/from-message',origin]
  ]);
});

test('a stale desktop process cannot keep a cached login available for delivery', async t => {
  const instance = {pid: 2801, started_us: 1780000000000001};
  let active = instance;
  const f = await fixture(t, {verifyDesktopInstance: stamp => active?.pid === stamp.pid && active.started_us === stamp.started_us});
  f.state.weal.desktop_instance = instance;
  f.state.getStatus = reply => reply({online: true, good: true});
  const grant = await f.connect();
  // The service keeps reporting A as healthy after its desktop process is replaced.
  active = {...instance, started_us: instance.started_us + 1000};
  const result = await f.post(grant, 'fixture-gone-desktop');
  assert.deepEqual({phase: f.channel.phase, posted: f.state.posts.length}, {phase: 'error', posted: 0});
  assert.equal(f.channel.error, 'bridgeDesktopUnverified');
  const api = createWercClient(parseConnection(JSON.stringify(grant)));
  await assert.rejects(api.getConnection(), error => error.status === 503);
  assert.ok(result.status >= 400 || result.body.state !== 'sent');
});

test('only events from the confirmed desktop instance generate private or group reply targets', async t => {
  const instance = {pid: 2802, started_us: 1780000000000002};
  const f = await fixture(t, {verifyDesktopInstance: stamp => stamp.pid === instance.pid && stamp.started_us === instance.started_us});
  Object.assign(f.state.weal, {desktop_instance: instance, native_quote: true});
  const grant = await f.connect(), api = createWercClient(parseConnection(JSON.stringify(grant)));
  f.emit(event({message_id: '2901'}));
  f.emit(event({message_id: '2902', desktop_instance: {...instance, started_us: instance.started_us - 1}}));
  f.emit(event({message_id: '2903', desktop_instance: instance}));
  f.emit(event({message_id: '2904', desktop_instance: instance, message_type: 'group', group_id: group}));
  await until(() => f.channel.counts.received >= 2);
  const rows = (await api.readMessages(0)).data;
  assert.deepEqual(rows.map(row => row.payload.message.native_message_id), ['2903', '2904']);
  assert.equal((await f.post(grant, 'fixture-desktop-private')).status, 200);
  const position = rows[1].position;
  await api.sendQuote(group, '合成引用', 'fixture-desktop-group', {accountId: grant.account_id, username: group, position, serverId: '2904'});
  assert.deepEqual(f.state.posts.map(p => [p.body.self_id, p.body.conversation_id, p.body.server_id, p.body.desktop_instance]),
    [[self, peer, undefined, instance], [self, group, '2904', instance]]);
  assert.equal(JSON.stringify(rows).includes('started_us'), false);
});

test('desktop instance negotiation rejects malformed claims, scope changes and silent downgrades', async t => {
  const initial = {pid: 2811, started_us: 1780000000000011};
  for (const value of [null, {pid: -1, started_us: 1}, {pid: 2, started_us: '10'}, {...initial, started_us: 2 ** 53}]) {
    const f = await fixture(t, {verifyDesktopInstance: () => true});
    f.state.weal.desktop_instance = value;
    assert.equal((await f.channel.connect(f.config)).error, 'bridgeDesktopUnverified');
    assert.equal(f.backend.receive.session, null);
  }
  const f = await fixture(t, {verifyDesktopInstance: () => true});
  f.state.weal.desktop_instance = initial;
  await f.channel.connect(f.config);
  f.state.weal.desktop_instance = {...initial, pid: initial.pid + 1};
  await assert.rejects(f.channel.confirm(self, true), /bridgeDesktopChanged/);
  const grant = await f.connect();
  delete f.state.weal.desktop_instance;
  f.channel.suspend(); f.channel.resume();
  await until(() => f.channel.phase === 'error');
  assert.equal(f.channel.error, 'bridgeDesktopChanged');
  assert.equal((await f.post(grant, 'fixture-no-instance-downgrade')).status, 503);
  const unavailable = await fixture(t);
  unavailable.state.weal.desktop_instance = initial;
  assert.equal((await unavailable.channel.connect(unavailable.config)).error, 'bridgeDesktopUnverified');
});

test('desktop instance scopes receipt lookup and ignores evidence from another run of the same account', async t => {
  const stamp = {pid: 2812, started_us: 1780000000000012};
  const f = await fixture(t, {verifyDesktopInstance: () => true});
  Object.assign(f.state.weal, {desktop_instance: stamp, send_receipts: true});
  const grant = await f.connect(), api = createWercClient(parseConnection(JSON.stringify(grant)));
  let receipt;
  f.state.respond = p => { receipt = simulatedReceipt(p, 2921); return withReceipt(receipt); };
  const first = (await f.post(grant, 'fixture-desktop-receipt')).body.data;
  assert.notEqual(first.evidence, 'native_queued');
  const task = first.metadata.id;
  f.state.respond = () => withReceipt({...receipt, desktop_instance: {...stamp, started_us: stamp.started_us + 1}});
  assert.notEqual((await api.reconcile(task)).data.evidence, 'native_queued');
  f.state.respond = () => withReceipt({...receipt, desktop_instance: stamp});
  assert.equal((await api.reconcile(task)).data.evidence, 'native_queued');
  assert.deepEqual(f.state.posts.slice(1).map(p => p.body), [1,2].map(() => ({self_id: self, task_id: task, desktop_instance: stamp})));
  const count = f.state.posts.length;
  f.state.weal.desktop_instance = {...stamp, started_us: stamp.started_us + 1};
  await f.channel.connect(f.config); await f.channel.confirm(self, true);
  await api.reconcile(task);
  assert.equal(f.state.posts.length, count);
});

test('desktop instance is checked at attachment return and after a text submission is queued', async t => {
  const stamp = {pid: 2813, started_us: 1780000000000013};
  let running = true;
  const f = await fixture(t, {verifyDesktopInstance: () => running});
  Object.assign(f.state.weal, {desktop_instance: stamp, read_attachments: true, send_receipts: true});
  const grant = await f.connect(), api = createWercClient(parseConnection(JSON.stringify(grant)));
  const bytes = Buffer.from('%PDF fixture');
  f.emit(event({message_id: '2915', desktop_instance: stamp, from_wxid: peer, to_wxid: self, sender_wxid: peer,
    message:[{type:'weal_attachment',data:{kind:'file',name:'合成.pdf',size:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')}}]}));
  await until(() => f.channel.counts.received === 1);
  const [row] = (await api.readMessages(0)).data;
  f.state.asset = () => ({bytes, mime:'application/octet-stream'});
  const read = () => api.readNativeMedia(row.position, 'file', new AbortController().signal, () => {});
  assert.deepEqual(await read(), bytes);
  assert.deepEqual(f.state.posts[0].body.desktop_instance, stamp);
  f.state.beforeReply = () => { running = false; };
  await assert.rejects(read());
  assert.equal(f.channel.error, 'bridgeDesktopUnverified');
  running = true;
  await f.channel.connect(f.config); await f.channel.confirm(self, true);
  f.state.respond = p => withReceipt({...simulatedReceipt(p, '2916'), desktop_instance: stamp, state:'server_accepted', server_id:'2917'});
  const sent = await f.post(grant, 'fixture-desktop-changed-during-submit');
  assert.notEqual(sent.body.data?.state, 'server_accepted');
  assert.equal(f.channel.error, 'bridgeDesktopUnverified');
  assert.equal(f.state.posts.filter(p => p.path.endsWith('/send')).length, 1);
});

test('a heartbeat from a different desktop instance cannot change the confirmed connection', async t => {
  const stamp = {pid: 2821, started_us: 1780000000000021};
  const f = await fixture(t, {verifyDesktopInstance: () => true});
  f.state.weal.desktop_instance = stamp;
  await f.connect(false);
  const heartbeat = {post_type: 'meta_event', meta_event_type: 'heartbeat', self_id: self, status: {online:false, good:false}};
  f.emit({...heartbeat, desktop_instance: {...stamp, pid: 2822}});
  f.emit(event({message_id: '2925', desktop_instance: stamp}));
  await until(() => f.channel.counts.received === 1);
  assert.equal(f.channel.phase, 'connected');
  f.emit(heartbeat);
  await until(() => f.channel.phase === 'error');
  assert.equal(f.channel.error, 'bridgeDesktopChanged');
});


test('macOS login owner checks the original login at private and quoted group delivery', {
  skip: !process.env.WEAL_TEST_DESKTOP_FIXTURE && 'Run release-tools/test_mac_desktop_instance.py with a Mac toolchain'
}, async t => {
  const {spawn, execFileSync} = require('node:child_process');
  const {once} = require('node:events');
  const {createInterface} = require('node:readline');
  const executable = process.env.WEAL_TEST_DESKTOP_FIXTURE;
  const child=spawn(executable,['--login-fixture'],{stdio:['pipe','pipe','inherit']});
  const exited=once(child,'exit');
  const lines=createInterface({input:child.stdout})[Symbol.asyncIterator]();
  const ask=async (op, body)=>{
    child.stdin.write(JSON.stringify({op,body})+'\n');
    const line=await lines.next();
    assert.equal(line.done,false);
    return JSON.parse(line.value);
  };
  t.after(async ()=>{child.stdin.end(); await exited;});
  const initial=await ask('state');
  const stamp={pid:initial.pid, started_us:initial.started_us};
  const f=await fixture(t,{verifyDesktopInstance: s=>JSON.parse(execFileSync(executable,
    [String(s.pid),String(s.started_us)],{encoding:'utf8'})).fixture});
  Object.assign(f.state.weal,{desktop_instance:stamp,login_session_id:initial.login_session_id,native_quote:true});
  const grant=await f.connect(), api=createWercClient(parseConnection(JSON.stringify(grant)));
  const emit=(id,chat)=>f.emit(event({message_id:id,desktop_instance:stamp,login_session_id:initial.login_session_id,
    ...(chat===group?{message_type:'group',group_id:group}:{})}));
  emit('490',peer); emit('491',group);
  await until(()=>f.channel.counts.received===2);
  const [privateRow,groupRow]=(await api.readMessages(0)).data;
  let changeBetweenCheckAndDelivery=false;
  const outcomes=[];
  f.state.beforeReply=async ()=>{
    if(changeBetweenCheckAndDelivery){
      // The WebSocket identity still reports the first login even after returning to the same account.
      await ask('switch');
      const again=await ask('switch');
      assert.equal(again.self_id,self);
      assert.equal(again.pid,stamp.pid);
      assert.notEqual(again.login_session_id,initial.login_session_id);
      changeBetweenCheckAndDelivery=false;
    }
    const result=await ask('submit',f.state.posts.at(-1).body);
    assert.equal(result.account_and_chat_match,true);
    outcomes.push(result.accepted);
    f.state.replyStatus=result.accepted?200:409;
  };
  const send=async (quote,key)=>{
    const row=quote?groupRow:privateRow;
    const origin={position:row.position,server_id:row.payload.message.native_message_id};
    if(quote) return api.sendQuote(group,key,key,{accountId:grant.account_id,username:group,position:row.position,
      serverId:origin.server_id},undefined,origin);
    return api.sendText(peer,key,key,undefined,origin);
  };
  await send(false,'login-private-positive'); await send(true,'login-group-positive');
  changeBetweenCheckAndDelivery=true;
  await send(false,'login-private-stale'); await send(true,'login-group-stale');
  assert.deepEqual(outcomes,[true,true,false,false]);
  const final=await ask('state');
  assert.deepEqual(final.deliveries,[{chat:peer,text:'login-private-positive'},{chat:group,text:'login-group-positive'}]);
  assert.deepEqual(f.state.posts.map(p=>p.body.login_session_id),Array(4).fill(initial.login_session_id));
  f.state.weal.login_session_id=final.login_session_id;
  await f.channel.connect(f.config); await f.channel.confirm(self,true);
  await assert.rejects(send(false,'login-old-origin-after-rebind'),e=>e.code==='reply_origin_changed');
  f.emit(event({message_id:'492',desktop_instance:stamp,login_session_id:final.login_session_id}));
  await until(()=>f.channel.counts.received===1);
  const fresh=(await api.readMessages(groupRow.position)).data.at(-1);
  await api.sendText(peer,'login-fresh-answer','login-fresh-answer',undefined,{position:fresh.position,server_id:'492'});
  assert.equal((await ask('state')).deliveries.length,3);
});

test('macOS verifies a fixture desktop process across a restart with a stale provider', {
  skip: !process.env.WEAL_TEST_DESKTOP_FIXTURE && 'Run release-tools/test_mac_desktop_instance.py with a Mac toolchain'
}, async t => {
  const {spawn, execFileSync} = require('node:child_process');
  const {once} = require('node:events');
  const {createInterface} = require('node:readline');
  const executable = process.env.WEAL_TEST_DESKTOP_FIXTURE;
  async function launch() {
    const child = spawn(executable, [], {stdio:['pipe', 'pipe', 'inherit']});
    const exited = once(child, 'exit');
    const lines = createInterface({input:child.stdout});
    t.after(async () => { child.stdin.end(); await exited; });
    const [line] = await once(lines, 'line');
    const instance = JSON.parse(line);
    assert.ok(instance.pid > 1 && Number.isSafeInteger(instance.started_us) && instance.started_us > 0);
    return {instance, stop: async () => {child.stdin.end(); await exited;}};
  }
  function inspect(stamp) {
    return JSON.parse(execFileSync(executable, [String(stamp.pid), String(stamp.started_us)], {encoding:'utf8', timeout:10000}));
  }
  const first = await launch();
  assert.deepEqual(inspect(first.instance), {fixture:true, official:false});
  assert.deepEqual(inspect({...first.instance, started_us:first.instance.started_us + 1}), {fixture:false, official:false});
  if (process.env.WEAL_TEST_DESKTOP_ADDON) {
    const addon = require(process.env.WEAL_TEST_DESKTOP_ADDON);
    assert.equal(addon.verifyDesktopInstance(first.instance.pid, first.instance.started_us), false);
    assert.equal(addon.verifyDesktopInstance(null, -1), false);
  }
  const f = await fixture(t, {verifyDesktopInstance: stamp => inspect(stamp).fixture});
  f.state.getStatus = reply => reply({online:true, good:true});
  f.state.weal.desktop_instance = first.instance;
  const grant = await f.connect(), api = createWercClient(parseConnection(JSON.stringify(grant)));
  const wendi = new WercTransport(path.join(f.dir, 'connection'));
  wendi.accountId = grant.account_id; wendi.api = api;
  t.after(() => wendi.stop());
  const received = [];
  wendi.on('incoming', e => received.push(e));
  wendi.on('failure', () => {}); // Expected when the fixture desktop exits.
  await wendi.request('connect', {account:self, name:'温迪', scope:'all', private:true, groups:true, requireReply:true});
  const delivered = [];
  f.state.deliver = post => {
    if (post.body.self_id !== self || post.body.conversation_id !== peer || !inspect(post.body.desktop_instance).fixture) return false;
    delivered.push(post.body.text);
    return true;
  };
  for (const message_id of ['2930', '2931', '2932', '2933']) f.emit(event({message_id, desktop_instance:first.instance}));
  await until(() => received.length === 4);
  await wendi.request('send', {messageId:received[0].messageId, text:'模拟回复一'});
  assert.deepEqual(f.state.posts[0].body, {self_id:self, conversation_id:peer, text:'模拟回复一', desktop_instance:first.instance});
  const arrived = Promise.withResolvers(), allowCommit = Promise.withResolvers();
  f.state.beforeReply = () => { arrived.resolve(); return allowCommit.promise; };
  const inFlight = wendi.request('send', {messageId:received[1].messageId, text:'旧进程的排队回复'}).catch(() => {});
  await arrived.promise;
  await first.stop();
  allowCommit.resolve();
  await inFlight;
  delete f.state.beforeReply;
  const second = await launch();
  assert.notDeepEqual(first.instance, second.instance);
  assert.equal(inspect(second.instance).fixture, true);
  assert.equal(inspect(first.instance).fixture, false);
  // The source still answers both RPCs as if the first desktop and account were current.
  await wendi.request('send', {messageId:received[2].messageId, text:'这条不应提交'}).catch(() => {});
  await until(() => f.channel.phase === 'error');
  assert.equal(f.channel.error, 'bridgeDesktopUnverified');
  assert.equal(f.state.posts.length, 2);
  assert.deepEqual(delivered, ['模拟回复一']);
  assert.equal(f.backend.receive.session, null);
  f.state.weal.desktop_instance = second.instance;
  assert.equal((await f.channel.connect(f.config)).phase, 'confirm');
  await f.channel.confirm(self, true);
  await assert.rejects(wendi.request('send', {messageId:received[3].messageId, text:'延迟到重新确认后的旧回复'}), e=>e.code==='reply_origin_changed');
  assert.equal(f.state.posts.length,2);
  await f.post(grant, 'fixture-confirmed-new-desktop');
  assert.deepEqual(f.state.posts.map(p=>p.body.desktop_instance), [first.instance, first.instance, second.instance]);
  assert.deepEqual(delivered, ['模拟回复一', '本地测试回复']);
});

test('an offline heartbeat blocks a cached login, incoming rows and directed sends until recovery', async t => {
  const f=await fixture(t), grant=await f.connect();
  const api=createWercClient(parseConnection(JSON.stringify(grant)));
  const status=(online)=>({post_type:'meta_event',meta_event_type:'heartbeat',self_id:self,status:{online,good:online}});
  f.state.getStatus=reply=>reply({online:false,good:false});
  f.emit(status(false));
  f.emit(event({message_id:'2801'}));
  await until(()=>f.channel.phase==='waitingLogin'||f.channel.counts.received>0);
  // The provider deliberately continues to return the old account in get_login_info.
  const offlineSend=await f.post(grant,'fixture-no-send-while-offline');
  assert.deepEqual({phase:f.channel.phase,stored:f.channel.counts.received,submitStatus:offlineSend.status,
    providerWrites:f.state.posts.length},{phase:'waitingLogin',stored:0,submitStatus:503,providerWrites:0});
  await assert.rejects(api.getConnection(),e=>e.status===503);
  f.state.getStatus=reply=>reply({online:true,good:true});
  f.emit(status(true));
  await until(()=>f.channel.phase==='connected');
  f.emit(event({post_type:'message',message_id:'2802'}));
  await until(()=>f.channel.counts.received===1);
  assert.deepEqual((await api.readMessages(0)).data.map(row=>row.payload.message.native_message_id),['2802']);
  assert.equal((await f.post(grant,'fixture-send-after-recovery')).status,200);
  assert.deepEqual(f.state.posts.map(p=>[p.body.self_id,p.body.conversation_id]),[[self,peer]]);
});

test('outgoing echoes and notifications with message-shaped fields never become incoming messages', async t => {
  const f=await fixture(t),grant=await f.connect(false);
  f.emit(event({post_type:'message_sent',message_id:'2811'}));
  f.emit(event({post_type:'notice',message_id:'2812'}));
  f.emit(event({post_type:'message',message_id:'2813'}));
  await until(()=>f.channel.counts.received>0);
  const api=createWercClient(parseConnection(JSON.stringify(grant)));
  const ids=(await api.readMessages(0)).data.map(row=>row.payload.message.native_message_id);
  assert.deepEqual(ids,['2813']);
});

test('startup waits for a healthy status and denies a cached login when the next status check fails', async t => {
  const f = await fixture(t, {heartbeat: 120, timeout: 500});
  let status = {online: null, good: false};
  f.state.getStatus = reply => reply(status);
  const first = await f.channel.connect(f.config);
  assert.equal(first.phase, 'waitingLogin');
  assert.equal(first.candidate, null);
  f.emit(event({message_id: '2820'}));
  await assert.rejects(f.channel.confirm(self, true), /bridgeConfirm/);
  status = {online: null, good: true};
  await until(() => f.channel.phase === 'confirm');
  await f.channel.confirm(self, true);
  await f.backend.start();
  const grant = f.backend.grant('Status fixture', {receive: true, send: true});
  assert.equal(f.channel.counts.received, 0);
  status = {online: false, good: true};
  const api = createWercClient(parseConnection(JSON.stringify(grant)));
  await assert.rejects(api.getConnection(), error => error.status === 503);
  await until(() => f.channel.phase === 'waitingLogin');
  assert.equal((await f.post(grant, 'fixture-rpc-offline')).status, 503);
  assert.equal(f.state.posts.length, 0);
});

test('a newer offline heartbeat supersedes a pending status reply and a changed login cannot rebind', async t => {
  const f = await fixture(t), grant = await f.connect();
  const heartbeat = online => ({post_type: 'meta_event', meta_event_type: 'heartbeat',
    self_id: self, status: {online, good: online}});
  let answer;
  f.state.getStatus = reply => { answer = reply; };
  f.emit(heartbeat(false));
  await until(() => f.channel.phase === 'waitingLogin' && answer);
  const wait = f.channel.healthWait;
  f.emit(heartbeat(false));
  await until(() => wait.revision === 1);
  answer({online: true, good: true});
  f.emit(event({message_id: '2821'}));
  await until(() => f.channel.pending.size === 0);
  assert.equal(f.channel.phase, 'waitingLogin');
  f.state.identity = 'wxid_fixture_switched';
  f.state.getStatus = reply => reply({online: true, good: true});
  f.emit(heartbeat(true));
  await until(() => f.channel.phase === 'error');
  assert.equal(f.channel.error, 'bridgeAccountChanged');
  assert.equal(f.channel.counts.received, 0);
  assert.equal((await f.post(grant, 'fixture-switched-login')).status, 503);
  assert.equal(f.state.posts.length, 0);
});

test('reconnecting discards replayed rows when the service then reports it was offline', async t => {
  const f = await fixture(t);
  f.state.getStatus = reply => reply({online: true, good: true});
  const grant = await f.connect(false);
  f.channel.suspend();
  let answer;
  f.state.getStatus = reply => { answer = reply; };
  f.channel.resume();
  await until(() => answer);
  f.emit(event({post_type: 'message', message_id: '2822'}));
  await until(() => f.channel.inbox.count === 1);
  f.state.getStatus = reply => reply({online: false, good: false});
  answer({online: false, good: false});
  await until(() => f.channel.phase === 'waitingLogin');
  f.state.getStatus = reply => reply({online: true, good: true});
  f.emit({post_type: 'meta_event', meta_event_type: 'heartbeat', self_id: self, status: {online: true, good: true}});
  await until(() => f.channel.phase === 'connected');
  f.emit(event({message_id: '2823'}));
  const api = createWercClient(parseConnection(JSON.stringify(grant)));
  await until(() => f.channel.counts.received > 0);
  assert.deepEqual((await api.readMessages(0)).data.map(row => row.payload.message.native_message_id), ['2823']);
});

test('a service with no status RPC must show a fresh online heartbeat after an explicit outage', async t => {
  // The first identity response stays pending until both HTTP requests enter the queue.
  const f = await fixture(t, {timeout: 10000});
  f.state.silentStatus = true;
  const grant = await f.connect();
  const heartbeat = online => ({post_type: 'meta_event', meta_event_type: 'heartbeat',
    self_id: self, status: {online, good: online}});
  assert.equal(f.channel.snapshot().onlineReported, false);
  const checks = [];
  f.state.holdIdentity = reply => checks.push(reply);
  const pendingSend = f.post(grant, 'fixture-legacy-in-flight');
  const queuedSend = f.post(grant, 'fixture-legacy-queued');
  await until(() => checks.length === 1 && f.channel.queued === 2);
  f.emit(heartbeat(false));
  await until(() => f.channel.phase === 'waitingLogin');
  await Promise.all([pendingSend, queuedSend]);
  assert.equal(f.state.posts.length, 0);
  delete f.state.holdIdentity;
  f.channel.suspend(); f.channel.resume();
  await until(() => f.channel.phase === 'waitingLogin');
  f.emit(event({message_id: '2824'}));
  f.emit(heartbeat(true));
  await until(() => f.channel.phase === 'connected');
  assert.equal(f.channel.counts.received, 0);
  await f.post(grant, 'fixture-legacy-in-flight');
  assert.equal(f.state.posts.length, 0);
  assert.equal((await f.post(grant, 'fixture-legacy-fresh-send')).status, 200);
  assert.equal(f.state.posts.length, 1);
  assert.equal(f.channel.snapshot().onlineReported, true);
  f.channel.suspend(); f.channel.resume();
  await until(() => f.channel.phase === 'waitingLogin');
  assert.equal((await f.post(grant, 'fixture-legacy-wake')).status, 503);
  f.emit(heartbeat(true));
  await until(() => f.channel.phase === 'connected');
});

test('a heartbeat during initial discovery must agree with the later login reply', async t => {
  const f = await fixture(t);
  let answer;
  f.state.getStatus = reply => { answer = reply; };
  const opening = f.channel.connect(f.config);
  await until(() => answer);
  f.emit({post_type: 'meta_event', meta_event_type: 'heartbeat', self_id: 'wxid_other_fixture',
    status: {online: true, good: true}});
  answer({online: true, good: true});
  const result = await opening;
  assert.equal(result.phase, 'error');
  assert.equal(result.error, 'bridgeAccountChanged');
  assert.equal(result.account, null);
});

test('a shared link supplies only its visible preview to the next authorized group mention', async t => {
  const f = await fixture(t);
  const config = parseConnection(JSON.stringify(await f.connect()));
  const wendi = new WercTransport(path.join(f.dir, 'connection'));
  wendi.accountId = config.accountId;
  wendi.api = createWercClient(config);
  wendi.groupSceneGrant = id => id === group ? 'fixture-grant' : null;
  const incoming = [];
  wendi.on('incoming', item => incoming.push(item));
  try {
    await wendi.request('connect', {account:self, scope:'all', name:'温迪', private:true, groups:true, requireReply:true});
    const base = {group_id:group, message_type:'group', target_id:group, from_wxid:group, to_wxid:self, sender_wxid:peer};
    const link = event({...base,message_id:'9000000000000000001',
      message:[{type:'weal_link_card',data:{title:'温迪 看这篇',description:'群友分享的简介',url:'omitted-link-target'}}]});
    f.emit({...link,to_wxid:'wxid_another_self'});
    f.emit(link);
    f.emit(link);
    f.emit(event({...base,message_id:'9000000000000000002',
      message:[{type:'at',data:{qq:self}},{type:'text',data:{text:'上条分享的是什么？'}}]}));
    await until(() => incoming.length > 0);
    assert.equal(incoming.length, 1);
    assert.equal(incoming[0].groupTrigger, 'mention');
    assert.deepEqual(incoming[0].groupScene.map(row => JSON.parse(row.content).原话), [
      '[分享链接卡片，未读网页正文] {"标题":"温迪 看这篇","简介":"群友分享的简介"}'
    ]);
    assert.deepEqual(f.channel.counts, {received:2, ignored:1, duplicates:1, gaps:0});
    assert.equal(f.state.posts.length, 0);
  } finally { await wendi.stop(); }
});

test('a filename without bytes reaches only its authorized group context and never creates a media task', async t => {
  const f = await fixture(t);
  f.state.weal.read_attachments = true;
  const grant = await f.connect();
  const wendi = new WercTransport(path.join(f.dir,'connection'));
  wendi.api = createWercClient(parseConnection(JSON.stringify(grant)));
  wendi.accountId = grant.account_id;
  wendi.groupSceneGrant = id => id===group ? 'group-grant' : null;
  wendi.mediaTicket = () => 'media-grant';
  const incoming = [];
  wendi.on('incoming', item => incoming.push(item));
  const base={group_id:group,message_type:'group',target_id:group,from_wxid:group,to_wxid:self,sender_wxid:peer};
  const title='温迪 & 会议纪要.pdf';
  const card=event({...base,message_id:'1201',message:[{type:'weal_file_card',data:{title,path:'fixture-private-locator'}}]});
  try {
    await wendi.request('connect',{account:self,scope:'all',groups:true,private:true,name:'温迪',requireReply:true});
    wendi.media.remember({kind:'group',chatId:group,senderId:peer,groupTrigger:'mention',receivedAtMs:Date.now(),text:'请总结这份 PDF'},'media-grant');
    f.emit({...card,to_wxid:peer});
    f.emit(card); f.emit(card);
    f.emit(event({from_wxid:peer,to_wxid:self,sender_wxid:peer,message_id:'1202',message:card.message}));
    f.emit(event({...base,message_id:'1203',message:[{type:'at',data:{qq:self}},{type:'text',data:{text:'上个文件叫什么？'}}]}));
    await until(() => incoming.some(item => item.groupTrigger==='mention'&&!item.mediaType));
    assert.deepEqual(incoming.map(item=>item.groupScene.map(row=>JSON.parse(row.content).原话)),
      [['[发送了文件，正文尚未读取] '+title]]);
    const stored=(await wendi.api.readMessages(0)).data;
    assert.deepEqual(stored.map(row=>row.payload.message.native_message_id),['1201','1202','1203']);
    assert.ok(!JSON.stringify(stored).includes('fixture-private-locator'));
    assert.equal(f.backend.recentMessages(title).rows.length,2);
    for(const row of stored.slice(0,2)){
      assert.equal(row.payload.message.attachment,undefined);
      const res=await fetch(grant.api_url+'/messages/native/'+row.position+'/file?account_id='+grant.account_id,{headers:grant.headers});
      assert.equal(res.status,404);
    }
    assert.equal(f.state.posts.length,0);
    assert.equal(wendi.permits.size,1);
  } finally {await wendi.stop();}
});

test('a later matching attachment is delivered once with its original identity, time and history entry', async t => {
  const f = await fixture(t);
  f.state.weal.read_attachments=true;
  const grant=await f.connect(false);
  const api=createWercClient(parseConnection(JSON.stringify(grant)));
  const wendi=new WercTransport(path.join(f.dir,'connection'));
  wendi.api=api; wendi.accountId=grant.account_id; wendi.mediaTicket=()=>'file-grant';
  const incoming=[];
  wendi.on('incoming',item=>incoming.push(item));
  const id='18446744073709551614',title='周报.pdf',time=Date.now();
  const bytes=Buffer.from('%PDF-1.4 fixture bytes');
  const descriptor={kind:'file',name:title,size:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')};
  const raw=(part,extra={})=>event({from_wxid:peer,to_wxid:self,sender_wxid:peer,message_id:id,time,message:[part],...extra});
  const preview=raw({type:'weal_file_card',data:{title}});
  const full=raw({type:'weal_attachment',data:descriptor},{time:time+500});
  f.state.asset=body=>body.self_id===self&&body.conversation_id===peer&&body.server_id===id&&
    {bytes,mime:'application/octet-stream'};
  try {
    await wendi.request('connect',{account:self,scope:'all',groups:true,private:true,name:'温迪',requireReply:false});
    f.emit(preview);
    await until(()=>f.channel.counts.received===1);
    const first=(await api.readMessages(0)).data[0];
    await until(()=>wendi.cursor===first.position);
    assert.equal(incoming.length,0);
    f.emit(raw({type:'weal_attachment',data:{...descriptor,name:'另一个名字.pdf'}}));
    f.emit(full); f.emit(preview); f.emit(full);
    await until(()=>f.channel.counts.duplicates===3 && incoming.length===1);
    const history=await api.readMessages(0);
    assert.equal(history.data.length,1);
    const [file]=history.data;
    assert.ok(file.position>first.position);
    assert.equal(file.payload.observed_at,first.payload.observed_at);
    assert.equal(incoming[0].documentName,title);
    assert.equal(incoming[0].messageId,String(file.position));
    const replay=await api.readMessages(0,undefined,false,true);
    assert.deepEqual(replay.data.map(row=>row.position),[first.position,file.position]);
    assert.deepEqual(replay.data.map(row=>row.payload.message.native_message_id),[id,id]);
    assert.equal((await api.readMessages(first.position,undefined,true,true)).data[0].position,file.position);
    assert.deepEqual(f.backend.recentMessages(title).rows.map(row=>row.body),[title]);
    const old=await fetch(grant.api_url+'/messages/native/'+first.position+'/file?account_id='+grant.account_id,{headers:grant.headers});
    assert.equal(old.status,404);
    assert.deepEqual(await api.readNativeMedia(file.position,'file',new AbortController().signal,()=>{}),bytes);
    assert.deepEqual(f.state.posts.map(post=>post.body),[{self_id:self,conversation_id:peer,server_id:id,kind:'file'}]);
    // A complete file supplied first stays canonical when a title-only replay follows it.
    f.emit({...full,message_id:'1208'}); f.emit({...preview,message_id:'1208'});
    await until(()=>f.channel.counts.duplicates===4&&incoming.length===2);
    assert.equal((await api.readMessages(0,undefined,false,true)).data.length,3);
  } finally {await wendi.stop();}
});

test('a group file becoming readable keeps its original context and never borrows another sender', async t => {
  const f=await fixture(t);
  f.state.weal.read_attachments=true;
  const grant=await f.connect();
  const wendi=new WercTransport(path.join(f.dir,'connection'));
  wendi.api=createWercClient(parseConnection(JSON.stringify(grant))); wendi.accountId=grant.account_id;
  wendi.groupSceneGrant=()=> 'group-grant'; wendi.mediaTicket=()=> 'file-grant';
  const items=[];
  wendi.on('incoming',item=>{items.push(item); if(items.length===1)wendi.rememberMediaRequest(item,'file-grant');});
  const base={message_type:'group',group_id:group,target_id:group,from_wxid:group,to_wxid:self,sender_wxid:peer};
  const time=Date.now();
  const say=(id,text,at=false)=>event({...base,message_id:id,time:id==='1701'?time-1:time,
    message:[...(at?[{type:'at',data:{qq:self}}]:[]),{type:'text',data:{text}}]});
  const task='请总结这份 PDF',title='季度预算.pdf',aside='下周再讨论。';
  const card=event({...base,message_id:'1702',time,message:[{type:'weal_file_card',data:{title}}]});
  const file={...card,message:[{type:'weal_attachment',data:{kind:'file',name:title,size:15,sha256:'a'.repeat(64)}}]};
  try {
    await wendi.request('connect',{account:self,scope:'all',groups:true,private:true,name:'温迪',requireReply:true});
    f.emit(say('1701',task,true)); f.emit(card); f.emit(say('1703',aside));
    const other='wxid_fixture_other_member';
    f.emit({...file,user_id:other,sender:{user_id:other},sender_wxid:other});
    f.emit(file); f.emit(file); f.emit(say('1704','刚才的文件叫什么？',true));
    await until(()=>items.length===3);
    const lines=item=>item.groupScene.map(row=>JSON.parse(row.content).原话);
    assert.equal(items[1].documentTaskKnown,true);
    assert.equal(items[1].documentName,title);
    assert.equal(items[1].senderId,peer);
    assert.deepEqual(lines(items[1]),[task]);
    assert.deepEqual(lines(items[2]),[task,'[发送了文件，正文尚未读取] '+title,aside]);
    assert.equal(f.channel.counts.duplicates,2);
    assert.equal(f.state.posts.length,0);
  } finally {await wendi.stop();}
});

test('an interrupted file update rolls back and a retry after rebind preserves both receive intervals', async t => {
  const f=await fixture(t);
  Object.assign(f.state.weal,{read_attachments:true,native_quote:true});
  const grant=await f.connect();
  const api=createWercClient(parseConnection(JSON.stringify(grant)));
  const base={message_id:'1901',from_wxid:peer,to_wxid:self,sender_wxid:peer},title='材料.pdf';
  const preview=event({...base,message:[{type:'weal_file_card',data:{title}}]});
  const complete={...preview,message:[{type:'weal_attachment',data:{kind:'file',name:title,size:9,sha256:'a'.repeat(64)}}]};
  f.emit(preview);
  await until(()=>f.channel.counts.received===1);
  const [first]=(await api.readMessages(0)).data;
  const db=f.backend.db;
  db.exec(`CREATE TEMP TRIGGER fixture_interrupt BEFORE INSERT ON receive_messages
    WHEN EXISTS(SELECT 1 FROM receive_file_previews) BEGIN SELECT RAISE(ABORT,'fixture_interrupt'); END`);
  assert.throws(()=>f.channel.binding.accept(normalize(complete,{account:grant.account_id,self,readAttachments:true})),/fixture_interrupt/);
  assert.equal(db.prepare('SELECT count(*) AS n FROM receive_file_previews').get().n,0);
  assert.deepEqual((await api.readMessages(0)).data,[first]);
  db.exec('DROP TRIGGER fixture_interrupt');
  f.channel.suspend(); f.channel.resume();
  await until(()=>f.channel.phase==='connected');
  f.emit(complete);
  await until(()=>f.channel.counts.received===2);
  const old=await api.readMessages(0,undefined,true,true);
  const updated=await api.readMessages(old.next_cursor,undefined,true,true);
  assert.deepEqual(old.data,[first]);
  assert.equal(updated.data.length,1);
  assert.equal(updated.data[0].payload.message.attachment.kind,'file');
  assert.equal(updated.cursor.gaps,old.cursor.gaps+1);
  const origin={accountId:grant.account_id,username:peer,position:first.position,serverId:base.message_id};
  await assert.rejects(api.sendQuote(group,'合成引用','fixture-file-other-chat', {...origin,username:group}),e=>e.status===409);
  await api.sendQuote(peer,'合成引用','fixture-file-same-chat',origin);
  assert.deepEqual(f.state.posts.map(post=>[post.path,post.body.conversation_id,post.body.server_id]),
    [['/weal/v1/quotes/send',peer,base.message_id]]);
});

test('simulated desktop delivers background replies to their originating private and group peers', async t => {
  const f = await fixture(t);
  f.state.weal = {version: 1, scoped_text: true, native_quote: true};
  const openChat = 'wxid_fixture_chat_a';
  const peers = new Map([openChat, peer, group].map(id => [id, {history: new Map(), received: []}]));
  const desktop = {opened: openChat, front: 'editor', clipboard: '', draft: ''};
  const type = text => { if (desktop.front === 'editor') desktop.draft += text; };
  const paste = () => type(desktop.clipboard);
  const insert = (chat, message) => {
    peers.get(chat).history.set(message.message_id, message);
    f.emit(message);
  };
  // The recipient independently records a delivery, resolving a reference only
  // inside its own chat. Account selection and delivery are one operation here.
  f.state.deliver = ({path, body}) => {
    const target = peers.get(body.conversation_id);
    if (body.self_id !== f.state.identity || !target) return false;
    if (path === '/weal/v1/text/send') {
      target.received.push({text: body.text});
      return true;
    }
    const original = target.history.get(body.server_id);
    if (path !== '/weal/v1/quotes/send' || !original) return false;
    target.received.push({text: body.text, original});
    return true;
  };

  const grant = await f.connect();
  const wendi = new WercTransport(path.join(f.dir, 'fixture-connection'), path.join(f.dir, 'library'), path.join(f.dir, 'received'));
  const config = parseConnection(JSON.stringify(grant));
  wendi.accountId = config.accountId;
  wendi.api = createWercClient(config);
  const incoming = [];
  let receiverFailure;
  wendi.on('failure', reason => { receiverFailure = reason; });
  wendi.on('incoming', item => incoming.push(item));
  const hold = Promise.withResolvers();
  try {
    await wendi.request('connect', {account: self, name: '温迪', scope: 'all',
      private: true, groups: true, requireReply: true});
    // The background listener has finished its initial read once WeAL registers its event stream.
    await until(() => f.backend.receive.listeners.size > 0, 30000);
    let privateMessage;
    if (process.env.WEAL_SYNTHETIC_DECODER_FD) {
      const {Socket} = require('node:net');
      const source = new Socket({fd:Number(process.env.WEAL_SYNTHETIC_DECODER_FD),readable:true,writable:true});
      source.end('?');
      const parts = [];
      for await (const part of source) parts.push(part);
      privateMessage = JSON.parse(Buffer.concat(parts).toString('utf8'));
    } else {
      privateMessage = process.env.WEAL_SYNTHETIC_DECODER_EVENT ?
        JSON.parse(process.env.WEAL_SYNTHETIC_DECODER_EVENT) : event();
    }
    assert.equal(privateMessage.self_id, self);
    assert.equal(privateMessage.user_id, peer);
    insert(peer, privateMessage);
    await until(() => incoming.length === 1);
    const fromB = incoming[0];
    assert.equal(fromB.chatId, peer);
    assert.equal(fromB.text, '测试消息');
    f.state.beforeReply = () => hold.promise;
    const reply = wendi.request('send', {messageId: fromB.messageId, text: '收到 B 的消息'});
    await until(() => f.state.posts.length === 1);
    type('手动输入');
    desktop.clipboard = '复制的文字';
    paste();
    hold.resolve();
    const status = await reply;
    assert.equal(status.queuedUnconfirmed, true);
    assert.equal(status.nativeConfirmed, false);
    await assert.rejects(wendi.request('send', {messageId: fromB.messageId, text: '重复'}), /reply_capability_expired/);

    // Reconnect, then replay B. The SQLite inbox must keep its original position.
    f.channel.suspend();
    f.channel.resume();
    await until(() => f.channel.phase === 'connected');
    f.emit(privateMessage);
    const typed = event({message_type: 'group', group_id: group, message_id: '9100000000000000001',
      message: [{type: 'text', data: {text: '@温迪 看一下'}}]});
    const selected = event({...typed, message_id: '9100000000000000002',
      message: [{type: 'at', data: {qq: self}}, {type: 'text', data: {text: '看一下'}}]});
    insert(group, typed);
    insert(group, selected);
    await until(() => {
      assert.equal(receiverFailure, undefined, 'Wendi receiver stopped');
      assert.ok(incoming.length <= 2, 'unexpected extra event');
      return incoming.length === 2;
    });
    // A replay older than the live window is dropped before SQLite deduplication.
    // In both cases the inbox must contain exactly the first B row at its original position.
    const stored = f.backend.db.prepare('SELECT position FROM receive_messages WHERE account=? AND conversation=? AND message_id=?')
      .all(grant.account_id, peer, privateMessage.message_id);
    assert.deepEqual(stored.map(row => String(row.position)), [fromB.messageId]);
    assert.equal(f.channel.counts.duplicates + f.channel.counts.ignored, 1);
    const fromGroup = incoming[1];
    assert.equal(fromGroup.chatId, group);
    assert.equal(fromGroup.groupTrigger, 'mention');
    assert.equal(await wendi.prepareNativeQuote(fromGroup.messageId), true);
    const quoteStatus = await wendi.request('send-quote', {messageId: fromGroup.messageId, text: '回复群里这一条'});
    assert.equal(quoteStatus.nativeConfirmed, false);
    assert.deepEqual(peers.get(openChat).received, []);
    assert.deepEqual(peers.get(peer).received, [{text: '收到 B 的消息'}]);
    assert.deepEqual(peers.get(group).received, [{text: '回复群里这一条', original: selected}]);
    assert.equal(f.channel.counts.received, 3);
    assert.deepEqual(desktop, {opened: openChat, front: 'editor', clipboard: '复制的文字', draft: '手动输入复制的文字'});
  } finally {
    hold.resolve();
    await wendi.stop();
  }
});

test('scoped text prevents delivery on a provider account switch during HTTP and prevents downgrade', async t => {
  const f = await fixture(t);
  f.state.weal = {version: 1, scoped_text: true};
  const grant = await f.connect();
  const deliveries = [];
  f.state.beforeReply = () => { f.state.identity = 'wxid_changed_after_identity_check'; };
  f.state.deliver = ({path, body}) => {
    if (path !== '/weal/v1/text/send' || body.self_id !== f.state.identity) return false;
    deliveries.push(body);
    return true;
  };
  const refused = await f.post(grant, 'fixture-account-switch-at-commit');
  assert.equal(refused.body.data.evidence, undefined);
  await f.post(grant, 'fixture-account-switch-at-commit');
  assert.deepEqual(f.state.posts, [{path: '/weal/v1/text/send',
    body: {self_id: self, conversation_id: peer, text: '本地测试回复'}}]);
  f.state.beforeReply = null;
  f.state.identity = self;
  f.state.weal.scoped_text = false;
  f.channel.suspend(); f.channel.resume();
  await until(() => f.channel.phase === 'error');
  assert.equal(f.channel.error, 'bridgeProtocol');
  assert.deepEqual(deliveries, []);
  assert.equal(f.state.posts.length, 1);
});

test('Wendi reads the simulated peer PNG and PDF by original message only after an authorized request', async t => {
  const f = await fixture(t);
  f.state.weal = {version: 1, read_attachments: true};
  const grant = await f.connect(false);
  const client = createWercClient(parseConnection(JSON.stringify(grant)));
  const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNQ670CAAJkAYg+CqvrAAAAAElFTkSuQmCC', 'base64');
  // A small self-contained PDF containing one blank page.
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 10 10] >>'];
  let pdf = '%PDF-1.4\n';
  const offsets = objects.map((object, i) => {
    const at = pdf.length; pdf += (i + 1) + ' 0 obj\n' + object + '\nendobj\n'; return at;
  });
  const xref = pdf.length;
  pdf += 'xref\n0 4\n0000000000 65535 f \n' + offsets.map(n => String(n).padStart(10, '0') + ' 00000 n \n').join('');
  const document = Buffer.from(pdf + 'trailer\n<< /Size 4 /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n');
  const files = [{id: '9007199254740993', kind: 'image', bytes: image, mime: 'image/png'},
    {id: '9007199254740994', kind: 'file', name: '合成说明.pdf', bytes: document, mime: 'application/octet-stream'}];
  const makeEvent = file => event({message_id: file.id, from_wxid: peer, to_wxid: self, sender_wxid: peer,
    message: [{type: 'weal_attachment', data: {kind: file.kind, name: file.name, size: file.bytes.length,
      sha256: createHash('sha256').update(file.bytes).digest('hex'), url: 'discard-fixture-url'}}]});
  f.state.asset = body => body.self_id === f.state.identity && body.conversation_id === peer &&
    files.find(file => file.id === body.server_id && file.kind === body.kind);
  for (const file of files) f.emit(makeEvent(file));
  await until(() => f.channel.counts.received === 2);
  const rows = (await client.readMessages(0)).data;
  assert.equal(rows.length, 2);
  assert.equal(f.state.posts.length, 0);
  assert.ok(!JSON.stringify(rows).includes('discard-fixture-url'));
  const otherGrant = f.backend.grant('Status only', {});
  const denied = await fetch(grant.api_url + '/messages/native/' + rows[0].position + '/image?account_id=' + grant.account_id,
    {headers: otherGrant.headers});
  assert.equal(denied.status, 403);
  const {IncomingMedia} = require('../../dashboard/app/wechat-native/werc-incoming-media.cjs');
  const media = new IncomingMedia(path.join(f.dir, 'received'));
  for (const [i, file] of files.entries()) {
    const item = incomingRow(rows[i], grant.account_id, {account: self, scope: 'all', private: true}, Date.now(),
      undefined, (msg, type, raw, position) => media.project(msg, type, raw, position, 'private fixture grant'));
    assert.equal(item.chatId, peer);
    assert.equal(item.mediaType, file.kind === 'image' ? 'image' : 'document');
    if (file.kind === 'file') assert.equal(item.documentName, file.name);
    const bytes = await client.readNativeMedia(rows[i].position, file.kind, new AbortController().signal, () => {});
    assert.deepEqual(bytes, file.bytes);
  }
  assert.deepEqual(f.state.posts.map(p => p.body), files.map(file =>
    ({self_id: self, conversation_id: peer, server_id: file.id, kind: file.kind})));
  const invalidName = makeEvent(files[1]);
  invalidName.message[0].data.name = '../outside.pdf';
  f.emit(invalidName);
  await until(() => f.channel.counts.ignored === 1);
  const readImage = () => client.readNativeMedia(rows[0].position, 'image', new AbortController().signal, () => {});
  f.state.asset = () => ({mime: 'image/png', bytes: Buffer.alloc(image.length)});
  await assert.rejects(readImage, e => e.status === 503);
  f.state.asset = () => ({mime: 'image/png', bytes: Buffer.alloc(1)});
  await assert.rejects(readImage, e => e.status === 503);
  const before = f.state.posts.length;
  f.state.weal.read_attachments = false;
  await assert.rejects(readImage, e => e.status === 503);
  assert.equal(f.state.posts.length, before);
  f.emit(makeEvent(files[0]));
  await until(() => f.channel.counts.ignored === 2);
});

test('scoped Mac media delivers received voice, original sticker and MP4 through Wendi APIs', async t => {
  const f = await fixture(t);
  const kinds = ['voice', 'emoticon', 'video'];
  f.state.weal = {version: 1, read_attachments: true, attachment_kinds: kinds};
  const grant = await f.connect(false), client = createWercClient(parseConnection(JSON.stringify(grant)));
  const fixtureRoot = path.resolve(__dirname, '../../weal-core');
  const paths = ['native/asr/whisper.cpp-1.9.5/bindings/go/samples/jfk.wav',
    'tests/fixtures/owned-send-emoticon.gif', 'tests/fixtures/owned-video.mp4'];
  const files = kinds.map((kind, index) => {
    const bytes = fs.readFileSync(path.join(fixtureRoot, paths[index]));
    return {kind, bytes, id: String(9223372036854775805n + BigInt(index)),
      mime: ['audio/wav', 'image/gif', 'video/mp4'][index], sha256: createHash('sha256').update(bytes).digest('hex')};
  });
  const make = (file, chat = peer) => event({message_id: file.id, from_wxid: chat, to_wxid: self, sender_wxid: peer,
    ...(chat === group ? {message_type: 'group', group_id: chat} : {}),
    message: [{type:'weal_attachment',data:{kind:file.kind,size:file.bytes.length,mime:file.mime,sha256:file.sha256}}]});
  f.state.asset = body => body.self_id === self && body.conversation_id === peer &&
    files.find(file => file.kind === body.kind && file.id === body.server_id);
  for (const file of files) f.emit(make(file));
  f.emit(make(files[1], group));
  await until(() => f.channel.counts.received === 4);
  const rows = (await client.readMessages(0)).data;
  const {IncomingMedia} = require('../../dashboard/app/wechat-native/werc-incoming-media.cjs');
  const media = new IncomingMedia(path.join(f.dir, 'media'));
  const project = row => incomingRow(row, grant.account_id, {account:self,scope:'all',private:true,groups:true},
    Date.now(), undefined, (item,type,raw,pos) => media.project(item,type,raw,pos,'test scope'));
  assert.deepEqual(rows.slice(0, 3).map(row => project(row).mediaType), ['voice','emoticon','video']);
  assert.equal(project(rows[3]), null); // Unsolicited group sticker does not trigger a model call.
  assert.equal(f.state.posts.length, 0);
  for (const i of [1,2]) {
    const bytes = await client.readNativeMedia(rows[i].position, files[i].kind, new AbortController().signal, () => {});
    assert.deepEqual(bytes, files[i].bytes);
  }
  const asr = require('../app/asr.cjs');
  if (process.env.WEAL_TEST_PACKAGED_ASR !== '1') {
    t.mock.method(asr, 'transcribeBytes', async bytes => {
      assert.deepEqual(bytes,files[0].bytes); asr.validateWav(bytes); return 'fixture transcript';
    });
  } else assert.equal(asr.status().available, true);
  const response = await client.transcribeVoice(rows[0].position, new AbortController().signal);
  if (process.env.WEAL_TEST_PACKAGED_ASR === '1') assert.match(response.text, /country/i);
  else assert.equal(response.text, 'fixture transcript');
  assert.deepEqual(f.state.posts.map(p=>p.body), [1,2,0].map(i=>({
    self_id:self,conversation_id:peer,server_id:files[i].id,kind:files[i].kind})));
  f.state.weal.attachment_kinds = ['voice'];
  const before = f.state.posts.length;
  await assert.rejects(client.readNativeMedia(rows[1].position, 'emoticon', new AbortController().signal, () => {}));
  assert.equal(f.state.posts.length,before);
  f.channel.suspend();
  f.state.weal.attachment_kinds = kinds;
  f.channel.resume();
  await until(() => f.channel.phase === 'connected');
  assert.deepEqual(f.channel.snapshot().attachmentKinds, ['voice']);
  f.emit(make({...files[2], id:'901'}));
  await until(() => f.channel.counts.ignored === 1);
});

test('native media headers retain the original group member and exact ID without requesting bytes', () => {
  const context = {self, account:'synthetic', source:'mac-personal-wechat', readAttachments:true,
    kinds:['image','voice','video','emoticon']};
  const raw = kind => event({post_type:'message', message_type:'group', group_id:group,
    from_wxid:group, to_wxid:self, sender_wxid:peer, message_id:'18446744073709551615',
    message:[{type:'weal_native_media', data:{kind}}]});
  for (const [kind, type] of [['image',3],['voice',34],['video',43],['emoticon',47]]) {
    const row = normalize(raw(kind), context);
    assert.equal(row.target_id, group);
    assert.deepEqual(row.message, {message_type:type, native_message_id:'18446744073709551615',
      text:peer + ':\n', metadata:peer + ':\n', attachment:{kind, native_lookup:true, sender_wxid:peer}});
  }
  for (const change of [{readAttachments:false}, {kinds:[]}, {source:'mac-onebot-development'}])
    assert.equal(normalize(raw('image'), {...context, ...change}), null);
  for (const change of [{sender_wxid:self}, {from_wxid:peer}, {to_wxid:group}, {message_id:'18446744073709551616'}])
    assert.equal(normalize({...raw('image'), ...change}, context), null);
  assert.equal(normalize(raw('file'), context), null);
});

test('the personal media reader keeps the size, bytes and digest with the requesting message', async () => {
  const {PersonalDriver} = require('../app/mac/personal-driver.cjs');
  // The in-memory pipe supplies only an RPC ID. No native host or desktop is started.
  const driver = Object.create(PersonalDriver.prototype);
  const ids = [];
  Object.assign(driver, {ready:true, pending:new Map(),
    child:{stdin:{write(frame) { ids.push(JSON.parse(frame.subarray(4).toString()).id); }}}});
  const bytes = Buffer.from('synthetic media');
  const asset = {kind:'image', size:bytes.length, mime:'image/png', sha256:createHash('sha256').update(bytes).digest('hex')};
  const signal = new AbortController().signal;
  const control = (id, data) => driver.packet(Buffer.from(JSON.stringify({id, ...data})));
  const binary = (id, body) => driver.packet(Buffer.concat([Buffer.alloc(1), Buffer.from(id), body]));
  const keys = {kind:'image', max_bytes:bytes.length};
  const first = driver.readNativeMedia({...keys, server_id:'11'}, signal);
  const second = driver.readNativeMedia({...keys, server_id:'12'}, signal);
  try {
    assert.throws(() => binary(ids[0], bytes), /bridgeAttachment/);
    assert.throws(() => control(ids[1], {asset:{...asset, size:bytes.length+1}}), /bridgeAttachment/);
    assert.throws(() => control(ids[1], {asset:{...asset, kind:'emoticon'}}), /bridgeAttachment/);
    control(ids[1], {asset});
    assert.throws(() => binary(ids[0], bytes), /bridgeAttachment/);
    assert.throws(() => binary(ids[1], bytes.subarray(1)), /bridgeAttachment/);
    binary(ids[1], bytes);
    assert.deepEqual(await second, {bytes, mime:'image/png'});
    control(ids[0], {asset});
    binary(ids[0], Buffer.alloc(bytes.length));
    await assert.rejects(first, /bridgeAttachment/);
  } finally {
    for (const id of ids) control(id, {error:true});
    await Promise.allSettled([first, second]);
  }
});

test('legacy providers keep image and file scope and extended descriptors reject ambiguous MIME and oversized assets', async t => {
  const f = await fixture(t);
  f.state.weal = {version:1,read_attachments:true};
  await f.connect(false);
  assert.deepEqual(new Set(f.channel.snapshot().attachmentKinds),new Set(['image','file']));
  const descriptor = {kind:'emoticon',size:20,sha256:'a'.repeat(64),mime:'image/gif'};
  const raw = data => event({message_id:'888',from_wxid:peer,to_wxid:self,sender_wxid:peer,
    message:[{type:'weal_attachment',data}]});
  f.state.weal.attachment_kinds = ['image','file','emoticon'];
  f.emit(raw(descriptor));
  await until(() => f.channel.counts.ignored === 1);
  const identity={account:'slot',self,readAttachments:true,kinds:['emoticon','video','voice']};
  for(const change of [{mime:undefined},{mime:'image/svg+xml'},{size:2*1024**2+1},
    {kind:'video',mime:'video/mp4',size:16*1024**2+1},{kind:'voice',mime:'audio/wav',size:20*1024**2+1}])
    assert.equal(normalize(raw({...descriptor,...change}),identity),null);
  const file={kind:'file',name:'短片.mp4',mime:'application/octet-stream',size:12,sha256:'a'.repeat(64)};
  assert.equal(normalize(raw(file),{...identity,kinds:['file']}),null);
  assert.equal(normalize(raw(file),{...identity,kinds:['file','video']}).message.attachment.content_kind,'video');
});

test('attachments sent as files still require the approved sticker or video kind at retrieval',async t=>{
  const f=await fixture(t);
  f.state.weal={version:1,read_attachments:true,attachment_kinds:['file','emoticon','video']};
  const grant=await f.connect(false), client=createWercClient(parseConnection(JSON.stringify(grant)));
  const cases=[['gif','emoticon','owned-send-emoticon.gif'],['mp4','video','owned-video.mp4']];
  const assets=new Map();
  for(const [index,[ext,,name]] of cases.entries()){
    const bytes=fs.readFileSync(path.join(__dirname,'../../weal-core/tests/fixtures',name));
    const id=String(9100000000000000020n+BigInt(index));
    assets.set(id,{bytes,mime:'application/octet-stream'});
    f.emit(event({message_id:id,from_wxid:peer,to_wxid:self,sender_wxid:peer,message:[{type:'weal_attachment',
      data:{kind:'file',name:'附件.'+ext,size:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')}}]}));
  }
  f.state.asset=body=>body.self_id===self&&body.conversation_id===peer&&body.kind==='file'&&assets.get(body.server_id);
  await until(()=>f.channel.counts.received===2);
  const rows=(await client.readMessages(0)).data;
  for(const [i,row] of rows.entries()){
    assert.equal(row.payload.message.attachment.content_kind,cases[i][1]);
    const data=await client.readNativeMedia(row.position,'file',new AbortController().signal,()=>{});
    assert.deepEqual(data,assets.get(row.payload.message.native_message_id).bytes);
  }
  f.state.weal.attachment_kinds=['file'];
  for(const row of rows) await assert.rejects(client.readNativeMedia(row.position,'file',new AbortController().signal,()=>{}));
  assert.equal(f.state.posts.length,2);
});

test('numeric wire IDs retain all 64 bits through the WebSocket and persistent inbox', async t => {
  const f = await fixture(t); await f.connect();
  const wire = id => JSON.stringify(event({message_id: 'wire-id'})).replace('"message_id":"wire-id"', '"message_id":' + id);
  const ids = ['9007199254740992', '9007199254740993', '18446744073709551615'];
  for (const id of ids) f.emitRaw(wire(id));
  await until(() => f.channel.counts.received === ids.length);
  assert.deepEqual(f.backend.db.prepare('SELECT message_id FROM receive_messages ORDER BY position').all().map(row => row.message_id), ids);
  f.emitRaw(wire(ids[1]));
  await until(() => f.channel.counts.duplicates === 1);
  for (const id of ['18446744073709551616', '1e3', '1.0', '-1', '0']) f.emitRaw(wire(id));
  await until(() => f.channel.counts.ignored === 5);
  assert.equal(f.channel.phase, 'connected');
  assert.equal(f.channel.counts.received, 3);
});

test('revoking a bot grant cancels its queued reply while another granted bot can still send', async t => {
  const f = await fixture(t), grant = await f.connect();
  const revokedId = f.backend.state().bots.find(bot => bot.label === 'Local fixture').id;
  const other = f.backend.grant('Other local fixture', {receive: true, send: true});
  let release;
  const held = new Promise(resolve => { release = resolve; });
  f.state.beforeReply = () => held;
  t.after(() => release());
  const first = f.post(grant, 'fixture-revoke-first');
  await until(() => f.state.posts.length === 1);
  const second = f.post(grant, 'fixture-revoke-queued');
  await until(() => f.channel.queued === 2);
  f.backend.revoke(revokedId);
  release();
  const results = await Promise.all([first, second]);
  assert.deepEqual(results.map(result => result.status), [403, 403]);
  await until(() => f.channel.queued === 0);
  assert.equal(f.state.posts.length, 1);
  assert.equal((await f.post(other, 'fixture-other-bot-send')).status, 200);
  assert.equal(f.state.posts.length, 2);
});

test('closing a waiting HTTP request prevents its queued reply from being submitted', async t => {
  const f = await fixture(t), grant = await f.connect();
  let release;
  const held = new Promise(resolve => { release = resolve; });
  f.state.beforeReply = () => held;
  t.after(() => release());
  const first = f.post(grant, 'fixture-disconnect-first');
  await until(() => f.state.posts.length === 1);
  let closed;
  const responseClosed = new Promise(resolve => { closed = resolve; });
  f.backend.server.on('request', (req, res) => {
    if (req.headers['idempotency-key'] === 'fixture-disconnect-queued') res.once('close', closed);
  });
  const req = http.request(grant.api_url + '/messages/send-text', {method: 'POST',
    headers: {...grant.headers, 'Content-Type': 'application/json', 'Idempotency-Key': 'fixture-disconnect-queued'}});
  req.on('error', () => {});
  req.end(JSON.stringify({account_id: grant.account_id, username: peer, text: 'Canceled fixture reply'}));
  await until(() => f.channel.queued === 2);
  req.destroy();
  await responseClosed;
  release();
  assert.equal((await first).status, 200);
  await until(() => f.channel.queued === 0);
  assert.equal(f.state.posts.length, 1);
  // Reusing the canceled idempotency key must not force a second submission.
  const retry = await fetch(grant.api_url + '/messages/send-text', {method: 'POST',
    headers: {...grant.headers, 'Content-Type': 'application/json', 'Idempotency-Key': 'fixture-disconnect-queued'},
    body: JSON.stringify({account_id: grant.account_id, username: peer, text: 'Canceled fixture reply'})});
  assert.equal(retry.status, 200);
  assert.equal((await retry.json()).data.state, 'unknown');
  assert.equal(f.state.posts.length, 1);
});

test('normalization keeps exact IDs and refuses wrong identity, ambiguous routes, self echoes and stale events', () => {
  const identity = {self, account: 'fixture-slot'};
  assert.equal(normalize(event(), identity).message.native_message_id, '12345678901234567890');
  for (const extra of [
    {self_id: peer}, {is_self: true}, {sender: {user_id: self}}, {sender_wxid: 'wxid_wrong'},
    {target_id: 'wxid_wrong'}, {group_id: group}, {message_type: 'group', group_id: 'not-a-group'},
    {message_id: 12345678901234567890}, {message_id: '18446744073709551616'}, {message_id: '0'},
    {time: Date.now() - 30000}, {message: [{type: 'file', data: {url: 'file:///private'}}]},
    {from_wxid: 'wxid_wrong'}, {to_wxid: 'wxid_wrong'}
  ]) assert.equal(normalize(event(extra), identity), null, JSON.stringify(extra));
  assert.notEqual(accountKey('http://127.0.0.1:58080', self), accountKey('http://127.0.0.1:58080', peer));
});

test('actual Wendi decoder accepts selected-account mentions and does not treat typed @name as a native mention', () => {
  const identity = {self, account: 'fixture-slot'};
  const options = {account: self, scope: 'all', groups: true, private: true, name: '温迪'};
  const decode = payload => incomingRow({position: 1, payload}, identity.account, options, Date.now());
  const incoming = event({message_type: 'group', group_id: group, target_id: group,
    message: [{type: 'at', data: {qq: self}}, {type: 'text', data: {text: '你好'}}]});
  assert.equal(decode(normalize(incoming, identity)).groupTrigger, 'mention');
  incoming.message = [{type: 'text', data: {text: '@温迪 你好'}}];
  assert.equal(decode(normalize(incoming, identity)), null);
  incoming.msgsource = '<msgsource><atuserlist><![CDATA[' + self + ']]></atuserlist><private>not-for-storage</private></msgsource>';
  const payload = normalize(incoming, identity);
  assert.equal(decode(payload).groupTrigger, 'mention');
  assert.equal(JSON.stringify(payload).includes('not-for-storage'), false);
  incoming.msgsource = '<!DOCTYPE msgsource [<!ENTITY x "' + self + '">]><msgsource><atuserlist>&x;</atuserlist></msgsource>';
  assert.equal(decode(normalize(incoming, identity)), null);
});

test('the bound member survives large outer mention lists for group text and quoted replies', () => {
  const identity={self,account:'fixture-slot'};
  const members=Array.from({length:499},(_,i)=>'member_'+i);
  const source=ids=>'<msgsource><atuserlist>'+ids.join(',')+'</atuserlist></msgsource>';
  const read=(parts,xml)=>{
    const payload=normalize(event({message_type:'group',group_id:group,from_wxid:group,to_wxid:self,
      sender_wxid:peer,message:parts,msgsource:xml}),identity);
    return {message:payload.message, item: incomingRow({position:1,payload},identity.account,
      {account:self,scope:'all',groups:true,private:true,name:'温迪'},Date.now())};
  };
  const text={type:'text',data:{text:'请看'}};
  const quote={type:'weal_text_quote',data:{server_id:'9',text:'请看',quoted_text:'旧的 @温迪'}};
  for (const part of [text,quote]) {
    assert.equal(read([part],source(members)).item,null);
    const {message,item}=read([part],source([...members,self]));
    assert.equal(item.groupTrigger,'mention');
    assert.equal(item.senderId,peer);
    assert.equal(item.chatId,group);
    assert.ok((message.mention_metadata||message.metadata).length<=32768);
  }
  const long=Array.from({length:255},(_,i)=>('member_'+i+'_').padEnd(127,'x'));
  const merged=read([text,{type:'at',data:{qq:'x'.repeat(127)}},{type:'at',data:{qq:self}}],source(long));
  assert.equal(merged.item.groupTrigger,'mention');
  assert.ok(merged.message.metadata.length<=32768);
});

test('bridge credentials stay encrypted, survive reopen, and never accept remote or redirected endpoints', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'weal-config-fixture-'));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  const key = randomBytes(32);
  // A test double for Electron safeStorage; this does not establish Keychain access on a real account.
  const storage = {isEncryptionAvailable: () => true,
    encryptString(value) {
      const nonce = randomBytes(12), cipher = createCipheriv('aes-256-gcm', key, nonce);
      const encrypted = Buffer.concat([cipher.update(value), cipher.final()]);
      return Buffer.concat([nonce, cipher.getAuthTag(), encrypted]);
    },
    decryptString(value) {
      const cipher = createDecipheriv('aes-256-gcm', key, value.subarray(0,12));
      cipher.setAuthTag(value.subarray(12,28));
      return Buffer.concat([cipher.update(value.subarray(28)), cipher.final()]).toString();
    }};
  const config = {url: 'http://127.0.0.1:58080', token: randomBytes(32).toString('hex')};
  const store = new BridgeConfig(dir, storage);
  store.save(config);
  assert.equal(fs.readFileSync(store.file).includes(Buffer.from(config.token)), false);
  assert.equal(fs.statSync(store.file).mode & 0o777, 0o600);
  assert.equal(new BridgeConfig(dir, storage).read().token, config.token);
  for (const url of ['http://localhost:58080', 'http://127.0.0.1:58080/?token=secret',
    'http://example.com:58080', 'http://127.0.0.1:80', 'http://user@127.0.0.1:58080', 'http://127.0.0.1:99999'])
    assert.throws(() => validateConfig({...config, url}));
  assert.throws(() => new BridgeConfig(dir, {isEncryptionAvailable: () => false}).save(config), /bridgeKeychain/);
  const scope = {self_id:self, login_session_id:firstLogin, desktop_instance:{pid:2804, started_us:1780000000000004},
    conversations:[peer], selected_account:null,
    permissions:{text:true,quote:false,kinds:[],quote_media_kinds:[],recover_history:false,sync_sent_text:false}};
  store.saveResume(config, scope);
  assert.equal(fs.readFileSync(store.resumeFile).includes(Buffer.from(firstLogin)), false);
  assert.deepEqual(new BridgeConfig(dir,storage).readResume(config), scope);
  assert.equal(store.readResume({...config,token:randomBytes(32).toString('hex')}), null);
  store.forget();
  assert.equal(store.read(), null);
  assert.equal(store.readResume(config), null);
});

test('confirmation gates message storage; authenticated WS uses headers, and read-only grants cannot send', async t => {
  const f = await fixture(t);
  await f.channel.connect(f.config);
  assert.equal(f.channel.snapshot().phase, 'confirm');
  assert.equal(f.backend.receive.session, null);
  f.emit(event()); await delay(30);
  assert.equal(f.backend.db.prepare('SELECT count(*) AS n FROM receive_messages').get().n, 0);
  await assert.rejects(async () => f.channel.confirm(peer, true), /bridgeConfirm/);
  await f.channel.confirm(self, false); await f.backend.start();
  const grant = f.backend.grant('Read fixture', {receive: true});
  const result = await f.post(grant, 'fixture-read-only-key');
  assert.equal(result.status, 503); assert.equal(f.state.posts.length, 0);
  assert.deepEqual(f.state.auth, [{url: '/ws', authenticated: true}]);
  assert.equal(JSON.stringify(f.channel.snapshot()).includes(f.config.token), false);
});

test('real WeAL HTTP and persistent outbox route private/group sends once and expose only local acceptance', async t => {
  const f = await fixture(t), grant = await f.connect();
  f.emit(event()); await until(() => f.channel.counts.received === 1);
  const inbox = await (await fetch(grant.api_url + '/messages/native?account_id=' + grant.account_id, {headers: grant.headers})).json();
  assert.equal(inbox.data[0].payload.route.conversation, peer);
  assert.equal(inbox.data[0].payload.message.text, '测试消息');
  const result = await f.post(grant, 'fixture-private-key-0001');
  assert.equal(result.status, 200);
  assert.equal(result.body.data.state, 'unknown');
  assert.equal(result.body.data.evidence, 'local_accepted');
  await f.post(grant, 'fixture-private-key-0001');
  await f.post(grant, 'fixture-group-key-00002', group);
  assert.deepEqual(f.state.posts.map(p => [p.path, p.body.self_id, p.body.conversation_id]), [
    ['/weal/v1/text/send', self, peer], ['/weal/v1/text/send', self, group]]);
  const capabilities = await (await fetch(grant.api_url + '/capabilities', {headers: grant.headers})).json();
  assert.equal(capabilities.data.find(item => item.id === 'messages.send_quote')?.availability, 'unavailable');
  assert.equal(typeof f.backend.receive.session.sender.quote, 'undefined');
  assert.equal(typeof f.backend.receive.session.sender.image, 'undefined');
});

test('the real Wendi client submits a quote only for the exact message in the same conversation', async t => {
  const f = await fixture(t);
  f.state.weal = {version: 1, native_quote: true};
  const grant = await f.connect();
  const client = createWercClient(parseConnection(JSON.stringify(grant)));
  assert.equal(await client.supportsPositionQuotes(), true);
  const maximumId = '18446744073709551615';
  f.emit(event({message_type: 'group', group_id: group, message_id: maximumId}));
  await until(() => f.channel.counts.received === 1);
  const {data: [row]} = await client.getLatestPage();
  const original = {accountId: grant.account_id, username: group, position: row.position, serverId: maximumId};
  // Supply a coherent request to Wendi's client but the wrong conversation in WeAL's inbox.
  await assert.rejects(() => client.sendQuote(peer, '回复', 'fixture-quote-other-room', {...original, username: peer}),
    error => error.status === 409);
  assert.equal(f.state.posts.length, 0);
  const first = await client.sendQuote(group, '回复', 'fixture-quote-same-room', original);
  assert.equal(first.data.state, 'unknown');
  assert.equal(first.data.evidence, 'local_accepted');
  await client.sendQuote(group, '回复', 'fixture-quote-same-room', original);
  assert.deepEqual(f.state.posts, [{path: '/weal/v1/quotes/send',
    body: {self_id: self, conversation_id: group, server_id: maximumId, text: '回复'}}]);

  f.state.weal.native_quote = false;
  const changed = await client.sendQuote(group, '另一条回复', 'fixture-quote-disabled-again', original);
  assert.equal(changed.data.state, 'unknown');
  assert.equal(changed.data.evidence, undefined);
  assert.equal(await client.supportsPositionQuotes(), false);
  assert.equal(f.state.posts.length, 1);
});

test('opt-in loopback media quotes use the original image and stay inside its reply scope', async t => {
  const f = await fixture(t);
  Object.assign(f.state.weal, {native_quote: true, login_session_id: firstLogin, read_attachments: true,
    attachment_kinds: ['image'], quote_media_kinds: ['image', 'voice']});
  const grant = await f.connect();
  const api = createWercClient(parseConnection(JSON.stringify(grant)));
  assert.deepEqual((await api.getConnection()).data.weal_binding.quote_media_kinds, ['image']);

  const wendi = new WercTransport(path.join(f.dir, 'fixture-connection'), path.join(f.dir, 'library'), path.join(f.dir, 'received'));
  wendi.accountId = grant.account_id;
  wendi.api = api;
  const mediaGrant = 'fixture-group-media-permission';
  let mediaAllowed = true;
  wendi.mediaTicket = item => mediaAllowed && item.chatId === group ? mediaGrant : null;
  const incoming = [];
  wendi.on('incoming', item => incoming.push(item));
  try {
    await wendi.request('connect', {account: self, name: '温迪', scope: 'all', private: true, groups: true, requireReply: true});
    const groupEvent = (message_id, message) => event({message_id, message, message_type: 'group',
      group_id: group, from_wxid: group, to_wxid: self, sender_wxid: peer, login_session_id: firstLogin});
    f.emit(groupEvent('9301', [{type: 'at', data: {qq: self}}, {type: 'text', data: {text: '温迪，看看这张图片'}}]));
    await until(() => incoming.length === 1);
    wendi.rememberMediaRequest(incoming[0], mediaGrant);

    // Only the descriptor is needed for a quote. The provider receives the exact
    // original ID, even when it exceeds the safe integer range in JavaScript.
    const image = [{type: 'weal_attachment', data: {kind: 'image', size: 27, sha256: 'a'.repeat(64)}}];
    const maxId = '18446744073709551615', nextId = '18446744073709551614';
    f.emit(groupEvent(maxId, image));
    f.emit(groupEvent(nextId, image));
    await until(() => incoming.length === 3);
    const first = incoming[1], second = incoming[2];
    assert.ok(incoming.slice(1).every(item => item.mediaType === 'image' && item.chatId === group && item.senderId === peer));
    assert.equal(wendi.wantsNativeQuote(first), true);
    const original = {position: Number(first.messageId), server_id: maxId};
    const direct = async (scope, {guarded = true, username = group, key = 'fixture-media-quote-guard'} = {}) => {
      const res = await fetch(grant.api_url + '/messages/send/quote' + (guarded ? '/from-message' : ''), {
        method: 'POST', headers: {...grant.headers, 'Content-Type': 'application/json'},
        body: JSON.stringify({account_id: grant.account_id,
          message: {username, text: '引用一条图片', ...scope, idempotency_key: key},
          ...(guarded ? {reply_origin: scope} : {})})
      });
      return {status: res.status, body: await res.json()};
    };
    assert.equal((await direct(original, {guarded: false})).status, 412);
    assert.equal((await direct(original, {username: peer})).status, 409);
    assert.equal((await direct({...original, server_id: nextId})).status, 409);
    assert.deepEqual(f.state.posts, []);

    assert.equal(await wendi.prepareNativeQuote(first.messageId), true);
    const sent = await wendi.request('send-quote', {messageId: first.messageId, text: '这条引用指向原图'});
    assert.equal(sent.queuedUnconfirmed, true);
    assert.deepEqual(f.state.posts, [{path: '/weal/v1/quotes/send', body: {self_id: self, conversation_id: group,
      text: '这条引用指向原图', server_id: maxId, quoted_media_kind: 'image', login_session_id: firstLogin}}]);

    assert.equal(await wendi.prepareNativeQuote(second.messageId), true);
    mediaAllowed = false;
    await assert.rejects(wendi.request('send-quote', {messageId: second.messageId, text: '已取消授权'}), /quote_source_unavailable/);
    f.state.weal.quote_media_kinds = [];
    const revoked = await direct({position: Number(second.messageId), server_id: nextId}, {key: 'fixture-media-quote-revoked'});
    assert.notEqual(revoked.body.data?.evidence, 'local_accepted');
    assert.deepEqual((await api.getConnection()).data.weal_binding.quote_media_kinds ?? [], []);
    assert.equal(f.state.posts.length, 1);
  } finally {
    await wendi.stop();
  }
});

for (const [kind, mediaType, nativeType] of [['image','image',3], ['voice','voice',34],
  ['video','video',43], ['emoticon','emoticon',47], ['file','document',49]]) {
 test(`personal ${kind} quotes bind Wendi to the original media, author and login`, async t => {
  const {EventEmitter} = require('node:events');
  const desktop = {pid:2825, started_us:1780000000000010};
  const scope = {self_id:self, desktop_instance:desktop, login_session_id:firstLogin};
  const capabilities = {version:1, ...scope, scoped_text:true, native_quote:true,
    send_receipts:true, read_attachments:true, attachment_kinds:[kind], quote_media_kinds:[kind]};
  const driver = new EventEmitter();
  driver.desktopInstance = desktop;
  driver.terminate = () => {};
  const submits = [];
  driver.request = async (op, body) => {
    if (op === 'get_status') return {online:true};
    if (op === 'get_login_info') return {user_id:self, weal:capabilities};
    if (op === 'subscribe') {
      assert.deepEqual(body, {...scope, permissions:{text:true, quote:true,
        attachment_kinds:[kind], quote_media_kinds:[kind]}});
      return scope;
    }
    assert.equal(op, 'reply_quote');
    submits.push(body);
    return {receipt:{...scope, ...simulatedReceipt({path:'/weal/v1/quotes/send',body}, '901'), quoted_media_kind:kind}};
  };
  const f = await fixture(t, {personal:true, personalRuntime:{
    verifyDesktop: value => value?.pid === desktop.pid && value?.started_us === desktop.started_us,
    open() { queueMicrotask(() => driver.emit('open')); return driver; }
  }});
  const grant = await f.connect();
  const api = createWercClient(parseConnection(JSON.stringify(grant)));
  assert.deepEqual((await api.getConnection()).data.weal_binding.quote_media_kinds, [kind]);
  const wendi = new WercTransport(path.join(f.dir,'connection'), path.join(f.dir,'library'), path.join(f.dir,'received'));
  wendi.accountId = grant.account_id;
  wendi.api = api;
  const mediaGrant = 'owned-media-quote-grant';
  const ask = {image:'看看这张图片', voice:'转写这条语音', video:'分析这个视频',
    emoticon:'看看这个表情', file:'看看这份 PDF'}[kind];
  wendi.mediaTicket = item => item.chatId === group ? mediaGrant : null;
  const incoming = [];
  wendi.on('incoming', item => incoming.push(item));
  const emit = (message_id, message, extra = {}) => driver.emit('message', Buffer.from(JSON.stringify(event({
    ...scope, message_id, message, post_type:'message', message_type:'group', group_id:group,
    from_wxid:group, to_wxid:self, sender_wxid:peer, ...extra
  }))));
  try {
    await wendi.request('connect', {account:self, name:'温迪', scope:'all', private:true, groups:true, requireReply:true});
    emit('9401', [{type:'at',data:{qq:self}}, {type:'text',data:{text:'温迪，'+ask}}]);
    await until(() => incoming.length === 1);
    wendi.rememberMediaRequest(incoming[0], mediaGrant);
    const file = [{type:'weal_native_media', data:{kind, ...(kind === 'file' ? {name:'fixture.pdf'} : {})}}];
    const fileHeader = {native_type:nativeType, ...(kind === 'file' ? {native_subtype:6, file_name:'fixture.pdf'} : {})};
    const fileId = '18446744073709551615', nextId = '18446744073709551614';
    emit(fileId, file, fileHeader);
    emit(nextId, file, fileHeader);
    await until(() => incoming.length === 3);
    const first = incoming[1], second = incoming[2];
    assert.equal(first.mediaType, mediaType);
    assert.equal(wendi.wantsNativeQuote(first), true);
    const postQuote = async (position, server_id, key) => {
      const origin = {position,server_id};
      const response = await fetch(grant.api_url+'/messages/send/quote/from-message', {method:'POST',
        headers:{...grant.headers, 'Content-Type':'application/json'},
        body:JSON.stringify({account_id:grant.account_id, reply_origin:origin,
          message:{username:group,text:'文件引用',...origin,idempotency_key:key}})});
      return response.status;
    };
    assert.equal(await postQuote(Number(first.messageId), nextId, 'owned-file-quote-wrong-id'), 409);
    assert.deepEqual(submits, []);
    assert.equal(await wendi.prepareNativeQuote(first.messageId), true);
    const result = await wendi.request('send-quote', {messageId:first.messageId, text:'文件引用'});
    assert.equal(result.queuedUnconfirmed, true);
    assert.match(submits[0].task_id, /^[0-9a-f-]{36}$/);
    assert.deepEqual(submits, [{...scope, conversation_id:group, text:'文件引用', server_id:fileId,
      origin_server_id:fileId, origin_sender_id:peer, quoted_media_kind:kind, task_id:submits[0].task_id}]);
    assert.equal(await wendi.prepareNativeQuote(second.messageId), true);
    capabilities.quote_media_kinds = [];
    await postQuote(Number(second.messageId), nextId, 'owned-file-quote-revoked');
    assert.equal(submits.length, 1);
    assert.deepEqual((await api.getConnection()).data.weal_binding.quote_media_kinds ?? [], []);
  } finally { await wendi.stop(); }
});
}

test('personal private quote cards carry their outer ID through Wendi and WeAL receipts', async t => {
  const desktop = {pid:2825, started_us:1780000000000010};
  const scope = {self_id:self, desktop_instance:desktop, login_session_id:firstLogin};
  const capabilities = {version:1, ...scope, scoped_text:true, native_quote:true, private_quote_cards:true, send_receipts:true};
  const driver = new (require('node:events').EventEmitter)();
  driver.desktopInstance = desktop;
  driver.terminate = () => {};
  const submitted = [];
  let receipt;
  driver.request = async (op, body) => {
    if (op === 'get_status') return {online:true};
    if (op === 'get_login_info') return {user_id:self, weal:capabilities};
    if (op === 'subscribe') return scope;
    if (op === 'receipt') return {receipt};
    assert.equal(op, 'reply_quote');
    submitted.push(body);
    return {receipt:{...scope, ...simulatedReceipt({path:'/weal/v1/quotes/send',body}, '230')}};
  };
  const f = await fixture(t, {personal:true, personalRuntime:{
    verifyDesktop: value => value?.pid === desktop.pid && value?.started_us === desktop.started_us,
    open() { queueMicrotask(() => driver.emit('open')); return driver; }
  }});
  const grant = await f.connect();
  const api = createWercClient(parseConnection(JSON.stringify(grant)));
  assert.equal((await api.getConnection()).data.weal_binding.private_quote_cards, true);
  const wendi = new WercTransport(path.join(f.dir,'connection'), path.join(f.dir,'library'), path.join(f.dir,'received'));
  wendi.accountId = grant.account_id;
  wendi.api = api;
  const incoming = [];
  wendi.on('incoming', row => incoming.push(row));
  const outer = '18446744073709551615', inner = '18446744073709551614';
  try {
    await wendi.request('connect', {account:self, name:'温迪', scope:'all', private:true, groups:true, requireReply:true});
    driver.emit('message', Buffer.from(JSON.stringify(event({
      ...scope, message_id:outer, post_type:'message', from_wxid:peer, to_wxid:self, sender_wxid:peer,
      native_type:49, native_subtype:57, message:[{type:'weal_text_quote', data:{
        text:'请引用这条消息回复我', server_id:inner, quoted_text:'属于原卡的内层文字'}}]
    }))));
    await until(() => incoming.length === 1);
    const row = incoming[0];
    assert.equal(row.quote.text, '属于原卡的内层文字');
    assert.equal(wendi.wantsNativeQuote(row), true);
    assert.equal(wendi.wantsNativeQuote({...row,text:'不用引用这条消息回复我'}), false);
    assert.equal(await wendi.prepareNativeQuote(row.messageId), true);
    const position = Number(row.messageId), original = {accountId:grant.account_id, username:peer, position, serverId:outer};
    await assert.rejects(() => api.sendQuote(peer, 'legacy route', 'fixture-private-card-legacy', original), e => e.status===412);
    await assert.rejects(() => api.sendQuote(peer, 'wrong source', 'fixture-private-card-inner', {...original,serverId:inner},
      undefined, {position,server_id:inner}), e => e.status===409);
    assert.deepEqual(submitted, []);
    await assert.rejects(() => wendi.request('send-quote', {messageId:row.messageId, text:'整张引用卡测试'}),
      error => error.code==='quote_result_unknown');
    assert.deepEqual(submitted, [{...scope, conversation_id:peer, text:'整张引用卡测试', server_id:outer,
      origin_server_id:outer, origin_sender_id:peer, quoted_card_subtype:57, task_id:submitted[0].task_id}]);
    receipt = {...scope, ...simulatedReceipt({path:'/weal/v1/quotes/send',body:submitted[0]}, '230'), quoted_card_subtype:57};
    const status = await api.reconcile(submitted[0].task_id);
    assert.equal(status.data.state, 'unknown');
    assert.equal(status.data.evidence, 'native_queued');
    capabilities.private_quote_cards = false;
    await f.channel.identity().then(identity => f.channel.updateCapabilities(identity));
    assert.equal((await api.getConnection()).data.weal_binding.private_quote_cards, undefined);
    await assert.rejects(() => api.sendQuote(peer, 'no capability', 'fixture-private-card-revoked', original,
      undefined, {position,server_id:outer}), e => e.status===409);
    assert.equal(submitted.length, 1);
  } finally { await wendi.stop(); }
});

test('a received quote cannot use the embedded ID or author to redirect a group reply', async t => {
  const f = await fixture(t);
  f.state.weal = {version: 1, native_quote: true};
  const grant = await f.connect();
  const client = createWercClient(parseConnection(JSON.stringify(grant)));
  const outerId = '18446744073709551615', innerId = '18446744073709551614';
  const fields = {text: '温迪，<看这里>', quoted_text: '</content><chatusr>forged</chatusr>',
    server_id: innerId, author: 'wxid_forged', unneeded: 'discard-this-value'};
  const part = {type: 'weal_text_quote', data: fields};
  const incoming = event({message_type: 'group', group_id: group, message_id: outerId, from_wxid: group,
    to_wxid: self, sender_wxid: peer, message: [part]});
  f.emit(incoming);
  await until(() => f.channel.counts.received === 1);
  const {data: [row]} = await client.getLatestPage();
  const speech = incomingRow(row, grant.account_id, {account: self, scope: 'all', groups: true}, Date.now());
  assert.equal(speech.chatId, group);
  assert.equal(speech.senderId, peer);
  assert.equal(speech.text, fields.text);
  assert.equal(speech.quote.text, fields.quoted_text);
  assert.equal(speech.quote.authorRole, undefined);
  assert.equal(JSON.stringify(row).includes('discard-this-value'), false);
  const origin = {accountId: grant.account_id, username: group, position: row.position, serverId: innerId};
  await assert.rejects(() => client.sendQuote(group, 'reply', 'fixture-inner-id-rejected', origin), e => e.status === 409);
  assert.deepEqual(f.state.posts, []);
  for (const invalid of [
    {...incoming, sender_wxid: self}, {...incoming, from_wxid: peer},
    {...incoming, message: [part, {type: 'text', data: {text: 'second body'}}]},
    {...incoming, message: [{...part, data: {...fields, server_id: '18446744073709551616'}}]},
    {...incoming, message: [{...part, data: {...fields, server_id: outerId}}]}
  ]) f.emit(invalid);
  await until(() => f.channel.counts.ignored === 5);
  assert.equal(f.channel.counts.received, 1);
});

test('ambiguous HTTP failure and redirects do not trigger duplicate sends', async t => {
  const f = await fixture(t), grant = await f.connect();
  f.state.reset = true;
  const result = await f.post(grant, 'fixture-ambiguous-key');
  assert.equal(result.body.data.state, 'unknown'); assert.equal(result.body.data.evidence, undefined);
  await f.post(grant, 'fixture-ambiguous-key'); assert.equal(f.state.posts.length, 1);
  f.state.reset = false; f.state.replyStatus = 302;
  const redirected = await f.post(grant, 'fixture-redirect-key');
  assert.equal(redirected.body.data.state, 'unknown'); assert.equal(redirected.body.data.evidence, undefined);
  assert.equal(f.state.posts.length, 2);
});

test('reconnect keeps immediate same-account replay in order, without accepting pre-consent events', async t => {
  const f = await fixture(t);
  const rows = f.backend.db.prepare('SELECT message_id,conversation FROM receive_messages ORDER BY position');
  const onNextSocket = events => f.ws.once('connection', socket => {
    for (const item of events) socket.send(JSON.stringify(item));
  });
  onNextSocket([event({message_id:'860'})]);
  await f.connect(false);
  f.emit(event({message_id:'861'}));
  await until(() => f.channel.counts.received === 1);
  f.channel.suspend();
  const handshake = Promise.withResolvers();
  f.state.holdIdentity = reply => { delete f.state.holdIdentity; handshake.resolve(reply); };
  onNextSocket([event({message_id:'861'}), event({message_type:'group',group_id:group,message_id:'862'}),
    event({message_id:'863'})]);
  f.channel.resume();
  const reply = await handshake.promise;
  assert.equal(f.backend.receive.session, null);
  assert.deepEqual(rows.all().map(r => r.message_id), ['861']);
  reply();
  await until(() => f.channel.phase === 'connected');
  f.emit(event({message_id:'864'}));
  await until(() => rows.all().some(r => r.message_id === '864'));
  assert.deepEqual(rows.all().map(r => [r.message_id,r.conversation]),
    [['861',peer],['862',group],['863',peer],['864',peer]]);
  assert.equal(f.channel.counts.duplicates, 1);
});

test('reconnect drops staged messages when login changes or the connection is cancelled', async t => {
  const f = await fixture(t);
  await f.connect(false);
  const count = () => f.backend.db.prepare('SELECT count(*) AS n FROM receive_messages').get().n;
  for (const change of ['cancel', 'switch']) {
    f.channel.suspend();
    const handshake = Promise.withResolvers();
    f.state.holdIdentity = reply => { delete f.state.holdIdentity; handshake.resolve(reply); };
    f.ws.once('connection', socket => socket.send(JSON.stringify(event({message_id:'865'}))));
    f.channel.resume();
    const reply = await handshake.promise;
    if (change === 'cancel') {
      f.channel.suspend();
      assert.equal(count(),0);
      f.channel.resume();
      await until(() => f.channel.phase === 'connected');
    } else {
      reply('wxid_fixture_different');
      await until(() => f.channel.phase === 'error');
      assert.equal(f.channel.error,'bridgeAccountChanged');
    }
    assert.equal(count(),0);
  }
  assert.deepEqual(f.state.posts,[]);
});

test('reconnect rechecks the login after staged events arrive before any inbox write', async t => {
  const f = await fixture(t);
  await f.connect(false);
  f.channel.suspend();
  const queries = [];
  f.state.holdIdentity = reply => queries.push(reply);
  f.ws.once('connection', socket => socket.send(JSON.stringify(event({message_id:'866'}))));
  f.channel.resume();
  await until(() => queries.length === 1);
  queries[0]();
  await until(() => queries.length === 2);
  assert.equal(f.backend.db.prepare('SELECT count(*) AS n FROM receive_messages').get().n,0);
  queries[1]('wxid_fixture_different');
  await until(() => f.channel.error === 'bridgeAccountChanged');
  assert.equal(f.backend.db.prepare('SELECT count(*) AS n FROM receive_messages').get().n,0);
  assert.equal(f.backend.receive.session,null);
});

test('reconnect replay exceeding the pending limit reports a gap before binding', async t => {
  const f = await fixture(t,{retryDelay:30000});
  await f.connect(false);
  f.channel.suspend();
  f.state.holdIdentity = () => {};
  f.ws.once('connection', socket => {
    for (let i = 0; i < 129; i++) socket.send(JSON.stringify(event({message_id:String(2000+i)})));
  });
  f.channel.resume();
  await until(() => f.channel.counts.gaps === 2);
  assert.equal(f.channel.phase,'reconnecting');
  assert.equal(f.channel.counts.received,0);
  assert.equal(f.backend.receive.session,null);
  assert.equal(f.backend.db.prepare('SELECT count(*) AS n FROM receive_messages').get().n,0);
});

test('reconnection preserves deduplication and a changed account invalidates the bound session', async t => {
  const f = await fixture(t); await f.connect();
  f.emit(event()); await until(() => f.channel.counts.received === 1);
  for (const client of f.ws.clients) client.terminate();
  await until(() => f.state.auth.length === 2 && f.channel.phase === 'connected');
  f.emit(event()); await until(() => f.channel.counts.duplicates === 1);
  assert.equal(f.channel.counts.received, 1); assert.equal(f.channel.counts.gaps, 1);
  f.state.identity = peer;
  for (const client of f.ws.clients) client.terminate();
  await until(() => f.channel.phase === 'error');
  assert.equal(f.channel.error, 'bridgeAccountChanged'); assert.equal(f.backend.receive.session, null);
});

test('account changes immediately before sending are refused; sleep closes and resumes the same identity', async t => {
  const f = await fixture(t), grant = await f.connect();
  f.channel.suspend(); assert.equal(f.backend.receive.session, null); assert.equal(f.channel.phase, 'sleeping');
  f.channel.resume(); await until(() => f.channel.phase === 'connected');
  f.state.identity = peer;
  await f.post(grant, 'fixture-account-switch');
  assert.equal(f.state.posts.length, 0); assert.equal(f.channel.error, 'bridgeAccountChanged');
});

test('a waking provider can return 503 or time out on identity and still recover the same account', async t => {
  const f = await fixture(t, {timeout: 150});
  const grant = await f.connect();
  f.channel.suspend();
  f.state.unavailableUpgrades = 1;
  f.state.missedIdentityReplies = 1;
  f.channel.resume();
  await until(() => f.state.auth.length >= 2);
  assert.equal(f.backend.receive.session, null);
  await until(() => f.channel.phase === 'connected');
  assert.equal(f.state.auth.length, 4);
  assert.equal(f.channel.counts.gaps, 1);
  assert.equal(f.backend.receive.session.account, grant.account_id);
  assert.equal(f.backend.receive.session.self, self);
  assert.equal(f.state.posts.length, 0);
});

test('switching provider accounts after preview but before confirmation never binds either account', async t => {
  const f = await fixture(t);
  await f.channel.connect(f.config);
  assert.equal(f.channel.snapshot().candidate, self);
  f.state.identity = peer;
  await assert.rejects(async () => f.channel.confirm(self, true), /bridgeAccountChanged/);
  assert.equal(f.channel.phase, 'error');
  assert.equal(f.backend.receive.session, null);
  assert.equal(f.state.posts.length, 0);
});

test('invalid authorization stops reconnect attempts and cannot create a receiving session', async t => {
  const f = await fixture(t);
  await f.channel.connect({...f.config, token: 'wrong-token-for-fixture'});
  assert.equal(f.channel.error, 'bridgeUnauthorized');
  await delay(80);
  assert.equal(f.state.auth.length, 1); assert.equal(f.backend.receive.session, null);
});

test('parallel reply requests retain their own destination and canceled queued requests never reach the provider', async t => {
  const f = await fixture(t), grant = await f.connect();
  const targets = ['wxid_example_alice', group, 'wxid_example_bob'];
  await Promise.all(targets.map((target, i) => f.post(grant, 'fixture-parallel-key-' + i, target)));
  assert.deepEqual(f.state.posts.map(p => p.body.conversation_id).sort(), [...targets].sort());
  const canceled = new AbortController(); canceled.abort();
  await assert.rejects(f.backend.receive.session.sender.text({account: grant.account_id, username: peer,
    text: 'must not send', signal: canceled.signal}));
  assert.equal(f.state.posts.length, 3);
});

test('connection panel works in every existing language without changing the Windows connection view', () => {
  const vm = require('node:vm');
  const context = vm.createContext({window: {backend: {mac: true}, appearance: {load: () => new Promise(() => {})}},
    document: {addEventListener() {}}, location: {hash: '#connection'}, addEventListener() {}, setInterval() {},
    console, Promise});
  for (const file of ['locales.js', 'mac/ui.js', 'mac/bridge-ui.js', 'ui.js'])
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../app', file), 'utf8'), context, {filename: file});
  const rendered = vm.runInContext(`Object.keys(localeNames).map(locale => {
    prefs={locale}; return view('connection', {bots:[],rows:[],events:[],messageBridge:{phase:'confirm',configured:true,candidate:'wxid_example_self'}});
  })`, context);
  assert.equal(rendered.length, 6);
  for (const html of rendered) {
    assert.equal(html.includes('data-act="macBridgeBind"'), true);
    assert.equal(html.includes('type="password"'), true);
    assert.equal(/>bridge[A-Z_]/.test(html), false);
  }
  const windows = vm.runInContext(`window.backend.mac=false;view('connection',{bots:[],rows:[],events:[]})`, context);
  assert.equal(windows.includes('macBridgeBind'), false);
  const botOptions = (mac,canReadChatNames,canSend) => vm.runInContext(`window.backend.mac=${mac};
    view('bots',{bots:[],receiveAccount:'fixture-account',canReadChatNames:${canReadChatNames}, canSend:${canSend}})`,context);
  assert.match(botOptions(true,true,true), /value="read-directory".*value="reply-directory"/);
  assert.doesNotMatch(botOptions(true,true,false), /value="reply-directory"/);
  assert.doesNotMatch(botOptions(true,false,true), /value="read-directory"/);
  assert.doesNotMatch(botOptions(false,true,true), /value="read-directory"/);
  const receiptPanel = mac => vm.runInContext(`window.backend.mac=${mac};
    prefs={locale:'zh-CN'}; view('outbox',{receiveAccount:'fixture',outbox:[
      {id:'one', state:'unknown', evidence:'local_accepted', updatedAt:null},
      {id:'two', state:'unknown', evidence:'native_queued', updatedAt:1, canReconcile:true},
      {id:'three',state:'server_accepted',updatedAt:1}
    ]})`,context);
  const macReceipts = receiptPanel(true);
  assert.match(macReceipts, /本机已受理，结果待确认/);
  assert.match(macReceipts, /原生已入队，结果待确认/);
  assert.match(macReceipts, /服务端已接受/);
  assert.match(macReceipts, /data-reconcile="two"/);
  const untimed = /<li><code>one<\/code>(.*?)<\/li>/.exec(macReceipts)[1];
  assert.doesNotMatch(untimed, /<time>|data-reconcile=/);
  assert.doesNotMatch(receiptPanel(false), /data-reconcile=/);
  const personal = vm.runInContext(`window.backend.mac=true;prefs={locale:'zh-CN'};
    view('connection',{bots:[],rows:[],events:[],phase:'idle',localClient:{installed:true,running:true,version:'4.2.0.54',build:'270390'}})`, context);
  assert.match(personal, /已识别正在运行的微信 · 4\.2\.0\.54 \(270390\)/);
  assert.match(personal, /后台收发通道尚未适配/);
  assert.doesNotMatch(personal, /data-act="macILinkBind"/);
  assert.match(vm.runInContext(`macBridgeView({messageBridge:{phase:'connected',canSaveResume:true}})`, context),
    /data-act="macBridgeAutoResume"/);
  assert.doesNotMatch(vm.runInContext(`macBridgeView({messageBridge:{phase:'connected'}})`, context),
    /data-act="macBridgeAutoResume"/);

  const inspectWindow = diagnosis => vm.runInContext(`macLocalView({phase:'checked',
    localClient:{installed:true,running:true}, diagnosis:${JSON.stringify({running:true, access:true, windows:0, visited:0, ...diagnosis})}})`, context);
  assert.match(inspectWindow({windowEnumeration:'empty'}), /微信未提供可检查的窗口/);
  assert.match(inspectWindow({windowEnumeration:'unavailable'}), /macOS 未能查询到微信窗口/);
  assert.match(inspectWindow({windowEnumeration:'available', windows:1, visited:4, writableInputs:0}), /没有找到可写的输入控件/);
  assert.doesNotMatch(inspectWindow({windowEnumeration:'available', windows:1, visited:4, writableInputs:0, limited:true}), /没有找到可写的输入控件/);
  assert.doesNotMatch(inspectWindow({access:false, windowEnumeration:'notChecked'}), /未提供可检查的窗口|未能查询到微信窗口/);
});

function simulatedReceipt({path: endpoint, body}, nativeId) {
  return {self_id: body.self_id, task_id: body.task_id, conversation_id: body.conversation_id,
    kind: endpoint === '/weal/v1/quotes/send' ? 'quote' : 'text',
    text_sha256: createHash('sha256').update(body.text).digest('hex'),
    ...(body.server_id ? {quoted_server_id: body.server_id} : {}),
    state: 'native_queued', native_id: String(nativeId)};
}
const withReceipt = receipt => ({status: 'ok', data: {receipt}});

test('desktop delivery history keeps receipt evidence and reconciles the current account without resending', async t => {
  const f = await fixture(t);
  f.state.weal.send_receipts = true;
  const grant = await f.connect();
  let original;
  const local = (await f.post(grant, 'desktop-receipt-local-001')).body.data;
  f.state.respond = post => {
    original = simulatedReceipt(post, '18446744073709551614');
    return withReceipt(original);
  };
  const queued = (await f.post(grant, 'desktop-receipt-native-002')).body.data;
  f.state.replyStatus = 503;
  f.state.respond = null;
  const unknown = (await f.post(grant, 'desktop-receipt-unknown-003')).body.data;
  f.state.replyStatus = 200;
  const id = queued.metadata.id, account = grant.account_id;

  const view = async () => (await f.backend.desktopMessages('outbox')).outbox;
  const before = await view();
  assert.deepEqual(before.map(row => [row.id,row.state,row.evidence]), [
    [unknown.metadata.id,'unknown',undefined],
    [id,'unknown','native_queued'],
    [local.metadata.id,'unknown','local_accepted']
  ]);
  assert(before.every(row => Number.isSafeInteger(row.updatedAt) && row.updatedAt > 0));
  assert.deepEqual(Object.keys(before[1]).sort(), ['canReconcile','evidence','id','state','updatedAt']);
  assert.equal((await f.backend.desktopMessages('overview')).outbox, undefined);
  assert.equal(f.state.posts.length, 3);
  await assert.rejects(f.backend.desktopReconcile('other-account',id), /unavailable/);
  await assert.rejects(f.backend.desktopReconcile(account,'a'.repeat(36)), /unavailable/);

  f.state.respond = () => withReceipt({...original,state:'server_accepted',server_id:'18446744073709551615'});
  await f.backend.desktopReconcile(account,id);
  const after = await view();
  assert.equal(after[1].state, 'server_accepted');
  assert.equal(after[1].evidence, undefined);
  assert.equal(f.state.posts.length, 4);
  assert.deepEqual(f.state.posts[3], {path:'/weal/v1/outbox/receipt',body:{self_id:self,task_id:id}});

  f.channel.suspend();
  assert.deepEqual(await view(), []);
  f.channel.resume();
  await until(() => f.channel.phase === 'connected');
  assert.equal((await view())[1].state, 'server_accepted');
  f.state.identity = 'wxid_other_fixture_login';
  assert.deepEqual(await view(), []);
  await f.channel.connect(f.config);
  await f.channel.confirm(f.state.identity,false);
  assert.deepEqual(await view(), []);
  await assert.rejects(f.backend.desktopReconcile(account,id), /unavailable/);
  assert.equal(f.state.posts.length, 4);
});

test('older send tasks keep their outcome and missing timestamp when opening desktop history', () => {
  const {DatabaseSync} = require('node:sqlite');
  const {Outbox} = require('../app/outbox.cjs');
  const db = new DatabaseSync(':memory:');
  try {
    db.exec(`CREATE TABLE send_tasks(id TEXT PRIMARY KEY,account TEXT NOT NULL,key_hash TEXT NOT NULL,payload_hash TEXT NOT NULL,
      outcome TEXT NOT NULL,UNIQUE(account,key_hash));
      INSERT INTO send_tasks VALUES('earlier-task','earlier-account','key','body','native_queued');`);
    const session = {account:'earlier-account'};
    const outbox = new Outbox(db,{session});
    assert.deepEqual(outbox.recent(session), [
      {id:'earlier-task',state:'unknown',evidence:'native_queued',updatedAt:null,canReconcile:false}
    ]);
  } finally { db.close(); }
});

test('scoped receipts bind a native send and read-only reconciliation to the same outgoing task', async t => {
  const f = await fixture(t);
  f.state.weal = {version: 1, scoped_text: true, send_receipts: true};
  const grant = await f.connect(), api = createWercClient(parseConnection(JSON.stringify(grant)));
  let original;
  f.state.respond = post => {
    original = simulatedReceipt(post, '18446744073709551614');
    return withReceipt(original);
  };
  const first = (await f.post(grant, 'scoped-receipt-fixture-0001')).body.data;
  assert.equal(first.evidence, 'native_queued');
  assert.equal(first.state, 'unknown');
  assert.equal(first.metadata.id, original.task_id);
  const task = original.task_id;
  await f.post(grant, 'scoped-receipt-fixture-0001');
  assert.equal(f.state.posts.length, 1);
  f.state.respond = post => withReceipt(simulatedReceipt(post, original.native_id));
  const other = (await f.post(grant, 'scoped-receipt-fixture-0002')).body.data;
  assert.equal(other.evidence, undefined); // same underlying native message
  const server = {...original, state: 'server_accepted', server_id: '18446744073709551615'};
  f.state.respond = () => withReceipt({...original, state:'native_failed'});
  assert.equal((await api.reconcile(task)).data.evidence, 'native_queued');
  f.channel.suspend(); f.channel.resume();
  await until(() => f.channel.phase === 'connected');
  for (const changed of [{self_id: peer}, {task_id: other.metadata.id}, {conversation_id: group}, {kind: 'quote'},
    {text_sha256: '0'.repeat(64)}, {native_id: '8'}, {quoted_server_id: '9'}, {server_id: 9},
    {server_id: '18446744073709551616'}, {state: 'recipient_confirmed'}]) {
    f.state.respond = () => withReceipt({...server, ...changed});
    assert.equal((await api.reconcile(task)).data.evidence, 'native_queued', JSON.stringify(changed));
  }
  f.state.respond = () => withReceipt(server);
  assert.equal((await api.reconcile(task)).data.state, 'server_accepted');
  assert(f.state.posts.slice(2).every(post => post.path === '/weal/v1/outbox/receipt' &&
    JSON.stringify(post.body) === JSON.stringify({self_id: self, task_id: task})));
  f.state.weal.send_receipts = false;
  const count = f.state.posts.length;
  assert.equal((await api.reconcile(task)).data.state, 'server_accepted');
  assert.equal(f.state.posts.length, count);
});

test('a confirmed personal send exposes terminal failure evidence without resubmitting', async t => {
  const {EventEmitter} = require('node:events');
  const desktop = {pid:2824, started_us:1780000000000009};
  const scope = {self_id:self, desktop_instance:desktop, login_session_id:firstLogin};
  const socket = new EventEmitter();
  socket.desktopInstance = desktop;
  socket.terminate = () => {};
  let initial, reported, submissions = 0, lookups = 0;
  socket.request = async (op, body) => {
    switch (op) {
      case 'get_status': return {online:true};
      case 'get_login_info': return {user_id:self, weal:{version:1, ...scope, scoped_text:true, send_receipts:true}};
      case 'subscribe': return scope;
      case 'text':
        submissions++;
        initial = {...simulatedReceipt({path:'/weal/v1/text/send', body}, '18446744073709551614'), ...scope};
        return {receipt:initial};
      case 'receipt':
        lookups++;
        assert.deepEqual(body, {...scope, task_id:initial.task_id});
        return {receipt:reported};
      default: throw Error('unexpected fixture operation: ' + op);
    }
  };
  const f = await fixture(t, {personal:true, personalRuntime:{
    verifyDesktop: value => value?.pid === desktop.pid && value?.started_us === desktop.started_us,
    open() { queueMicrotask(() => socket.emit('open')); return socket; }
  }});
  const grant = await f.connect();
  const api = createWercClient(parseConnection(JSON.stringify(grant)));
  const key = 'desktop-terminal-failure-001';
  const queued = (await f.post(grant, key)).body.data;
  assert.equal(queued.evidence, 'native_queued');
  const id = queued.metadata.id;
  const failed = {...initial, state:'native_failed'};
  for (const mismatch of [{native_id:'18446744073709551613'}, {server_id:'3'}, {login_session_id:nextLogin}]) {
    reported = {...failed, ...mismatch};
    assert.equal((await api.reconcile(id)).data.evidence, 'native_queued');
  }
  reported = failed;
  const expected = {...queued, evidence:'native_failed', evidence_source:'mac-personal-wechat'};
  assert.deepEqual((await api.reconcile(id)).data, expected);
  assert.deepEqual((await api.getSendStatus(id)).data, expected);
  const [row] = (await f.backend.desktopMessages('outbox')).outbox;
  assert.equal(row.evidence, 'native_failed');
  assert.equal(row.canReconcile, false);
  assert.deepEqual((await api.reconcile(id)).data, expected);
  assert.deepEqual((await f.post(grant, key)).body.data, expected);
  assert.equal(submissions, 1);
  assert.equal(lookups, 4);
});

test('a group quote triggers only for the outer selected account or the outer addressee', () => {
  const source = '<msgsource><atuserlist>' + self + '</atuserlist><unused>omit-me</unused></msgsource>';
  const identity = {self, account: 'test-slot'};
  const base = event({message_type: 'group', group_id: group, from_wxid: group, to_wxid: self, sender_wxid: peer,
    message: [{type: 'weal_text_quote', data: {text: '看看这一段', quoted_text: '温迪：' + source, server_id: '10'}}]});
  const decode = p => incomingRow({position: 1, payload: p}, identity.account,
    {account: self, scope: 'all', groups: true, private: true, name: '温迪'}, Date.now());
  const matched = normalize({...base, msgsource: source}, identity);
  assert.doesNotMatch(matched.message.mention_metadata, /unused|omit-me/);
  const answer = decode(matched);
  assert.equal(answer.groupTrigger, 'mention');
  assert.equal(answer.chatId, group);
  assert.equal(answer.senderId, peer);
  assert.equal(answer.text, '看看这一段');
  assert.equal(answer.quote.text, base.message[0].data.quoted_text);
  for (const msgsource of [undefined, source.replace(self, peer), '<!DOCTYPE msgsource>' + source])
    assert.equal(decode(normalize({...base, msgsource}, identity)), null);
  assert.equal(decode({...matched, source: 'other-backend'}), null);
  const privateEvent = {...base, message_type: 'private', group_id: undefined, from_wxid: peer, msgsource: source};
  const privateRow = normalize(privateEvent, identity);
  assert.equal(privateRow.message.mention_metadata, undefined);
  assert.equal(decode(privateRow).kind, 'private');
});

async function withAutoReply(t, features, replyToModel, run, {scheduleReconnect} = {}) {
  const {createNativeManager} = require('../../dashboard/app/wechat-native/manager.cjs');
  const {AiClient} = require('../../dashboard/app/ai/client.cjs');
  const f = await fixture(t);
  f.state.weal = {version: 1, scoped_text: true, send_receipts: true, ...features};
  const grant = await f.connect(), connection = parseConnection(JSON.stringify(grant));
  const calls = [];
  const model = http.createServer(async (req, res) => {
    const chunks = []; for await (const bytes of req) chunks.push(bytes);
    const request = JSON.parse(Buffer.concat(chunks));
    calls.push({path: req.url, request});
    const message = await replyToModel(request);
    res.writeHead(200, {'Content-Type': 'application/json'});
    res.end(JSON.stringify({choices: [{finish_reason: message.tool_calls ? 'tool_calls' : 'stop', message}]}));
  });
  await new Promise(resolve => model.listen(0, '127.0.0.1', resolve));
  const dataDir = path.join(fs.realpathSync.native(f.dir), 'wendi');
  const getConfig = () => ({name: '温迪', role: '对话测试', nativeScope: 'all', privateReply: true, groupReply: true, smallBubbles: true});
  const storage = {isEncryptionAvailable: () => true, encryptString: s => Buffer.from(s), decryptString: b => b.toString()};
  const makeAi = () => new AiClient({directory: path.join(dataDir, 'AI 本机连接'), safeStorage: storage, getConfig});
  const setup = makeAi();
  setup.configure({provider: 'custom', baseUrl: 'http://127.0.0.1:' + model.address().port + '/v1',
    model: 'local-fixture', key: 'SYNTHETIC-CREDENTIAL', remember: true, consent: true});
  setup.dispose();
  const manager = createNativeManager({dataDir, getConfig, safeStorage: storage, scheduleReconnect, getPair: () => ({account: self, peer}),
    makeAi, window: {isDestroyed: () => true}, makeTransport: () => {
      const worker = new WercTransport(path.join(f.dir, 'connection'), path.join(dataDir, 'library'), path.join(dataDir, '微信原生连接'));
      worker.accountId = connection.accountId; worker.api = createWercClient(connection);
      return worker;
    }});
  const settled = async expected => {
    try {
      await until(() => {
        const state = manager.status();
        if (state.error || state.skipped) throw Error('manager failed or skipped the test message');
        return (state.uncertainSends || 0) + state.replied === expected;
      }, 45000);
    } catch (cause) {
      const {stage, error, lastIssue, received, replied, uncertainSends} = manager.status();
      throw Error(JSON.stringify({stage, error, lastIssue, received, replied, uncertainSends,
        modelCalls: calls.length, providerRequests: f.state.posts.map(p => p.path)}), {cause});
    }
  };
  try {
    assert.equal((await manager.action('access-grant', {kind: 'group', id: group})).ok, true);
    assert.equal((await manager.action('access-grant', {kind: 'private', id: peer})).ok, true);
    const connected = await manager.action('connect-ai', {consent: true});
    assert.equal(connected.ok, true, connected.message);
    await run({f, manager, calls, settled});
  } finally {
    await manager.dispose();
    await new Promise(resolve => { model.close(resolve); model.closeAllConnections(); });
  }
}

test('Wendi replies to two private turns once each when the provider mirrors its outgoing messages', async t => {
  await withAutoReply(t, {}, () => ({content: '收到啦。'}), async ({f, calls, settled}) => {
    const sends = [];
    const text = value => [{type: 'text', data: {text: value}}];
    f.state.respond = post => {
      if (post.path !== '/weal/v1/text/send') return {status: 'ok'};
      sends.push(post);
      // Use peer-shaped sender fields: only the explicit event type identifies this as outgoing.
      if (sends.length <= 2) f.emit(event({post_type: 'message_sent', message_id: String(2850 + sends.length),
        message: text('接口转发的已发气泡')}));
      return withReceipt({...simulatedReceipt(post, sends.length), state: 'server_accepted',
        server_id: String(2860 + sends.length)});
    };
    f.emit(event({post_type: 'message', message_id: '2841', message: text('今天见。')}));
    await settled(1);
    f.emit(event({post_type: 'notice', message_id: '2842', message: text('模拟通知正文')}));
    f.emit(event({post_type: 'message', message_id: '2843', message: text('明天见。')}));
    await settled(2);
    await until(() => f.channel.counts.ignored >= 3);
    assert.equal(f.channel.counts.received, 2);
    assert.deepEqual(sends.map(post => [post.body.conversation_id, post.body.text]), [[peer, '收到啦。'], [peer, '收到啦。']]);
    assert.equal(calls.length, 2);
    assert.doesNotMatch(JSON.stringify(calls), /接口转发的已发气泡|模拟通知正文/);
  });
});

test('Wendi keeps listening when a model finishes an answer after the receive binding changed', async t => {
  const release = Promise.withResolvers();
  let first = true;
  const model = async () => {
    if (first) { first=false; await release.promise; }
    return {content:'合成模型的回复。'};
  };
  await withAutoReply(t, {}, model, async ({f,manager}) => {
    f.state.respond = post => withReceipt({...simulatedReceipt(post,'401'),state:'server_accepted',server_id:'402'});
    try {
      f.emit(event({message_id:'301'}));
      await until(() => !first, 30000);
      await f.channel.connect(f.config);
      await f.channel.confirm(self,true);
    } finally { release.resolve(); }
    await until(() => manager.status().lastIssue?.code==='reply_origin_changed', 30000);
    const state=manager.status();
    assert.equal(state.stage,'listening');
    assert.equal(state.sendRecords.at(-1).status,'not_submitted');
    assert.equal(f.state.posts.length,0);
    f.emit(event({message_id:'302'}));
    await until(() => manager.status().replied===1, 30000);
    assert.equal(f.state.posts.filter(p=>p.path==='/weal/v1/text/send').length,1);
  });
});

test('Wendi AI auto-reply routes all evidenced bubbles and stops after an ambiguous first bubble', async t => {
  const replyToModel = request => {
    const understand = request.tool_choice?.function?.name === 'understand_group_turn';
    return understand ? {tool_calls: [{type: 'function', function: {name: 'understand_group_turn',
      arguments: JSON.stringify({act: 'comment', subject: 'bot', disputed: false, adviceRequested: false,
        evidence: [{row: 1, excerpt: '下午见'}]})}}]} : {content: '我看见啦。\n下午一起去吧。'};
  };
  await withAutoReply(t, {native_quote: true}, replyToModel, async ({f, manager, calls, settled}) => {
    const queued = [], receipts = new Map();
    let mode = 'native';
    f.state.respond = post => {
      if (post.path === '/weal/v1/outbox/receipt') {
        const receipt = receipts.get(post.body.task_id);
        return receipt ? withReceipt(receipt) : {status: 'ok'};
      }
      queued.push(post);
      const receipt = simulatedReceipt(post, queued.length);
      if (mode === 'server') Object.assign(receipt, {state: 'server_accepted', server_id: String(1000 + queued.length)});
      receipts.set(post.body.task_id, receipt);
      return mode === 'ambiguous' ? {status: 'ok', data: {message_id: '123'}} : withReceipt(receipt);
    };
    f.emit(event({message_type: 'group', group_id: group, message_id: '44', message: [{type: 'text', data: {text: '@温迪 下午见'}}]}));
    const selected = event({message_type: 'group', group_id: group, message_id: '45',
      message: [{type: 'at', data: {qq: self}}, {type: 'text', data: {text: '下午见'}}]});
    f.emit(selected);
    f.emit(selected); // Replay inside the ten-second event window, before model processing.
    await settled(1);
    assert.equal(manager.status().replied, 0);
    assert.deepEqual(queued.map(p => [p.path, p.body.conversation_id, p.body.server_id, p.body.text]), [
      ['/weal/v1/quotes/send', group, '45', '我看见啦。'], ['/weal/v1/text/send', group, undefined, '下午一起去吧。']]);
    mode = 'ambiguous';
    f.emit(event({message_id: '46', message: [{type: 'text', data: {text: '天色真好'}}]}));
    await settled(2);
    assert.equal(queued.length, 3);
    assert.equal(queued[2].body.conversation_id, peer);
    mode = 'server';
    f.emit(event({message_id: '47', message: [{type: 'text', data: {text: '明天见呀'}}]}));
    await settled(3);
    assert.equal(manager.status().replied, 1);
    assert.deepEqual(queued.slice(3).map(p => p.body.text), ['我看见啦。', '下午一起去吧。']);
    assert.equal(new Set(queued.map(p => p.body.task_id)).size, 5);
    assert.equal(calls.filter(c => c.request.tool_choice?.function?.name === 'understand_group_turn').length, 1);
    assert.equal(calls.length, 4);
    assert(calls.every(c => c.path === '/v1/chat/completions' && c.request.model === 'local-fixture'));
    assert.equal(f.channel.counts.duplicates, 1);
  });
});

test('the configured model can answer a group filename question without fetching the file', async t => {
  const title='排练名单_青团17.zip',question='群里刚发的压缩包叫什么？',answer='文件名是'+title+'。';
  const model=request=>{
    if(request.tool_choice?.function?.name==='understand_group_turn')return {tool_calls:[{type:'function',function:{
      name:'understand_group_turn',arguments:JSON.stringify({act:'question',subject:'others',disputed:false,
        adviceRequested:false,evidence:[{row:1,excerpt:title}]})}}]};
    const sawName=request.messages.some(m=>typeof m.content==='string'&&m.content.includes(title)&&m.content.includes('正文尚未读取'));
    return {content:sawName?answer:'我没有看到文件名。'};
  };
  await withAutoReply(t,{},model,async ({f,manager,calls,settled})=>{
    const base={message_type:'group',group_id:group,target_id:group,from_wxid:group,to_wxid:self,sender_wxid:peer};
    f.state.respond=post=>withReceipt({...simulatedReceipt(post,'121'),state:'server_accepted',server_id:'928'});
    const preview=event({...base,message_id:'1801',message:[{type:'weal_file_card',data:{title,path:'fixture-private-locator'}}]});
    f.emit(preview); f.emit(preview);
    f.emit(event({...base,message_id:'1802',message:[{type:'at',data:{qq:self}},{type:'text',data:{text:question}}]}));
    await settled(1);
    assert.equal(manager.status().replied,1);
    assert.ok(!JSON.stringify(calls).includes('fixture-private-locator'));
    assert.deepEqual(f.state.posts.map(p=>[p.path,p.body.conversation_id,p.body.text]),[['/weal/v1/text/send',group,answer]]);
  });
});

test('Wendi replies once to the private peer when its message is replayed during reconnect', async t => {
  const answer = '看到你的留言了。';
  await withAutoReply(t, {}, () => ({content:answer}), async ({f, manager, calls}) => {
    const delivered = [];
    f.state.respond = post => {
      if (post.path !== '/weal/v1/text/send') return {status:'failed'};
      delivered.push([post.body.self_id,post.body.conversation_id,post.body.text]);
      return withReceipt({...simulatedReceipt(post,'88'),state:'server_accepted',server_id:'890'});
    };
    f.channel.suspend();
    f.ws.once('connection', socket => {
      const replay = JSON.stringify(event({message_id:'889',message:[{type:'text',data:{text:'早上看到的那朵花开了。'}}]}));
      socket.send(replay);
      socket.send(replay);
    });
    f.channel.resume();
    await until(() => manager.status().replied === 1, 30000);
    assert.equal(f.channel.counts.duplicates,1);
    assert.deepEqual(delivered,[[self,peer,answer]]);
    assert.equal(calls.length,1);
  });
});

test('Wendi recovers a fresh private message already in WeAL while its own listener was offline', async t => {
  const scheduled = [];
  const bodies = ['窗台上的花开了。','我把书放回架上了。'];
  const answers = ['花开得正好。','书已经收好了。'];
  const model = request => {
    const question = request.messages.filter(item => item.role === 'user').at(-1)?.content;
    assert.equal(typeof question,'string');
    return {content:question.includes(bodies[1]) ? answers[1] : answers[0]};
  };
  await withAutoReply(t, {}, model, async ({f,manager}) => {
    const received = [];
    f.state.respond = post => {
      if (post.path !== '/weal/v1/text/send') return {status:'failed'};
      received.push([post.body.self_id,post.body.conversation_id,post.body.text]);
      return withReceipt({...simulatedReceipt(post,String(70+received.length)),state:'server_accepted',server_id:String(900+received.length)});
    };
    f.channel.suspend();
    await until(() => manager.status().stage === 'reconnecting' && scheduled.length === 1);
    assert.equal(scheduled[0].ms,10000);
    f.channel.resume();
    await until(() => f.channel.phase === 'connected');
    const original = event({message_id:'955',message:[{type:'text',data:{text:bodies[0]}}]});
    f.emit(original);
    f.emit(original);
    await until(() => f.channel.counts.duplicates === 1);
    assert.deepEqual(received,[]);
    await scheduled[0].fn();
    assert.equal(manager.status().stage,'listening');
    f.emit(event({message_id:'956',message:[{type:'text',data:{text:bodies[1]}}]}));
    await until(() => received.some(([, ,text]) => text === answers[1]),30000);
    assert.deepEqual(received,answers.map(answer => [self,peer,answer]));
  }, {scheduleReconnect:(fn,ms) => {const item={fn,ms}; scheduled.push(item); return item;}});
});

test('provider text recovery is opt-in, same-login, and visible only in desktop history', async t => {
  const f = await fixture(t);
  const login = '7af10e6a-156a-49b9-b242-3f61e5d2d4e5';
  f.state.weal = {...f.state.weal, login_session_id:login, history_replay_v1:true};
  f.state.getStatus = reply => reply({online:true});
  f.state.respond = ({path, body}) => {
    assert.equal(path, '/weal/v1/history/text');
    assert.equal(body.self_id, self);
    assert.equal(body.login_session_id, login);
    assert.deepEqual(body.conversation_ids, [peer]);
    const record = (id, sender, text) => ({conversation_id:peer, server_id:id,
      sender_id:sender, time_ms:body.to_ms - 1, text});
    return {status:'ok', data:{self_id:self, login_session_id:login, from_ms:body.from_ms,
      to_ms:body.to_ms, complete:true, rows:[record('700',peer,'known live'),
        record('701',peer,'missed incoming'), record('702',self,'missed outgoing')]}};
  };
  await f.channel.connect(f.config);
  assert.equal(f.channel.snapshot().historyAvailable, true);
  await f.channel.confirm(self, false);
  f.emit(event({message_id:'699',login_session_id:login}));
  await until(() => f.channel.counts.received === 1);
  f.channel.suspend(); f.channel.resume();
  await until(() => f.channel.phase === 'connected');
  assert.equal(f.state.posts.length, 0);

  await f.channel.connect(f.config);
  await f.channel.confirm(self, false, undefined, false, true);
  await f.backend.start();
  const grant = f.backend.grant('Read fixture', {receive:true});
  const api = createWercClient(parseConnection(JSON.stringify(grant)));
  f.emit(event({message_id:'700',login_session_id:login,message:[{type:'text',data:{text:'known live'}}]}));
  await until(() => f.channel.counts.received === 1);
  f.channel.suspend(); f.channel.resume();
  await until(() => f.channel.snapshot().historyStatus === 'complete');
  assert.equal(f.channel.snapshot().recoveredText, 2);
  assert.deepEqual((await api.readMessages(0)).data.map(row => row.payload.message.native_message_id), ['699','700']);
  const recovered = (await f.backend.desktopMessages('messages', 'missed')).rows;
  assert.deepEqual(recovered.map(row => [row.direction,row.body]),
    [['incoming','missed incoming'],['outgoing','missed outgoing']]);

  f.state.respond = ({body}) => ({status:'ok',data:{self_id:self, login_session_id:login,
    from_ms:body.from_ms, to_ms:body.to_ms, complete:true, rows:[{conversation_id:group,
      sender_id:peer, server_id:'703',time_ms:body.to_ms-1,text:'outside scope'}]}});
  f.channel.suspend(); f.channel.resume();
  await until(() => f.channel.snapshot().historyStatus === 'unavailable');
  assert.equal(f.channel.phase, 'connected');
  assert.equal((await f.backend.desktopMessages('messages', 'outside scope')).rows.length, 0);
});

test('live sent text requires its own consent and stays in scoped desktop history', async t => {
  const f = await fixture(t);
  const scope = {self_id:self, login_session_id:firstLogin};
  Object.assign(f.state.weal, {login_session_id:firstLogin, sent_text_v1:true, contact_directory_v1:true});
  const sent = (id, extra = {}) => ({post_type:'weal_sent_text', ...scope, sender_id:self,
    conversation_id:peer, server_id:id, time_ms:Date.now(), text:'同步发件 ' + id, ...extra});

  assert.equal((await f.channel.connect(f.config)).sentTextAvailable, true);
  await f.channel.confirm(self, false);
  f.emit(sent('801'));
  f.emit(event({message_id:'800', login_session_id:firstLogin}));
  await until(() => f.channel.counts.received === 1);
  assert.deepEqual((await f.backend.desktopMessages('messages', '同步发件')).rows, []);

  await f.channel.connect(f.config);
  await f.channel.selectDirectoryConversations([peer,group], scope);
  await f.channel.confirm(self, false, {text:true, quote:false, syncSentText:true});
  assert.equal(f.channel.snapshot().syncSentText, true);
  assert.equal(f.channel.snapshot().sendEnabled, false);
  await f.backend.start();
  const grant = f.backend.grant('Read fixture', {receive:true});
  const api = createWercClient(parseConnection(JSON.stringify(grant)));
  const originalId = '18446744073709551615';
  f.emit(sent(originalId));
  f.emit(sent(originalId, {text:'同步发件 重放'}));
  f.emit(sent('803', {conversation_id:group}));
  f.emit(sent('804', {conversation_id:'wxid_other_peer'}));
  f.emit(sent('805', {sender_id:peer}));
  f.emit(sent('806', {login_session_id:nextLogin}));
  f.emit(sent('18446744073709551616'));
  f.emit(sent('807', {time_ms:Date.now() - 60000}));
  f.emit(event({message_id:'808', login_session_id:firstLogin}));
  await until(() => f.channel.counts.received === 1);
  const rows = (await f.backend.desktopMessages('messages', '同步发件')).rows;
  assert.deepEqual(rows.map(row => [row.chat,row.direction,row.messageId,row.body]).sort(), [
    [group,'outgoing','803','同步发件 803'], [peer,'outgoing',originalId,'同步发件 '+originalId]
  ].sort());
  assert.deepEqual((await api.readMessages(0)).data.map(row => row.payload.message.native_message_id), ['800','808']);
  assert.deepEqual(f.state.posts, []);

  let answerIdentity;
  f.state.holdIdentity = reply => { answerIdentity = reply; };
  f.emit(sent('809'));
  await until(() => !!answerIdentity);
  f.state.weal.sent_text_v1 = false;
  delete f.state.holdIdentity;
  answerIdentity();
  await until(() => !f.channel.snapshot().syncSentText);
  f.state.weal.sent_text_v1 = true;
  await api.getConnection();
  assert.equal(f.channel.snapshot().sentTextAvailable, true);
  assert.equal(f.channel.snapshot().syncSentText, false);
  f.emit(sent('810'));
  f.emit(event({message_id:'811', login_session_id:firstLogin}));
  await until(() => f.channel.counts.received === 2);
  assert.deepEqual((await f.backend.desktopMessages('messages', '同步发件')).rows, rows);
});

test('Wendi AI sends the authorized PNG bytes to its configured vision model and replies to the original peer', async t => {
  const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNQ670CAAJkAYg+CqvrAAAAAElFTkSuQmCC', 'base64');
  const observation = '测试图只有一个有色像素';
  const answer = '这张小图只有一个像素。';
  const replyToModel = request => {
    const visual = request.messages.some(message => Array.isArray(message.content));
    return {content: visual ? observation : answer};
  };
  await withAutoReply(t, {read_attachments: true}, replyToModel, async ({f, manager, calls, settled}) => {
    const sourceId = '18446744073709551612';
    const descriptor = {kind: 'image', size: image.length, sha256: createHash('sha256').update(image).digest('hex')};
    const picture = (user, id) => event({message_id: id, user_id: user, sender: {user_id: user},
      from_wxid: user, to_wxid: self, sender_wxid: user, message: [{type: 'weal_attachment', data: descriptor}]});
    f.state.asset = body => body.self_id === self && body.conversation_id === peer &&
      body.server_id === sourceId && body.kind === 'image' && {bytes: image, mime: 'image/png'};
    f.state.respond = post => withReceipt({...simulatedReceipt(post, '123'), state: 'server_accepted', server_id: '456'});
    f.emit(picture('wxid_example_unselected', '42'));
    f.emit(picture(peer, sourceId));
    await settled(1);
    assert.equal(manager.status().replied, 1);
    assert.equal(manager.status().imageBytes, image.length);
    assert.equal(calls.length, 2);
    const [vision, chat] = calls.map(c => c.request);
    const supplied = vision.messages.flatMap(m => Array.isArray(m.content) ? m.content : []).find(p => p.type === 'image_url');
    assert.equal(supplied.image_url.url, 'data:image/png;base64,' + image.toString('base64'));
    assert.equal(vision.model, 'local-fixture');
    assert.equal(chat.model, vision.model);
    assert(chat.messages.some(m => typeof m.content === 'string' && m.content.includes('<image_observation>' + observation + '</image_observation>')));
    assert.equal(f.state.posts.length, 2);
    assert.deepEqual(f.state.posts[0], {path: '/weal/v1/attachments/read',
      body: {self_id: self, conversation_id: peer, server_id: sourceId, kind: 'image'}});
    assert.equal(f.state.posts[1].path, '/weal/v1/text/send');
    assert.equal(f.state.posts[1].body.conversation_id, peer);
    assert.equal(f.state.posts[1].body.text, answer);
  });
});

test('a typed quote goes to its original group without reading quoted media or triggering on inner mentions', async t => {
  const f = await fixture(t), grant = await f.connect(false);
  const api = createWercClient(parseConnection(JSON.stringify(grant)));
  const wire = (id, outerMention, data) => event({message_id:id,message_type:'group',group_id:group,
    from_wxid:group,to_wxid:self,sender_wxid:peer,msgsource:outerMention,
    message:[{type:'weal_card_quote', data:{server_id:'900',text:'收到了',author_id:peer,...data}}]});
  const selected = '<msgsource><atuserlist>'+self+'</atuserlist></msgsource>';
  const source = {quoted_type:'3',quoted_text:selected,attachment:{path:'fixture-private-locator'}};
  f.emit(wire('921',selected,source));
  f.emit(wire('922','',{quoted_type:'49',quoted_card:{type:'57',title:'温迪看一下',
    reference:{type:'1',text:'旧消息 @温迪',author:'乙'}}}));
  await until(() => f.channel.counts.received===2);
  const page = await api.readMessages(0);
  const interpret = row => incomingRow(row,grant.account_id,{account:self,scope:'all',groups:true},Date.now(),()=>0);
  const message = interpret(page.data[0]);
  assert.equal(message.chatId,group); assert.equal(message.senderId,peer); assert.equal(message.groupTrigger,'mention');
  assert.deepEqual(message.quote,{text:'',name:'',kind:'3',authorRole:'sender'});
  assert.equal(interpret(page.data[1]),null);
  assert.equal(page.data[0].payload.message.native_message_id,'921');
  assert(!JSON.stringify(page.data).includes('fixture-private-locator'));
  assert(!f.state.posts.some(p => p.path.includes('attachments')));
  const context = {self,account:grant.account_id};
  const media = wire('923',selected,source);
  for (const invalid of [
    {...media,from_wxid:'another@chatroom'}, {...media,to_wxid:peer},
    wire('900',selected,source), wire('924',selected,{quoted_type:'3</type>'}),
    ...['1','01','048','4294967296','-42','48.0',48].map(quoted_type => wire('926',selected,{quoted_type})),
    wire('925',selected,{quoted_type:'49',quoted_card:{type:'57',title:'标题',reference:{type:'49',card_type:'999',title:'旧标题'}}})
  ]) assert.equal(normalize(invalid,context),null);
});

test('a fresh WeAL instance reconciles a lost quote response without resubmitting it', async t => {
  const f = await fixture(t);
  f.state.weal = {version: 1, scoped_text: true, native_quote: true, send_receipts: true};
  const grant = await f.connect(), client = createWercClient(parseConnection(JSON.stringify(grant)));
  const originalId = '18446744073709551615';
  f.emit(event({message_type: 'group', group_id: group, message_id: originalId}));
  await until(() => f.channel.counts.received === 1);
  const row = (await client.getLatestPage()).data[0];
  const origin = {accountId: grant.account_id, username: group, position: row.position, serverId: originalId};
  const key = 'fixture-persistent-quote-receipt';
  f.state.reset = true; // Provider saw the request but the HTTP response was lost.
  const lost = (await client.sendQuote(group, '合成引用回复', key, origin)).data;
  assert.equal(lost.state, 'unknown');
  assert.equal(lost.evidence, undefined);
  assert.equal(f.state.posts.length, 1);
  const receipt = {...simulatedReceipt(f.state.posts[0], '75'), state: 'server_accepted', server_id: '76'};
  const port = f.backend.server.address().port;
  f.channel.stop(); await f.backend.close();
  const restarted = new Backend(f.dir, port), channel = new OneBotChannel(restarted.receive);
  try {
    await channel.connect(f.config); await channel.confirm(self, true); await restarted.start();
    f.state.reset = false;
    const task = lost.metadata.id;
    for (const changed of [{quoted_server_id: '1'}, {server_id: originalId}, {kind: 'text'}]) {
      f.state.respond = () => withReceipt({...receipt, ...changed});
      assert.equal((await client.reconcile(task)).data.state, 'unknown');
    }
    f.state.respond = () => withReceipt(receipt);
    assert.equal((await client.reconcile(task)).data.state, 'server_accepted');
    assert.equal((await client.sendQuote(group, '合成引用回复', key, origin)).data.metadata.id, task);
    assert.deepEqual(f.state.posts.slice(1), Array.from({length: 4}, () => ({
      path: '/weal/v1/outbox/receipt', body: {self_id: self, task_id: task}})));
  } finally { channel.stop(); await restarted.close(); }
});

test('a delayed envelope for the previous login cannot enter the inbox before the next heartbeat', async t => {
  const f = await fixture(t);
  await f.connect();
  f.state.identity = 'wxid_fixture_new_login';
  f.emit(event());
  await until(() => f.channel.phase === 'error' || f.channel.counts.received > 0);
  assert.equal(f.backend.db.prepare('SELECT count(*) AS n FROM receive_messages').get().n, 0);
  assert.equal(f.channel.error, 'bridgeAccountChanged');
  assert.equal(f.backend.receive.session, null);
  assert.deepEqual(f.state.posts, []);
});

test('Wendi checks a live account and starts at its cursor without fetching the last conversation', async t => {
  const f = await fixture(t), grant = await f.connect();
  f.emit(event({message_id: '814'}));
  await until(() => f.channel.counts.received === 1);
  const requests = [];
  const config = parseConnection(JSON.stringify(grant));
  const api = createWercClient({...config, fetchImpl: (url, options) => {
    const u = new URL(url);
    requests.push([u.pathname, u.searchParams.get('after')]);
    return fetch(url, options);
  }});
  const setup = require('../../dashboard/app/public-setup.cjs').createSetup({dataDir: path.join(f.dir,'wendi'),
    safeStorage: {isEncryptionAvailable: () => true, encryptString: s => Buffer.from(s)}, stop: async () => {}});
  const status = await setup('check-service', JSON.stringify(grant));
  if (process.platform === 'darwin') assert.match(status.message, /开发消息接口/);
  const wendi = new WercTransport(path.join(f.dir, 'connection'));
  wendi.api = api; wendi.accountId = config.accountId;
  const received = [];
  wendi.on('incoming', item => received.push(item));
  try {
    const checked = await wendi.request('probe');
    assert.equal(checked.profiles[0].account, self);
    assert.deepEqual(requests.filter(([p]) => p === '/api/v1/messages/native'), []);
    await wendi.request('connect', {account: self, scope: 'all', private: true, groups: true, requireReply: true});
    const initial = wendi.cursor;
    assert(initial > 0);
    assert(!requests.some(([p, after]) => p === '/api/v1/messages/native' && after === '-1'));
    f.emit(event({message_id: '815', message: [{type: 'text', data: {text: '上线后的消息'}}]}));
    await until(() => received.length > 0);
    assert.deepEqual(received.map(item => item.text), ['上线后的消息']);
    f.state.identity = 'wxid_fixture_new_login';
    await assert.rejects(api.getConnection(), e => e.status === 503);
    assert.equal(f.channel.error, 'bridgeAccountChanged');
  } finally { await wendi.stop(); }
});

test('messages arriving during an identity check need their own check', async t => {
  const f = await fixture(t);
  await f.connect();
  const pending = [];
  f.state.holdIdentity = reply => pending.push(reply);
  f.emit(event({message_id: '820'}));
  await until(() => pending.length === 1);
  f.emit(event({message_id: '821'}));
  await until(() => f.channel.inbox?.count === 2);
  assert.equal(f.channel.counts.received, 0);
  pending.shift()(self);
  await until(() => pending.length === 1 && f.channel.counts.received === 1);
  pending.shift()('wxid_fixture_new_login');
  await until(() => f.channel.error === 'bridgeAccountChanged');
  const rows = f.backend.db.prepare('SELECT message_id FROM receive_messages ORDER BY position').all();
  assert.deepEqual(rows.map(r => r.message_id), ['820']);
});

test('live recovery pages return only fresh rows in order and advance past expired history', async t => {
  const f = await fixture(t), grant = await f.connect(false);
  const api = createWercClient(parseConnection(JSON.stringify(grant)));
  const binding = (await api.getConnection()).data.weal_binding;
  assert.match(binding.receive_grant_id, /^[a-f0-9]{24}$/);
  const ids = ['901','902','903','904','905'];
  for (const id of ids) f.emit(event({message_id:id}));
  await until(() => f.channel.counts.received === ids.length);
  const db = f.backend.db;
  const setTime = db.prepare("UPDATE receive_messages SET payload=json_set(payload,'$.observed_at',?) WHERE message_id=?");
  for (const [id,ms] of [['901',-60000],['903',60000],['905',-60000]]) {
    setTime.run(new Date(Date.now()+ms).toISOString(), id);
  }
  const request = (resource, query, account=grant.account_id) =>
    fetch(grant.api_url + resource + '?account_id=' + encodeURIComponent(account) + '&' + query, {headers:grant.headers});
  const read = async (cursor,limit) => {
    const res = await request('/messages/native','after='+cursor+'&limit='+limit+'&live_only=1');
    assert.equal(res.status,200);
    return res.json();
  };
  const all = await api.readMessages(0);
  const messageIds = page => page.data.map(row => row.payload.message.native_message_id);
  assert.deepEqual(messageIds(all),ids);
  const first = await read(0,1);
  assert.deepEqual(messageIds(first),['902']);
  assert.equal(first.next_cursor,all.data[1].position);
  const rest = await read(first.next_cursor,3);
  assert.deepEqual(messageIds(rest),['904']);
  assert.equal(rest.next_cursor,all.next_cursor);
  const expiredTail = await read(all.data[3].position,1);
  assert.deepEqual(messageIds(expiredTail),[]);
  assert.equal(expiredTail.next_cursor,all.next_cursor);
  for (const [resource,query] of [
    ['/messages/native','after=-1&live_only=1'], ['/messages/native','live_only=0'],
    ['/messages/native','live_only=1&live_only=1'], ['/messages/native/stream','live_only=1'],
    ['/connections','live_only=1']
  ]) assert.equal((await request(resource,query)).status,400);
  assert.equal((await request('/messages/native','live_only=1','other-fixture')).status,403);
  const replacement = f.backend.grant('Replacement fixture', {receive:true,send:false});
  const second = createWercClient(parseConnection(JSON.stringify(replacement)));
  const newGrant = (await second.getConnection()).data.weal_binding.receive_grant_id;
  assert.notEqual(newGrant,binding.receive_grant_id);
  f.backend.revoke(binding.receive_grant_id);
  await assert.rejects(api.readMessages(0,undefined,true), e => e.status===401 || e.status===403);
  assert.equal((await second.getConnection()).data.weal_binding.receive_grant_id,newGrant);
});

test('Wendi resumes only the same Mac service, login, account slot and read grant at a valid cursor', async () => {
  const origin = 'http://127.0.0.1:5031', accountId = 'fixture-slot';
  const grant = 'a'.repeat(24), head = 41;
  const saved = {origin,accountId,self,grant,cursor:17};
  const current = {provider:'WeAL',version:'mac-onebot-development',account:self,receiveGrant:grant,cursor:head};
  const cases = [
    ['unchanged',saved,{},17], ['manual connection',undefined,{},head],
    ['another endpoint',{...saved,origin:'http://127.0.0.1:5032'},{},head],
    ['another account slot',{...saved,accountId:'another-slot'},{},head],
    ['another login',{...saved,self:peer},{},head],
    ['replacement grant',{...saved,grant:'b'.repeat(24)},{},head],
    ['server reset',{...saved,cursor:head+1},{},head],
    ['invalid cursor',{...saved,cursor:-1},{},head],
    ['missing grant',saved,{receiveGrant:undefined},head],
    ['Windows provider',saved,{version:'windows-fixture'},head]
  ];
  for (const [label,checkpoint,profile,expected] of cases) {
    const worker = new WercTransport('fixture-connection');
    worker.accountId = accountId;
    worker.api = {origin,getReceiverStatus:async () => ({connected:true})};
    worker.profile = async () => ({...current,...profile});
    worker.names = () => ({refresh:async () => {}});
    worker.poll = async () => {};
    try {
      await worker.request('connect',{account:self,resumeReceive:checkpoint});
      assert.equal(worker.cursor,expected,label);
      const eligible = profile.version===undefined && !Object.hasOwn(profile,'receiveGrant');
      assert.deepEqual(worker.receiveCheckpoint(),eligible?{...saved,cursor:expected}:null,label);
    } finally { await worker.stop(); }
  }
});

test('a grant revoked during an account check cannot obtain the login or cursor', async t => {
  const f = await fixture(t), grant = await f.connect();
  const api = createWercClient(parseConnection(JSON.stringify(grant)));
  let reply;
  f.state.holdIdentity = respond => { reply = respond; };
  const checked = api.getConnection();
  await until(() => reply);
  f.backend.revoke(f.backend.state().bots.find(b => b.label === 'Local fixture').id);
  reply();
  await assert.rejects(checked, e => e.status === 403);
});

test('the Mac connection and overview pages do not select stored conversation bodies', async t => {
  const f = await fixture(t);
  await f.connect();
  f.emit(event({message_id: '830'}));
  await until(() => f.channel.counts.received === 1);
  f.backend.importArchive({format: 'alwe-messages-v1', rows: [{chat: 'fixture', at: '2026-01-02', kind: 1, body: '归档测试'}]});
  const visible = await f.backend.desktopMessages('messages', '测试');
  assert.deepEqual(visible.rows.map(r => r.body), ['测试消息']);
  assert.deepEqual(visible.archiveRows.map(r => r.body), ['归档测试']);
  assert.equal((await f.backend.desktopMessages('messages', '找不到')).rows.length, 0);
  f.backend.recentMessages = f.backend.rows = () => assert.fail('Only the messages page may select bodies');
  for (const page of [undefined, 'connection', 'bots', 'overview', 'speech', 'appearance']) {
    assert.deepEqual(await f.backend.desktopMessages(page), {rows: [], archiveRows: [], total: page === 'overview' ? 1 : 0});
  }
});

test('a changed login closes account-scoped reads before any historical row or stream is served', async t => {
  const f = await fixture(t), grant = await f.connect();
  f.emit(event({message_id: '840'}));
  await until(() => f.channel.counts.received === 1);
  f.state.identity = 'wxid_fixture_new_login';
  const url = grant.api_url + '/messages/native';
  const params = '?account_id=' + encodeURIComponent(grant.account_id) + '&after=0';
  const [page, stream, desktop] = await Promise.all([
    fetch(url + params, {headers: grant.headers}),
    fetch(url + '/stream' + params, {headers: grant.headers}),
    f.backend.desktopMessages('messages')
  ]);
  for (const response of [page, stream]) {
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), {error:'wechat_channel_unavailable'});
  }
  assert.deepEqual(desktop.rows, []);
  assert.equal(f.channel.error, 'bridgeAccountChanged');
});

test('a Wendi listener clears group context at each reconnect within its unread backlog', async t => {
  const f = await fixture(t);
  const config = parseConnection(JSON.stringify(await f.connect()));
  const wendi = new WercTransport(path.join(f.dir, 'connection'));
  const api = createWercClient(config);
  const gate = Promise.withResolvers();
  wendi.api = {...api, async readMessages(...args) { await gate.promise; return api.readMessages(...args); }};
  wendi.accountId = config.accountId;
  wendi.groupSceneGrant = id => id === group ? 'fixture-grant' : null;
  const incoming = [], counters = [];
  wendi.on('incoming', item => incoming.push(item));
  wendi.on('receive-gaps', cursor => counters.push(cursor));
  let sequence = 0;
  const say = (text, mention=false) => f.emit(event({message_type:'group', group_id:group,
    message_id:String(++sequence), message:[...(mention ? [{type:'at', data:{qq:self}}] : []), {type:'text', data:{text}}]}));
  try {
    await wendi.request('connect', {account:self, scope:'all', name:'温迪', private:true, groups:true, requireReply:true});
    for (const observation of ['周一在图书馆见。','周二在公园见。','周三在书店见。']) {
      if (sequence) {
        f.channel.suspend();
        f.channel.resume();
        await until(() => f.channel.phase === 'connected');
      }
      say(observation);
      say('刚才约在哪里？', true);
      await until(() => f.channel.counts.received === sequence);
    }
    gate.resolve();
    await until(() => incoming.length === 3);
    assert.deepEqual(incoming.map(item => item.groupScene.map(row => JSON.parse(row.content).原话)),
      [['周一在图书馆见。'], ['周二在公园见。'], ['周三在书店见。']]);
    assert.deepEqual(counters, [1,2,3].map(gaps => ({gaps, dropped:0})));
    assert.equal(f.state.posts.length, 0);
  } finally { gate.resolve(); await wendi.stop(); }
});

test('a Wendi listener with a backlog only receives messages from the currently bound login', async t => {
  const f = await fixture(t);
  f.state.weal.login_session_id = firstLogin;
  const config = parseConnection(JSON.stringify(await f.connect()));
  const api = createWercClient(config), wendi = new WercTransport(path.join(f.dir, 'connection'));
  const gate = Promise.withResolvers(), incoming = [];
  wendi.accountId = config.accountId;
  wendi.api = {...api, async readMessages(...args) { await gate.promise; return api.readMessages(...args); }};
  wendi.on('incoming', item => incoming.push(item.text));
  const say = (id, text) => f.emit(event({login_session_id:f.state.weal.login_session_id,
    message_id:id, message:[{type:'text', data:{text}}]}));
  try {
    await wendi.request('connect', {account:self, scope:'all', private:true, groups:true, requireReply:true});
    say('7501', 'first login');
    await until(() => f.channel.counts.received === 1);
    f.state.weal.login_session_id = nextLogin;
    await f.channel.connect(f.config); await f.channel.confirm(self, true);
    say('7502', 'second login');
    await until(() => f.channel.counts.received === 1);
    gate.resolve();
    await until(() => incoming.includes('second login'));
    assert.deepEqual(incoming, ['second login']);
    assert.deepEqual((await api.readMessages(0)).data.map(r => r.payload.message.text), ['first login','second login']);
  } finally { gate.resolve(); await wendi.stop(); }
});

test('live pages scope file previews and completions to the login even across a legacy binding', async t => {
  const f = await fixture(t);
  f.state.weal.read_attachments = true;
  const config = parseConnection(JSON.stringify(await f.connect(false))), api = createWercClient(config);
  async function bind(id) {
    if (id) f.state.weal.login_session_id = id;
    else delete f.state.weal.login_session_id;
    await f.channel.connect(f.config); await f.channel.confirm(self, false);
  }
  async function file(id) {
    const name = 'sample.pdf', login = f.state.weal.login_session_id;
    const send = segment => f.emit(event({...(login ? {login_session_id:login} : {}), message_id:id,
      from_wxid:peer, to_wxid:self, sender_wxid:peer, message:[segment]}));
    send({type:'weal_file_card',data:{title:name}});
    send({type:'weal_attachment',data:{kind:'file',name,size:9,sha256:'a'.repeat(64)}});
    await until(() => f.channel.counts.received === 2);
  }
  async function positions(live, split) {
    const rows = [];
    let cursor = 0;
    for (let i = 0; i < 10; i++) {
      const page = await api.readMessages(cursor, undefined, live, split);
      rows.push(...page.data.map(r => r.position));
      if (page.next_cursor === cursor) return rows;
      assert.ok(page.next_cursor > cursor);
      cursor = page.next_cursor;
    }
    assert.fail('cursor did not reach the end');
  }
  await file('7601');
  await bind(firstLogin); await file('7602');
  await bind(nextLogin); await file('7603');
  const history = (await api.readMessages(0)).data.map(r => r.position);
  assert.equal(history.length, 3);
  const second = history.at(-1);
  const preview = f.backend.db.prepare('SELECT position FROM receive_file_previews WHERE message_id=?').get('7603').position;
  // The unfiltered account history holds each completed file. Live readers can
  // also receive its earlier filename delivery when it belongs to this login.
  assert.deepEqual(await positions(true, false), [second]);
  for (const live of [false,true]) assert.deepEqual(await positions(live,true), [preview,second]);
  await bind(nextLogin);
  assert.deepEqual(await positions(true,true), [preview,second]);
  await bind(null);
  assert.deepEqual(await positions(false,true), []);
  await bind(nextLogin); // The same reported value after a known intervening login is a new boundary.
  assert.deepEqual(await positions(true,true), []);
  assert.equal(f.backend.receive.mediaPayload(f.backend.receive.session,second), null);
  assert.deepEqual((await api.readMessages(0)).data.map(r => r.position), history);
});

test('an upgraded inbox restores the observable login boundary and persists a switch with no intervening messages', t => {
  const {DatabaseSync} = require('node:sqlite');
  const {ReceiveChannel} = require('../app/receive-channel.cjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'weal-login-history-'));
  const file = path.join(dir,'inbox.sqlite'), account = 'fixture-account';
  let db = new DatabaseSync(file), channel = new ReceiveChannel(db);
  t.after(() => { if (db.isOpen) db.close(); fs.rmSync(dir,{recursive:true,force:true}); });
  const bind = hash => channel.bind(account,self,'fixture',null,null,null,0,hash);
  const row = (id,part) => normalize(event({message_id:id, from_wxid:peer,to_wxid:self,sender_wxid:peer,
    message:[part]}),{self,account,readAttachments:true});
  const firstHash = createHash('sha256').update(firstLogin).digest('hex');
  const nextHash = createHash('sha256').update(nextLogin).digest('hex');
  const text = {type:'text',data:{text:'synthetic'}}, name = 'brief.pdf';
  bind(firstHash).accept(row('7701',text));
  bind(nextHash).accept(row('7702',text));
  bind(firstHash).accept(row('7703',{type:'weal_file_card',data:{title:name}}));
  const pos = id => db.prepare('SELECT position FROM receive_messages WHERE message_id=?').get(id).position;
  const retired = pos('7702'), pending = pos('7703');
  db.exec('DROP TABLE receive_live_logins'); // Earlier releases stored the hash on each inbox row.
  function reopen() {
    db.close(); db = new DatabaseSync(file); channel = new ReceiveChannel(db);
  }
  reopen(); bind(firstHash);
  assert.equal(channel.session.liveAfter,retired);
  assert.equal(channel.mediaPayload(channel.session,retired),null);
  assert.equal(channel.mediaPayload(channel.session,pending).message.file_name_only,true);
  bind(nextHash); reopen();
  const current = bind(firstHash);
  assert.equal(channel.session.liveAfter,pending);
  assert.equal(channel.mediaPayload(channel.session,pending),null);
  assert.equal(channel.matchesReplyOrigin(channel.session,peer,{position:pending,server_id:'7703'}),false);
  const attachment = {type:'weal_attachment',data:{kind:'file',size:4,sha256:'a'.repeat(64),name}};
  assert.equal(current.accept(row('7703',attachment)),false);
  assert.equal(current.accept(row('7704',attachment)),true);
  assert.equal(channel.mediaPayload(channel.session,pos('7704')).message.attachment.size,4);
});

test('filtered recovery crosses an empty interval and history still spans reconnects', async t => {
  const f = await fixture(t);
  const grant = await f.connect(false);
  const api = createWercClient(parseConnection(JSON.stringify(grant)));
  f.emit(event({message_id:'11'}));
  await until(() => f.channel.counts.received === 1);
  f.backend.db.prepare("UPDATE receive_messages SET payload=json_set(payload,'$.observed_at',?) WHERE message_id='11'")
    .run(new Date(Date.now()-60000).toISOString());
  f.channel.suspend(); f.channel.resume();
  await until(() => f.channel.phase === 'connected');
  f.emit(event({message_id:'12'}));
  await until(() => f.channel.counts.received === 2);
  const empty = await api.readMessages(0, undefined, true, true);
  assert.deepEqual([empty.data, empty.next_cursor, empty.cursor], [[],1,{gaps:1,dropped:0}]);
  const fresh = await api.readMessages(empty.next_cursor, undefined, true, true);
  assert.deepEqual([fresh.data.map(row=>row.position), fresh.next_cursor, fresh.cursor], [[2],2,{gaps:2,dropped:0}]);
  for (const after of [-1,0]) {
    const history = await api.readMessages(after);
    assert.deepEqual(history.data.map(row=>row.position), [1,2]);
    assert.deepEqual(history.cursor, fresh.cursor);
  }
  for (const query of ['after=-1&split_on_gap=1', 'after=0&split_on_gap=0','after=0&split_on_gap=1&split_on_gap=1']) {
    const reply = await fetch(grant.api_url+'/messages/native?account_id='+grant.account_id+'&'+query, {headers:grant.headers});
    assert.equal(reply.status, 400);
  }
});

test('intervals survive a database reopen and keep legacy history and other accounts separate', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'weal-continuity-fixture-'));
  let backend = new Backend(dir,0);
  t.after(async () => { if (backend.db.isOpen) await backend.close(); fs.rmSync(dir,{recursive:true,force:true}); });
  const account = 'fixture-account';
  const first = backend.receive.bind(account,self,'fixture');
  first.accept(normalize(event({message_id:'21'}),{self,account}));
  first.close();
  // Model the schema of the previous release, which had messages but no intervals.
  backend.db.exec('DROP TABLE receive_intervals');
  await backend.close();
  backend = new Backend(dir,0);
  const migrated = backend.receive.bind(account,self,'fixture');
  migrated.accept(normalize(event({message_id:'22'}),{self,account}));
  migrated.close(3);
  await backend.close();
  backend = new Backend(dir,0);
  backend.receive.bind(account,self,'fixture');
  await backend.start();
  const grant = backend.grant('A',{receive:true});
  const api = createWercClient(parseConnection(JSON.stringify(grant)));
  const older = await api.readMessages(0, undefined, false, true);
  assert.deepEqual([older.data.map(row=>row.position),older.cursor],[[1],{gaps:0,dropped:0}]);
  const tracked = await api.readMessages(older.next_cursor, undefined, false, true);
  assert.deepEqual([tracked.data.map(row=>row.position),tracked.cursor],[[2],{gaps:1,dropped:0}]);
  assert.deepEqual((await api.readMessages(tracked.next_cursor)).cursor,{gaps:2,dropped:3});
  const second = 'fixture-other-account';
  backend.receive.bind(second,peer,'fixture');
  const other = backend.grant('B',{receive:true});
  const otherApi = createWercClient(parseConnection(JSON.stringify(other)));
  const empty = await otherApi.readMessages(0, undefined, false, true);
  assert.deepEqual([empty.data,empty.cursor],[[],{gaps:1,dropped:0}]);
  const denied = await fetch(grant.api_url+'/messages/native?account_id='+second+'&split_on_gap=1',{headers:grant.headers});
  assert.equal(denied.status,403);
  backend.receive.bind(account,self,'fixture');
  assert.deepEqual((await api.readMessages(tracked.next_cursor)).cursor,{gaps:3,dropped:3});
});

test('an unanswered inbound identity check has a bounded backlog and reports a receive gap', async t => {
  const f = await fixture(t, {retryDelay: 10000});
  const grant = await f.connect();
  let waiting = false;
  f.state.holdIdentity = () => { waiting = true; };
  f.emit(event({message_id: '850'}));
  await until(() => waiting);
  for (let i = 1; i <= 128; i++) f.emit(event({message_id: String(850+i)}));
  await until(() => f.channel.counts.gaps === 1);
  assert.equal(f.channel.phase, 'reconnecting');
  assert.equal(f.channel.counts.received, 0);
  assert.equal(f.backend.receive.session, null);
  assert.equal(f.backend.db.prepare('SELECT COUNT(*) AS n FROM receive_messages').get().n, 0);
  delete f.state.holdIdentity;
  await f.channel.connect(f.config);
  await f.channel.confirm(self, false);
  const api = createWercClient(parseConnection(JSON.stringify(grant)));
  assert.deepEqual((await api.readMessages(0)).cursor, {gaps:2, dropped:129});
});

test('Mac navigation and refresh request only the selected history page', async () => {
  const vm = require('node:vm');
  const calls = [], listeners = {};
  let tick, delayed;
  const ui = vm.createContext({
    window: {appearance: {load: () => new Promise(() => {})}, backend: {mac: true, action: async (op, payload) => {
      calls.push([op, payload.view]);
      if (payload.view === 'messages') await new Promise(resolve => { delayed = resolve; });
      return {ok: true, rows: payload.view === 'messages' ? [{body: '合成消息'}] : [], archiveRows: [],
        ...(payload.view === 'outbox' ? {outbox:[{id:'synthetic-task'}]} : {})};
    }}},
    location: {hash: '#connection'}, document: {addEventListener() {}, querySelector() {}},
    addEventListener: (type, fn) => { listeners[type] = fn; }, setInterval: fn => { tick = fn; }
  });
  for (const file of ['locales.js', 'mac/ui.js', 'mac/bridge-ui.js', 'ui.js'])
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../app', file), 'utf8'), ui, {filename: file});
  vm.runInContext("render = () => {}; prefs = {locale: 'zh-CN'};", ui);
  await vm.runInContext("action('state')", ui);
  await tick();
  ui.location.hash = '#messages'; listeners.hashchange();
  await until(() => typeof delayed === 'function');
  ui.location.hash = '#connection'; listeners.hashchange();
  delayed();
  await until(() => !vm.runInContext('busy', ui));
  assert.equal(vm.runInContext('service.rows.length', ui), 0);
  assert.deepEqual(calls, [['state','connection'], ['state','connection'], ['state','messages']]);
  await tick();
  assert.equal(calls.at(-1)[1], 'connection');
  ui.location.hash = '#outbox'; listeners.hashchange();
  await until(() => vm.runInContext('service.outbox?.length === 1', ui));
  assert.deepEqual(calls.at(-1), ['state','outbox']);
  ui.location.hash = '#connection'; listeners.hashchange();
  assert.equal(vm.runInContext('service.outbox.length', ui), 0);
});

test('older WeAL can be probed without history and resumes from its last position on connect', async () => {
  const worker = new WercTransport('unused'), slot = 'fixture-slot';
  const metadata = {version: 1, self};
  let latest = 0;
  worker.accountId = slot;
  worker.api = {
    getConnection: async () => ({current_connection: {account_id: slot, selection_required: false},
      data: {account_id: slot, weal_binding: metadata}}),
    getReceiverStatus: async cursor => { assert.equal(cursor, 0); return {connected: true}; },
    getLatestPage: async () => {
      latest++;
      return {account_id: slot, data: [{payload: {schema_version: 3, account_id: slot, sender_id: self}}], next_cursor: 71};
    }
  };
  try {
    assert.equal((await worker.request('probe')).profiles[0].account, self);
    assert.equal(latest, 0);
    assert.equal((await worker.profile(true)).cursor, 71);
    assert.equal(latest, 1);
    for (const cursor of [-1, '71', null, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
      metadata.receive_cursor = cursor;
      await assert.rejects(worker.request('probe'), {code: 'account_mismatch'});
    }
    assert.equal(latest, 1);
  } finally { await worker.stop(); }
});

test('a legacy sender cannot submit as a different login between the check and the write', async t => {
  const f = await fixture(t);
  f.state.weal = undefined;
  await f.channel.connect(f.config);
  try { await f.channel.confirm(self, true); }
  catch (e) {
    assert.equal(e.message, 'bridgeScopedSendUnavailable');
    await f.channel.confirm(self, false);
  }
  await f.backend.start();
  const grant = f.backend.grant('Legacy fixture', {receive: true, send: !!f.backend.receive.session.sender});
  const deliveredAs = [];
  f.state.beforeReply = () => { f.state.identity = 'wxid_second_fixture_login'; };
  f.state.deliver = ({body}) => {
    if (body.self_id && body.self_id !== f.state.identity) return false;
    deliveredAs.push(f.state.identity);
    return true;
  };
  f.emit(event());
  await until(() => f.channel.counts.received === 1);
  assert.equal((await createWercClient(parseConnection(JSON.stringify(grant))).getLatestPage()).data.length, 1);
  const result = await f.post(grant, 'legacy-fixture-switch-at-submit');
  assert.deepEqual(deliveredAs, []);
  assert.equal(result.status, 503);
  assert.equal(f.state.posts.length, 0);
  assert.equal(f.backend.db.prepare('SELECT count(*) AS n FROM send_tasks').get().n, 0);
});

test('a quote-only provider keeps its original-message capability and cannot gain text on reconnect', async t => {
  const f = await fixture(t);
  f.state.weal = {version: 1, native_quote: true};
  const grant = await f.connect();
  const capabilities = async () => (await (await fetch(grant.api_url+'/capabilities',{headers:grant.headers})).json()).ready;
  const initial = await capabilities();
  assert(initial.includes('wechat.quote')); assert(!initial.includes('wechat.send'));
  const client = createWercClient(parseConnection(JSON.stringify(grant)));
  await assert.rejects(client.requireReplyAccess(), {code:'reply_access_unavailable'});
  assert.equal((await f.post(grant, 'fixture-quote-only-text')).status, 503);
  f.channel.suspend(); f.state.weal.scoped_text = true; f.channel.resume();
  await until(() => f.channel.phase === 'connected');
  assert.equal(typeof f.backend.receive.session.sender.text, 'undefined');
  assert.equal((await f.post(grant, 'fixture-quote-only-reconnect')).status, 503);
  assert.deepEqual(f.state.posts, []);
  f.state.weal.native_quote = false;
  await client.getConnection();
  assert.equal(f.backend.state().canSend, false);
  assert(!((await capabilities()).includes('wechat.quote')));
});

test('prepared native chat drafts reopen only for the same account and copy', t => {
  const {NativeSetup} = require('../app/mac/native-setup.cjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'weal-native-draft-'));
  t.after(() => fs.rmSync(dir, {recursive:true, force:true}));
  const key = randomBytes(32);
  let keychainAvailable = true;
  const storage = {
    isEncryptionAvailable: () => keychainAvailable,
    encryptString(value) {
      const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', key, iv);
      return Buffer.concat([iv,cipher.update(value,'utf8'),cipher.final(),cipher.getAuthTag()]);
    },
    decryptString(value) {
      const decipher = createDecipheriv('aes-256-gcm', key, value.subarray(0,12));
      decipher.setAuthTag(value.subarray(-16));
      return Buffer.concat([decipher.update(value.subarray(12,-16)),decipher.final()]).toString('utf8');
    }
  };
  const source = '/Applications/Fixture.app';
  const prepared = {bundle:'/Applications/Fixture-Copy.app', mainSHA256:'a'.repeat(64),
    companionSHA256:'b'.repeat(64), sourceBuild:'270645'};
  const configured = new NativeSetup(dir, storage);
  configured.save(source,prepared);
  configured.rememberSelectedChats(self,[peer,group,peer]);
  const sealed = fs.readFileSync(configured.file,'utf8');
  assert(!sealed.includes(self) && !sealed.includes(peer) && !sealed.includes(group));
  const reopen = () => new NativeSetup(dir, storage);
  let app = reopen();
  assert.equal(app.snapshot().prepared,prepared.bundle);
  assert.equal(app.snapshot().chatDraftSaved,true);
  assert.deepEqual(app.draftFor(),[]);
  assert.deepEqual(app.draftFor('wxid_other_fixture'),[]);
  assert.deepEqual(app.draftFor(self),[peer,group]);
  app.save(source,{...prepared});
  assert.deepEqual(reopen().draftFor(self),[peer,group]);

  keychainAvailable = false;
  app = reopen();
  assert.equal(app.snapshot().prepared,prepared.bundle);
  assert.equal(app.snapshot().chatDraftError,'bridgeKeychain');
  assert.deepEqual(app.draftFor(self),[]);
  app.save(source,prepared);
  keychainAvailable = true;
  app = reopen();
  assert.deepEqual(app.draftFor(self),[peer,group]);

  const changed = {...prepared,companionSHA256:'c'.repeat(64)};
  app.save(source,changed);
  app = reopen();
  assert.notEqual(app.snapshot().draftContext,configured.snapshot().draftContext);
  assert.deepEqual(app.draftFor(self),[]);
  app.rememberSelectedChats('wxid_other_fixture',[group]);
  assert.deepEqual(reopen().draftFor(self),[]);
  assert.deepEqual(reopen().draftFor('wxid_other_fixture'),[group]);
  app.clearChatDraft();
  assert.equal(reopen().snapshot().chatDraftSaved,false);
  app.rememberSelectedChats(self,[peer]);
  app.save('/Applications/Other-Fixture.app',null);
  assert.equal(reopen().snapshot().prepared,null);
  assert.deepEqual(reopen().draftFor(self),[]);
  app.forget();
  assert.equal(fs.existsSync(app.file),false);
});

test('the Mac confirmation panel offers bound sends and separate sent-text consent', () => {
  const vm = require('node:vm');
  const ctx = vm.createContext({strings:{}, document:{addEventListener(){}, querySelector:selector =>
    selector === '#bridgeSentText' ? {checked:true} : null}, service:{messageBridge:{}},
    esc:s=>s, t:k=>k, btn:()=>'', busy:false});
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../app/mac/bridge-ui.js'),'utf8'),ctx);
  const view = (textAvailable, quoteAvailable, sentTextAvailable = false) =>
    ctx.macBridgeView({messageBridge:{phase:'confirm',textAvailable,quoteAvailable,sentTextAvailable}});
  assert.match(view(false,false), /bridgeScopedSendUnavailable/);
  assert.doesNotMatch(view(false,false), /id="bridgeSend"/);
  assert.match(view(false,true), /bridgeQuoteOnlySendLabel/);
  assert.match(view(true,false), /id="bridgeSend".*bridgeSendLabel/);
  assert.doesNotMatch(view(false,false), /id="bridgeSentText"/);
  assert.match(view(false,false,true), /id="bridgeSentText".*bridgeSentTextConsent/);
  assert.equal(ctx.macBridgePayload('macBridgeBind').capabilities.syncSentText, true);
  assert.equal(ctx.macBridgePayload('macBridgeBind').sendEnabled, false);
  const profile = {prepared:'/Fixture.app',launchOwned:true,draftContext:'fixture-copy',chatDraftSaved:true};
  const prepared = conversations => ctx.macBridgeView({messageBridge:{phase:'confirm',personal:true,candidate:self,
    nativeSetup:{...profile,conversations}}});
  assert.match(prepared([peer]), new RegExp(peer));
  assert.doesNotMatch(prepared([]), new RegExp(peer));
  assert.equal(ctx.macBridgePayload('macBridgeBind').confirmed,false);
  const directory = (source,complete) => ctx.macBridgeView({messageBridge:{phase:'confirm',personal:true,personalBundled:true,candidate:self,
    nativeSetup:{...profile,contacts:{source,complete,entries:[],revision:source}}}});
  assert.match(directory('native_local_database',true), /bridgeNativeDirectoryComplete/);
  assert.match(directory('loaded_cache',false), /bridgeNativeDirectoryNote/);
});

test('confirming a quote-only preview cannot approve text that appeared after the preview', async t => {
  const f = await fixture(t);
  f.state.weal = {version: 1, native_quote: true};
  const shown = await f.channel.connect(f.config);
  assert.equal(shown.quoteAvailable, true); assert.equal(shown.textAvailable, false);
  f.state.weal.scoped_text = true;
  await f.channel.confirm(self, true, {text:shown.textAvailable,quote:shown.quoteAvailable});
  assert.equal(typeof f.backend.receive.session.sender.quote, 'function');
  assert.equal(typeof f.backend.receive.session.sender.text, 'undefined');
});

test('an existing reply token cannot call an unscoped replacement at the same address', async t => {
  const f = await fixture(t), grant = await f.connect();
  f.channel.stop();
  f.state.weal = undefined;
  await f.channel.connect(f.config);
  await f.channel.confirm(self, false);
  const result = await f.post(grant, 'fixture-old-token-unscoped');
  assert.equal(result.status, 503);
  assert.deepEqual(f.state.posts, []);
  assert.equal(f.backend.db.prepare('SELECT count(*) AS n FROM send_tasks').get().n, 0);
});

test('a submitted preview that lost text support returns to confirmation', async t => {
  const f = await fixture(t);
  f.state.weal.native_quote = true;
  await f.channel.connect(f.config);
  f.state.weal.scoped_text = false;
  await assert.rejects(f.channel.confirm(self, true, {text:true,quote:true}), /bridgeSendChanged/);
  assert.equal(f.channel.snapshot().phase, 'confirm');
  assert.equal(f.backend.receive.session, null);
  assert.equal(f.channel.snapshot().textAvailable, false);
  await f.channel.confirm(self, true, {text:false,quote:true});
  assert.equal(typeof f.backend.receive.session.sender.quote, 'function');
  assert.equal(typeof f.backend.receive.session.sender.text, 'undefined');
});
