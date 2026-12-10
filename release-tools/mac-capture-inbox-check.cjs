'use strict';
// Input consists solely of frames from the owned capture executable.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {Backend} = require('../weal/app/backend.cjs');
const {normalize} = require('../weal/app/mac/onebot-message.cjs');
const {createWercClient} = require('../dashboard/app/wechat-native/werc-client.cjs');
const {parseConnection} = require('../dashboard/app/public-setup.cjs');
const {incomingRow} = require('../dashboard/app/wechat-native/werc-transport.cjs');

async function check() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  const events = JSON.parse(Buffer.concat(chunks));
  assert.equal(events.length, 2);
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'weal-native-capture-inbox-'));
  const backend = new Backend(directory, 0);
  try {
    await backend.start();
    const self = 'fixture_self', account = 'owned-native-capture-fixture';
    const binding = backend.receive.bind(account, self, 'mac-personal-wechat', null, null, async () => true);
    const grant = backend.grant('Owned capture fixture', {receive: true, send: false});
    // These are synthetic timestamps from the owned process. Pin the consumer's
    // clock so runtime cold-start latency does not change which fixture is live.
    const now = events[0].time * 1000 + 1;
    for (const event of events) {
      const row = normalize(event, {self, account, source: 'mac-personal-wechat'}, now);
      assert(row);
      assert.equal(binding.accept(row), true);
      assert.equal(binding.accept(row), false);
    }
    const api = createWercClient(parseConnection(JSON.stringify(grant)));
    const rows = (await api.readMessages(0)).data;
    assert.equal(rows.length, 2);
    const options = {account:self, name:'温迪', scope:'all', private:true, groups:true};
    // Group probability is an existing Wendi trigger. No native @ is invented.
    const incoming = rows.map(row => incomingRow(row, account, options, now, () => 100));
    assert(incoming.every(Boolean));
    assert.deepEqual(incoming.map(row => row.chatId), ['fixture_peer', 'fixture@chatroom']);
    assert.deepEqual(incoming.map(row => row.senderId), ['fixture_peer', 'member']);
    assert.deepEqual(rows.map(row => row.payload.message.native_message_id),
      ['740010000000000011', '740010000000000012']);
    return {weal_http_rows:rows.length, wendi_incoming_messages:incoming.length,
      group_trigger:incoming[1].groupTrigger, native_ids_preserved:true, duplicated_rows:0,
      real_wechat_or_model_used:false};
  } finally {
    await backend.close();
    fs.rmSync(directory, {recursive:true, force:true});
  }
}
check().then(report => process.stdout.write(JSON.stringify(report) + '\n'))
  .catch(error => { console.error(error); process.exitCode = 1; });
