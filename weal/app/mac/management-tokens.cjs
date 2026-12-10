'use strict';

const {createHash, randomBytes} = require('node:crypto');

const failure = code => Object.assign(Error(code), {code});
const permanent = '9999-12-31T23:59:59+00:00';
const latestExpiry = Date.parse(permanent);
const allowed = new Set([
  'wechat:settings:read', 'wechat:settings:write', 'accounts:read', 'connections:read', 'sources:read', 'contacts:read',
  'group-names:read', 'friends:read', 'directory:read', 'sessions:read', 'moments:read', 'moments:publish', 'exports:create',
  'media:read', 'media:write', 'operations:read', 'operations:create', 'messages:send_voice', 'messages:send_image',
  'messages:send_file', 'messages:send_video', 'messages:send_emoticon', 'capabilities:read', 'events:read', 'messages:read',
  'messages:send', 'messages:execute', 'openapi:read'
]);
const directoryScopes = ['directory:read', 'friends:read', 'group-names:read'];
const directSendScopes = ['messages:send', 'messages:send_image', 'messages:send_emoticon'];
const readRoutes = new Map([
  ['/api/v1/openapi.json', ['openapi:read']],
  ['/api/v1/accounts', ['accounts:read']],
  ['/api/v1/sources', ['sources:read']],
  ['/api/v1/contacts', ['contacts:read']],
  ['/api/v1/sessions', ['sessions:read']],
  ['/api/v1/connections', ['connections:read']],
  ['/api/v1/connections/native-identity', ['connections:read', 'messages:read']],
  ['/api/v1/contacts/directory', ['directory:read']],
  ['/api/v1/contacts/friends', ['friends:read']],
  ['/api/v1/contacts/group-names', ['group-names:read']],
  ['/api/v1/capabilities', ['capabilities:read']],
  ['/api/v1/service-events', ['events:read']],
  ['/api/v1/events/stream', ['events:read']],
  ['/api/v1/audio/asr-status', ['media:read']]
]);
const sendRoutes = new Map([
  ['/api/v1/messages/send-text', ['messages:send']],
  ['/api/v1/messages/send-text/from-message', ['messages:send', 'messages:read']],
  ['/api/v1/messages/send/quote', ['messages:send', 'messages:read']],
  ['/api/v1/messages/send/quote/from-message', ['messages:send', 'messages:read']],
  ['/api/v1/messages/send-image', ['messages:send_image']],
  ['/api/v1/messages/send-emoticon', ['messages:send_emoticon']],
  ['/api/v1/messages/send-voice', ['messages:send_voice']],
  ['/api/v1/messages/send-file', ['messages:send_file']],
  ['/api/v1/messages/send-video', ['messages:send_video']],
  ['/api/v1/messages/send/mention', ['messages:send']]
]);
const observedReplyRoutes = new Set(['/api/v1/messages/send-text/from-message', '/api/v1/messages/send/quote/from-message']);

function requiredScopes(endpoint, method, hasDrafts) {
  if(['/api/v1/browse/conversations','/api/v1/browse/messages'].includes(endpoint))return ['messages:read','contacts:read','sessions:read'];
  if (readRoutes.has(endpoint)) return readRoutes.get(endpoint);
  if (sendRoutes.has(endpoint)) {
    const scopes = [...sendRoutes.get(endpoint), 'operations:create'];
    // Without the approval adapter these routes can only submit immediately.
    if (!hasDrafts || observedReplyRoutes.has(endpoint)) scopes.push('messages:execute');
    return scopes;
  }
  if (hasDrafts) {
    if (/^\/api\/v1\/outbox\/[a-f0-9-]{36}\/submit$/.test(endpoint))
      return ['messages:send', 'operations:create', 'messages:execute'];
    if (method === 'DELETE' && /^\/api\/v1\/outbox\/[a-f0-9-]{36}$/.test(endpoint))
      return ['messages:send', 'operations:create'];
    if (['/api/v1/outbox', '/api/v1/outbox/history'].includes(endpoint) ||
        /^\/api\/v1\/outbox\/[a-f0-9-]{36}\/local-record$/.test(endpoint)) return ['operations:read'];
  }
  if (/^\/api\/v1\/outbox\/[a-f0-9-]{36}(?:\/reconcile)?$/.test(endpoint)) return ['operations:read'];
  if (/^\/api\/v1\/messages\/native\/[1-9]\d*\/(?:image|emoticon|file|video)$/.test(endpoint))
    return ['messages:read', method === 'GET' ? 'media:read' : 'media:write'];
  if (endpoint.startsWith('/api/v1/messages/native') || endpoint.startsWith('/api/v1/messages/recovered'))
    return ['messages:read'];
  if (endpoint.startsWith('/api/v1/media/')) return [method === 'GET' ? 'media:read' : 'media:write'];
  if (endpoint === '/api/v1/audio/transcribe') return ['messages:read', 'media:read', 'operations:create'];
  if (endpoint === '/api/v1/browse/cancel') return ['messages:read', 'media:read', 'operations:create'];
  // Service status and MCP transport negotiation are available to any valid
  // token. MCP resource reads re-enter the account-scoped HTTP endpoints.
  return [];
}

class MacManagementTokens {
  constructor(backend) {
    this.backend = backend;
    this.timers = new Map();
    this.expiring = new Set();
    backend.db.exec('CREATE TABLE IF NOT EXISTS mac_management_tokens(id TEXT PRIMARY KEY,info TEXT NOT NULL)');
    backend.managementTokens = this;
    for (const info of this.list()) this.schedule(info);
  }

  list() {
    return this.backend.db.prepare('SELECT info FROM mac_management_tokens ORDER BY rowid DESC').all()
      .map(row => JSON.parse(row.info));
  }

  info(id) {
    const row = this.backend.db.prepare('SELECT info FROM mac_management_tokens WHERE id=?').get(id);
    return row ? JSON.parse(row.info) : null;
  }

  save(info) {
    this.backend.db.prepare(`INSERT INTO mac_management_tokens(id,info) VALUES(?,?)
      ON CONFLICT(id) DO UPDATE SET info=excluded.info`).run(info.id, JSON.stringify(info));
  }

  issue({label, accountIds, scopes, validity}) {
    if (typeof label !== 'string' || !label.isWellFormed() || !label.trim() || [...label].length > 80 || /\p{Cc}/u.test(label) ||
        !Array.isArray(accountIds) || accountIds.length !== 1 || typeof accountIds[0] !== 'string' || !accountIds[0] ||
        !Array.isArray(scopes) || !scopes.length || scopes.some(scope => !allowed.has(scope)) ||
        !['timed', 'permanent'].includes(validity?.kind)) throw failure('INVALID_ARGUMENT');
    const backend = this.backend, db = backend.db, account = accountIds[0];
    if (backend.receive.session && backend.receive.session.account !== account) throw failure('CURRENT_CONNECTION_REQUIRED');
    const registered = db.prepare('SELECT 1 FROM receive_identities WHERE account=?').get(account) ||
      (db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='management_accounts'").get() &&
       db.prepare('SELECT 1 FROM management_accounts WHERE id=?').get(account));
    if (!registered) throw failure('ACCOUNT_NOT_FOUND');
    const now = Date.now();
    let expiresAt = permanent;
    if (validity.kind === 'timed') {
      if (!Number.isSafeInteger(validity.seconds) || validity.seconds <= 0) throw failure('INVALID_ARGUMENT');
      const end = now + validity.seconds * 1000;
      if (end >= latestExpiry) throw failure('INVALID_ARGUMENT');
      expiresAt = new Date(end).toISOString();
    }
    const id = randomBytes(12).toString('hex');
    const secret = randomBytes(32).toString('hex');
    const info = {id, label:label.trim(), account_ids:[account], scopes:[...new Set(scopes)],
      created_at:new Date(now).toISOString(), expires_at:expiresAt, revoked:false};
    const directory = directoryScopes.some(scope => scopes.includes(scope));
    const receive = directory || ['messages:read', 'connections:read', 'media:read', 'media:write'].some(scope => scopes.includes(scope));
    const canExecute = scopes.includes('messages:execute') && scopes.includes('operations:create') &&
      directSendScopes.some(scope => scopes.includes(scope));
    // The existing storage and outbox share account-binding tables. The
    // route gate above distinguishes media mutations, task reads and sends.
    const outbox = canExecute || scopes.includes('media:write') || scopes.includes('operations:read');
    db.exec('BEGIN');
    try {
      db.prepare('INSERT INTO grants(id,label,created,hash,discovery,account_id) VALUES(?,?,?,?,1,?)')
        .run(id, info.label, info.created_at, createHash('sha256').update(secret).digest('hex'), account);
      if (receive) db.prepare('INSERT INTO receive_permissions(grant_id,account,directory) VALUES(?,?,?)')
        .run(id, account, directory ? 2 : 0);
      if (outbox) backend.outbox.allow(id, account);
      this.save(info);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
    this.schedule(info);
    backend.record('grant');
    return {info, secret};
  }

  clearTimer(id) {
    clearTimeout(this.timers.get(id));
    this.timers.delete(id);
  }

  schedule(info) {
    const {id} = info;
    this.clearTimer(id);
    if (info.revoked) {
      this.backend.revoke(id);
      return;
    }
    if (info.expires_at === permanent) return;
    const remaining = Date.parse(info.expires_at) - Date.now();
    if (remaining <= 0) {
      this.expiring.add(id);
      try { this.backend.revoke(id); }
      finally { this.expiring.delete(id); }
      return;
    }
    const timer = setTimeout(() => this.schedule(info), Math.min(remaining, 2147483647));
    timer.unref();
    this.timers.set(id, timer);
  }

  onRevoke(id) {
    this.clearTimer(id);
    if (this.expiring.has(id)) return;
    const info = this.info(id);
    if (info && !info.revoked) this.save({...info, revoked:true});
  }

  authorize(id, endpoint, method) {
    const info = this.info(id);
    if (!info) return null; // Existing grants keep their established contract.
    if (info.revoked || Date.parse(info.expires_at) <= Date.now()) return 401;
    if(endpoint==='/api/v1/browse/cancel'&&['messages:read','contacts:read','sessions:read'].every(scope=>info.scopes.includes(scope)))return null;
    return requiredScopes(endpoint, method, !!this.backend.managementHttpOutbox).every(scope => info.scopes.includes(scope)) ? null : 403;
  }

  close() {
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
  }
}

module.exports = {MacManagementTokens, permanent};
