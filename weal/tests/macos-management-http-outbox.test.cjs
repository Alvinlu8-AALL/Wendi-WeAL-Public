'use strict';

const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {randomBytes, randomUUID, createCipheriv, createDecipheriv} = require('node:crypto');
const {setTimeout: delay} = require('node:timers/promises');
const {Backend} = require('../app/backend.cjs');
const {MacManagementCore} = require('../app/mac/management-core.cjs');
const {MacManagementStore} = require('../app/mac/management-store.cjs');

const self = 'wxid_owned_self';
const peer = 'wxid_owned_peer';
const otherPeer = 'wxid_owned_other';
const scope = ['messages:send', 'operations:create'];
const positionScope = [...scope, 'messages:read', 'operations:read'];

function encryptedStorage() {
  const key = randomBytes(32);
  return {
    isEncryptionAvailable:() => true,
    encryptString(value) {
      const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', key, iv);
      const bytes = Buffer.concat([cipher.update(value), cipher.final()]);
      return Buffer.concat([iv, cipher.getAuthTag(), bytes]);
    },
    decryptString(bytes) {
      const cipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12));
      cipher.setAuthTag(bytes.subarray(12, 28));
      return Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()]).toString('utf8');
    }
  };
}

async function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'weal-management-http-outbox-'));
  const safeStorage = encryptedStorage();
  const backend = new Backend(dir, 0, null, {voiceStorage:safeStorage});
  const store = new MacManagementStore(dir, {backend, safeStorage});
  const submitted = [];
  let channel, lookupEvidence = 'unknown';
  const core = new MacManagementCore({dir, safeStorage, backend:() => backend, store:() => store, channel:() => channel});
  t.after(async () => {
    await core.close();
    await store.dispose();
    await backend.close();
    fs.rmSync(dir, {force:true, recursive:true});
  });
  const {id:account} = await core.call('register_account', {label:'Owned registered account'});
  const {id:other} = await core.call('register_account', {label:'Other registered account'});
  await backend.start();
  const query = '?account_id=' + account;
  const issue = (scopes, accountId = account) => core.tokens.issue({label:'Owned client', accountIds:[accountId], scopes, validity:{kind:'permanent'}});
  const request = async (token, route, options = {}) => fetch('http://127.0.0.1:' + backend.server.address().port +
    (route.startsWith('/mcp') ? route : '/api/v1' + route), {
    signal:AbortSignal.timeout(7000), ...options, headers:{...(token.headers || {Authorization:'Bearer ' + token.secret}), ...options.headers}
  });
  const post = (token, route, body, key = randomUUID()) => request(token, route, {
    method:'POST', headers:{'Content-Type':'application/json', 'Idempotency-Key':key}, body:JSON.stringify(body)
  });
  const create = (token, text, key = randomUUID(), fields = {}) => post(token, '/messages/send-text', {
    account_id:account, username:peer, text, wait_seconds:0, ...fields
  }, key);
  const connect = () => {
    const sender = {
      text(message) {
        assert(backend.outbox.lookup(account, message.id), 'persist attempt before submission');
        submitted.push(message);
        return 'local_accepted';
      },
      quote(message) {
        assert(backend.outbox.lookup(account, message.id), 'persist attempt before submission');
        submitted.push(message);
        return 'native_queued';
      },
      lookup:async () => lookupEvidence
    };
    const binding = backend.receive.bind(account, self, 'mac-personal-wechat', sender, null, async () => true, null, 'owned-login-hash');
    channel = {personal:true, phase:'connected', binding, expected:self, sender, allowText:true, allowQuote:true, generation:3,
      loginSession:'owned-login', desktopInstance:{pid:43210, started_us:'123456789'},
      personalRuntime:{configuration:{conversations:[peer, otherPeer]}}, allowsConversation:target => [peer, otherPeer].includes(target)};
    return binding;
  };
  const record = (binding, messageId, text) => {
    assert.equal(binding.accept({schema_version:3, account_id:account, sender_id:self, target_id:peer,
      observed_at:new Date().toISOString(), source:'mac-personal-wechat', route:{sender:peer, receiver:self, conversation:peer},
      message:{native_message_id:messageId, message_type:1, text}}), true);
    return backend.db.prepare('SELECT position FROM receive_deliveries WHERE account=? AND message_id=?').get(account, messageId).position;
  };
  const approve = async id => {
    const preview = await core.call('preview_send', {accountId:account, outboxId:id});
    assert.equal(preview.payload.context.identity_verified, true);
    const approved = await core.call('approve_send', {accountId:account, outboxId:id,
      requestDigest:preview.status.metadata.request_digest, confirmed:true});
    return {preview, approved};
  };
  return {backend, core, account, other, query, issue, post, request, create, connect, record, approve, submitted,
    set evidence(value){lookupEvidence = value;}};
}

async function status(reply, expected) {
  const response = await reply, body = await response.json();
  assert.equal(response.status, expected, JSON.stringify(body));
  return body;
}

async function until(predicate) {
  for (let i = 0; i < 80; i++) {
    const value = await predicate();
    if (value) return value;
    await delay(20);
  }
  assert.fail('condition did not become true in the fixture');
}

test('offline text is encrypted and independently idempotent per authorized token; list, status and cancellation stay private', async t => {
  const f = await fixture(t), first = f.issue(positionScope), second = f.issue(positionScope), foreign = f.issue(positionScope, f.other);
  const draft = (await status(f.create(first, 'Original sensitive local draft', 'owned-same-key-across-grants'), 200)).data;
  const id = draft.metadata.id, route = '/outbox/' + id;
  assert.equal(draft.state, 'awaiting_approval');
  assert.equal(draft.metadata.creator_id, first.info.id);
  assert.equal(f.backend.receive.session, null);
  assert.equal(f.submitted.length, 0);
  const row = f.core.drafts().row(f.account, id);
  assert(!Buffer.from(row.sealed).includes(Buffer.from('Original sensitive local draft')));
  assert.equal((await status(f.create(first, 'Original sensitive local draft', 'owned-same-key-across-grants'), 200)).data.metadata.id, id);
  assert.equal((await status(f.create(first, 'Changed request', 'owned-same-key-across-grants'), 409)).error.code, 'IDEMPOTENCY_CONFLICT');
  const independent = (await status(f.create(second, 'Different owner', 'owned-same-key-across-grants'), 200)).data;
  assert.notEqual(independent.metadata.id, id);
  assert.equal(independent.metadata.creator_id, second.info.id);
  assert.equal((await status(f.request(first, route + f.query), 200)).data.metadata.id, id);
  await status(f.request(second, route + f.query), 404);
  await status(f.request(second, route + f.query, {method:'DELETE'}), 404);
  await status(f.request(foreign, '/outbox' + f.query), 403);
  await status(f.create(foreign, 'Wrong account'), 403);
  await status(f.post(first, '/messages/send-text/from-message', {account_id:f.account}), 403);
  await status(f.post(first, route + '/submit', {account_id:f.account}), 403);
  await status(f.create(first, 'Invalid wait', randomUUID(), {wait_seconds:121}), 400);
  await status(f.create(first, 'Invalid header', 'short'), 400);
  await status(f.create(first, 'Unverified origin', randomUUID(), {reply_origin:{position:1, server_id:'1'}}), 400);
  const another = (await status(f.create(first, 'Second personal draft'), 200)).data;
  const page = await status(f.request(first, '/outbox/history' + f.query + '&limit=1'), 200);
  assert.deepEqual(page.data.map(task => task.metadata.id), [another.metadata.id]);
  const next = await status(f.request(first, '/outbox/history' + f.query + '&limit=1&before=' + page.next_cursor), 200);
  assert.deepEqual(next.data.map(task => task.metadata.id), [id]);
  assert.equal(next.next_cursor, null);
  const list = await status(f.request(second, '/outbox' + f.query), 200);
  assert.deepEqual(list.data.map(task => task.metadata.id), [independent.metadata.id]);
  const writeOnly = f.issue(scope), own = (await status(f.create(writeOnly, 'Write only draft'), 200)).data;
  await status(f.request(writeOnly, '/outbox/' + own.metadata.id + f.query), 403);
  assert.equal((await status(f.request(writeOnly, '/outbox/' + own.metadata.id + f.query, {method:'DELETE'}), 200)).data.state, 'canceled');
  assert.equal((await status(f.request(first, route + f.query, {method:'DELETE'}), 200)).data.state, 'canceled');
  assert.equal(f.backend.db.prepare('SELECT count(*) AS n FROM send_tasks').get().n, 0);
});

test('waiting HTTP text is submitted exactly once after a real desktop approval and shows provider receipt evidence', async t => {
  const f = await fixture(t), token = f.issue([...positionScope, 'capabilities:read']);
  const waiting = f.create(token, 'Owned text that requires approval', randomUUID(), {wait_seconds:4});
  const draft = await until(async () => (await status(f.request(token, '/outbox' + f.query), 200)).data[0]);
  assert.equal(draft.state, 'awaiting_approval');
  assert.equal(f.submitted.length, 0);
  const binding = f.connect();
  assert.equal(typeof binding.accept, 'function');
  const capabilities = await status(f.request(token, '/capabilities'), 200);
  assert.equal(capabilities.data.find(cap => cap.id === 'messages.send_text').availability, 'unavailable');
  const {preview, approved} = await f.approve(draft.metadata.id);
  assert.equal(preview.payload.text, 'Owned text that requires approval');
  assert.equal(approved.state, 'queued');
  const delivered = (await status(waiting, 200)).data;
  assert.equal(delivered.state, 'unknown');
  assert.equal(delivered.evidence, 'local_accepted');
  assert.equal(f.submitted.length, 1);
  f.evidence = 'server_accepted';
  const route = '/outbox/' + draft.metadata.id;
  const reconciled = (await status(f.post(token, route + '/reconcile', {account_id:f.account}), 200)).data;
  assert.equal(reconciled.state, 'server_accepted');
  assert.equal((await status(f.request(token, route + f.query), 200)).data.state, 'server_accepted');
  await status(f.request(token, route + f.query, {method:'DELETE'}), 409);
  const unrelatedBot = f.backend.grant('Legacy local Bot', {receive:true, send:true});
  await status(f.request(unrelatedBot, route + f.query), 404);
  const oldDirect = await status(f.post(unrelatedBot, '/messages/send-text', {account_id:f.account, username:peer, text:'Owned old Bot text'}), 200);
  assert.equal(oldDirect.data.evidence, 'local_accepted');
  assert.equal(f.submitted.length, 2);
});

test('observed quote drafts prove the original recipient and exact ID before storage and do not weaken automatic reply scope', async t => {
  const f = await fixture(t), token = f.issue(positionScope), canSend = f.issue([...positionScope, 'messages:execute']);
  const mediaDraft = f.issue(['operations:create', 'messages:send_image']);
  const binding = f.connect();
  const originalId = '18446744073709551615';
  const position = f.record(binding, originalId, 'Owned text being quoted');
  const message = {position, server_id:originalId, username:peer, text:'Owned quote draft', idempotency_key:randomUUID()};
  const route = '/messages/send/quote';
  const sendQuote = overrides => f.post(token, route, {account_id:f.account, message:{...message, ...overrides}});
  await status(f.post(f.issue(scope), route, {account_id:f.account, message}), 403);
  await status(sendQuote({username:otherPeer}), 409);
  await status(sendQuote({server_id:'123456'}), 409);
  await status(sendQuote({server_id:123456}), 400);
  await status(sendQuote({position:9000}), 404);
  await status(sendQuote({selection:{view_id:randomUUID(), local_id:'1'}}), 501);
  const saved = (await status(sendQuote({}), 200)).data;
  assert.equal(saved.metadata.schema_version, 8);
  assert.equal(saved.metadata.creator_id, token.info.id);
  assert.equal(saved.state, 'awaiting_approval');
  assert.equal(f.submitted.length, 0);
  const image = await status(f.post(mediaDraft, '/messages/send-image', {account_id:f.account, username:peer, asset_id:randomUUID()}), 501);
  assert.equal(image.error.code, 'UNSUPPORTED_PLATFORM');
  await f.approve(saved.metadata.id);
  await until(() => f.submitted.length === 1);
  assert.equal(f.submitted[0].kind, 'quote');
  assert.deepEqual(f.submitted[0].replyOrigin, {position, server_id:originalId, sender_id:peer});
  await status(f.post(canSend, '/messages/send-text/from-message', {account_id:f.account, username:peer, text:'Forged',
    reply_origin:{position, server_id:'123456'}}), 412);
  const result = await status(f.post(canSend, '/messages/send-text/from-message', {account_id:f.account, username:peer, text:'Authorized automatic reply',
    reply_origin:{position, server_id:originalId}}), 200);
  assert.equal(result.data.evidence, 'local_accepted');
  assert.equal(f.submitted.length, 2);
});

test('revoking an active waiter closes its HTTP access without submitting the pending draft', async t => {
  const f = await fixture(t), token = f.issue(positionScope);
  const waiting = f.create(token, 'Unapproved draft', randomUUID(), {wait_seconds:5});
  const original = await until(async () => (await status(f.request(token, '/outbox' + f.query), 200)).data[0]);
  f.backend.revoke(token.info.id);
  const revoked = await status(waiting, 401);
  assert.equal(revoked.error.code, 'UNAUTHORIZED');
  assert.equal(f.backend.managementHttpOutbox.waiters, 0);
  assert.equal(f.core.drafts().status(f.core.drafts().row(f.account, original.metadata.id)).state, 'awaiting_approval');
  assert.equal(f.submitted.length, 0);
});

test('explicit client submission requires the same owning execute token and never retries a consumed attempt', async t => {
  const f = await fixture(t), token = f.issue([...positionScope, 'messages:execute']);
  const other = f.issue([...positionScope, 'messages:execute']);
  const draft = await f.core.drafts().createOwnedTextDraft({accountId:f.account, targetId:peer, text:'Owned client task',
    idempotencyKey:randomUUID()}, token.info.id);
  const route = '/outbox/' + draft.metadata.id + '/submit';
  await status(f.post(other, route, {account_id:f.account}), 404);
  await status(f.post(token, route, {account_id:f.account}), 503);
  f.connect();
  const queued = await status(f.post(token, route, {account_id:f.account}), 200);
  assert(['queued', 'submitting', 'unknown'].includes(queued.data.state));
  await until(() => f.submitted.length === 1);
  await status(f.post(token, route, {account_id:f.account}), 200);
  assert.equal(f.submitted.length, 1);
});

test('Mac MCP uses the newly published outbox contract with the original token and never turns a draft into an automatic send', async t => {
  const f = await fixture(t), token = f.issue(positionScope);
  const call = async (name, args, readOnly = false) => status(f.request(token, readOnly ? '/mcp/read' : '/mcp', {
    method:'POST', headers:{'Content-Type':'application/json', Accept:'application/json, text/event-stream'},
    body:JSON.stringify({jsonrpc:'2.0', id:1, method:'tools/call', params:{name, arguments:args}})
  }), 200);
  const draft = {method:'POST', path:'/api/v1/messages/send-text', idempotency_key:randomUUID(),
    body:{account_id:f.account, username:peer, text:'Owned MCP draft', wait_seconds:0}};
  assert.equal((await call('api_call', draft, true)).error.code, -32602);
  const created = (await call('api_call', draft)).result.structuredContent;
  assert.equal(created.status, 200);
  assert.equal(created.body.data.state, 'awaiting_approval');
  const id = created.body.data.metadata.id;
  const history = (await call('api_read', {method:'GET', path:'/api/v1/outbox/history' + f.query}, true)).result.structuredContent;
  assert.deepEqual(history.body.data.map(task => task.metadata.id), [id]);
  const canceled = (await call('api_call', {method:'DELETE', path:'/api/v1/outbox/' + id + f.query})).result.structuredContent;
  assert.equal(canceled.body.data.state, 'canceled');
  assert.deepEqual(f.submitted, []);
});
