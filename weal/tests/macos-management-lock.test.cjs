'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {createCipheriv, createDecipheriv, randomBytes} = require('node:crypto');
const {MacManagementLock, managementLockCommands} = require('../app/mac/management-lock.cjs');

const password = '温迪 owned fixture password';
const newPassword = 'private new fixture password';
const defaults = {configured:false, locked:false, hello_enabled:false, idle_minutes:15, retry_after_seconds:0};
const errorCode = code => error => error.code === code;

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'weal-management-lock-'));
  const file = path.join(dir, 'desktop-lock.bin');
  const key = randomBytes(32);
  const changes = [];
  const instances = [];
  const clock = {wall:1788780800000, monotonic:1};
  const keychain = {available:true,
    isEncryptionAvailable() { return this.available; },
    encryptString(value) {
      const nonce = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, nonce);
      const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
      return Buffer.concat([nonce, cipher.getAuthTag(), encrypted]);
    },
    decryptString(value) {
      const cipher = createDecipheriv('aes-256-gcm', key, value.subarray(0, 12));
      cipher.setAuthTag(value.subarray(12, 28));
      return Buffer.concat([cipher.update(value.subarray(28)), cipher.final()]).toString('utf8');
    }};
  const open = () => {
    const lock = new MacManagementLock(dir, {safeStorage:keychain, onChanged:value=>changes.push(value),
      now:()=>clock.wall, monotonicNow:()=>clock.monotonic});
    instances.push(lock);
    return lock;
  };
  t.after(() => {
    for (const lock of instances) lock.close();
    fs.rmSync(dir, {force:true, recursive:true});
    key.fill(0);
  });
  return {dir, file, open, clock, keychain, changes};
}

async function configure(lock, options = {}) {
  return lock.call('configure_app_lock', {currentPassword:'', password, hello:false, idleMinutes:1, ...options});
}

test('setup, startup lock, password, removal and recovery preserve other application data', async t => {
  const f = fixture(t);
  const other = path.join(f.dir, 'state.sqlite3');
  fs.writeFileSync(other, 'owned application data');
  let lock = f.open();
  assert.deepEqual(await lock.call('app_lock_status'), defaults);
  assert.equal(await lock.call('app_lock_hello_available'), 'unavailable');
  await assert.rejects(lock.call('unlock_desktop_hello'), errorCode('HELLO_UNAVAILABLE'));
  await assert.rejects(lock.call('lock_desktop'), errorCode('LOCK_NOT_CONFIGURED'));
  await assert.rejects(configure(lock, {password:'too few'}), errorCode('INVALID_ARGUMENT'));
  await assert.rejects(configure(lock, {idleMinutes:1441}), errorCode('INVALID_ARGUMENT'));
  await assert.rejects(configure(lock, {hello:true}), errorCode('HELLO_UNAVAILABLE'));
  assert.equal(fs.existsSync(f.file), false);
  const first = await configure(lock);
  assert.deepEqual(first.status, {...defaults, configured:true, idle_minutes:1});
  assert.match(first.recovery_code, /^[a-f0-9]{48}$/);
  const encrypted = fs.readFileSync(f.file);
  const plain = f.keychain.decryptString(encrypted);
  for (const value of [password, first.recovery_code]) {
    assert.equal(plain.includes(value), false);
    assert.equal(encrypted.includes(value), false);
    assert.equal(JSON.stringify(f.changes).includes(value), false);
  }
  const record = JSON.parse(plain);
  assert.match(record.salt, /^[a-f0-9]{32}$/);
  assert.match(record.password, /^[a-f0-9]{64}$/);
  assert.match(record.recovery, /^[a-f0-9]{64}$/);
  assert.notEqual(record.password, record.recovery);
  assert.equal(fs.statSync(f.file).mode & 0o777, 0o600);
  assert.equal(managementLockCommands.has('configure_app_lock'), true);
  assert.equal(managementLockCommands.has('register_account'), false);

  lock.close(); lock = f.open();
  assert.deepEqual(await lock.call('app_lock_status'), {...first.status, locked:true});
  assert.throws(() => lock.requireOpen('register_account'), errorCode('APP_LOCKED'));
  assert.throws(() => lock.requireOpen('bootstrap'), errorCode('APP_LOCKED'));
  assert.doesNotThrow(() => lock.requireOpen('startup_status'));
  assert.doesNotThrow(() => lock.requireOpen('close_desktop'));
  await assert.rejects(configure(lock), errorCode('APP_LOCKED'));
  await assert.rejects(lock.call('remove_app_lock', {password}), errorCode('APP_LOCKED'));
  assert.deepEqual(await lock.call('unlock_desktop', {password}), first.status);
  assert.doesNotThrow(() => lock.requireOpen('register_account'));
  const next = await configure(lock, {currentPassword:password, password:newPassword, idleMinutes:0});
  assert.notEqual(next.recovery_code, first.recovery_code);
  assert.equal((await lock.call('lock_desktop')).locked, true);
  await assert.rejects(lock.call('recover_app_lock', {recoveryCode:first.recovery_code}), errorCode('LOCK_CREDENTIAL_INVALID'));
  assert.deepEqual(await lock.call('recover_app_lock', {recoveryCode:'  ' + next.recovery_code.toUpperCase() + '  '}), defaults);
  assert.equal(fs.existsSync(f.file), false);
  assert.equal(fs.readFileSync(other, 'utf8'), 'owned application data');
  assert.deepEqual(await f.open().call('app_lock_status'), defaults);
});

test('activity extends idle deadline and the reported transition blocks management', async t => {
  const f = fixture(t);
  const lock = f.open();
  await configure(lock);
  f.clock.monotonic += 59000;
  await lock.call('app_lock_activity');
  // Idle time is monotonic and cannot expire merely because the wall clock changes.
  f.clock.wall += 3600000;
  f.clock.monotonic += 59999;
  assert.equal((await lock.call('app_lock_status')).locked, false);
  f.clock.monotonic += 1;
  assert.throws(() => lock.requireOpen('capture_start'), errorCode('APP_LOCKED'));
  await assert.rejects(lock.call('app_lock_activity'), errorCode('APP_LOCKED'));
  assert.equal(f.changes.filter(row => row.locked).length, 1);
  await lock.call('unlock_desktop', {password});
  const configured = await configure(lock, {currentPassword:password, idleMinutes:0});
  f.clock.monotonic += 25 * 3600000;
  assert.equal((await lock.call('app_lock_status')).locked, false);
  assert.equal(configured.status.idle_minutes, 0);
  assert.deepEqual(await lock.call('remove_app_lock', {password}), defaults);
});

test('backoff persists across starts and rejects concurrent credential checks', async t => {
  const f = fixture(t);
  let lock = f.open();
  await configure(lock);
  await lock.call('lock_desktop');
  const wrong = lock.call('unlock_desktop', {password:'wrong'});
  await assert.rejects(lock.call('unlock_desktop', {password}), errorCode('LOCK_BUSY'));
  await assert.rejects(lock.call('app_lock_status'), errorCode('LOCK_BUSY'));
  assert.throws(() => lock.requireOpen('register_account'), errorCode('LOCK_BUSY'));
  await assert.rejects(wrong, errorCode('LOCK_CREDENTIAL_INVALID'));
  await assert.rejects(lock.call('unlock_desktop', {password:'wrong again'}), errorCode('LOCK_CREDENTIAL_INVALID'));
  await assert.rejects(lock.call('recover_app_lock', {recoveryCode:'wrong twice'}), errorCode('LOCK_CREDENTIAL_INVALID'));
  assert.equal((await lock.call('app_lock_status')).retry_after_seconds, 5);
  lock.close(); lock = f.open();
  assert.equal((await lock.call('app_lock_status')).retry_after_seconds, 5);
  await assert.rejects(lock.call('unlock_desktop', {password}), errorCode('LOCK_WAIT'));
  f.clock.wall += 5000;
  await assert.rejects(lock.call('unlock_desktop', {password:'fourth wrong'}), errorCode('LOCK_CREDENTIAL_INVALID'));
  assert.equal((await lock.call('app_lock_status')).retry_after_seconds, 10);
  f.clock.wall += 10000;
  assert.equal((await lock.call('unlock_desktop', {password})).retry_after_seconds, 0);
  await lock.call('lock_desktop');
  await assert.rejects(lock.call('unlock_desktop', {password:'after valid'}), errorCode('LOCK_CREDENTIAL_INVALID'));
  assert.equal((await lock.call('app_lock_status')).retry_after_seconds, 0);
});

test('temporary keychain loss and damaged data cannot expose a configured window', async t => {
  const f = fixture(t);
  let lock = f.open();
  f.keychain.available = false;
  await assert.rejects(configure(lock), errorCode('LOCK_KEYCHAIN_UNAVAILABLE'));
  assert.equal(fs.existsSync(f.file), false);
  f.keychain.available = true;
  await configure(lock);
  lock.close(); lock = f.open();
  f.keychain.available = false;
  await assert.rejects(lock.call('app_lock_status'), errorCode('LOCK_KEYCHAIN_UNAVAILABLE'));
  assert.throws(() => lock.requireOpen('register_account'), errorCode('LOCK_KEYCHAIN_UNAVAILABLE'));
  f.keychain.available = true;
  assert.equal((await lock.call('app_lock_status')).locked, true);
  const original = fs.readFileSync(f.file);
  const damaged = Buffer.from(original);
  damaged[damaged.length - 1] ^= 8;
  fs.writeFileSync(f.file, damaged);
  lock.close(); lock = f.open();
  await assert.rejects(lock.call('app_lock_status'), errorCode('LOCK_CONFIG_INVALID'));
  assert.throws(() => lock.requireOpen('register_account'), errorCode('LOCK_CONFIG_INVALID'));
  assert.deepEqual(fs.readFileSync(f.file), damaged);
  fs.writeFileSync(f.file, original);
  assert.equal((await lock.call('unlock_desktop', {password})).locked, false);
});

test('desktop lock blocks management while an existing Bot token still reads and replies', async t => {
  const {Backend} = require('../app/backend.cjs');
  const {normalize} = require('../app/mac/onebot-message.cjs');
  const f = fixture(t);
  const lock = f.open();
  const backend = new Backend(f.dir, 0);
  const submitted = [];
  try {
    const account = 'owned-lock-account', self = 'wxid_owned_lock', peer = 'wxid_owned_counterpart';
    const source = 'mac-onebot-development';
    const binding = backend.receive.bind(account, self, source, {
      text(body) { submitted.push({chat:body.username, text:body.text}); return 'local_accepted'; }
    });
    await backend.start();
    const grant = backend.grant('Owned fixture Bot', {receive:true, send:true});
    await configure(lock);
    assert.equal((await lock.call('lock_desktop')).locked, true);
    assert.throws(() => lock.requireOpen('revoke_token'), errorCode('APP_LOCKED'));
    assert.equal(binding.accept(normalize({self_id:self, user_id:peer,
      message_type:'private', time:Date.now(), message_id:'18446744073709551615',
      message:[{type:'text',data:{text:'owned inbox'}}]}, {self, account, source})), true);
    const inbox = await fetch(grant.api_url + '/messages/native?account_id=' + account, {headers:grant.headers});
    assert.equal(inbox.status, 200);
    assert.equal((await inbox.json()).data[0].payload.message.text, 'owned inbox');
    const sent = await fetch(grant.api_url + '/messages/send-text', {method:'POST',
      headers:{...grant.headers, 'Content-Type':'application/json', 'Idempotency-Key':'fixture-locked-desktop-reply'},
      body:JSON.stringify({account_id:account, username:peer, text:'owned reply'})});
    assert.equal(sent.status, 200);
    assert.equal((await sent.json()).data.evidence, 'local_accepted');
    assert.deepEqual(submitted, [{chat:peer, text:'owned reply'}]);
    assert.equal((await lock.call('app_lock_status')).locked, true);
  } finally {
    await backend.close();
  }
});
