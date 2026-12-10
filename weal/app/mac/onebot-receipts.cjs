'use strict';
const {createHash} = require('node:crypto');
const {validMessageId} = require('./onebot-message.cjs');

const digest = value => createHash('sha256').update(value).digest('hex');
const binding = (kind, chat, textHash, quotedId, quotedType) =>
  digest(JSON.stringify([kind, chat, textHash, quotedId, ...(quotedType === undefined ? [] : [quotedType])]));

// Preserve persisted legacy keys; newer tasks also belong to the reporting process and login.
function taskKey(task, instance, login) {
  const key = instance ? 'desktop:' + digest(JSON.stringify([task, instance.pid, instance.started_us])) : task;
  return login ? 'login:' + digest(JSON.stringify([key, login])) : key;
}

// Keep the original task binding across restarts without storing chat IDs or message text.
class SendReceipts {
  constructor(db, personal = false) {
    this.db = db;
    this.personal = personal;
    db.exec(`CREATE TABLE IF NOT EXISTS mac_send_receipts(
      account TEXT NOT NULL, task TEXT NOT NULL, binding TEXT NOT NULL, native_key TEXT, server_key TEXT,
      chat_key TEXT,
      PRIMARY KEY(account, task), UNIQUE(account, native_key), UNIQUE(account, server_key))`);
    if (!db.prepare('PRAGMA table_info(mac_send_receipts)').all().some(column => column.name === 'chat_key'))
      db.exec('ALTER TABLE mac_send_receipts ADD COLUMN chat_key TEXT');
  }
  register(account, task, kind, message, instance, login) {
    const quotedType = this.personal ? message.quotedCardSubtype ?? message.quotedMedia?.kind : undefined;
    this.db.prepare('INSERT INTO mac_send_receipts(account,task,binding,chat_key) VALUES(?,?,?,?)')
      .run(account, taskKey(task, instance, login), binding(kind, message.username, digest(message.text), message.serverId ?? null, quotedType), digest(message.username));
  }
  has(account, task, instance, login, conversations = null) {
    const row = this.db.prepare('SELECT chat_key FROM mac_send_receipts WHERE account=? AND task=?').get(account, taskKey(task, instance, login));
    return !!row && (!conversations || conversations.some(chat => digest(chat) === row.chat_key));
  }
  accept(account, task, self, receipt, instance, login) {
    if (!receipt || receipt.self_id !== self || receipt.task_id !== task ||
        !['text', 'quote'].includes(receipt.kind) || typeof receipt.conversation_id !== 'string' ||
        typeof receipt.text_sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(receipt.text_sha256) ||
        !validMessageId(receipt.native_id) ||
        (!['native_queued', 'server_accepted'].includes(receipt.state) &&
         !(this.personal && receipt.state === 'native_failed'))) return 'unknown';
    if (instance ? receipt.desktop_instance?.pid !== instance.pid || receipt.desktop_instance?.started_us !== instance.started_us :
        Object.hasOwn(receipt, 'desktop_instance')) return 'unknown';
    if (login ? receipt.login_session_id !== login : Object.hasOwn(receipt, 'login_session_id')) return 'unknown';
    const quotedId = receipt.quoted_server_id ?? null;
    if (receipt.kind === 'quote' ? !validMessageId(quotedId) : quotedId !== null) return 'unknown';
    const quotedMedia = this.personal ? receipt.quoted_media_kind : undefined;
    if (quotedMedia !== undefined && (receipt.kind !== 'quote' || !['image','voice','video','emoticon','file'].includes(quotedMedia))) return 'unknown';
    const quotedCard = this.personal ? receipt.quoted_card_subtype : undefined;
    if (quotedCard !== undefined && (receipt.kind !== 'quote' || quotedCard !== 57 || quotedMedia !== undefined)) return 'unknown';
    const serverId = receipt.server_id ?? null;
    if (receipt.state === 'server_accepted' ? !validMessageId(serverId) || serverId === quotedId : serverId !== null)
      return 'unknown';
    const chat = receipt.conversation_id;
    const expected = binding(receipt.kind, chat, receipt.text_sha256, quotedId, quotedCard ?? quotedMedia);
    const nativeKey = digest(JSON.stringify([chat, receipt.native_id]));
    const serverKey = serverId && digest(JSON.stringify([chat, serverId]));
    // A native message can back only one task in the chat. Subsequent lookups
    // may add the server ID but must agree with evidence already attributed.
    const result = this.db.prepare(`UPDATE OR IGNORE mac_send_receipts SET native_key=?,server_key=COALESCE(server_key,?)
      WHERE account=? AND task=? AND binding=? AND (native_key IS NULL OR native_key=?)
      AND (? IS NULL OR server_key IS NULL OR server_key=?)`)
      .run(nativeKey, serverKey, account, taskKey(task, instance, login), expected, nativeKey, serverKey, serverKey);
    return result.changes === 1 ? receipt.state : 'unknown';
  }
}
module.exports = {SendReceipts};
