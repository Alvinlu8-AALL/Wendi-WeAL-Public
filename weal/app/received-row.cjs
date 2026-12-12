'use strict';

const trustedAuthorSources = new Set(['wechat_message_database', 'wechat_private_conversation']);
const nativeXml = /^(?:<\?xml\b|<(?:msg|appmsg|sysmsg)(?:\s|\/?>))/i;

function text(value, limit = 4096) {
  return typeof value === 'string'
    ? value.replace(/[\x00-\x08\x0B-\x1F\x7F]/g, '').trim().slice(0, limit)
    : '';
}

function displayText(value, limit) {
  const clean = text(value, limit);
  return nativeXml.test(clean) ? '' : clean;
}

function projectReceivedRow(row, accountId) {
  const payload = row?.payload;
  const message = payload?.message;
  if (!message || (payload.account_id && payload.account_id !== accountId)) return null;

  const kind = row.message_type || message.message_type || 1;
  const chat = text(payload.route?.conversation || payload.target_id, 256);
  const card = row.card;
  const legacyQuote = card?.kind === 'quote' ? card : null;
  const target = row.quote?.target;
  const scopedTarget = chat && target?.conversation === chat ? target : null;
  const quotedText = displayText(scopedTarget?.text || scopedTarget?.preview, 500)
    || (!target ? displayText(legacyQuote?.quoted_text, 500) : '');
  const quotedAuthor = text(scopedTarget?.author_id || (!target ? legacyQuote?.author : ''), 256);
  const author = trustedAuthorSources.has(row.author?.source) ? text(row.author.id, 256) : '';
  const body = displayText(row.quote?.reply_text) || displayText(legacyQuote?.text)
    || (kind === 1 ? text(message.text) : displayText(message.text)) || displayText(card?.title || card?.summary || card?.nickname || card?.label, 500);

  return {
    id: row.position,
    chat,
    at: payload.observed_at,
    kind,
    body,
    card: card?.kind || null,
    author,
    quote: quotedText ? { text: quotedText, author: quotedAuthor } : null,
    fileName: text(row.file?.name, 260)
  };
}

function matchesReceivedRow(row, query) {
  const needle = query.trim().toLowerCase();
  return !needle || [row.body, row.chat, row.chatName, row.author, row.authorName, row.fileName,
    row.quote?.text, row.quote?.author, row.quote?.authorName]
    .some(value => value?.toLowerCase().includes(needle));
}

// Display labels belong to this verified account's in-memory directory. Keep
// native IDs intact: names never become routing, authorization or reply keys.
function contactNameLookup(directory) {
  const rows = new Map();
  const label = (value, id) => typeof value === 'string' && value.length <= 512 &&
    !/[\u0000-\u001f\u007f-\u009f]/u.test(value) && value.trim() !== id ? value.trim() : '';
  for (const row of Array.isArray(directory) ? directory.slice(0, 50000) : []) {
    if (typeof row?.username !== 'string') continue;
    rows.set(row.username, {nickname:label(row.nickname, row.username), remark:label(row.remark, row.username)});
  }
  return (id, speaker = false) => {
    const row = rows.get(id);
    return row ? (speaker ? row.nickname : row.remark || row.nickname) : '';
  };
}

function withContactNames(row, lookup) {
  const chatName = lookup(row.chat), authorName = lookup(row.author, true);
  const quoteName = row.quote && lookup(row.quote.author, true);
  return {...row, ...(chatName ? {chatName} : {}), ...(authorName ? {authorName} : {}),
    ...(quoteName ? {quote:{...row.quote, authorName:quoteName}} : {})};
}

module.exports = { projectReceivedRow, matchesReceivedRow, contactNameLookup, withContactNames };
