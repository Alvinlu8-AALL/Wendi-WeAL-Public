'use strict';
const {createHash} = require('node:crypto');
const sax = require('./vendor/sax-1.6.1/lib/sax.js');
const {attachmentFormat, permittedAttachment, legacyKinds, nativeMediaSpec, nativeFileSpec} = require('./onebot-attachment.cjs');
const person = id => typeof id === 'string' && /^[A-Za-z0-9_.-]{1,127}$/.test(id) &&
  !['filehelper', 'weixin', 'fmessage', 'newsapp', 'medianote', 'notification_messages'].includes(id) && !id.startsWith('gh_');
const room = id => typeof id === 'string' && /^[A-Za-z0-9_.-]{1,118}@chatroom$/.test(id);
const incomingPost = event => !Object.hasOwn(event, 'post_type') || event.post_type === 'message';
const validMessageId = id => typeof id === 'string' && /^[1-9]\d{0,19}$/.test(id) && BigInt(id) <= 18446744073709551615n;
const accountKey = (url, self) => 'mac-ob-' + createHash('sha256').update(JSON.stringify([url, self])).digest('hex').slice(0,32);

function mentions(xml) {
  if (typeof xml !== 'string' || xml.length > 32768 || /<!DOCTYPE|<!ENTITY/i.test(xml)) return [];
  const parser = sax.parser(true, {strictEntities: true});
  let depth = 0, roots = 0, lists = 0, reading = false, invalid = false, text = '';
  parser.onerror = error => { throw error; };
  parser.onopentag = tag => {
    depth++;
    if (depth === 1 && (++roots !== 1 || tag.name !== 'msgsource')) invalid = true;
    if (reading || depth > 32) invalid = true;
    if (depth === 2 && tag.name === 'atuserlist') { lists++; reading = true; }
  };
  parser.ontext = parser.oncdata = value => { if (reading) text += value; };
  parser.onclosetag = () => { if (depth === 2) reading = false; depth--; };
  try { parser.write(xml).close(); } catch { return []; }
  if (invalid || depth || roots !== 1 || lists !== 1) return [];
  return text.split(',').map(id => id.trim()).filter(person);
}

function mentionMetadata(ids, self) {
  if (!ids.size) return '';
  const open = '<msgsource><atuserlist>', close = '</atuserlist></msgsource>';
  // Wendi accepts 32 KiB of XML. Keep the bound account even in a long
  // selected-member list or when the provider also supplied explicit at segments.
  const kept = ids.has(self) ? [self] : [];
  let length = open.length + close.length + (kept[0]?.length ?? 0);
  for (const id of ids) {
    if (kept.length >= 256) break;
    const extra = id.length + (kept.length ? 1 : 0);
    if (id === self || length + extra > 32768) continue;
    kept.push(id);
    length += extra;
  }
  return open + kept.join(',') + close;
}

function xmlText(value, max, allowBlank = false) {
  return typeof value === 'string' && value.length <= max && (allowBlank || value.trim().length > 0) &&
    value.isWellFormed() && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/u.test(value);
}

function escapeText(value) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('\r', '&#13;');
}

const cardTypes = new Set(['5', '6', '57']);
const cardsWithoutQuotePreview = new Set(['3', '4', '19', '33', '36', '2000', '2001']);

function cardXml(type, title, reference = '') {
  return '<msg><appmsg><type>' + type + '</type><title>' + escapeText(title) +
    '</title>' + reference + '</appmsg></msg>';
}

function sharedLink(data, id, envelope) {
  const title = typeof data?.title === 'string' ? data.title.trim() : '';
  const description = data?.description === undefined ? '' : data.description;
  if (!xmlText(title, 2000) || !xmlText(description, 65536, true)) return null;
  const text = description.trim();
  let excerpt = text.slice(0, 600);
  // Keep the last character valid in XML; Wendi applies its own UTF-16 display limit.
  if (!excerpt.isWellFormed()) excerpt = text.slice(0, 601);
  return {native_message_id:id, message_type:49, text:envelope,
    metadata:envelope + cardXml('5', title, '<des>' + escapeText(excerpt) + '</des>')};
}

function displayName(name) {
  return xmlText(name, 80) && !/^(?:wxid_|gh_)|@chatroom$/i.test(name) ?
    '<displayname>' + escapeText(name) + '</displayname>' : '';
}

function quotedCardXml(card) {
  if (cardsWithoutQuotePreview.has(card?.type))
    return '<msg><appmsg><type>' + card.type + '</type></appmsg></msg>';
  if (!cardTypes.has(card?.type) || !xmlText(card.title, 1600)) return null;
  const ref = card.reference;
  if (ref === undefined) return cardXml(card.type, card.title);
  if (card.type !== '57') return null;
  let content;
  if (ref?.type === '1' && xmlText(ref.text, 1600)) content = ref.text;
  else if (ref?.type === '49' && cardTypes.has(ref.card_type) && xmlText(ref.title, 1600)) {
    content = cardXml(ref.card_type, ref.title);
  } else return null;
  return cardXml('57', card.title, '<refermsg><type>' + ref.type + '</type>' + displayName(ref.author) +
    '<content>' + escapeText(content) + '</content></refermsg>');
}

// The envelope describes the new utterance. For other native quote types
// Windows carries the uint32 type alone, even when the original has no text preview.
function quoteMessage(segment, id, envelope) {
  const data = segment.data;
  if (!xmlText(data?.text, 2000) || !validMessageId(data.server_id) || data.server_id === id) return null;
  let type = '1', content = '';
  if (segment.type === 'weal_text_quote') {
    if (!xmlText(data.quoted_text, 1600)) return null;
    content = data.quoted_text;
  } else {
    type = data.quoted_type;
    if (type === '49') {
      content = quotedCardXml(data.quoted_card);
      if (!content) return null;
    } else if (typeof type !== 'string' || !/^(?:0|[1-9]\d{0,9})$/.test(type) ||
               Number(type) > 0xffffffff || type === '1') return null;
  }
  const author = person(data.author_id) ? '<chatusr>' + escapeText(data.author_id) + '</chatusr>' : '';
  const reference = '<refermsg><type>' + type + '</type><svrid>' + data.server_id + '</svrid>' + author +
    displayName(data.author) + '<content>' + escapeText(content) + '</content></refermsg>';
  return {native_message_id:id, message_type:49, text:envelope + data.text, metadata:envelope + cardXml('57', data.text, reference)};
}

function attachment(data, id, envelope, kinds) {
  const format = attachmentFormat(data);
  if (!format) return null;
  const descriptor = {kind: data.kind, size: data.size, sha256: data.sha256, mime: format.mime};
  if (data.kind !== 'file') return {native_message_id: id, message_type: format.type, text: envelope,
    metadata: envelope, attachment: descriptor};
  if (!xmlText(data.name, 150) || /[/\\:\p{C}]/u.test(data.name) ||
      !/\.(?:pdf|docx|xlsx|pptx|gif|mp4)$/iu.test(data.name)) return null;
  if (/\.gif$/iu.test(data.name)) descriptor.content_kind = 'emoticon';
  if (/\.mp4$/iu.test(data.name)) descriptor.content_kind = 'video';
  if (!permittedAttachment(kinds, descriptor)) return null;
  const title = data.name.trim();
  return {native_message_id: id, message_type: 49, text: envelope + title, attachment: descriptor,
    metadata: envelope + cardXml('6', title)};
}

// Never store source XML, local media paths, CDN keys, or fabricated IDs.
function normalize(event, {self, account, source = 'mac-onebot-development', readAttachments = false, kinds = legacyKinds}, now = Date.now()) {
  if (!event || !incomingPost(event) || event.self_id !== self || event.is_self === true ||
      !['private', 'group'].includes(event.message_type)) return null;
  const sender = event.sender?.user_id ?? event.user_id;
  if (!person(sender) || sender === self || (event.user_id && event.user_id !== sender)) return null;
  const group = event.message_type === 'group';
  const target = group ? event.group_id : sender;
  if (group ? !room(target) : !!event.group_id) return null;
  if (event.target_id && event.target_id !== target) return null;
  if (event.sender_wxid && event.sender_wxid !== sender) return null;
  if (event.to_wxid && event.to_wxid !== self && (!group || event.to_wxid !== target)) return null;
  if (event.from_wxid && event.from_wxid !== sender && (!group || event.from_wxid !== target)) return null;
  // Numeric JSON IDs beyond MAX_SAFE_INTEGER have already lost precision.
  const id = typeof event.message_id === 'string' ? event.message_id :
    Number.isSafeInteger(event.message_id) ? String(event.message_id) : '';
  if (!validMessageId(id)) return null;
  const time = Number(event.time), at = time < 1e11 ? time * 1000 : time;
  if (!Number.isFinite(at) || at <= 0 || Math.abs(now - at) > 10000) return null;
  if (!Array.isArray(event.message) || !event.message.length || event.message.length > 256) return null;
  const row = {schema_version: 3, account_id: account, sender_id: self, target_id: target,
    observed_at: new Date(at).toISOString(), source,
    route: {sender: group ? target : sender, receiver: self, conversation: target}};
  const segment = event.message[0];
  const isQuote = segment?.type === 'weal_text_quote' || segment?.type === 'weal_card_quote';
  const isLink = segment?.type === 'weal_link_card';
  const isFileCard = segment?.type === 'weal_file_card';
  const nativeMedia = segment?.type === 'weal_native_media' && source === 'mac-personal-wechat';
  if (event.message.length === 1 && (isQuote || isLink || isFileCard || nativeMedia || segment?.type === 'weal_attachment')) {
    if (event.from_wxid !== target || event.to_wxid !== self || event.sender_wxid !== sender) return null;
    const envelope = group ? sender + ':\n' : '';
    if (nativeMedia) {
      const kind = segment.data?.kind, spec = nativeMediaSpec(kind);
      if (!spec || !readAttachments || !kinds.includes(kind)) return null;
      if (kind === 'emoticon' && event.native_type === 49 && event.native_subtype === 8) {
        // Preserve AppMsg 8 as a card. It has an authorized preview endpoint,
        // but the released Wendi parser does not auto-reply to this card type.
        return {...row, message:{native_message_id:id, message_type:49, text:envelope,
          metadata:envelope + cardXml('8', ''), attachment:{kind, native_lookup:true, sender_wxid:sender, converted_cache:true}}};
      }
      if (kind === 'file') {
        const file = nativeFileSpec(segment.data.name);
        if (!file || event.native_subtype !== 6 || event.file_name !== file.name || !xmlText(file.name, 150)) return null;
        const descriptor = {kind, native_lookup:true, sender_wxid:sender, name:file.name};
        if (file.contentKind) descriptor.content_kind = file.contentKind;
        if (!permittedAttachment(kinds, descriptor)) return null;
        return {...row, message:{native_message_id:id, message_type:49, text:envelope + file.name,
          metadata:envelope + cardXml('6', file.name), attachment:descriptor}};
      }
      return {...row, message:{native_message_id:id, message_type:spec.type, text:envelope, metadata:envelope,
        attachment:{kind, native_lookup:true, sender_wxid:sender}}};
    }
    if (isFileCard) {
      const title = typeof segment.data?.title === 'string' ? segment.data.title.trim() : '';
      if (!xmlText(title, 2000) || /[/\\:\p{Cc}]/u.test(title)) return null;
      return {...row, message:{native_message_id:id, message_type:49, text:envelope + title, file_name_only:true,
        metadata:envelope + cardXml('6',title)}};
    }
    if (isLink) {
      const message = sharedLink(segment.data, id, envelope);
      return message ? {...row, message} : null;
    }
    const message = isQuote ? quoteMessage(segment, id, envelope) :
      readAttachments && kinds.includes(segment.data?.kind) && attachment(segment.data, id, envelope, kinds);
    if (message && isQuote && source === 'mac-personal-wechat' && event.native_type === 49 && event.native_subtype === 57)
      message.app_subtype = 57;
    if (group && message && isQuote) {
      const outerMentions = mentionMetadata(new Set(mentions(event.msgsource)), self);
      if (outerMentions) message.mention_metadata = outerMentions;
    }
    return message ? {...row, message} : null;
  }
  const selected = new Set(group ? mentions(event.msgsource) : []);
  let text = '';
  for (const part of event.message) {
    if (part?.type === 'text' && typeof part.data?.text === 'string') text += part.data.text;
    else if (group && part?.type === 'at' && person(part.data?.qq)) selected.add(part.data.qq);
    else return null;
    if (text.length > 16000) return null;
  }
  if (!text.trim() || text.includes('\0')) return null;
  // A standard OneBot text segment contains the entire body. Native adapters
  // may include one outer sender line, which must match the routed member.
  const nativeGroup = group && (event.post_type !== 'message' || Object.hasOwn(event, 'from_wxid') ||
    Object.hasOwn(event, 'to_wxid') || Object.hasOwn(event, 'sender_wxid'));
  if (nativeGroup) {
    const envelope = /^([A-Za-z0-9_.-]{1,127}):\r?\n/.exec(text);
    if (envelope) {
      if (envelope[1] !== sender) return null;
      text = text.slice(envelope[0].length);
    }
  }
  if (!text.trim()) return null;
  return {...row,
    message: {native_message_id: id, message_type: 1, text: group ? sender + ':\n' + text : text,
      metadata: mentionMetadata(selected, self)}};
}
module.exports = {normalize, person, room, accountKey, validMessageId, incomingPost};
