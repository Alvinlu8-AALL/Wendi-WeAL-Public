'use strict';

const {normalize} = require('./onebot-message.cjs');
const {historyLimit, historyWindow} = require('./onebot-history.cjs');

function sameScope(left, right) {
  return !!left && left.account === right.account && left.self === right.self &&
    left.login === right.login && left.desktop.pid === right.desktop.pid &&
    left.desktop.started_us === right.desktop.started_us;
}

// These events already reached WeAL. They have no live delivery or reply position.
class CapturedTextRecovery {
  retain(scope, conversations, candidates) {
    const selected = new Set(conversations), rows = new Map();
    for (const {event, receivedAt} of candidates) {
      const row = normalize(event, {self:scope.self, account:scope.account, source:'mac-personal-wechat'}, receivedAt);
      if (row?.message.message_type !== 1 || !selected.has(row.target_id) ||
          Buffer.byteLength(row.message.text) > 16384) continue;
      const chat = row.target_id, serverId = row.message.native_message_id;
      const key = JSON.stringify([chat, serverId]);
      if (!rows.has(key)) rows.set(key, {chat, serverId, direction:'incoming',
        at:row.observed_at, text:row.message.text, receivedAt});
    }
    this.scope = scope;
    this.rows = [...rows.values()].slice(-historyLimit);
    return this.rows.length > 0;
  }

  take(scope, conversations, now = Date.now()) {
    const selected = new Set(conversations);
    const rows = sameScope(this.scope, scope)
      ? this.rows.filter(row => selected.has(row.chat) && now - row.receivedAt <= historyWindow)
      : [];
    this.clear();
    return rows;
  }

  clear() {
    this.scope = null;
    this.rows = [];
  }
}

module.exports = {CapturedTextRecovery};
