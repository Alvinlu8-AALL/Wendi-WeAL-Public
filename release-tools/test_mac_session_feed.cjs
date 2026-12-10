'use strict';
// Called by test_mac_session_capture.py with its freshly built fixture host.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {setTimeout: delay} = require('node:timers/promises');
const {Backend} = require('../weal/app/backend.cjs');
const {WercTransport} = require('../dashboard/app/wechat-native/werc-transport.cjs');
const {createWercClient} = require('../dashboard/app/wechat-native/werc-client.cjs');
const {parseConnection} = require('../dashboard/app/public-setup.cjs');

async function check() {
  const stage = process.argv[2];
  assert.equal(process.env.WEAL_CAPTURE_FIXTURE, 'raw-feed');
  const {OneBotChannel} = require(path.join(stage, 'app/mac/onebot-channel.cjs'));
  const backend = new Backend(path.join(stage, 'store'), 0);
  const channel = new OneBotChannel(backend.receive, {personal:true,
    verifyDesktopInstance: instance => instance.pid === 787 && instance.started_us === 1000});
  const wendi = new WercTransport(path.join(stage, 'wendi'));
  const self = 'fixture_self', room = 'room@chatroom', peer = 'fixture_b';
  const highest = '18446744073709551615', previous = '18446744073709551614';
  try {
    await channel.connect();
    await channel.confirm(self, true);
    await backend.start();
    const grant = backend.grant('Native feed fixture', {receive:true, send:true});
    const api = createWercClient(parseConnection(JSON.stringify(grant)));
    wendi.accountId = grant.account_id;
    wendi.api = api;
    const messages = [];
    wendi.on('incoming', message => messages.push(message));
    // The synthetic originals arrive during subscription. Resume this grant at
    // zero so the ordinary Wendi listener sees that already queued first batch.
    const binding = (await api.getConnection()).data.weal_binding;
    await wendi.request('connect', {account:self, scope:'all', private:true, groups:true, name:'温迪', requireReply:true,
      resumeReceive:{origin:api.origin, accountId:grant.account_id, self, grant:binding.receive_grant_id, cursor:0}});
    const deadline = Date.now() + 5000;
    while (messages.length < 3 && Date.now() < deadline) await delay(10);
    const rows = (await api.readMessages(0)).data;
    assert.deepEqual(messages.map(m => [m.chatId, m.senderId, m.text]), [
      [peer, peer, 'same text'], [room, 'member_one', 'same text'], [room, 'member_two', 'same text']
    ]);
    assert.ok(messages.slice(1).every(m => m.groupTrigger === 'mention'));
    assert.deepEqual(rows.map(r => r.payload.message.native_message_id), [highest, highest, previous]);

    const original = {position:rows[2].position, server_id:previous, sender_id:'untrusted-caller-value'};
    assert.equal(backend.receive.resolveReplyOrigin(backend.receive.session, room, original).sender_id, 'member_two');
    assert.ok(await wendi.prepareNativeQuote(messages[2].messageId));
    const first = await wendi.request('send', {messageId:messages[0].messageId, text:'private reply'});
    const third = await wendi.request('send-quote', {messageId:messages[2].messageId, text:'second member reply'});
    assert.ok(first.queuedUnconfirmed && third.queuedUnconfirmed);

    const wrongAuthor = channel.scopedBody({self_id:self, conversation_id:room, origin_server_id:previous,
      origin_sender_id:'member_one', server_id:previous, text:'must not be submitted'});
    await assert.rejects(channel.socket.request('reply_quote', wrongAuthor), /bridgeProtocol/);
    const delivered = JSON.parse(fs.readFileSync(process.env.WEAL_CAPTURE_SINK, 'utf8'));
    assert.deepEqual(delivered, [
      {route:{origin:highest, destination:peer, author:peer}, text:'private reply'},
      {route:{origin:previous, destination:room, author:'member_two', quoted:previous}, text:'second member reply'}
    ]);
    console.log('Simulated recipient records:', JSON.stringify(delivered));
  } finally {
    await wendi.stop();
    channel.stop();
    await backend.close();
  }
}
check().catch(error => { console.error(error); process.exitCode = 1; });
