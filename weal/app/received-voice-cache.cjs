'use strict';
const {createHash} = require('node:crypto');

const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const formats = new Set(['audio/wav', 'audio/silk', 'audio/amr']);
const maxVoiceBytes = 20 * 1024 ** 2;

// This stores bytes already delivered by an authorized receive subscription.
// It never opens a WeChat file or resolves an unknown historical message.
// Reading the cache does not grant permission: the channel still checks the
// current login, selected chat and voice permission before calling get().
class ReceivedVoiceCache {
  constructor(db, storage, {now = Date.now, maxBytes = 64 * 1024 ** 2, maxEntries = 256} = {}) {
    this.db = db; this.storage = storage; this.now = now;
    this.maxBytes = maxBytes; this.maxEntries = maxEntries;
    db.exec(`CREATE TABLE IF NOT EXISTS received_voice_cache(
      id TEXT PRIMARY KEY, account TEXT NOT NULL, saved_at INTEGER NOT NULL,
      size INTEGER NOT NULL, encrypted BLOB NOT NULL);
      CREATE INDEX IF NOT EXISTS received_voice_cache_age ON received_voice_cache(saved_at,id)`);
  }
  available() {
    try { return this.storage?.isEncryptionAvailable() === true; } catch { return false; }
  }
  identity(payload, session) {
    const {message, route} = payload || {};
    if (!session || !['mac-personal-wechat','mac-onebot-development'].includes(session.version) ||
        !session.loginHash || payload.source !== session.version || payload.account_id !== session.account ||
        payload.sender_id !== session.self || route?.receiver !== session.self || route?.conversation !== payload.target_id ||
        !route.sender || !route.conversation || message?.message_type !== 34 || message.attachment?.kind !== 'voice' ||
        typeof message.native_message_id !== 'string') return null;
    return JSON.stringify([session.account, session.self, session.loginHash, route.conversation,
      route.sender, message.native_message_id]);
  }
  get(identity) {
    if (!identity || !this.available()) return null;
    const id = digest(identity), row = this.db.prepare('SELECT encrypted FROM received_voice_cache WHERE id=?').get(id);
    if (!row) return null;
    try {
      const value = JSON.parse(this.storage.decryptString(Buffer.from(row.encrypted)));
      if (value.version !== 1 || value.identity !== identity || !formats.has(value.mime) || typeof value.data !== 'string') throw Error();
      const bytes = Buffer.from(value.data, 'base64');
      if (!bytes.length || bytes.length > maxVoiceBytes || digest(bytes) !== value.sha256) throw Error();
      return {bytes, mime:value.mime};
    } catch {
      this.db.prepare('DELETE FROM received_voice_cache WHERE id=?').run(id);
      return null;
    }
  }
  put(identity, media) {
    if (!identity || !this.available() || !formats.has(media?.mime) || !Buffer.isBuffer(media.bytes) ||
        !media.bytes.length || media.bytes.length > Math.min(maxVoiceBytes, this.maxBytes)) return false;
    const encrypted = this.storage.encryptString(JSON.stringify({version:1, identity, mime:media.mime,
      sha256:digest(media.bytes), data:media.bytes.toString('base64')}));
    const account = JSON.parse(identity)[0];
    this.db.exec('SAVEPOINT receive_voice_cache');
    try {
      this.db.prepare('INSERT OR IGNORE INTO received_voice_cache VALUES(?,?,?,?,?)')
        .run(digest(identity), account, this.now(), media.bytes.length, encrypted);
      let total = this.db.prepare('SELECT COUNT(*) AS count, COALESCE(SUM(size),0) AS bytes FROM received_voice_cache').get();
      const oldest = this.db.prepare('SELECT id,size FROM received_voice_cache ORDER BY saved_at,id');
      for (const row of oldest.all()) {
        if (total.count <= this.maxEntries && total.bytes <= this.maxBytes) break;
        this.db.prepare('DELETE FROM received_voice_cache WHERE id=?').run(row.id);
        total.count--; total.bytes -= row.size;
      }
      this.db.exec('RELEASE receive_voice_cache');
      return true;
    } catch (error) {
      this.db.exec('ROLLBACK TO receive_voice_cache; RELEASE receive_voice_cache');
      throw error;
    }
  }
}
module.exports = {ReceivedVoiceCache};
