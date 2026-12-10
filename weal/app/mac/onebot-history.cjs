'use strict';

const {person, room, validMessageId} = require('./onebot-message.cjs');

const historyLimit = 64;
const historyChatsLimit = 32;
const historyWindow = 5 * 60 * 1000;
const sentTextPost = 'weal_sent_text';
const sentMessagePost = 'weal_sent_message';
const sentMessageTypes = new Set([1,3,34,37,42,43,47,48,49,50,62,10000,10002]);

function historyRecord(row, self, from, to, allowEmpty = false) {
  if (!row) return null;
  const {conversation_id:chat, sender_id:sender, server_id:serverId, time_ms:time, text} = row;
  if ((!room(chat) && !person(chat)) || chat === self || !person(sender) ||
      (!room(chat) && sender !== chat && sender !== self) || !validMessageId(serverId) ||
      !Number.isSafeInteger(time) || time < from || time >= to ||
      typeof text !== 'string' || (!allowEmpty && !text.trim()) || text.includes('\0') || Buffer.byteLength(text) > 16384)
    return null;
  return {chat, serverId, direction:sender === self ? 'outgoing' : 'incoming',
    at:new Date(time).toISOString(), text};
}

function readSentText(event, self, receivedAt) {
  if (event.self_id !== self || event.sender_id !== self) return null;
  return historyRecord(event, self, receivedAt - 10000, receivedAt + 10001);
}

function readSentMessage(event, self, receivedAt) {
  if (event.self_id !== self || event.sender_id !== self || !sentMessageTypes.has(event.native_type)) return null;
  const row = historyRecord(event, self, receivedAt - 10000, receivedAt + 10001, event.native_type !== 1);
  return row ? {...row, kind:event.native_type} : null;
}

function readHistoryReply(reply, request) {
  if (!reply || reply.self_id !== request.self_id || reply.login_session_id !== request.login_session_id ||
      reply.from_ms !== request.from_ms || reply.to_ms !== request.to_ms || typeof reply.complete !== 'boolean' ||
      (request.anchors && reply.complete !== false) ||
      !Array.isArray(reply.rows) || reply.rows.length > request.limit) throw Error('bridgeProtocol');
  const stamp = request.desktop_instance;
  if (stamp ? reply.desktop_instance?.pid !== stamp.pid || reply.desktop_instance?.started_us !== stamp.started_us :
      Object.hasOwn(reply, 'desktop_instance')) throw Error('bridgeProtocol');

  const chats = new Set(request.conversation_ids), seen = new Set();
  const records = reply.rows.map(row => {
    if (!chats.has(row?.conversation_id)) throw Error('bridgeProtocol');
    const record = historyRecord(row, request.self_id, request.from_ms, request.to_ms);
    if (!record || request.anchors?.[record.chat] === record.serverId) throw Error('bridgeProtocol');
    const key = record.chat + ':' + record.serverId;
    if (seen.has(key)) throw Error('bridgeProtocol');
    seen.add(key);
    return record;
  });
  return {records, complete:reply.complete};
}

module.exports = {historyLimit, historyChatsLimit, historyWindow, readHistoryReply, sentTextPost, readSentText,
  sentMessagePost, readSentMessage};
