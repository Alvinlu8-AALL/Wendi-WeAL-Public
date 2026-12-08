'use strict';
const sax = require('./vendor/sax-1.6.1/lib/sax.js');

const room = id => typeof id === 'string' && /^[A-Za-z0-9_.-]{1,118}@chatroom$/.test(id);
const member = id => typeof id === 'string' && /^[A-Za-z0-9_.-]{1,127}$/.test(id);

function observedGroup(row, slot, options) {
  if (options.scope !== 'all' || !options.groups || !Number.isSafeInteger(row?.position) || row.position < 1) return null;
  const p = row.payload, route = p?.route;
  if (p?.schema_version !== 3 || p.account_id !== slot || p.sender_id !== options.account ||
      !room(route?.conversation) || route.conversation !== p.target_id || route.receiver !== options.account ||
      route.sender === options.account || (route.sender !== route.conversation && !member(route.sender))) return null;
  return route.conversation;
}

function mentionsAccount(metadata, account) {
  if (!member(account) || typeof metadata !== 'string' || metadata.length > 32768 ||
      !metadata.includes('<atuserlist') || /<!DOCTYPE|<!ENTITY/i.test(metadata)) return false;
  const parser = sax.parser(true, {strictEntities:true});
  let depth = 0, roots = 0, lists = 0, reading = false, invalid = false, value = '';
  parser.onerror = error => { throw error; };
  parser.onopentag = tag => {
    depth++;
    if (depth === 1 && (++roots !== 1 || tag.name !== 'msgsource')) invalid = true;
    if (reading || depth > 32) invalid = true;
    if (depth === 2 && tag.name === 'atuserlist') { lists++; reading = true; }
  };
  parser.ontext = parser.oncdata = text => { if (reading) value += text; };
  parser.onclosetag = () => { if (depth === 2) reading = false; depth--; };
  try { parser.write(metadata).close(); } catch { return false; }
  return !invalid && !depth && roots === 1 && lists === 1 && value.split(',').some(id => id.trim() === account);
}

function groupTrigger(text, metadata, account, name, mentions) {
  // Only WeRC's verified native membership list is authoritative. Unknown or
  // older servers can still provide real mentions through the msgsource XML.
  const ids=mentions?.member_ids;
  const verified=mentions?.source==='wechat_message_database' &&
    Array.isArray(ids) && ids.length<=1024 && ids.every(member);
  if (verified ? ids.includes(account) : mentionsAccount(metadata, account)) return 'mention';
  // A printed @nickname (possibly somebody else's) is not a native mention.
  // WeChat terminates a rendered mention with U+2005; display names may
  // contain ordinary spaces. Remove the complete label before name fallback.
  const words = text.replace(/[@＠][^\r\n@＠\u2005]{1,128}\u2005/gu, '')
    .replace(/[@＠][\p{Zs}\t]*[^\s，。！？、,:：;；!?@＠]+/gu, '');
  return words.includes(name || '温迪') ? 'name' : null;
}

module.exports = { room, observedGroup, groupTrigger };
