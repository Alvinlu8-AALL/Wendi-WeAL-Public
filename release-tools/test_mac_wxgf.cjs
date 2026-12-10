'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), http = require('node:http'), os = require('node:os'), path = require('node:path');
const {createHash} = require('node:crypto');
const {crc32, inflateSync} = require('node:zlib');
const {renderWxgf, wxgfMime} = require('../weal/app/mac/wxgf-codec.cjs');
const {attachmentFormat, readAttachment} = require('../weal/app/mac/onebot-attachment.cjs');
const {normalize} = require('../weal/app/mac/onebot-message.cjs');
const {Backend} = require('../weal/app/backend.cjs');
const {createWercClient} = require('../dashboard/app/wechat-native/werc-client.cjs');
const {parseConnection} = require('../dashboard/app/public-setup.cjs');

const helper = path.resolve(process.argv[2]);
const original = fs.readFileSync(path.join(__dirname, '../weal-core/tests/fixtures/owned-received-emoticon.wxgf'));
const expected = JSON.parse(fs.readFileSync(path.join(__dirname, '../weal-core/tests/fixtures/owned-received-emoticon.json')));
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
assert.equal(sha256(original), expected.sha256);

function checkAnimation(png) {
  assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  const frames = [], delays = [];
  let end = false, sequence = 0;
  for (let at = 8; at < png.length;) {
    const size = png.readUInt32BE(at), type = png.toString('ascii', at + 4, at + 8);
    const data = png.subarray(at + 8, at + 8 + size);
    assert.equal(crc32(png.subarray(at + 4, at + 8 + size)), png.readUInt32BE(at + 8 + size));
    if (type === 'IHDR') assert.deepEqual([data.readUInt32BE(), data.readUInt32BE(4), data[8], data[9]], [16,16,8,6]);
    if (type === 'acTL') assert.deepEqual([data.readUInt32BE(), data.readUInt32BE(4)], [3,0]);
    if (type === 'fcTL') {
      assert.equal(data.readUInt32BE(), sequence++);
      assert.equal(data.readUInt16BE(22), 1000);
      delays.push(data.readUInt16BE(20));
    }
    if (type === 'IDAT') frames.push(inflateSync(data));
    if (type === 'fdAT') {
      assert.equal(data.readUInt32BE(), sequence++);
      frames.push(inflateSync(data.subarray(4)));
    }
    at += 12 + size;
    if (type === 'IEND') { assert.equal(at, png.length); end = true; }
  }
  assert(end);
  assert.deepEqual(delays, expected.durations_ms);
  assert.equal(frames.length, expected.frames);
  for (const [index, frame] of frames.entries()) {
    assert.equal(frame.length, 65 * 16);
    for (let y = 0; y < 16; y++) {
      assert.equal(frame[y * 65], 0);
      for (let x = 0; x < 16; x++) {
        const at = y * 65 + 1 + x * 4;
        const rgba = frame.subarray(at, at + 4);
        assert.equal(rgba[3], x < 8 ? 255 : 0);
        if (x >= 8) assert.deepEqual([...rgba], [0,0,0,0]);
        else for (let c = 0; c < 3; c++) assert(Math.abs(rgba[c] - (c === index ? 255 : 0)) <= 3);
      }
    }
  }
}

test('owned WXGF decodes every timed frame and alpha, and rejects unsupported inputs', async () => {
  const signal = new AbortController().signal;
  checkAnimation(await renderWxgf(original, 2 * 1024 ** 2, signal, helper));
  const damaged = Buffer.from(original);
  damaged[30] ^= 1;
  const wrongVersion = Buffer.from(original);
  wrongVersion.writeUInt16BE(1, 5);
  createHash('md5').update(wrongVersion.subarray(0, -24)).digest().copy(wrongVersion, wrongVersion.length - 16);
  for (const bytes of [damaged, wrongVersion, original.subarray(0, -1), Buffer.alloc(1024 ** 2 + 1)]) {
    await assert.rejects(renderWxgf(bytes, 2 * 1024 ** 2, signal, helper), /unsupportedWxgf/);
  }
  await assert.rejects(renderWxgf(original, 48, signal, helper), /wxgfPreviewTooLarge/);
  await assert.rejects(renderWxgf(original, 1024, AbortSignal.abort(), helper), {name:'AbortError'});
});

test('the authorized original reaches Wendi as APNG and an invalid digest reaches no decoder', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'weal-wxgf-'));
  const backend = new Backend(dir, 0);
  const account = 'fixture-slot', self = 'wxid_fixture_self', chat = 'wxid_fixture_peer';
  const serverId = '18446744073709551614', descriptor = {kind:'emoticon',mime:wxgfMime,size:original.length,sha256:sha256(original)};
  let reads = 0, decodes = 0, supplied = original, login = true, endLoginOnDecode = false;
  const provider = http.createServer(async (req,res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const keys = JSON.parse(Buffer.concat(chunks));
    if (req.url !== '/weal/v1/attachments/read' || req.headers.authorization !== 'Bearer fixture' ||
        keys.self_id !== self || keys.conversation_id !== chat || keys.server_id !== serverId || keys.kind !== 'emoticon') {
      res.writeHead(403).end(); return;
    }
    reads++;
    res.writeHead(200, {'Content-Type':wxgfMime, 'Content-Length':supplied.length}).end(supplied);
  });
  await new Promise(resolve => provider.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await backend.close();
    provider.closeAllConnections();
    await new Promise(resolve => provider.close(resolve));
    fs.rmSync(dir, {recursive:true,force:true});
  });
  const config = {url:'http://127.0.0.1:' + provider.address().port,token:'fixture'};
  backend.incomingMedia.previewWxgf = async (bytes, budget, signal) => {
    decodes++;
    const png = await renderWxgf(bytes, budget, signal, helper);
    if (endLoginOnDecode) login = false;
    return png;
  };
  const binding = backend.receive.bind(account, self, 'mac-onebot-development', null, ({signal}) =>
    readAttachment(config, {self_id:self,conversation_id:chat,server_id:serverId,kind:'emoticon'}, descriptor, signal),
    async () => login);
  assert.deepEqual(attachmentFormat(descriptor),{type:47,mime:wxgfMime});
  assert.equal(attachmentFormat({...descriptor,size:1024 ** 2 + 1}),null);
  const row = normalize({post_type:'message',message_type:'private',self_id:self,user_id:chat,
    from_wxid:chat,to_wxid:self,sender_wxid:chat,
    message_id:serverId,time:Date.now(),message:[{type:'weal_attachment',data:descriptor}]},
    {self,account,readAttachments:true,kinds:['emoticon']});
  assert(binding.accept(row));
  await backend.start();
  const grant = backend.grant('Owned WXGF preview',{receive:true});
  const other = backend.grant('Status only',{receive:false});
  const forbidden = await fetch(grant.api_url + '/messages/native/1/emoticon?account_id=' + account, {headers:other.headers});
  assert.equal(forbidden.status,403);
  assert.equal(reads,0);
  const wendi = createWercClient(parseConnection(JSON.stringify(grant)));
  const signal = new AbortController().signal;
  checkAnimation(await wendi.readNativeMedia(1,'emoticon',signal,()=>{}));
  assert.equal(reads,1);
  assert.equal(decodes,1);
  supplied = Buffer.from(original);
  supplied[31] ^= 1;
  await assert.rejects(wendi.readNativeMedia(1,'emoticon',signal,()=>{}), {status:503});
  assert.equal(reads,2);
  assert.equal(decodes,1);
  supplied = original;
  endLoginOnDecode = true;
  await assert.rejects(wendi.readNativeMedia(1,'emoticon',signal,()=>{}), {status:503});
  assert.equal(reads,3);
  assert.equal(decodes,2);
});
