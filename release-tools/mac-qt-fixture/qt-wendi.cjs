// The Qt fixture owns the models. Use the same local endpoints and transports
// that a user-configured message provider and Wendi would use.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const {randomBytes} = require('node:crypto');
const {setTimeout: delay} = require('node:timers/promises');

const root = process.argv[2];
const {Backend} = require(path.join(root, 'weal/app/backend.cjs'));
const {OneBotChannel} = require(path.join(root, 'weal/app/mac/onebot-channel.cjs'));
const {WebSocketServer} = require(path.join(root, 'weal/app/mac/vendor/ws-8.23.1'));
const {parseConnection} = require(path.join(root, 'dashboard/app/public-setup.cjs'));
const {createWercClient} = require(path.join(root, 'dashboard/app/wechat-native/werc-client.cjs'));
const {WercTransport} = require(path.join(root, 'dashboard/app/wechat-native/werc-transport.cjs'));

async function main() {
  const {login, events} = JSON.parse(fs.readFileSync(0, 'utf8'));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'weal-qt-inbox-'));
  const backend = new Backend(dir, 0);
  const channel = new OneBotChannel(backend.receive);
  const wendi = new WercTransport(path.join(dir, 'connection'));
  const token = randomBytes(32).toString('hex');
  const bearer = 'Bearer ' + token;
  const sockets = new WebSocketServer({noServer: true});
  const submissions = [];
  const incoming = [];
  let identities = 0;

  const routes = new Map([['/weal/v1/text/send', 'text'], ['/weal/v1/quotes/send', 'quote']]);
  const provider = http.createServer(async (request, response) => {
    if (request.headers.authorization !== bearer) return response.writeHead(401).end();
    const kind = routes.get(request.url);
    if (!kind || request.method !== 'POST') return response.writeHead(404).end();
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks));
    submissions.push({self: body.self_id, chat: body.conversation_id, text: body.text,
      kind, original: body.server_id ?? null});
    // These operations have been queued. Qt checks the login again when applying them.
    response.writeHead(200, {'Content-Type': 'application/json'}).end(JSON.stringify({status: 'ok'}));
  });
  provider.on('upgrade', (request, socket, head) => {
    if (request.url !== '/ws' || request.headers.authorization !== bearer) return socket.destroy();
    sockets.handleUpgrade(request, socket, head, client => {
      client.on('message', bytes => {
        const question = JSON.parse(bytes);
        if (question.action === 'get_status') {
          client.send(JSON.stringify({echo: question.echo, status: 'ok', data: {online: true, good: true}}));
          return;
        }
        if (question.action !== 'get_login_info') return;
        identities++;
        client.send(JSON.stringify({echo: question.echo, status: 'ok',
          data: {user_id: login, weal: {version: 1, scoped_text: true, native_quote: true}}}));
      });
    });
  });

  try {
    await new Promise((resolve, reject) => {
      provider.once('error', reject);
      provider.listen(0, '127.0.0.1', resolve);
    });
    await channel.connect({url: 'http://127.0.0.1:' + provider.address().port, token});
    await channel.confirm(login, true);
    await backend.start();
    const config = parseConnection(JSON.stringify(backend.grant('Qt fixture', {receive: true, send: true})));
    wendi.accountId = config.accountId;
    wendi.api = createWercClient(config);
    wendi.on('incoming', event => incoming.push(event));
    let failure;
    wendi.on('failure', error => { failure = error; });
    await wendi.request('connect', {account: login, name: '温迪', scope: 'all',
      private: true, groups: true, requireReply: true});

    assert.equal(sockets.clients.size, 1);
    for (const client of sockets.clients) {
      for (const event of events) {
        const frame = JSON.stringify(event);
        client.send(frame);
        client.send(frame);
      }
    }
    const deadline = Date.now() + 5000;
    while (incoming.length < 2 && !failure && Date.now() < deadline) await delay(15);
    assert.ifError(failure);
    assert.deepEqual(incoming.map(item => [item.kind, item.senderId, item.chatId, item.groupTrigger]), [
      ['private', 'fixture-chat-B-id', 'fixture-chat-B-id', undefined],
      ['group', 'fixture-member', 'fixture-group@chatroom', 'mention'],
    ]);
    assert.deepEqual(incoming.map(item => item.text), events.map(event => event.message[0].data.text));
    const [privateItem, groupItem] = incoming;
    const text = await wendi.request('send', {messageId: privateItem.messageId, text: 'Qt private answer'});
    assert.equal(await wendi.prepareNativeQuote(groupItem.messageId), true);
    const quote = await wendi.request('send-quote', {messageId: groupItem.messageId, text: 'Qt group answer'});
    assert.equal(text.nativeConfirmed, false);
    assert.equal(quote.nativeConfirmed, false);
    assert.equal(text.queuedUnconfirmed, true);
    assert.equal(quote.queuedUnconfirmed, true);
    assert.equal(submissions.length, 2);
    assert.equal(submissions[1].original, events[1].message_id);
    assert.equal(channel.counts.received, 2);
    assert.equal(channel.counts.duplicates, 2);
    assert.ok(identities > 0);
    console.log(JSON.stringify({node_arch: process.arch, submissions, identities, counts: channel.counts,
      read: incoming.map(item => ({chat: item.chatId, kind: item.kind, sender: item.senderId}))}));
  } finally {
    await wendi.stop();
    channel.stop();
    for (const client of sockets.clients) client.terminate();
    sockets.close();
    await backend.close();
    await new Promise(resolve => { provider.close(resolve); provider.closeAllConnections(); });
    fs.rmSync(dir, {recursive: true, force: true});
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
