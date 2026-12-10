'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {randomUUID} = require('node:crypto');
const {setTimeout:delay} = require('node:timers/promises');
const {Backend} = require('../app/backend.cjs');
const {MacManagementTokens, permanent} = require('../app/mac/management-tokens.cjs');

const account = 'owned_management_account';
const self = 'wxid_management_self';
const peer = 'wxid_management_peer';
const room = 'management_room@chatroom';
const accountQuery = '?account_id=' + account;
const encryptedStorageFixture = {isEncryptionAvailable:()=>true, encryptString:value=>Buffer.from(value), decryptString:bytes=>bytes.toString()};
const code = expected => error => error.code === expected;

async function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'weal-management-tokens-'));
  const submitted = [];
  let backend;
  let tokens;
  function open() {
    backend = new Backend(dir, 0, null, {voiceStorage:encryptedStorageFixture});
    tokens = new MacManagementTokens(backend);
    return backend;
  }
  t.after(async () => {
    if (backend?.db.isOpen) await backend.close();
    fs.rmSync(dir, {force:true, recursive:true});
  });
  const binding = open().receive.bind(account, self, 'mac-personal-wechat', {
    text(message) { submitted.push({username:message.username, text:message.text}); return 'local_accepted'; },
    image() { assert.fail('an image without an asset must never be submitted'); }
  }, null, async()=>true, null, 'owned login');
  const directory = [{username:peer, nickname:'合成联系人', remark:null, category:'friend'},
    {username:room, nickname:'合成群聊', remark:null, category:'group'}];
  binding.setContactLabels(directory, directory);
  assert.equal(binding.accept({schema_version:3, account_id:account, sender_id:self, target_id:peer,
    observed_at:new Date().toISOString(), source:'mac-personal-wechat', route:{sender:peer, receiver:self, conversation:peer},
    message:{native_message_id:'18446744073709551615', message_type:1, text:'owned incoming'} }), true);
  await backend.start();
  const issue = (scopes, validity = {kind:'permanent'}, label = 'Owned management token') =>
    tokens.issue({label, accountIds:[account], scopes, validity});
  const request = (credentials, route, {headers, ...options} = {}) => fetch(
    'http://127.0.0.1:' + backend.server.address().port + '/api/v1' + route,
    {signal:AbortSignal.timeout(6500), ...options,
     headers:{...(credentials.headers ?? {Authorization:'Bearer ' + credentials.secret}), ...headers}});
  const post = (credentials, route, body, key = 'owned-managed-text-' + randomUUID()) => request(credentials, route, {
    method:'POST', body:JSON.stringify(body), headers:{'Content-Type':'application/json', 'Idempotency-Key':key}
  });
  return {binding, issue, request, post, submitted,
    get backend(){return backend;}, get tokens(){return tokens;}, async reopen(){if(backend.db.isOpen)await backend.close();open();await backend.start();}};
}

async function httpStatus(reply, expected) {
  const response = await reply;
  assert.equal(response.status, expected);
  return response.json();
}

function textBody(text = 'owned reply') {
  return {account_id:account, username:peer, text};
}

test('managed endpoint scopes bind the registered account and never turn draft permissions into sends', async t => {
  const f = await fixture(t);
  const names = f.issue(['group-names:read']);
  assert.equal(names.info.expires_at, permanent);
  assert.match(names.secret, /^[a-f0-9]{64}$/);
  assert.deepEqual(await httpStatus(f.request(names, '/contacts/group-names' + accountQuery), 200), {account_id:account,data:{[room]:'合成群聊'}});
  await httpStatus(f.request(names, '/contacts/friends' + accountQuery), 403);
  await httpStatus(f.request(names, '/contacts/directory' + accountQuery), 403);
  await httpStatus(f.request(names, '/connections' + accountQuery), 403);
  await httpStatus(f.request(names, '/messages/native' + accountQuery), 403);
  await httpStatus(f.request(names, '/audio/asr-status'), 403);
  await httpStatus(f.request(names, '/openapi.json'), 403);
  await httpStatus(f.request(names, '/service-events'), 403);
  await httpStatus(f.request(names, '/contacts/group-names?account_id=foreign'), 403);
  const identity = f.issue(['connections:read']);
  assert.equal((await httpStatus(f.request(identity, '/connections' + accountQuery), 200)).data.account_id, account);
  await httpStatus(f.request(identity, '/connections/native-identity' + accountQuery), 403);
  await httpStatus(f.request(identity, '/messages/native' + accountQuery), 403);

  const reader = f.issue(['messages:read']);
  const inbox = await httpStatus(f.request(reader, '/messages/native' + accountQuery), 200);
  assert.equal(inbox.data[0].payload.message.text, 'owned incoming');
  await httpStatus(f.request(reader, '/messages/native/1/image' + accountQuery), 403);
  await httpStatus(f.post(reader, '/audio/transcribe', {account_id:account}), 403);
  const draft = f.issue(['operations:create', 'messages:send', 'messages:read']);
  await httpStatus(f.post(draft, '/messages/send-text', textBody()), 403);
  const imageOnly = f.issue(['operations:create', 'messages:send_image', 'messages:execute']);
  await httpStatus(f.post(imageOnly, '/messages/send-text', textBody()), 403);
  await httpStatus(f.post(imageOnly, '/messages/send-image', {account_id:account, username:peer, asset_id:randomUUID()}), 404);
  assert.deepEqual(f.submitted, []);

  const textOnly = f.issue(['operations:create','messages:send','messages:execute'], {kind:'permanent'}, '名'.repeat(80));
  assert.equal(textOnly.info.label.length, 80);
  await httpStatus(f.post(textOnly, '/messages/send-image', {account_id:account, username:peer, asset_id:randomUUID()}), 403);
  await httpStatus(f.post(textOnly, '/messages/send-text/from-message', textBody()), 403);
  await httpStatus(f.post(textOnly, '/messages/send-text', {...textBody(),account_id:'foreign'}), 403);
  const result = await httpStatus(f.post(textOnly, '/messages/send-text', textBody()), 200);
  assert.equal(result.data.evidence, 'local_accepted');
  assert.deepEqual(f.submitted, [{username:peer,text:'owned reply'}]);
  const taskRoute = '/outbox/' + result.data.metadata.id;
  await httpStatus(f.request(textOnly, taskRoute + accountQuery), 403);
  const operations = f.issue(['operations:read']);
  assert.equal((await httpStatus(f.request(operations, taskRoute + accountQuery), 200)).data.evidence, 'local_accepted');
  await httpStatus(f.post(operations, '/messages/send-text', textBody()), 403);
  assert.equal(JSON.stringify(f.tokens.list()).includes(textOnly.secret), false);
  assert.throws(()=>f.issue(['messages:read'], {kind:'timed',seconds:315537897599}),code('INVALID_ARGUMENT'));
  assert.throws(()=>f.issue(['messages:read'], {kind:'timed',seconds:0}),code('INVALID_ARGUMENT'));
  assert.throws(()=>f.tokens.issue({label:'bad account',accountIds:['never-registered'],scopes:['accounts:read'],validity:{kind:'permanent'}}),
    code('CURRENT_CONNECTION_REQUIRED'));
});

test('media-only authorization works offline and separates uploads, downloads and deletes', async t => {
  const f = await fixture(t);
  f.binding.close();
  assert.equal(f.backend.receive.session, null);
  const writer = f.issue(['media:write']);
  const reader = f.issue(['media:read']);
  const data = new FormData();
  data.set('file', new Blob(['owned file contents']), 'owned.txt');
  await httpStatus(f.request(reader, '/media/files' + accountQuery, {method:'POST',body:data}), 403);
  const uploaded = await httpStatus(f.request(writer, '/media/files' + accountQuery, {method:'POST',body:data}), 201);
  const asset = '/media/files/' + uploaded.data.id + accountQuery;
  await httpStatus(f.request(writer, asset), 403);
  await httpStatus(f.request(reader, asset, {method:'DELETE'}), 403);
  const downloaded = await f.request(reader, asset);
  assert.equal(downloaded.status, 200);
  assert.equal(await downloaded.text(), 'owned file contents');
  assert.equal((await f.request(writer, asset,{method:'DELETE'})).status, 204);
  await httpStatus(f.request(reader, asset), 404);
  await httpStatus(f.request(writer, '/messages/native' + accountQuery), 403);
});

async function openStreams(f, credentials) {
  const [service, message] = await Promise.all([
    f.request(credentials, '/events/stream'),
    f.request(credentials, '/messages/native/stream' + accountQuery)
  ]);
  for (const res of [service,message]) {
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /text\/event-stream/);
  }
  return [service.text(), message.text()];
}

test('live expiry and explicit revocation close the owning service and message streams', async t => {
  const f = await fixture(t);
  const timed = f.issue(['events:read','messages:read'], {kind:'timed',seconds:2});
  const timedStreams = await openStreams(f, timed);
  assert.equal(f.backend.streams.size, 1);
  assert.equal(f.backend.receive.listeners.size, 1);
  assert.match(await timedStreams[0], /WeAL/);
  assert.match(await timedStreams[1], /receive\.status/);
  assert.equal(f.backend.streams.size, 0);
  assert.equal(f.backend.receive.listeners.size, 0);
  await httpStatus(f.request(timed, '/status'), 401);
  assert.deepEqual(f.tokens.info(timed.info.id), timed.info);
  const primary = f.issue(['events:read','messages:read']);
  const revokedStreams = await openStreams(f, primary);
  f.backend.revoke(primary.info.id);
  assert.match(await revokedStreams[0], /WeAL/);
  assert.match(await revokedStreams[1], /receive\.status/);
  await httpStatus(f.request(primary, '/messages/native' + accountQuery), 401);
  assert.equal(f.tokens.info(primary.info.id).revoked, true);
  assert.equal(f.backend.db.prepare('SELECT 1 FROM receive_permissions WHERE grant_id=?').get(primary.info.id), undefined);
});

test('startup removes timed backing grants expired while closed and keeps the old Bot contract', async t => {
  const f = await fixture(t);
  const old = f.backend.grant('Existing Bot', {receive:true,send:true,directory:true});
  const active = f.issue(['accounts:read','openapi:read']);
  const timed = f.issue(['accounts:read'], {kind:'timed',seconds:1});
  await httpStatus(f.request(old, '/contacts/group-names' + accountQuery), 200);
  const oldSend = await httpStatus(f.post(old, '/messages/send-text', textBody('old contract')), 200);
  assert.equal(oldSend.data.evidence, 'local_accepted');
  await f.backend.close();
  await delay(Math.max(0, Date.parse(timed.info.expires_at) - Date.now() + 25));
  await f.reopen();
  await httpStatus(f.request(timed, '/status'), 401);
  assert.equal(f.backend.db.prepare('SELECT 1 FROM grants WHERE id=?').get(timed.info.id), undefined);
  assert.deepEqual(f.tokens.info(timed.info.id), timed.info);
  await httpStatus(f.request(active, '/openapi.json'), 200);
  await httpStatus(f.request(old, '/openapi.json'), 200);
  await httpStatus(f.request(old, '/outbox/' + oldSend.data.metadata.id + accountQuery), 200);
  const prior = f.backend.db.prepare('SELECT id FROM grants WHERE label=?').get('Existing Bot');
  f.backend.revoke(prior.id);
  await httpStatus(f.request(old, '/openapi.json'), 401);
  assert.equal(f.tokens.info(prior.id), null);
});
