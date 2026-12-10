'use strict';
const { randomUUID, createHash } = require('node:crypto');
const {readNativeMedia}=require('./werc-media-reader.cjs');
const { room } = require('./werc-groups.cjs');

// Account-scoped client for WeRC's loopback Bot HTTP API.
function createWercClient({ origin = 'http://127.0.0.1:5031', accountId, token, fetchImpl = fetch, fetchSticker = fetch }) {
  const url = new URL(origin);
  if (url.protocol !== 'http:' || !['127.0.0.1', '[::1]'].includes(url.hostname) ||
      url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('werc_invalid_local_address');
  }
  if (typeof accountId !== 'string' || !accountId.trim() || typeof token !== 'string' ||
      !token || /[^\x21-\x7e]/.test(token)) throw new Error('werc_invalid_credentials');

  async function request(path, { query, body, form, key, signal, timeoutMs=15000 } = {}) {
    const target = new URL(path, url.origin);
    if (query) target.search = new URLSearchParams(query).toString();
    const headers = { Authorization: 'Bearer ' + token, Accept: 'application/json' };
    if (body) headers['Content-Type'] = 'application/json';
    if (key) headers['Idempotency-Key'] = key;
    const timeout = AbortSignal.timeout(timeoutMs);
    const response = await fetchImpl(target, {
      method: body || form ? 'POST' : 'GET', headers, redirect: 'error',
      body: form || (body ? JSON.stringify(body) : undefined),
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    if (!response.ok) {
      const error = Object.assign(new Error('werc_http_' + response.status), {status:response.status});
      if (response.status === 412 && path.endsWith('/from-message')) {
        const detail = await response.json().catch(() => null);
        if (detail?.error === 'reply_origin_changed') error.code = 'reply_origin_changed';
      }
      throw error;
    }
    return response.json();
  }

  async function readNativeEvent(after, signal, match) {
    if (!Number.isSafeInteger(after) || after < 0) throw new Error('werc_invalid_cursor');
    const target = new URL('/api/v1/messages/native/stream',url.origin);
    target.search = new URLSearchParams({account_id:accountId,after});
    const res = await fetchImpl(target,{headers:{Authorization:'Bearer '+token,Accept:'text/event-stream'},redirect:'error',signal});
    const invalid=()=>Object.assign(Error('werc_status_unavailable'),{code:'werc_status_unavailable'});
    if (!res.ok || !res.body) throw Object.assign(invalid(),{status:res.status});
    const reader=res.body.getReader(), decoder=new TextDecoder();
    let buffer='';
    try {
      for (;;) {
        const {value,done}=await reader.read();
        if (done) throw invalid();
        buffer+=decoder.decode(value,{stream:true});
        let boundary;
        while ((boundary=/\r?\n\r?\n/.exec(buffer))) {
          if(boundary.index>1048576)throw invalid();
          const lines=buffer.slice(0,boundary.index).split(/\r?\n/);
          buffer=buffer.slice(boundary.index+boundary[0].length);
          const entry=lines.find(line=>line.startsWith('event:'));
          if(!entry)continue;
          const event=entry.slice(6).trim();
          if(event==='stream.closed')throw invalid();
          const result=match(event,lines);
          if(result!==undefined)return result;
        }
        if(buffer.length>1048576)throw invalid();
      }
    } finally {await reader.cancel().catch(()=>{});reader.releaseLock();}
  }
  function checkSend(username, text, key) {
    if (typeof username !== 'string' || !username.trim() || typeof text !== 'string' ||
        !text.trim() || typeof key !== 'string' || !/^[!-~]{16,128}$/.test(key)) {
      throw new Error('werc_invalid_send');
    }
  }

  let macPositionIds;
  async function readOpenApi(signal) {
    const spec = await request('/api/v1/openapi.json', {signal});
    macPositionIds = spec.info?.title === 'WeAL local API';
    return spec;
  }

  return {
    origin: url.origin,
    getAsrStatus(signal) { return request('/api/v1/audio/asr-status', {signal}); },
    async transcribeVoice(position,signal) {
      if(!Number.isSafeInteger(position)||position<1)throw Error('werc_invalid_voice');
      const request_id=randomUUID();
      try{return await request('/api/v1/audio/transcribe',{signal,timeoutMs:90000,body:{
        account_id:accountId,source:{kind:'received',position},model:'tiny',language:'auto',request_id,
      }});}catch(e){
        // Cancellation uses a separate bounded request, including when the listener was stopped.
        await request('/api/v1/browse/cancel',{timeoutMs:3000,body:{account_id:accountId,request_id}}).catch(()=>{});
        throw e;
      }
    },
    readNativeMedia(position,kind,signal,check,original,diagnose){return readNativeMedia({origin:url.origin,accountId,token,fetchImpl,fetchSticker},position,kind,signal,check,original,diagnose);},
    getReceiverStatus(after,signal) {
      const timeout=AbortSignal.timeout(4000);
      return readNativeEvent(after,signal?AbortSignal.any([signal,timeout]):timeout,(event,lines)=>{
        if(event!=='receive.status')return;
        const data=lines.filter(line=>line.startsWith('data:')).map(line=>line.slice(5).trimStart()).join('\n');
        const health=JSON.parse(data).health;
        if(typeof health?.connected!=='boolean')throw Error('werc_status_unavailable');
        return {connected:health.connected};
      });
    },
    async waitForIncoming(after,signal) {
      const timeout=AbortSignal.timeout(25000);
      try {
        return await readNativeEvent(after,AbortSignal.any([signal,timeout]),(event,lines)=>{
          if(event!=='message.received')return;
          const id=lines.find(line=>/^id:\s*[0-9]+\s*$/.test(line));
          const position=id?Number(id.slice(3)):NaN;
          if(Number.isSafeInteger(position)&&position>after)return 'incoming';
        });
      } catch(e) {
        if(!signal.aborted&&timeout.aborted)return 'check';
        throw e;
      }
    },
    getConnection(signal) {
      return request('/api/v1/connections', { query: { account_id: accountId }, signal });
    },
    async quoteSupport(signal) {
      const [spec, capabilities] = await Promise.all([
        readOpenApi(signal),
        request('/api/v1/capabilities', {query:{account_id:accountId}, signal}),
      ]);
      const post = spec.paths?.['/api/v1/messages/send/quote']?.post;
      const message = post?.requestBody?.content?.['application/json']?.schema?.properties?.message;
      const capability = Array.isArray(capabilities.data) && capabilities.data.find(c => c?.id === 'messages.send_quote');
      const position = message?.properties?.position?.type === 'integer' &&
        capability?.availability === 'ready' && capability.requires_foreground === false;
      // WeRC 1.2.14 introduced card sources; the generic quote capability alone also occurs in old services.
      // On a new API generation, require the published compatibility contract to be reviewed first.
      const release = typeof spec.info?.version==='string' && /^1\.2\.(\d{1,5})$/.exec(spec.info.version);
      const privateCard = position && message.properties.server_id?.type === 'string' &&
        spec.info?.title === 'WeRC Native API' && !!release && Number(release[1]) >= 14;
      return {position,privateCard};
    },
    async supportsPositionQuotes(signal) {
      return (await this.quoteSupport(signal)).position;
    },
    getLatestPage(signal) {
      return request('/api/v1/messages/native', { query: { account_id: accountId, after: -1, limit: 1 }, signal });
    },
    async getContactDirectory(signal) {
      const res=await request('/api/v1/contacts/directory',{query:{account_id:accountId},signal,timeoutMs:90000});
      if(res.account_id!==accountId||res.data_mode!=='local_categorized_directory'||!Array.isArray(res.data))throw Error('werc_directory_mismatch');
      return res.data;
    },
    async getCachedGroupNames(ids, signal) {
      const res=await request('/api/v1/contacts/group-names',{query:{account_id:accountId},signal});
      if(res.account_id!==accountId||!res.data||typeof res.data!=='object'||Array.isArray(res.data))throw Error('werc_group_cache_mismatch');
      const names=new Map();
      for(const id of ids){
        if(!room(id)||!Object.hasOwn(res.data,id)||typeof res.data[id]!=='string')continue;
        const name=res.data[id].trim();
        if(name&&name.length<=100&&!room(name)&&!/^wxid_/i.test(name)&&!/[\u0000-\u001f\u007f]/u.test(name))names.set(id,name);
      }
      return names;
    },
    async getGroupName(chatId, signal) {
      if (!room(chatId)) throw new Error('werc_invalid_room');
      const page = await request('/api/v1/browse/conversations', {signal, body:{
        account_id:accountId, request:{request_id:randomUUID(), mode:'imported_snapshot',
          direction:'latest', query:{conversation_id:chatId, limit:1}},
      }});
      if (page.context?.account_id !== accountId || page.context.mode !== 'imported_snapshot') return '';
      const row = Array.isArray(page.data) && page.data.find(r => r?.id === chatId && r.identity_status === 'local_identifier');
      const name = typeof row?.display_name === 'string' ? row.display_name.trim() : '';
      return name && name.length <= 100 && !room(name) && !/^wxid_/i.test(name) && !/[\u0000-\u001f\u007f]/.test(name) ? name : '';
    },
    async getLiveStartCursor(signal) {
      const page = await request('/api/v1/messages/native', {
        query: { account_id: accountId, after: -1, limit: 1 }, signal,
      });
      if (!Number.isSafeInteger(page?.next_cursor) || page.next_cursor < 0) {
        throw new Error('werc_invalid_cursor');
      }
      return page.next_cursor;
    },
    getSendStatus(outboxId, signal) {
      if (typeof outboxId !== 'string' ||
          !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(outboxId)) throw new Error('werc_invalid_outbox_id');
      return request('/api/v1/outbox/' + outboxId, { query: { account_id: accountId }, signal });
    },
    readMessages(after, signal, liveOnly=false, splitOnGap=false) {
      if (!Number.isSafeInteger(after) || after < -1) throw new Error('werc_invalid_cursor');
      return request('/api/v1/messages/native', { query: { account_id: accountId, after, ...(liveOnly?{live_only:'1'}:{}), ...(splitOnGap?{split_on_gap:'1'}:{}) }, signal });
    },
    getNativeIdentity(signal) { return request('/api/v1/connections/native-identity', {query:{account_id:accountId},signal}); },
    async requireReplyAccess(signal) {
      const fail=code=>Object.assign(Error(code),{code});
      const capabilities=await request('/api/v1/capabilities',{query:{account_id:accountId},signal});
      if(!Array.isArray(capabilities?.data))throw fail('reply_access_unverified');
      const text=capabilities.data.find(row=>row?.id==='messages.send_text');
      const available=text?.availability==='ready'&&text.requires_foreground===false;
      if(Array.isArray(capabilities.ready)&&Array.isArray(capabilities.unavailable)){
        // The portable backend filters these flags using the current grant and bound account.
        if(!capabilities.ready.includes('wechat.receive'))throw fail('reply_access_unverified');
        if(!available||!capabilities.ready.includes('wechat.send'))throw fail('reply_access_unavailable');
      }else{
        // Windows advertises server-wide capabilities. tools/list filters by the caller's scopes.
        // Only enumerate tools. Calling a tool would create a real operation.
        let list;
        try{list=await request('/mcp',{body:{jsonrpc:'2.0',id:1,method:'tools/list',params:{}},signal});}
        catch(e){if([404,405,501].includes(e.status))throw fail('reply_access_unverified');throw e;}
        if(list?.jsonrpc!=='2.0'||list.id!==1||!Array.isArray(list.result?.tools))throw fail('reply_access_unverified');
        const names=new Set(list.result.tools.map(tool=>tool?.name));
        if(!names.has('send_text'))throw fail('reply_read_only');
        if(!names.has('get_send_status'))throw fail('reply_status_unavailable');
        if(!available)throw fail('reply_channel_unavailable');
      }
    },
    async pictureSupport(signal) {
      const res=await request('/api/v1/capabilities',{query:{account_id:accountId},signal});
      const ready=id=>Array.isArray(res.data)&&res.data.some(c=>c.id===id&&c.availability==='ready'&&c.requires_foreground===false);
      return {image:ready('messages.send_image'),gif:ready('messages.send_emoticon')};
    },
    async supportsImages(signal,kind='png') {
      const support=await this.pictureSupport(signal);
      return kind==='gif'?support.gif:support.image;
    },
    async uploadImage(bytes,kind,signal) {
      if(!Buffer.isBuffer(bytes)||!bytes.length||bytes.length>8*1024*1024||!['jpeg','png','gif'].includes(kind)||(kind==='gif'&&bytes.length>1048576))throw Error('invalid_image');
      const form=new FormData();form.append('file',new Blob([bytes],{type:'image/'+kind}),'image.'+kind);
      const res=await request(kind==='gif'?'/api/v1/media/emoticons':'/api/v1/media/images',{query:{account_id:accountId},form,signal});
      if(res.sent!==false||res.data?.account_id!==accountId||!validReceiptId(res.data.id)||
         (kind==='gif'?res.data.sha256:res.data.source_sha256)!==createHash('sha256').update(bytes).digest('hex'))throw Error('unverified_image_asset');
      const expiry=res.data.expires_at;
      const expiresAt=typeof expiry==='number'?expiry*1000:Date.parse(expiry);
      if(!Number.isFinite(expiresAt)||expiresAt<=Date.now())throw Error('unverified_image_asset');
      return {id:res.data.id,expiresAt};
    },
    sendImage(username,assetId,key,signal,kind='png') {
      if(!validReceiptId(assetId))throw Error('invalid_image_asset');
      checkSend(username,'image',key);
      return request(kind==='gif'?'/api/v1/messages/send-emoticon':'/api/v1/messages/send-image',{key,signal,timeoutMs:45000,body:{account_id:accountId,username,asset_id:assetId}});
    },
    reconcile(id,signal) {
      if(!validReceiptId(id))throw Error('invalid_receipt');
      return request('/api/v1/outbox/'+id+'/reconcile',{body:{account_id:accountId},signal});
    },
    sendText(username, text, key, signal, replyOrigin) {
      checkSend(username, text, key);
      return request(replyOrigin !== undefined ? '/api/v1/messages/send-text/from-message' : '/api/v1/messages/send-text', {
        key, signal, timeoutMs:45000, body: { account_id: accountId, username, text, wait_seconds: 8, reply_origin:replyOrigin },
      });
    },
    conversation(command, signal) {
      return request('/api/v1/messages/live/conversation',{body:{
        account_id:accountId,request_id:randomUUID(),command,
      },signal});
    },
    sendQuote(username, text, key, original, signal, replyOrigin) {
      checkSend(username, text, key);
      if (original && Object.hasOwn(original, 'position')) {
        const signedId = validServerId(original.serverId);
        const unsignedId = validMacServerId(original.serverId);
        const usesMacIds = replyOrigin !== undefined || macPositionIds === true;
        if (original.accountId !== accountId || original.username !== username ||
            !Number.isSafeInteger(original.position) || original.position <= 0 ||
            (usesMacIds ? !unsignedId : !signedId && (!unsignedId || macPositionIds === false)) ||
            ['viewId','localId','source','selection'].some(k => Object.hasOwn(original,k))) {
          throw new Error('werc_invalid_quote_source');
        }
        const submit = () => request(replyOrigin !== undefined ? '/api/v1/messages/send/quote/from-message' : '/api/v1/messages/send/quote', {signal, timeoutMs:45000, body:{
          account_id:accountId, reply_origin:replyOrigin, message:{username, position:original.position, server_id:original.serverId,
            text, idempotency_key:key},
        }});
        if (!usesMacIds && !signedId) {
          return readOpenApi(signal).then(() => {
            if (!macPositionIds) throw new Error('werc_invalid_quote_source');
            return submit();
          });
        }
        return submit();
      }
      if (replyOrigin !== undefined || original?.accountId !== accountId || original.username !== username ||
          ![original.serverId, original.viewId, original.localId].every(v => typeof v === 'string' && v.length) ||
          (original.source != null && typeof original.source !== 'string')) {
        throw new Error('werc_invalid_quote_source');
      }
      return request('/api/v1/messages/send/quote', { signal, timeoutMs:45000, body: {
        account_id: accountId,
        message: { username, text, idempotency_key: key, server_id: original.serverId,
          selection: { view_id: original.viewId, local_id: original.localId, source: original.source ?? null } },
      } });
    },
  };
}

function validReceiptId(v){return typeof v==='string'&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(v);}
const replyAccessErrors={
  reply_read_only:'当前授权可以读取微信，但没有回复权限。请在 WeAL 为当前账号选择「读取来信并发送回复」并重新复制连接配置。',
  reply_status_unavailable:'当前授权缺少发送状态的读取权限。请在 WeAL 为该账号重新签发完整的收发授权。',
  reply_channel_unavailable:'当前微信的后台文字发送通道尚未就绪。请在 WeAL 查看微信连接状态。',
  reply_access_unavailable:'此授权可以读取账号，WeAL 尚未确认可在后台回复。请检查微信发送通道，并为该账号签发「读取来信并发送回复」授权。',
  reply_access_unverified:'无法核实当前账号的微信收发权限。请检查 WeAL 版本和已签发的收发授权。'
};

function validServerId(id) {
  if (typeof id !== 'string' || !/^-?[1-9]\d{0,18}$/.test(id)) return false;
  const number = BigInt(id);
  return number >= -9223372036854775808n && number <= 9223372036854775807n;
}

function validMacServerId(id) {
  return typeof id === 'string' && /^[1-9]\d{0,19}$/.test(id) && BigInt(id) <= 18446744073709551615n;
}

module.exports = {createWercClient, validReceiptId, validServerId, validMacServerId, replyAccessErrors};
