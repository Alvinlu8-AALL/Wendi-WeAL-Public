'use strict';

const opaque = value => typeof value === 'string' && value.length > 0 &&
  value.length <= 1024 && !/[\s\p{Cc}]/u.test(value);
const invalid = () => Object.assign(Error('quote_source_unavailable'),{code:'quote_source_unavailable'});

function conversation(page, chatId) {
  const view=page?.messages;
  if (page?.username!==chatId || page.source_scope!=='selected_message_source' ||
      view?.mode!=='live_bounded_result_view' || !opaque(view.view_id) ||
      !Number.isInteger(view.expires_in_seconds) || view.expires_in_seconds<=0 ||
      !Array.isArray(view.rows) || view.rows.length>60) throw invalid();
  return view;
}

// Only accept an exact record from the single-shard, authenticated conversation API.
// A callback ID alone is a search candidate. It never grants authority to send.
async function resolveQuote(api, accountId, parent, origin, signal) {
  const {chatId,senderId,serverId,text}=origin;
  if (!opaque(parent) || typeof serverId!=='string' || !/^[1-9]\d{0,18}$/.test(serverId) ||
      BigInt(serverId)>9223372036854775807n || typeof text!=='string' || !text) throw invalid();
  const opened=conversation(await api.conversation({action:'open',parent_view_id:parent,username:chatId},signal),chatId);
  const match=await api.conversation({action:'find',view_id:opened.view_id,
    query:{server_id:serverId,message_types:[1]}},signal);
  const view=conversation(match,chatId);
  if (match.query?.server_id!==serverId || !Array.isArray(match.query.message_types) ||
      match.query.message_types.length!==1 || match.query.message_types[0]!==1 ||
      view.rows.length!==1 || view.older || view.newer || view.continuation) throw invalid();
  const row=view.rows[0];
  if (row?.server_id!==serverId || !opaque(row.local_id) ||
      (row.sender_username!=null && row.sender_username!==senderId) ||
      (chatId!==senderId && row.sender_username!==senderId) ||
      !(row.text===text || (chatId!==senderId && row.text===senderId+':\n'+text))) throw invalid();
  return {accountId,username:chatId,serverId,viewId:view.view_id,localId:row.local_id,
    expiresAt:Date.now()+Math.min(120,view.expires_in_seconds)*1000};
}

module.exports={opaque,conversation,resolveQuote};
