'use strict';
const {person, room} = require('./onebot-message.cjs');

const contactDirectoryPath = '/weal/v1/contacts/list';
const labelFields = ['nickname', 'remark', 'alias'];
const pageLimit = 64;
const rowLimit = 20000;
const labelBudget = 4 * 1024 * 1024;
const loginPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const cursorPattern = /^[A-Za-z0-9_-]{1,128}$/;
const directoryId = /^[A-Za-z0-9_.@-]{1,160}$/;
const systemContacts = new Set(['filehelper', 'fmessage', 'medianote', 'floatbottle', 'newsapp', 'weixin',
  'notifymessage', 'brandsessionholder', 'qqmail', 'weibo', 'feedsapp', 'voipapp', 'lbsapp', 'shakeapp',
  'readerapp', 'blogapp', 'facebookapp', 'masssendapp', 'meishiapp', 'linkedinplugin', 'qqsync']);

function desktopStamp(value) {
  return Number.isInteger(value?.pid) && value.pid >= 2 && value.pid <= 2147483647 &&
    Number.isSafeInteger(value.started_us) && value.started_us > 0;
}

function sameContactScope(a, b) {
  if (!a || !b || a.self_id !== b.self_id || a.login_session_id !== b.login_session_id) return false;
  const left = a.desktop_instance, right = b.desktop_instance;
  return left == null && right == null ||
    (desktopStamp(left) && desktopStamp(right) && left.pid === right.pid && left.started_us === right.started_us);
}

function labelBytes(value) {
  if (typeof value !== 'string' || value.length > 512 || /[\u0000-\u001f\u007f-\u009f]/u.test(value))
    throw Error('bridgeProtocol');
  const bytes = Buffer.from(value, 'utf8');
  if (bytes.length > 512 || bytes.toString('utf8') !== value) throw Error('bridgeProtocol');
  return bytes.length;
}

function nativeContactRelation(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('bridgeProtocol');
  const relation = {};
  for (const key of ['local_type', 'contact_flag', 'delete_flag', 'business_type']) {
    if (value[key] == null) continue;
    if (!Number.isSafeInteger(value[key])) throw Error('bridgeProtocol');
    relation[key] = value[key];
  }
  if (value.has_alias != null) {
    if (typeof value.has_alias !== 'boolean') throw Error('bridgeProtocol');
    relation.has_alias = value.has_alias;
  }
  return relation;
}

function createContactRows(self) {
  const entries = [], seen = new Set();
  let usedLabelBytes = 0;
  return {entries, append(rows, maxPage, nativeRelations = false) {
    if (!Array.isArray(rows) || rows.length > maxPage || rows.length + entries.length > rowLimit)
      throw Error('bridgeProtocol');
    for (const row of rows) {
      if (!row || typeof row !== 'object' || Array.isArray(row) ||
          row.id === self || seen.has(row.id)) throw Error('bridgeProtocol');
      const routable = row.kind === 'group' ? room(row.id) : row.kind === 'private' && person(row.id);
      if (!routable && !(nativeRelations && row.kind === 'other' && typeof row.id === 'string' && directoryId.test(row.id)))
        throw Error('bridgeProtocol');
      const entry = {id:row.id, kind:row.kind};
      for (const field of labelFields) {
        if (!Object.hasOwn(row, field)) continue;
        usedLabelBytes += labelBytes(row[field]);
        if (usedLabelBytes > labelBudget) throw Error('bridgeProtocol');
        entry[field] = row[field];
      }
      if (nativeRelations && row.relation != null) entry.relation = nativeContactRelation(row.relation);
      seen.add(row.id);
      entries.push(entry);
    }
  }};
}

// Keep the classification order aligned with Windows contact_category().
function contactCategory({id, alias, remark, relation = {}}) {
  const {local_type, contact_flag, delete_flag, business_type, has_alias} = relation;
  if (delete_flag !== undefined && delete_flag !== 0) return 'deleted';
  if (id.endsWith('@im.chatroom')) return 'enterprise_group';
  if (id.endsWith('@chatroom')) return 'group';
  if (id.startsWith('gh_')) return business_type === 0 ? 'subscription' : business_type === 1 ? 'official_service' : 'service';
  if (contact_flag >= 0 && (contact_flag & 8) !== 0) return 'blocked';
  if (id.endsWith('@openim')) return 'enterprise';
  if (local_type === 1 && !systemContacts.has(id)) return 'friend';
  if (local_type === 3 && contact_flag !== undefined && contact_flag !== 4 &&
      (has_alias || alias?.length || remark?.length)) return 'former';
  return 'other';
}

function contactLabels(entries) {
  return entries.map(row => ({
    username:row.id, nickname:row.nickname ?? null, remark:row.remark ?? null, category:contactCategory(row)
  })).sort((left, right) => left.username < right.username ? -1 : left.username > right.username ? 1 : 0);
}

// The channel checks its current generation, verified identity and feature
// declaration around each call. This reader checks replies and bounds the walk.
async function readContactDirectory({scope, signal, request}) {
  const self = scope?.self_id, login = scope?.login_session_id, stamp = scope?.desktop_instance;
  if (!person(self) || typeof login !== 'string' || login.length !== 36 || !loginPattern.test(login) ||
      (stamp != null && !desktopStamp(stamp))) throw Error('bridgeConfirm');
  const identity = {self_id:self, login_session_id:login};
  if (stamp) identity.desktop_instance = {pid:stamp.pid, started_us:stamp.started_us};
  const deadline = AbortSignal.timeout(60000);
  const active = signal ? AbortSignal.any([deadline, signal]) : deadline;
  const rows = createContactRows(self), cursors = new Set();
  let cursor, complete;
  for (let page = 0; page < 400; ++page) {
    active.throwIfAborted();
    const reply = await request({...identity, ...(cursor ? {cursor} : {}), limit:pageLimit}, active);
    active.throwIfAborted();
    if (!sameContactScope(identity, reply?.scope) || reply.source !== 'provider' ||
        typeof reply.complete !== 'boolean' || (complete !== undefined && complete !== reply.complete))
      throw Error('bridgeProtocol');
    complete = reply.complete;
    rows.append(reply.entries, pageLimit);
    cursor = reply.next;
    if (cursor === null) return {source:'provider', complete, entries:rows.entries};
    if (typeof cursor !== 'string' || !cursorPattern.test(cursor) || !reply.entries.length || cursors.has(cursor))
      throw Error('bridgeProtocol');
    cursors.add(cursor);
  }
  throw Error('bridgeProtocol');
}

module.exports = {contactDirectoryPath, createContactRows, readContactDirectory, sameContactScope, desktopStamp, loginPattern,
  contactLabels};
