'use strict';

const {test} = require('node:test');
const assert = require('node:assert/strict');
const {EventEmitter} = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {Backend} = require('../app/backend.cjs');
const {OneBotChannel} = require('../app/mac/onebot-channel.cjs');

const self = 'wxid_fixture_self';
const peer = 'wxid_fixture_peer';
const member = 'wxid_fixture_member';
const room = 'owned_room@chatroom';
const foreign = 'wxid_unselected';
const login = '4dd10504-7a08-41ff-9438-a7d13f363582';
const newerLogin = 'e6dbfb05-0a08-4d33-a188-3cddaded7350';
const desktop = {pid:2853, started_us:1780000000000001};
const scope = {self_id:self, login_session_id:login, desktop_instance:desktop};
const exactId = '18446744073709551615';
const now = 1780000000000;

function ownedDirectory(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'weal-native-backfill-'));
  const opened = [];
  t.after(async () => {
    for (const item of opened.reverse()) await item.close();
    fs.rmSync(directory, {force:true, recursive:true});
  });
  return {directory, opened};
}

async function open(owner, {chats = [peer, room], allow = true, offers = true} = {}) {
  const backend = new Backend(owner.directory, 0);
  const calls = [], subscriptions = [];
  let socket, currentLogin = login, closed = false;
  let respond = request => page(request);
  const runtime = {
    configuration:{conversations:chats},
    verifyDesktop:value => value?.pid === desktop.pid && value?.started_us === desktop.started_us,
    open() {
      const lease = socket = new EventEmitter();
      lease.desktopInstance = desktop;
      lease.terminate = () => {};
      lease.request = async (op, args, signal) => {
        const identity = {...scope, login_session_id:currentLogin};
        if (op === 'get_status') return {online:true};
        if (op === 'get_login_info') return {user_id:self, weal:{version:1, ...identity, history_interval_v1:offers}};
        if (op === 'subscribe') { subscriptions.push(args); return identity; }
        if (op === 'history_interval_page') { calls.push(args); return respond(args, signal); }
        throw Error('unexpected fixture operation: ' + op);
      };
      queueMicrotask(() => lease.emit('open'));
      return lease;
    }
  };
  const channel = new OneBotChannel(backend.receive, {personal:true, personalRuntime:runtime, heartbeat:100000});
  const fixture = {
    backend, channel, calls, subscriptions,
    replyWith(handler) { respond = handler; },
    disconnect() { socket.emit('close'); },
    replaceLogin() { currentLogin = newerLogin; },
    async close() {
      if (closed) return;
      closed = true;
      channel.stop();
      await backend.close();
    }
  };
  owner.opened.push(fixture);
  await channel.connect();
  assert.equal(channel.snapshot().historyIntervalAvailable, offers);
  const confirm = () => channel.confirm(self, false, {text:false, quote:false, recoverMessages:allow});
  if (allow && !offers) {
    await assert.rejects(confirm, /bridgeProtocol/);
    return fixture;
  }
  await confirm();
  const job = channel.backfillJob;
  assert.equal(!!job, allow);
  if (job) {
    clearTimeout(job.timer);
    job.schedule = false;
    job.now = () => now;
    fixture.job = job;
  }
  await backend.start();
  fixture.reader = backend.grant('Synthetic recovery reader', {receive:true});
  fixture.read = (route, options = {}) => api(fixture.reader, route, options);
  return fixture;
}

function page(request, items = [], next = null) {
  const {cursor, ...fields} = request;
  return {...fields, complete:false, items, next, native_count:items.length};
}

function item(request, extra = {}) {
  const conversation = request.conversation_id;
  return {conversation, chat_user:conversation === room ? member : peer, created_at:request.to_s - 4,
    local_id:12, native_type:1, native_subtype:0, direction:'incoming', server_id:exactId,
    content:'Owned historical text', ...extra};
}

function api(connection, route, {query = {}, headers = {}, signal} = {}) {
  const url = new URL(connection.api_url + route);
  url.search = new URLSearchParams({account_id:connection.account_id, ...query});
  return fetch(url, {headers:{...connection.headers, ...headers}, signal});
}

async function json(response, status = 200) {
  const answer = await response;
  assert.equal(answer.status, status);
  return answer.json();
}

async function openEvents(fixture, after) {
  const response = await fixture.read('/messages/recovered/stream', {
    headers:{'Last-Event-ID':String(after)}, signal:AbortSignal.timeout(4000)
  });
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /^text\/event-stream/);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  return {
    async next() {
      for (;;) {
        const split = buffer.indexOf('\n\n');
        if (split >= 0) {
          const frame = buffer.slice(0, split);
          buffer = buffer.slice(split + 2);
          const event = /^event: (.+)$/m.exec(frame)?.[1];
          if (event) return {event, id:/^id: (\d+)$/m.exec(frame)?.[1], data:JSON.parse(/^data: (.+)$/m.exec(frame)[1])};
          continue;
        }
        const {value, done} = await reader.read();
        if (done) return null;
        buffer += decoder.decode(value, {stream:true});
      }
    },
    close:() => reader.cancel()
  };
}

test('confirmed scoped history reaches SQLite, the desktop view and recovery HTTP without creating live positions', async t => {
  const f = await open(ownedDirectory(t));
  assert.deepEqual(f.subscriptions, [{...scope, permissions:{text:false, quote:false, attachment_kinds:[], recover_messages:true}}]);
  assert.equal(f.channel.snapshot().recoverMessages, true);
  const pointer = {created_at:now/1000 - 3, sort_id:exactId, local_id:13};
  f.replyWith(request => {
    assert.deepEqual({self_id:request.self_id, login_session_id:request.login_session_id, desktop_instance:request.desktop_instance}, scope);
    assert.equal(request.limit, 64);
    if (request.conversation_id === room) return page(request, [item(request, {server_id:'900', native_type:49,
      native_subtype:57, content:member + ':\r\nReply\nColleague：Quoted words'})]);
    assert.equal(request.conversation_id, peer);
    if (request.cursor) {
      assert.deepEqual(request.cursor, pointer);
      return page(request, [item(request)]);
    }
    return page(request, [item(request), item(request, {created_at:pointer.created_at, local_id:13,
      server_id:undefined, chat_user:self, direction:'outgoing', native_type:43, content:undefined, content_omitted:true})], pointer);
  });

  await f.job.tick();
  const first = await json(f.read('/messages/recovered'));
  assert.equal(first.data.length, 1);
  const [record, local] = first.data[0].rows.map(v => v.message);
  assert.equal(record.server_id, exactId);
  assert.equal(local.local_id, '13');
  assert.equal(local.server_id, null);
  assert.equal(local.text, null);
  assert.equal(local.content_status, 'metadata_only');
  assert.equal(local.message_type, '43');

  const events = await openEvents(f, first.next);
  try {
    const status = await events.next();
    assert.equal(status.event, 'recovery.status');
    assert.equal(status.data.historical_complete, false);
    await f.job.tick();
    assert.equal((await events.next()).event, 'recovery.status');
    const recovered = await events.next();
    assert.equal(recovered.event, 'messages.recovered');
    assert.equal(recovered.id, String(recovered.data.position));
    assert(recovered.data.position > first.next);
    const [card] = recovered.data.rows;
    assert.equal(card.username, room);
    assert.equal(card.message.message_type, String((57n << 32n) | 49n));
    assert.equal(card.message.text, 'Reply\nColleague：Quoted words');
  } finally { await events.close(); }

  await f.job.tick();
  assert.deepEqual(f.calls.map(v => v.conversation_id), [peer, room, peer]);
  const status = await json(f.read('/messages/recovered/status'));
  assert.equal(status.source_count, 2);
  assert.equal(status.pages, 3);
  assert.equal(status.rows, 3);
  assert.equal(status.historical_complete, false);
  const full = await json(f.read('/messages/recovered', {query:{limit:'2'}}));
  assert.equal(full.data.length, 2);
  assert.equal(full.has_more, false);
  const recent = await f.backend.desktopMessages('messages');
  assert.deepEqual(recent.rows.map(r => [r.chat,r.kind,r.direction,r.messageId]).sort(), [
    [room,49,'incoming','900'], [peer,1,'incoming',exactId], [peer,43,'outgoing',`local:${pointer.created_at}:13`]
  ].sort());
  assert.equal(recent.rows.find(r => r.kind === 49).body, 'Reply\nColleague：Quoted words');
  assert.deepEqual((await json(f.read('/messages/native', {query:{after:'0'}}))).data, []);
  assert.equal(f.channel.counts.received, 0);
  const statusOnly = f.backend.grant('Synthetic status reader');
  for (const route of ['/messages/recovered', '/messages/recovered/status', '/messages/recovered/stream']) {
    assert.deepEqual(await json(api(statusOnly, route, {query:{account_id:f.reader.account_id}}), 403), {error:'account_scope_required'});
  }
});

test('reopening a profile continues the durable archive cursor and reads only the current selected chats', async t => {
  const dir = ownedDirectory(t);
  const first = await open(dir);
  const pointer = {created_at:now/1000 - 3, sort_id:exactId, local_id:14};
  first.replyWith(request => {
    if (request.conversation_id === room) return page(request, [item(request, {server_id:'702'})]);
    if (request.from_s) return page(request);
    return page(request, [item(request, {server_id:'703', local_id:pointer.local_id, created_at:pointer.created_at})], pointer);
  });
  for (let index = 0; index < 3; ++index) await first.job.tick();
  assert.deepEqual(first.calls.map(v => [v.conversation_id, v.from_s === 0]), [[peer,false],[room,false],[peer,true]]);
  const archive = first.calls.at(-1);
  await first.close();

  const reopened = await open(dir, {chats:[peer]});
  const narrowed = await json(reopened.read('/messages/recovered', {query:{limit:'2'}}));
  assert.deepEqual(narrowed.data.flatMap(batch => batch.rows.map(row => row.username)), [peer]);
  assert.equal(narrowed.status.source_count, 1);
  assert.deepEqual((await reopened.backend.desktopMessages('messages')).rows.map(row => row.chat).sort(), [peer,room].sort());
  const events = await openEvents(reopened, 0);
  try {
    assert.equal((await events.next()).data.source_count, 1);
    const batch = await events.next();
    assert.equal(batch.event, 'messages.recovered');
    assert.deepEqual(batch.data.rows.map(row => row.username), [peer]);
  } finally { await events.close(); }
  reopened.replyWith(request => {
    assert.deepEqual(request, {...archive,cursor:pointer});
    return page(request, [item(request, {server_id:'704', native_type:49, native_subtype:6,
      content:'Resumed owned.pdf', created_at:pointer.created_at - 1})]);
  });
  await reopened.job.tick();
  assert.equal(reopened.calls.length, 1);
  const resumed = await json(reopened.read('/messages/recovered', {query:{limit:'2'}}));
  assert.deepEqual(resumed.data.flatMap(batch => batch.rows.map(row => row.message.server_id)), ['703','704']);
  assert.equal(resumed.status.historical_complete, false);
});

test('interval history requires an offered capability and separate explicit approval', async t => {
  const unchecked = await open(ownedDirectory(t), {allow:false});
  assert.equal(unchecked.channel.snapshot().recoverMessages, false);
  assert.equal(unchecked.subscriptions.length, 1);
  assert(!Object.hasOwn(unchecked.subscriptions[0].permissions, 'recover_messages'));
  assert.deepEqual(unchecked.calls, []);
  const inactive = await json(unchecked.read('/messages/recovered'));
  assert.deepEqual(inactive.data, []);
  assert.equal(inactive.status.source_count, 0);
  const unavailable = await open(ownedDirectory(t), {offers:false});
  assert.deepEqual(unavailable.calls, []);
  assert.deepEqual(unavailable.subscriptions, []);
});

test('a continuation cannot reuse its input cursor by reordering fields', async t => {
  const f = await open(ownedDirectory(t), {chats:[peer]});
  const first = {created_at:now/1000 - 3, sort_id:exactId, local_id:12};
  f.replyWith(request => request.cursor
    ? page(request, [item(request, {server_id:'811'})], {sort_id:first.sort_id, local_id:first.local_id, created_at:first.created_at})
    : page(request, [item(request)], first));
  await f.job.tick();
  await f.job.tick();
  const output = await json(f.read('/messages/recovered', {query:{limit:'2'}}));
  assert.deepEqual(output.data.flatMap(batch => batch.rows.map(row => row.message.server_id)), [exactId]);
  assert.deepEqual(output.status.errors, ['NATIVE_HISTORY_INVALID']);
});

test('archive recovery retries the same native cursor after a SQLite rollback', async t => {
  const f = await open(ownedDirectory(t), {chats:[peer]});
  const pointer = {created_at:now/1000 - 3, sort_id:exactId, local_id:12};
  f.replyWith(request => {
    if (request.from_s) return page(request);
    if (request.cursor) return page(request, [item(request, {server_id:'812', local_id:13, created_at:pointer.created_at - 1})]);
    return page(request, [item(request)], pointer);
  });
  await f.job.tick();
  await f.job.tick();
  f.backend.db.exec(`CREATE TEMP TRIGGER fail_owned_batch BEFORE INSERT ON mac_backfill_batches
    BEGIN SELECT RAISE(ABORT, 'synthetic batch write failure'); END;`);
  await f.job.tick();
  const failedRequest = f.calls.at(-1);
  assert.deepEqual(failedRequest.cursor, pointer);
  const failed = await json(f.read('/messages/recovered', {query:{limit:'2'}}));
  assert.equal(failed.data.length, 1);
  assert.deepEqual(failed.status.errors, ['NATIVE_HISTORY_UNAVAILABLE']);

  f.backend.db.exec('DROP TRIGGER fail_owned_batch');
  await f.job.tick();
  assert.equal(f.calls.length, 4);
  assert.deepEqual(f.calls.at(-1), failedRequest);
  const recovered = await json(f.read('/messages/recovered', {query:{limit:'2'}}));
  assert.deepEqual(recovered.data.flatMap(batch => batch.rows.map(row => row.message.server_id)), [exactId,'812']);
  assert.deepEqual(recovered.status.errors, []);
});

test('foreign rows and late pages after disconnect or login replacement do not enter recovery storage', async t => {
  const invalid = await open(ownedDirectory(t), {chats:[peer]});
  invalid.replyWith(request => page(request, [item(request, {conversation:foreign, chat_user:foreign})]));
  await invalid.job.tick();
  const failed = await json(invalid.read('/messages/recovered'));
  assert.deepEqual(failed.data, []);
  assert.deepEqual(failed.status.errors, ['NATIVE_HISTORY_INVALID']);

  for (const transition of ['disconnect', 'replaceLogin']) {
    const f = await open(ownedDirectory(t), {chats:[peer]});
    const started = Promise.withResolvers(), release = Promise.withResolvers();
    f.replyWith(async (request, signal) => {
      started.resolve(signal);
      await release.promise;
      return page(request, [item(request)]);
    });
    const tick = f.job.tick();
    const signal = await started.promise;
    f[transition]();
    if (transition === 'disconnect') assert(signal.aborted);
    release.resolve();
    await tick;
    assert(signal.aborted);
    assert.equal(f.backend.db.prepare('SELECT COUNT(*) AS n FROM mac_backfill_batches').get().n, 0);
    assert.equal(f.backend.db.prepare('SELECT COUNT(*) AS n FROM receive_recovered_text').get().n, 0);
    assert.equal(f.backend.db.prepare('SELECT COUNT(*) AS n FROM receive_messages').get().n, 0);
  }
});
