'use strict';

const {setTimeout: delay} = require('node:timers/promises');
const {performance} = require('node:perf_hooks');
const {jsonBody} = require('../outbox.cjs');

const sendKinds = new Map([
  ['/api/v1/messages/send-text', 'text'], ['/api/v1/messages/send/quote', 'quote'],
  ['/api/v1/messages/send-voice', 'voice'], ['/api/v1/messages/send-image', 'image'],
  ['/api/v1/messages/send-file', 'file'], ['/api/v1/messages/send-video', 'video'],
  ['/api/v1/messages/send-emoticon', 'emoticon'], ['/api/v1/messages/send/mention', 'mention']
]);
const taskRoute = /^\/api\/v1\/outbox\/([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})(?:\/(local-record|reconcile|submit))?$/;
const pending = new Set(['awaiting_approval', 'queued', 'submitting']);
const errors = new Map([
  ['UNAUTHORIZED', 401], ['AUTH_REVOKED', 401], ['FORBIDDEN', 403], ['SEND_SCOPE_REQUIRED', 403],
  ['TARGET_NOT_AUTHORIZED', 403], ['ACCOUNT_NOT_FOUND', 404], ['NOT_FOUND', 404],
  ['INVALID_ARGUMENT', 400], ['INVALID_TARGET', 400], ['INVALID_TRANSITION', 409],
  ['CONNECTION_CHANGED', 409], ['IDENTITY_NOT_VERIFIED', 409], ['QUOTE_SOURCE_CHANGED', 409],
  ['QUOTE_SELECTION_REQUIRED', 409], ['IDEMPOTENCY_CONFLICT', 409], ['BUSY', 429], ['QUOTA_EXCEEDED', 429],
  ['NATIVE_CONNECTION_REQUIRED', 503], ['PROTECTION_UNAVAILABLE', 503], ['UNAVAILABLE', 503], ['UNSUPPORTED_PLATFORM', 501]
]);
const messages = {
  INVALID_ARGUMENT: '发送参数或分页游标无效', UNAUTHORIZED: '本机令牌已经失效', FORBIDDEN: '令牌没有该账号的操作权限',
  NOT_FOUND: '发送任务或原消息不存在', QUOTE_SOURCE_CHANGED: '收件人与已保存的原消息不匹配',
  BUSY: '同时最多等待16个发送结果。使用 wait_seconds=0 可立即返回草稿。',
  UNSUPPORTED_PLATFORM: '当前 Mac 版本尚未提供这个发送操作', INTERNAL: '读取或保存发送任务失败'
};
const invalid = () => failure('INVALID_ARGUMENT');
function failure(code) {return Object.assign(Error(messages[code] || code), {code});}
function knownKeys(object, keys) {
  return object && typeof object === 'object' && !Array.isArray(object) && Object.keys(object).every(key => keys.includes(key));
}

class MacManagementHttpOutbox {
  constructor({backend, drafts}) {
    this.backend = backend;
    this.drafts = drafts;
    this.waiters = 0;
  }

  authorize(grant, endpoint, method, account) {
    const denied = this.backend.managementTokens?.authorize(grant.id, endpoint, method);
    if (denied === 401) throw failure('UNAUTHORIZED');
    if (denied || !grant.account_id || account !== grant.account_id) throw failure('FORBIDDEN');
  }

  stored(id) {
    const db = this.backend.db;
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE name='mac_management_sends' AND type='table'").get()) return null;
    return db.prepare('SELECT account, metadata FROM mac_management_sends WHERE id=?').get(id) || null;
  }

  owned(grant, draft, account, id) {
    const row = draft.row(account, id);
    if (JSON.parse(row.metadata).creator_id !== grant.id) throw failure('NOT_FOUND');
    return row;
  }

  async createText(req, res, body, grant, endpoint) {
    const {account_id: accountId, username: targetId, text, wait_seconds: seconds = 30} = body;
    const idempotencyKey = req.headers['idempotency-key'];
    if (!knownKeys(body, ['account_id', 'username', 'text', 'wait_seconds']) ||
        !Number.isInteger(seconds) || seconds < 0 || seconds > 120) throw invalid();
    const check = () => this.authorize(grant, endpoint, req.method, accountId);
    check();
    if (res.destroyed) return null;
    if (seconds > 0 && this.waiters >= 16) throw failure('BUSY');
    const stop = new AbortController();
    const closed = () => stop.abort();
    if (seconds > 0) {
      this.waiters++;
      res.once('close', closed);
    }
    try {
      const until = performance.now() + seconds * 1000;
      const draft = this.drafts();
      let status = await draft.createOwnedTextDraft({accountId, targetId, text, idempotencyKey}, grant.id);
      while (!res.destroyed) {
        check();
        const remaining = until - performance.now();
        if (!pending.has(status.state) || remaining <= 0) return status;
        await delay(Math.min(remaining, 250), undefined, {signal:stop.signal});
        check();
        status = draft.status(this.owned(grant, draft, accountId, status.metadata.id));
      }
      return null;
    } finally {
      if (seconds > 0) {
        this.waiters--;
        res.removeListener('close', closed);
      }
    }
  }

  async createQuote(req, res, body, grant, endpoint) {
    const {account_id:accountId, message} = body;
    if (!knownKeys(body, ['account_id', 'message']) ||
        !knownKeys(message, ['position', 'server_id', 'username', 'text', 'idempotency_key', 'selection'])) throw invalid();
    const check = () => this.authorize(grant, endpoint, req.method, accountId);
    check();
    const {position, server_id:serverId, username:target, text, idempotency_key:idempotencyKey} = message;
    if (message.selection != null) throw failure('UNSUPPORTED_PLATFORM');
    if (!Number.isSafeInteger(position) || position < 1 || typeof target !== 'string' ||
        (serverId != null && (typeof serverId !== 'string' || !/^[1-9]\d{0,19}$/.test(serverId) ||
          BigInt(serverId) > 18446744073709551615n))) throw invalid();
    if (res.destroyed) return null;
    const draft = this.drafts();
    const selection = await draft.registerQuoteSelection(accountId, position);
    check();
    if (res.destroyed) return null;
    const status = await draft.createOwnedQuoteDraft({
      accountId, text, idempotencyKey, selection, expectedOriginal:{target, serverId, position}, authorize:check
    }, grant.id);
    check();
    return status;
  }

  list(grant, params, history) {
    const account = params.get('account_id');
    this.authorize(grant, '/api/v1/outbox' + (history ? '/history' : ''), 'GET', account);
    const keys = history ? ['account_id', 'before', 'limit'] : ['account_id'];
    if ([...params.keys()].some(key => !keys.includes(key) || params.getAll(key).length !== 1)) throw invalid();
    const beforeText = params.get('before'), limitText = params.get('limit');
    const before = beforeText === null ? null : Number(beforeText);
    const limit = history ? (limitText === null ? 100 : Number(limitText)) : 512;
    if ((beforeText !== null && (!/^\d+$/.test(beforeText) || !Number.isSafeInteger(before) || before < 1)) ||
        (limitText !== null && (!/^\d+$/.test(limitText) || !Number.isInteger(limit) || limit < 1 || limit > 200))) throw invalid();
    const draft = this.drafts();
    draft.store.account(account);
    draft.expire();
    const rows = this.backend.db.prepare(`SELECT * FROM mac_management_sends WHERE account = ?
      AND json_extract(metadata, '$.creator_id') = ? AND (? IS NULL OR position < ?) ORDER BY position DESC LIMIT ?`)
      .all(account, grant.id, before, before, limit + 1);
    return {data:rows.slice(0, limit).map(row => draft.status(row)),
      ...(history ? {next_cursor:rows.length > limit ? rows[limit - 1].position : null} : {})};
  }

  async task(req, res, grant, endpoint, id, action) {
    const allowed = action === 'submit' || action === 'reconcile' ? ['POST'] : action ? ['GET'] : ['GET', 'DELETE'];
    if (!allowed.includes(req.method)) throw Object.assign(failure('METHOD_NOT_ALLOWED'), {status:405});
    let account;
    if (req.method === 'POST') {
      const body = await jsonBody(req);
      if (!knownKeys(body, ['account_id'])) throw invalid();
      account = body.account_id;
    } else {
      const params = new URL(req.url, 'http://localhost').searchParams;
      if ([...params.keys()].some(key => key !== 'account_id' || params.getAll(key).length !== 1)) throw invalid();
      account = params.get('account_id');
    }
    const check = () => this.authorize(grant, endpoint, req.method, account);
    check();
    if (res.destroyed) return null;
    const draft = this.drafts(), row = this.owned(grant, draft, account, id);
    if (req.method === 'DELETE') return draft.cancel(account, id);
    if (action === 'submit') {
      if (row.state !== 'awaiting_approval' || row.attempt_id) return draft.status(row);
      try {
        const status = await draft.submitOwned({accountId:account, outboxId:id, owner:grant.id, requireExecution:check});
        check();
        return status;
      } catch (error) {
        if (error.code !== 'INVALID_TRANSITION') throw error;
        check();
        const current = this.owned(grant, draft, account, id);
        if (current.state === 'awaiting_approval' && !current.attempt_id) throw error;
        return draft.status(current);
      }
    }
    if (action === 'reconcile') {
      const status = await draft.reconcile(account, id);
      check();
      return status;
    }
    if (action === 'local-record') throw failure('UNSUPPORTED_PLATFORM');
    return draft.status(row);
  }

  async handle(endpoint, req, res, reply, grant) {
    const kind = sendKinds.get(endpoint);
    const task = taskRoute.exec(endpoint);
    const list = endpoint === '/api/v1/outbox' || endpoint === '/api/v1/outbox/history';
    if (!kind && !task && !list) return false;
    const info = this.backend.managementTokens?.info(grant.id);
    const draftOnly = info && !info.scopes.includes('messages:execute');
    const stored = task && this.stored(task[1]);
    if (stored && (!info || JSON.parse(stored.metadata).creator_id !== grant.id)) {
      reply(404, {error:{code:'NOT_FOUND', message:messages.NOT_FOUND}});
      return true;
    }
    if (!(draftOnly && kind) && !stored && !(info && (list || task?.[2] === 'submit'))) return false;
    try {
      if (kind) {
        if (req.method !== 'POST') throw Object.assign(failure('METHOD_NOT_ALLOWED'), {status:405});
        if (kind !== 'text' && kind !== 'quote') throw failure('UNSUPPORTED_PLATFORM');
        const body = await jsonBody(req);
        const data = await (kind === 'text' ? this.createText(req, res, body, grant, endpoint) :
          this.createQuote(req, res, body, grant, endpoint));
        if (!res.destroyed && data) reply(200, {data});
      } else if (list) {
        if (req.method !== 'GET') throw Object.assign(failure('METHOD_NOT_ALLOWED'), {status:405});
        reply(200, this.list(grant, new URL(req.url, 'http://localhost').searchParams, endpoint.endsWith('/history')));
      } else {
        const data = await this.task(req, res, grant, endpoint, task[1], task[2]);
        if (!res.destroyed && data) reply(200, {data});
      }
    } catch (error) {
      const status = error.status || errors.get(error.code) || 500;
      if (!res.destroyed) reply(status, {error:{
        code:status === 500 ? 'INTERNAL' : (error.code || 'INVALID_ARGUMENT'),
        message:status === 500 ? messages.INTERNAL : error.message,
        retryable:status === 429
      }});
    }
    return true;
  }
}

module.exports = {MacManagementHttpOutbox};
