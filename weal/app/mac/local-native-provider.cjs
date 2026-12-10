'use strict';

const http = require('node:http');
const {EventEmitter} = require('node:events');
const {randomBytes, timingSafeEqual} = require('node:crypto');
const {WebSocket, WebSocketServer} = require('./vendor/ws-8.23.1');
const {person, room, validMessageId, incomingPost} = require('./onebot-message.cjs');

const requestLimit = 65536;
const eventLimit = 262144;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const posts = new Map([
  ['/weal/v1/text/send', 'text'],
  ['/weal/v1/quotes/send', 'quote'],
  ['/weal/v1/outbox/receipt', 'receipt']
]);

function validate(options) {
  const {conversations, text, quote} = options ?? {};
  if (typeof text !== 'boolean' || typeof quote !== 'boolean' ||
      !Array.isArray(conversations) || !conversations.length || conversations.length > 256 ||
      conversations.some(id => !person(id) && !room(id)) || new Set(conversations).size !== conversations.length)
    throw Error('bridgeProtocol');
  return {conversations:[...conversations], text, quote};
}

function respond(response, code, data) {
  if (response.destroyed || response.writableEnded) return;
  const bytes = Buffer.from(JSON.stringify(data));
  response.writeHead(code, {'Content-Type':'application/json','Content-Length':bytes.length,'Cache-Control':'no-store'});
  response.end(bytes);
}

async function requestBody(request) {
  if (request.headers['content-type']?.split(';', 1)[0] !== 'application/json') throw Error('bridgeProtocol');
  const chunks = [];
  let length = 0;
  for await (const chunk of request) {
    length += chunk.length;
    if (length > requestLimit) throw Error('bridgeProtocol');
    chunks.push(chunk);
  }
  const value = JSON.parse(Buffer.concat(chunks, length).toString('utf8'));
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('bridgeProtocol');
  return value;
}

// Translates one caller-supplied message source to the local OneBot contract.
// The Driver constructor accepts the configured scope and exposes request()
// and terminate(), with open, message, loginEnded and close events. The
// adapter owns only the loopback socket and does not launch a source itself.
class LocalNativeProvider extends EventEmitter {
  constructor(options, {Driver} = {}) {
    super();
    if (typeof Driver !== 'function') throw Error('bridgeNativeUnavailable');
    this.options = validate(options);
    this.Driver = Driver;
    this.chats = new Set(this.options.conversations);
    this.phase = 'idle';
    this.error = null;
    this.authorized = null;
    this.pendingSend = false;
    this.rpcCount = 0;
  }
  snapshot() {
    return {phase:this.phase, error:this.error};
  }
  start() {
    if (this.phase !== 'idle') return Promise.reject(Error('bridgeProtocol'));
    this.phase = 'starting';
    return this.startLocal();
  }
  async startLocal() {
    try {
      const driver = this.driver = new this.Driver(this.options);
      driver.on('message', bytes => this.forward(bytes));
      driver.on('loginEnded', () => { void this.stop('bridgeAccountChanged'); });
      driver.on('close', () => { void this.stop('bridgeDisconnected'); });
      await new Promise((resolve, reject) => {
        const opened = () => done(resolve);
        const closed = () => done(reject, Error('bridgeNativeUnavailable'));
        const done = (complete, value) => {
          driver.off('open', opened);
          driver.off('close', closed);
          complete(value);
        };
        if (driver.closed) closed();
        else if (driver.ready) opened();
        else { driver.on('open', opened); driver.on('close', closed); }
      });
      if (this.phase !== 'starting' || driver.closed) throw Error('bridgeDisconnected');

      this.token = randomBytes(32).toString('hex');
      const ws = this.ws = new WebSocketServer({noServer:true, maxPayload:4096, perMessageDeflate:false});
      const server = this.server = http.createServer({headersTimeout:5000, requestTimeout:5000},
        (request, response) => { void this.handlePost(request, response); });
      server.on('upgrade', (request, socket, head) => {
        const eligible = request.url === '/ws' && this.phase === 'ready' && this.authenticated(request);
        if (!eligible || this.client) {
          socket.end('HTTP/1.1 ' + (eligible ? '409 Conflict' : '401 Unauthorized') +
            '\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
          return;
        }
        ws.handleUpgrade(request, socket, head, client => this.accept(client));
      });
      await new Promise((resolve, reject) => {
        const failed = error => { server.off('listening', listening); reject(error); };
        const listening = () => { server.off('error', failed); resolve(); };
        server.once('error', failed);
        server.once('listening', listening);
        server.listen(0, '127.0.0.1');
      });
      if (this.phase !== 'starting' || driver.closed) throw Error('bridgeDisconnected');
      server.on('error', () => { void this.stop('bridgeUnavailable'); });
      this.address = '127.0.0.1:' + server.address().port;
      this.phase = 'ready';
      return {url:'http://' + this.address, token:this.token};
    } catch {
      await this.stop('bridgeNativeUnavailable');
      throw Error('bridgeNativeUnavailable');
    }
  }
  authenticated(request) {
    const expected = 'Bearer ' + this.token;
    const actual = request.headers.authorization;
    return request.socket.remoteAddress === '127.0.0.1' && request.headers.host === this.address &&
      !Object.hasOwn(request.headers, 'origin') && typeof actual === 'string' &&
      Buffer.byteLength(actual) === expected.length &&
      timingSafeEqual(Buffer.from(actual), Buffer.from(expected));
  }
  accept(client) {
    this.client = client;
    client.on('message', (bytes, binary) => { if (!binary) void this.rpc(client, bytes); });
    client.on('error', () => { void this.stop('bridgeDisconnected'); });
    client.once('close', () => { void this.stop('bridgeDisconnected'); });
  }
  send(client, value) {
    if (client !== this.client || client.readyState !== WebSocket.OPEN) return;
    if (client.bufferedAmount + value.length > 2 * 1024 * 1024) {
      void this.stop('bridgeUnavailable');
      return;
    }
    client.send(value, {binary:false}, error => { if (error) void this.stop('bridgeDisconnected'); });
  }
  async rpc(client, bytes) {
    let request;
    try { request = JSON.parse(bytes.toString('utf8')); } catch { return; }
    const {action,echo} = request ?? {};
    if (typeof echo !== 'string' || !/^[A-Za-z0-9_-]{1,72}$/.test(echo)) return;
    const reply = (status, value) => this.send(client, Buffer.from(JSON.stringify({status,echo,...value})));
    if (!['get_status','get_login_info'].includes(action)) { reply('failed', {retcode:1404}); return; }
    if (this.rpcCount >= 16) { reply('failed', {retcode:1500}); return; }
    this.rpcCount++;
    try {
      const result = await this.driver.request(action);
      if (client !== this.client || this.phase !== 'ready') return;
      if (action === 'get_status') {
        const online = result.online === true && result.good !== false;
        reply('ok', {data:{online,good:online}});
        return;
      }
      if (!person(result.user_id) || (this.account && result.user_id !== this.account)) {
        void this.stop('bridgeAccountChanged');
        return;
      }
      this.account = result.user_id;
      const details = result.weal?.version === 1 ? result.weal : {};
      this.textOffered = this.options.text && details.scoped_text === true;
      this.quoteOffered = this.options.quote && details.native_quote === true;
      this.receiptsOffered = this.textOffered && details.send_receipts === true;
      reply('ok', {data:{user_id:this.account, weal:{version:1, scoped_text:this.textOffered,
        native_quote:this.quoteOffered, send_receipts:this.receiptsOffered}}});
    } catch { reply('failed', {retcode:1500}); }
    finally { this.rpcCount--; }
  }
  async subscribe(self, permissions = {}) {
    if (this.authorized || this.phase !== 'ready' || !this.client || !person(self) ||
        self !== this.account || this.chats.has(self)) throw Error('bridgeConfirm');
    const chosen = {text:permissions.text === true, quote:permissions.quote === true};
    if ((chosen.text && !this.textOffered) || (chosen.quote && !this.quoteOffered)) throw Error('bridgeSendChanged');
    const scope = this.authorized = {self, permissions:chosen, ready:false};
    try {
      const result = await this.driver.request('subscribe', {self_id:self, permissions:chosen});
      if (this.authorized !== scope || this.phase !== 'ready' || result.self_id !== self) throw Error('bridgeConfirm');
      scope.ready = true;
    } catch (error) {
      await this.stop('bridgeDisconnected');
      throw error;
    }
  }
  forward(bytes) {
    const scope = this.authorized;
    if (this.phase !== 'ready' || !scope?.ready || !this.client || !Buffer.isBuffer(bytes) || bytes.length > eventLimit) return;
    let event;
    try { event = JSON.parse(bytes.toString('utf8')); } catch { return; }
    if (!event || !incomingPost(event) || event.self_id !== scope.self || event.is_self === true) return;
    const sender = event.sender?.user_id ?? event.user_id;
    const chat = event.message_type === 'group' && room(event.group_id) ? event.group_id
      : event.message_type === 'private' && person(sender) ? sender : null;
    if (sender !== scope.self && person(sender) && this.chats.has(chat)) this.send(this.client, bytes);
  }
  async handlePost(request, response) {
    if (this.phase !== 'ready' || !this.authenticated(request) || !this.client) {
      respond(response, 401, {status:'failed'});
      return;
    }
    const op = request.method === 'POST' && posts.get(request.url), scope = this.authorized;
    if (!op) { respond(response, 404, {status:'failed'}); return; }
    if (!scope?.ready || (op === 'receipt' ? !this.receiptsOffered : !scope.permissions[op])) {
      respond(response, 403, {status:'failed'});
      return;
    }
    let data;
    try { data = await requestBody(request); }
    catch { respond(response, 400, {status:'failed'}); return; }
    const validTask = typeof data.task_id === 'string' && uuid.test(data.task_id);
    if (data.self_id !== scope.self || Object.hasOwn(data, 'login_session_id') || Object.hasOwn(data, 'desktop_instance') ||
        (op === 'receipt' ? !validTask : (!this.chats.has(data.conversation_id) ||
          typeof data.text !== 'string' || !data.text.trim() || data.text.length > 16000 ||
          !data.text.isWellFormed() || data.text.includes('\0') || (data.task_id !== undefined && !validTask) ||
          (op === 'quote' && !validMessageId(data.server_id)) || Object.hasOwn(data, 'quoted_media_kind')))) {
      respond(response, 400, {status:'failed'});
      return;
    }
    if (this.phase !== 'ready' || this.authorized !== scope || response.destroyed ||
        (op !== 'receipt' && (this.pendingSend || !this[op + 'Offered']))) {
      respond(response, 503, {status:'failed'});
      return;
    }
    const args = {self_id:scope.self, ...(validTask ? {task_id:data.task_id} : {})};
    if (op !== 'receipt') {
      Object.assign(args, {conversation_id:data.conversation_id,text:data.text});
      if (op === 'quote') args.server_id = data.server_id;
      this.pendingSend = true;
    }
    try {
      const result = await this.driver.request(op, args);
      if (this.phase === 'ready' && this.authorized === scope)
        respond(response, 200, {status:'ok',data:result});
    } catch {
      // A lost response cannot say whether the source submitted the message.
      respond(response, 503, {status:'failed'});
    } finally { if (op !== 'receipt') this.pendingSend = false; }
  }
  stop(error = null) {
    if (this.stopping) return this.stopping;
    this.error = error;
    this.phase = error ? 'error' : 'closed';
    this.authorized = null;
    this.token = null;
    const finish = this.stopping = Promise.resolve().then(async () => {
      const client = this.client;
      this.client = null;
      client?.terminate();
      this.ws?.close();
      this.driver?.terminate();
      if (this.server) await new Promise(resolve => {
        this.server.close(() => resolve());
        this.server.closeAllConnections();
      });
      this.emit('close');
    });
    return finish;
  }
}

module.exports = {LocalNativeProvider};
