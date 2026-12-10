'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const {randomBytes, createHash, createCipheriv, createDecipheriv} = require('node:crypto');
const {spawnSync} = require('node:child_process');
const Module = require('node:module');
const {Backend} = require('../app/backend.cjs');
const {OneBotChannel} = require('../app/mac/onebot-channel.cjs');
const {decodeReceivedVoice} = require('../app/voice-codec.cjs');
const asr = require('../app/asr.cjs');
const {VoiceRecognition} = require('../../dashboard/app/wechat-native/voice-recognition.cjs');
const {createWercClient} = require('../../dashboard/app/wechat-native/werc-client.cjs');
const {parseConnection} = require('../../dashboard/app/public-setup.cjs');
const self = 'wxid_owned_voice_self', peer = 'wxid_owned_voice_peer', account = 'mac-owned-voice-cache';
const login = '230c0341-760b-49be-a2ff-25852857d040';
const otherLogin = '2f7dd121-83a0-42b5-aa76-d57b680e5f48';
const helper = process.env.WEAL_VOICE_CODEC_TEST_BINARY;
const sha = value => createHash('sha256').update(value).digest('hex');

function ownedAudio(mime) {
  const pcm = Buffer.alloc(32000);
  for (let i = 0; i < 16000; i++) pcm.writeInt16LE(Math.round(12000 * Math.sin(i * 440 * 2 * Math.PI / 16000)), i * 2);
  if (mime === 'audio/silk') {
    const header = Buffer.alloc(20);
    [0x43525657, 1, 1, 16000, pcm.length].forEach((value, i) => header.writeUInt32LE(value, i * 4));
    const result = spawnSync(helper, [], {input:Buffer.concat([header, pcm]), timeout:10000});
    assert.equal(result.status, 0, result.stderr?.toString());
    assert.equal(result.stdout.readUInt32LE(8), 0);
    assert.equal(result.stdout.readUInt32LE(20), result.stdout.length - 24);
    return {mime, bytes:result.stdout.subarray(24)};
  }
  const bytes = Buffer.alloc(pcm.length + 44);
  bytes.write('RIFF'); bytes.writeUInt32LE(pcm.length + 36, 4); bytes.write('WAVEfmt ', 8);
  bytes.writeUInt32LE(16, 16); bytes.writeUInt16LE(1, 20); bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(16000, 24); bytes.writeUInt32LE(32000, 28); bytes.writeUInt16LE(2, 32); bytes.writeUInt16LE(16, 34);
  bytes.write('data', 36); bytes.writeUInt32LE(pcm.length, 40); pcm.copy(bytes, 44);
  return {mime, bytes};
}

// This is real AES-GCM using a test-owned key. Production injects Electron
// safeStorage; this fixture never opens the system keychain or user's audio.
function ownedStorage() {
  const key = randomBytes(32);
  return {
    isEncryptionAvailable:() => true,
    encryptString(text) {
      const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', key, iv);
      const encrypted = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
      return Buffer.concat([iv, cipher.getAuthTag(), encrypted]);
    },
    decryptString(bytes) {
      const decipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12));
      decipher.setAuthTag(bytes.subarray(12, 28));
      return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString('utf8');
    }
  };
}

function loadWith(file, overrides) {
  const loaded = new Module(file, module); loaded.filename = file; loaded.paths = module.paths;
  loaded.require = name => Object.hasOwn(overrides, name) ? overrides[name] : Module.prototype.require.call(loaded, name);
  loaded._compile(fs.readFileSync(file, 'utf8'), file);
  return loaded.exports;
}

function serviceClass(counter) {
  const speech = {...asr, status:() => ({available:true, models:['tiny'], engine:'fixture'}),
    transcribeBytes:async (bytes, signal) => {
      signal.throwIfAborted(); asr.validateWav(bytes); assert.equal(bytes.length, 32044);
      let energy = 0;
      for (let i = 44; i < bytes.length; i += 2) energy += bytes.readInt16LE(i) ** 2;
      assert.ok(Math.sqrt(energy / 16000) > 1000);
      counter.transcriptions++;
      return '缓存原音频已进入温迪转写';
    }};
  const voice = loadWith(require.resolve('../app/received-voice.cjs'), {
    './asr.cjs':speech,
    './voice-codec.cjs':{decodeReceivedVoice:(media, signal) => decodeReceivedVoice(media, signal, helper)}
  });
  return loadWith(require.resolve('../app/backend.cjs'), {'./asr.cjs':speech, './received-voice.cjs':voice}).Backend;
}

function bindOwnedChannel(backend, currentLogin, readNativeMedia) {
  const receive = backend.receive, channel = new OneBotChannel(receive, {personal:true});
  Object.assign(channel, {
    generation:1, expected:self, approvedKinds:['voice'], approvedQuoteMedia:[],
    directoryConversations:[peer], loginSession:currentLogin,
    desktopInstance:{pid:12345, started_us:'1234567890123456'},
    socket:{readNativeMedia, terminate() {}}, phase:'connected'
  });
  channel.verifyLogin = async generation => generation === channel.generation && receive.session?.self === self;
  channel.binding = receive.bind(account, self, channel.source, null,
    args => channel.attachment(args, channel.generation, account, self),
    () => channel.verifyLogin(channel.generation), null, sha(currentLogin));
  channel.inbox = {generation:1, account, self, pending:[], count:0, bytes:0, checking:false};
  return channel;
}

async function deliverOwnedVoice(channel) {
  const event = {self_id:self, user_id:peer, sender:{user_id:peer}, message_type:'private',
    from_wxid:peer, to_wxid:self, sender_wxid:peer,
    time:Date.now(), message_id:'12345678901234567890',
    message:[{type:'weal_native_media', data:{kind:'voice'}}]};
  const size = Buffer.byteLength(JSON.stringify(event));
  channel.inbox.pending.push({event, size, receivedAt:event.time});
  channel.inbox.count = 1; channel.inbox.bytes = size;
  await channel.drainIncoming(channel.inbox);
  assert.equal(channel.counts.received, 1);
  return channel.receive.db.prepare('SELECT position,payload FROM receive_messages').get();
}

async function delayedReconnect(t, mime) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'weal-owned-voice-cache-'));
  const media = ownedAudio(mime), storage = ownedStorage(), counter = {transcriptions:0};
  const TestBackend = serviceClass(counter), created = Date.now();
  let now = created, reads = 0, backend, channel;
  const fresh = () => {
    backend = new TestBackend(dir, 0, null, {voiceStorage:storage});
    backend.receive.voiceCache.now = () => now;
  };
  t.after(async () => { channel?.stop(); if (backend?.db.isOpen) await backend.close(); fs.rmSync(dir, {recursive:true, force:true}); });
  fresh();
  const nativeRead = async keys => {
    reads++;
    assert.equal(keys.server_id, '12345678901234567890'); assert.equal(keys.conversation_id, peer);
    if (now - created > 120000) throw Error('native original expired');
    return media;
  };
  channel = bindOwnedChannel(backend, login, nativeRead);
  const accept = channel.binding.accept;
  channel.binding.accept = payload => {
    const identity = backend.receive.voiceCache.identity(payload, backend.receive.session);
    assert.deepEqual(backend.receive.voiceCache.get(identity), media, 'save original before publishing the observation');
    return accept(payload);
  };
  const {position, payload:json} = await deliverOwnedVoice(channel), payload = JSON.parse(json);
  assert.equal(reads, 1);
  const stored = backend.db.prepare('SELECT * FROM received_voice_cache').get();
  assert.equal(stored.size, media.bytes.length);
  const cipher = Buffer.from(stored.encrypted);
  assert.equal(cipher.includes(media.bytes), false); assert.equal(cipher.includes(Buffer.from(media.bytes.toString('base64'))), false);
  assert.equal(cipher.includes(Buffer.from(peer)), false);
  await backend.start();
  const grant = backend.grant('Owned cache fixture', {receive:true}), grantId = backend.db.prepare('SELECT id FROM grants').get().id;
  let api = createWercClient(parseConnection(JSON.stringify(grant)));
  const recognition = new VoiceRecognition(), signal = new AbortController().signal;
  now += 180001; // Native's 120-second lifetime is over; no real-time sleep is needed.
  const run = () => recognition.run(api, position, signal, () => {});
  assert.deepEqual(await run(), {text:'缓存原音频已进入温迪转写', model:'tiny'});
  assert.equal(reads, 1, 'a delayed ASR read must not contact native media');

  channel.stop(); await backend.close(); fresh();
  channel = bindOwnedChannel(backend, login, async () => { reads++; throw Error('native retry is forbidden by fixture'); });
  assert.deepEqual(backend.receive.voiceCache.get(backend.receive.voiceCache.identity(payload, backend.receive.session)), media);
  await backend.start();
  api = createWercClient({...parseConnection(JSON.stringify(grant)), origin:'http://127.0.0.1:' + backend.server.address().port});
  assert.deepEqual(await run(), {text:'缓存原音频已进入温迪转写', model:'tiny'});
  assert.equal(reads, 1, 'reopened database + same-login rebind must use persisted original');
  assert.equal(counter.transcriptions, 2);

  channel.approvedKinds = [];
  await assert.rejects(run(), {code:'voice_unavailable'});
  channel.approvedKinds = ['voice']; channel.directoryConversations = [];
  await assert.rejects(run(), {code:'voice_unavailable'});
  channel.directoryConversations = [peer]; backend.receive.revoke(grantId);
  await assert.rejects(run(), {code:'voice_permission'});
  assert.equal(counter.transcriptions, 2, 'revocation or removal from scope must stop before transcription');
  assert.equal(reads, 1);
  backend.receive.allow(grantId);
  channel.stop(); channel = bindOwnedChannel(backend, otherLogin, nativeRead);
  await assert.rejects(run(), {code:'voice_missing'});
  assert.equal(backend.receive.voiceCache.get(backend.receive.voiceCache.identity(payload, backend.receive.session)), null);
  assert.equal(counter.transcriptions, 2); assert.equal(reads, 1);
}

test('persisted WAV survives 180 seconds and database reopen; Wendi ASR and current permissions use the cache', t => delayedReconnect(t, 'audio/wav'));
(helper ? test : test.skip)('actual SILK survives delayed reconnect, decodes to WAV and reaches Wendi ASR without a native reread', t => delayedReconnect(t, 'audio/silk'));

test('an unavailable safeStorage provider never writes received voice in plaintext or eagerly fetches it', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'weal-owned-voice-no-keychain-'));
  let encryptionAttempts = 0, reads = 0;
  const storage = {isEncryptionAvailable:() => false, encryptString() { encryptionAttempts++; throw Error('unavailable'); }};
  const backend = new Backend(dir, 0, null, {voiceStorage:storage});
  const channel = bindOwnedChannel(backend, login, async () => { reads++; return ownedAudio('audio/wav'); });
  t.after(async () => { channel.stop(); await backend.close(); fs.rmSync(dir, {recursive:true, force:true}); });
  const {payload:json} = await deliverOwnedVoice(channel);
  const identity = backend.receive.voiceCache.identity(JSON.parse(json), backend.receive.session);
  assert.equal(backend.receive.voiceCache.put(identity, ownedAudio('audio/wav')), false);
  assert.equal(backend.receive.voiceCache.get(identity), null);
  assert.equal(backend.db.prepare('SELECT count(*) AS n FROM received_voice_cache').get().n, 0);
  assert.equal(encryptionAttempts, 0); assert.equal(reads, 0);
});
