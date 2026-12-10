'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {EventEmitter, once} = require('node:events');
const {PassThrough} = require('node:stream');
const {createHash} = require('node:crypto');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const {Backend} = require('../weal/app/backend.cjs');
const {PersonalDriver} = require('../weal/app/mac/personal-driver.cjs');
const {OneBotChannel} = require('../weal/app/mac/onebot-channel.cjs');
const {normalize} = require('../weal/app/mac/onebot-message.cjs');
const {renderWxgf, wxgfMime} = require('../weal/app/mac/wxgf-codec.cjs');
const {createWercClient} = require('../dashboard/app/wechat-native/werc-client.cjs');
const {incomingRow} = require('../dashboard/app/wechat-native/werc-transport.cjs');
const {IncomingMedia} = require('../dashboard/app/wechat-native/werc-incoming-media.cjs');
const {parseConnection} = require('../dashboard/app/public-setup.cjs');

const helper = path.resolve(process.argv[2]);
const fixtures = path.join(__dirname, '../weal-core/tests/fixtures');
const animation = fs.readFileSync(path.join(fixtures, 'owned-received-emoticon.wxgf'));
const originalGif = fs.readFileSync(path.join(fixtures, 'owned-send-emoticon.gif'));
const manifest = JSON.parse(fs.readFileSync(path.join(fixtures, 'owned-received-emoticon.json'), 'utf8'));
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

function framed(body) {
  const header = Buffer.alloc(4);
  header.writeUInt32BE(body.length);
  return Buffer.concat([header, body]);
}
const json = value => Buffer.from(JSON.stringify(value));

function applicationPipe(findAsset) {
  // Exercise the length reader and descriptor/binary matching without spawning a host.
  const source = new PassThrough();
  const driver = Object.create(PersonalDriver.prototype);
  EventEmitter.call(driver);
  const requests = [];
  Object.assign(driver, {pending:new Map(), child:{exitCode:0, stdin:{
    end() {}, destroy() {},
    write(frame, callback) {
      assert.equal(frame.readUInt32BE(0), frame.length - 4);
      const {id, op, args} = JSON.parse(frame.subarray(4));
      requests.push({op, args});
      const item = findAsset(args.server_id);
      if (!item) source.write(framed(json({id, error:true})));
      else {
        const {bytes, mime, transport, native_download} = item;
        const asset = {kind:'emoticon', size:bytes.length, sha256:sha256(bytes), mime, transport, native_download};
        const data = Buffer.concat([Buffer.from([0]), Buffer.from(id, 'ascii'), bytes]);
        source.write(Buffer.concat([framed(json({id, asset})), framed(data)]));
      }
      callback();
    }
  }}});
  return {driver, source, requests};
}

test('owned cached emoticons reach the preview API while AppMsg 8 stays outside Wendi replies', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'weal-cached-emoticon-'));
  const backend = new Backend(directory, 0);
  const account = 'owned-emoticon-slot', self = 'wxid_owned_self', chat = 'wxid_owned_peer';
  const stamp = {pid:123, started_us:1760000000000000};
  const login = '7217ca91-07c5-4896-afa1-f4eb266191db';
  const cached = {bytes:animation, mime:wxgfMime, native_download:true, transport:'native_emoticon_cache'};
  const items = [
    {...cached, id:'18446744073709551612', native_type:47},
    {...cached, id:'18446744073709551613', native_type:49, native_subtype:8},
    {id:'18446744073709551614', native_type:47, bytes:originalGif, mime:'image/gif',
      native_download:false, transport:'public_https'}
  ];
  const {driver, source, requests} = applicationPipe(id => items.find(item => item.id === id));
  const reading = driver.read(source);
  t.after(async () => {
    source.end();
    await reading;
    await backend.close();
    fs.rmSync(directory, {recursive:true, force:true});
  });
  const ready = once(driver, 'open');
  source.write(framed(json({state:'ready', desktop_instance:stamp})));
  await ready;

  assert.equal(sha256(animation), manifest.sha256);
  const channel = new OneBotChannel(backend.receive, {personal:true});
  const kinds = ['emoticon'];
  Object.assign(channel, {expected:self, socket:driver, desktopInstance:stamp, loginSession:login,
    directoryConversations:[chat], approvedKinds:kinds});
  const verify = async (generation, candidate) => driver.ready && generation === channel.generation && candidate === self;
  t.mock.method(channel, 'verifyLogin', verify);
  const assets = [];
  channel.binding = backend.receive.bind(account, self, channel.source, null, async input => {
    const asset = await channel.attachment(input, channel.generation, account, self);
    assets.push({transport:asset.transport, native_download:asset.native_download});
    return asset;
  }, () => verify(channel.generation, self));
  backend.incomingMedia.previewWxgf = (bytes, budget, signal) => renderWxgf(bytes, budget, signal, helper);

  const received = [];
  driver.on('message', bytes => received.push(normalize(JSON.parse(bytes), {self, account, source:channel.source,
    readAttachments:true, kinds})));
  for (const {id, native_type, native_subtype} of items) {
    const event = {post_type:'message', message_type:'private', self_id:self, user_id:chat,
      from_wxid:chat, to_wxid:self, sender_wxid:chat, message_id:id, time:Date.now(), native_type, native_subtype,
      message:[{type:'weal_native_media', data:{kind:'emoticon'}}]};
    const next = once(driver, 'message');
    source.write(framed(Buffer.concat([Buffer.from([1]), json(event)])));
    await next;
    assert(channel.binding.accept(received.at(-1)));
  }

  await backend.start();
  const grant = backend.grant('Owned emoticon preview', {receive:true});
  const statusOnly = backend.grant('Owned status only');
  const wendi = createWercClient(parseConnection(JSON.stringify(grant)));
  const rows = (await wendi.readMessages(0)).data;
  assert.deepEqual(rows.map(row => row.payload.message.native_message_id), items.map(item => item.id));
  assert.deepEqual(rows.map(row => row.payload.message.message_type), [47, 49, 47]);
  assert.match(rows[1].payload.message.metadata, /<type>8<\/type>/);
  assert.equal(rows[1].payload.message.attachment.converted_cache, true);
  const media = new IncomingMedia(path.join(directory, 'wendi-media'));
  const project = row => incomingRow(row, account, {account:self, scope:'all', private:true}, Date.now(),
    undefined, (item, type, raw, position) => media.project(item, type, raw, position, 'owned receive scope'));
  assert.deepEqual(rows.map(row => project(row)?.mediaType ?? null), ['emoticon', null, 'emoticon']);

  const signal = new AbortController().signal;
  const read = row => wendi.readNativeMedia(row.position, 'emoticon', signal, () => {});
  const cardUrl = grant.api_url + '/messages/native/' + rows[1].position + '/emoticon?account_id=' + account;
  const forbidden = await fetch(cardUrl, {headers:statusOnly.headers});
  assert.equal(forbidden.status, 403);
  await forbidden.body.cancel();
  assert.equal(requests.length, 0);
  const converted = await read(rows[0]);
  assert.equal(converted.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  const animationChunk = converted.indexOf('acTL');
  assert(animationChunk > 0);
  assert.equal(converted.readUInt32BE(animationChunk + 4), manifest.frames);
  const card = await fetch(cardUrl, {headers:grant.headers});
  assert.equal(card.status, 200);
  assert.equal(card.headers.get('content-type'), 'image/png');
  assert.deepEqual(Buffer.from(await card.arrayBuffer()), converted);
  assert.deepEqual(await read(rows[2]), originalGif);
  assert.deepEqual(assets, items.map(({native_download, transport}) => ({native_download, transport})));
  assert.deepEqual(requests, items.map(item => ({op:'native_media', args:{self_id:self, conversation_id:chat,
    server_id:item.id, kind:'emoticon', desktop_instance:stamp, login_session_id:login, sender_wxid:chat,
    max_bytes:2 * 1024 ** 2}})));
});
