'use strict';

const sax = require('./vendor/sax-1.6.1/lib/sax.js');
const {person, room, validMessageId} = require('./onebot-message.cjs');

const macSources = new Set(['mac-personal-wechat', 'mac-onebot-development']);
const memberEnvelope = /^([A-Za-z0-9_.-]{1,127}):\r?\n/;
const cardFields = new Set([
  'title', 'type', 'refermsg/type', 'refermsg/svrid', 'refermsg/fromusr',
  'refermsg/chatusr', 'refermsg/displayname', 'refermsg/content'
]);

function readCardFields(xml) {
  if (typeof xml !== 'string' || xml.length > 65536 || /<!\s*(?:DOCTYPE|ENTITY)/iu.test(xml)) return null;
  const fields = Object.create(null);
  const stack = [];
  let appCount = 0;
  let referenceCount = 0;
  let active = '';
  const parser = sax.parser(true, {strictEntities:true});
  parser.onerror = error => { throw error; };
  parser.onopentag = tag => {
    if (active || stack.length >= 24) throw Error();
    stack.push(tag.name);
    const path = stack.join('/').replace(/^msg\//, '');
    if (path === 'appmsg' && ++appCount > 1) throw Error();
    if (path === 'appmsg/refermsg' && ++referenceCount > 1) throw Error();
    if (!path.startsWith('appmsg/')) return;
    const name = path.slice('appmsg/'.length);
    if (cardFields.has(name)) {
      if (Object.hasOwn(fields, name)) throw Error();
      active = name;
      fields[name] = '';
    }
  };
  parser.ontext = parser.oncdata = value => { if (active) fields[active] += value; };
  parser.onclosetag = () => { active = ''; stack.pop(); };
  try { parser.write(xml.trim()).close(); } catch { return null; }
  return appCount === 1 ? fields : null;
}

function projectQuote(fields, chat, account, originalId) {
  const referenceId = fields['refermsg/svrid'];
  const referenceConversation = fields['refermsg/fromusr'];
  if (!validMessageId(referenceId) || referenceId === originalId ||
      (referenceConversation && referenceConversation !== chat && (room(chat) || referenceConversation !== account))) return null;
  let preview;
  const referenceType = fields['refermsg/type'];
  if (referenceType === '1') preview = fields['refermsg/content'];
  if (referenceType === '49') {
    const card = readCardFields(fields['refermsg/content']);
    if (['5','6','57'].includes(card?.type)) preview = card.title;
  }
  if (!preview?.trim()) return null;
  const author = fields['refermsg/chatusr'];
  const displayName = fields['refermsg/displayname'];
  return {text:preview, author:person(author) ? author : displayName?.trim() || ''};
}

function projectMacReceivedRow(row, accountId) {
  const position = row?.position;
  let payload = row?.payload;
  if (typeof payload === 'string') {
    try { payload = JSON.parse(payload); } catch { return null; }
  }
  const msg = payload?.message, route = payload?.route;
  const chat = route?.conversation, account = payload?.sender_id;
  if (!Number.isSafeInteger(position) || position < 1 || payload?.schema_version !== 3 ||
      typeof accountId !== 'string' || payload.account_id !== accountId || !macSources.has(payload.source) ||
      !person(account) || chat === account || (!person(chat) && !room(chat)) ||
      route.sender !== chat || route.receiver !== account || payload.target_id !== chat ||
      !Number.isFinite(Date.parse(payload.observed_at)) || !validMessageId(msg?.native_message_id) ||
      !Number.isSafeInteger(msg.message_type) || typeof msg.text !== 'string') return null;

  const group = room(chat);
  const envelope = group ? memberEnvelope.exec(msg.text) : null;
  const member = envelope?.[1];
  const author = group ? person(member) && member !== account ? member : '' : chat;
  const kind = msg.message_type;
  let body = envelope && author ? msg.text.slice(envelope[0].length) : msg.text;
  let quote = null;
  let fileName = '';
  if (kind === 49 && typeof msg.metadata === 'string') {
    // The card metadata belongs to the same stored outer envelope. An ID
    // found inside refermsg only describes what the current speaker quoted.
    const metadataEnvelope = group && author ? memberEnvelope.exec(msg.metadata) : null;
    const card = !group ? readCardFields(msg.metadata) :
      metadataEnvelope?.[1] === author ? readCardFields(msg.metadata.slice(metadataEnvelope[0].length)) : null;
    const fields = msg.app_subtype === undefined || card?.type === String(msg.app_subtype) ? card : null;
    if (fields?.type === '57' && fields.title === body)
      quote = projectQuote(fields, chat, account, msg.native_message_id);
    if (fields?.type === '5' && !body) body = fields.title ?? '';
    if (fields?.type === '6' && fields.title === body && body.trim() && !/[/\\:\p{Cc}]/u.test(body) &&
        (!msg.attachment || (msg.attachment.kind === 'file' &&
          (msg.attachment.name === undefined || msg.attachment.name === body) &&
          (!msg.attachment.native_lookup || msg.attachment.sender_wxid === author)))) fileName = body;
  }
  return {id:position, chat, at:payload.observed_at, kind, body, author, quote, fileName};
}

module.exports = {projectMacReceivedRow};
