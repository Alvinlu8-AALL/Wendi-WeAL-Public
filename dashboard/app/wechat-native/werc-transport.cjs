'use strict';
const {waitReceipt}=require('./wait-receipt.cjs');
const { EventEmitter } = require('node:events');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { createWercClient,validReceiptId,validServerId } = require('./werc-client.cjs');
const { MediaLibrary } = require('../agent/media-library.cjs');
const { observedGroup, groupTrigger, room } = require('./werc-groups.cjs');
const {GroupScene}=require('./group-scene.cjs');
const {decodeAppCard,quoteIdentity}=require('./group-card.cjs');
const {IncomingMedia,source:mediaSource}=require('./werc-incoming-media.cjs');
const quotes = require('./werc-quotes.cjs');
const { NativeTransport } = require('./transport.cjs');
const {createConfigReader}=require('./werc-config.cjs');
const run = promisify(execFile);
const failure = code => Object.assign(Error(code), { code });
function sendFailure(e,signal){
  // A lost HTTP response is not evidence that submission failed. Keep the
  // consumed permit and journal, but do not tear down a healthy receiver.
  if(!signal.aborted && (['TimeoutError','AbortError'].includes(e?.name) ||
     ['ECONNRESET','ECONNREFUSED','ETIMEDOUT','EPIPE','UND_ERR_SOCKET','UND_ERR_CONNECT_TIMEOUT','UND_ERR_HEADERS_TIMEOUT','UND_ERR_BODY_TIMEOUT'].includes(e?.cause?.code||e?.code) ||
     [408,429,500,502,503,504].includes(e?.status)))return failure('werc_send_unconfirmed');
  return e;
}
function readFailure(e){
  if(e?.status===401||e?.status===403)return 'werc_credentials_unavailable';
  if(e?.code==='werc_status_unavailable'||e?.name==='TimeoutError'||e?.name==='AbortError'||e?.cause?.code||
     [408,429,500,502,503,504].includes(e?.status))return 'werc_status_unavailable';
  return e?.code||'native_operation_failed';
}
const person = id => typeof id === 'string' && /^[A-Za-z0-9_.-]{1,127}$/.test(id) &&
  !['filehelper','weixin','fmessage','newsapp','medianote','notification_messages'].includes(id) && !id.startsWith('gh_');

// A replay keeps its original draw, including after reconnecting.
function selectedGroupMessage(account, group, serverId, percent) {
  if (!Number.isInteger(percent) || percent < 1 || percent > 100) return false;
  if (percent === 100) return true;
  const digest = createHash('sha256').update(JSON.stringify([account, group, serverId])).digest();
  return digest.readUInt32BE(0) / 0x100000000 < percent / 100;
}

function structuredQuote(row, type, chatId, account, rawCard) {
  const quote=row.quote;
  if (type!==49 || (row.app_subtype!=null && row.app_subtype!==57) ||
      typeof quote?.reply_text!=='string' || !quote.reply_text.trim() ||
      !quote.target || typeof quote.target!=='object' || Array.isArray(quote.target)) return null;
  // A private incoming reply can quote this bot's outgoing message. In that
  // XML, fromusr is the bot, not the peer. Core 1.2.16 leaves conversation and
  // author null for this form even though it supplies the embedded text.
  // Recognise only that exact form, within the already validated private route.
  // Never recover text from another chat, nor use an embedded ID for sending.
  const ref=quote.target.conversation==null&&!room(chatId)?quoteIdentity(rawCard):null;
  const ownOutgoing=!!ref&&ref.from===account&&(!ref.chat||ref.chat===account)&&
    validServerId(ref.serverId)&&ref.serverId===quote.target.server_id&&
    row.payload?.route?.sender===chatId&&row.payload?.route?.receiver===account;
  const target=quote.target.conversation===chatId?quote.target:ownOutgoing?{...quote.target,author_id:account}:null;
  const original=[target?.text,target?.preview].find(value=>typeof value==='string' && value.trim() && !value.includes('\0'));
  return {text:quote.reply_text,quoted_text:original,authorId:person(target?.author_id)?target.author_id:undefined,
    quoted_type:Number.isSafeInteger(target?.message_type)&&target.message_type>0?target.message_type:undefined};
}

function incomingRow(row, accountId, options, now, groupChanceFor, mediaRoute, observeGroup, observeUnanswered) {
  const p = row?.payload, route = p?.route, msg = p?.message;
  if (!p || !msg || p.schema_version !== 3 || p.account_id !== accountId ||
      p.sender_id !== options.account || route?.receiver !== options.account ||
      route.sender === options.account || route.conversation !== p.target_id ||
      !Number.isSafeInteger(row.position) || row.position < 1 || !validServerId(msg.native_message_id)) return null;
  const receivedAtMs = Date.parse(p.observed_at);
  if (!Number.isFinite(receivedAtMs) || Math.abs(now - receivedAtMs) > 10000) return null;
  const chatId = route.conversation;
  const isGroup = typeof chatId === 'string' && /^[A-Za-z0-9_.-]{1,118}@chatroom$/.test(chatId);
  const envelopePattern=/^([A-Za-z0-9_.-]{1,127}):\r?\n/;
  const nativeType=msg.message_type??row.message_type??1;
  const rawCard=nativeType===49&&typeof msg.metadata==='string'?msg.metadata:'';
  const envelope=envelopePattern.exec(rawCard||msg.text||'');
  const decoded=rawCard?decodeAppCard(envelope?rawCard.slice(envelope[0].length):rawCard):null;
  const legacyQuote=row.card?.kind==='quote'?row.card:decoded?.kind==='quote'?decoded:null;
  const quote=structuredQuote(row,nativeType,chatId,options.account,envelope?rawCard.slice(envelope[0].length):rawCard) || legacyQuote;
  const type=quote?1:nativeType;
  const media=type!==1;
  if(media&&(!mediaRoute||![3,34,47,43,49].includes(type)))return null;
  let senderId = route.sender, text = quote ? quote.text : media ? (msg.metadata || (type===47?'':msg.text) || '') : msg.text;
  if (typeof text !== 'string' || text.includes('\0')) return null;
  let trigger,groupScene;
  if (isGroup) {
    if (options.scope !== 'all' || !options.groups) return null;
    const reportedAuthor=row.author?.source==='wechat_message_database'?row.author.id:null;
    if (reportedAuthor!=null && !person(reportedAuthor)) return null;
    if (senderId === chatId) {
      const authorEnvelope=envelopePattern.exec(quote?(rawCard||msg.text||''):text);
      if (!reportedAuthor && !authorEnvelope) return null;
      senderId = reportedAuthor || authorEnvelope[1];
      if (authorEnvelope && authorEnvelope[1]!==senderId) return null;
      if (!quote && authorEnvelope) text = text.slice(authorEnvelope[0].length);
    }
    if (reportedAuthor && reportedAuthor!==senderId) return null;
    if (!person(senderId) || senderId === options.account) return null;
    if(envelope&&envelope[1]!==senderId)return null;
    if (type===47) {
      const envelope=/^([A-Za-z0-9_.-]{1,127}):\r?\n/.exec(text);
      if(envelope){if(envelope[1]!==senderId)return null;text=text.slice(envelope[0].length);}
    }
    if(!media)trigger = groupTrigger(text, msg.metadata, options.account, options.name, row.mentions);
    const quoted=quote?quoteFor(quote,options.account,senderId):undefined;
    if (!media&&text.trim()&&text.length<=2000){
      const percent=groupChanceFor?.(chatId);
      // Quotes contribute their outer speech even when they do not trigger a reply.
      // Keep existing sampling limited to ordinary text, never quoted directives.
      const sampled=!trigger&&!quote&&selectedGroupMessage(accountId,chatId,msg.native_message_id,percent);
      if(observeGroup)groupScene=observeGroup({chatId,senderId,text,quote:quoted,at:receivedAtMs,key:'u:'+msg.native_message_id},!!trigger||sampled);
      if(!trigger&&!sampled&&!quote)observeUnanswered?.(chatId,senderId,text,msg.native_message_id);
      if(sampled)trigger='probability';
    }
    if(media&&observeGroup){
      const visible=decoded?.kind==='link'?'[分享链接卡片，未读网页正文] '+JSON.stringify({标题:decoded.text,简介:decoded.description}):decoded?.kind==='file'?'[发送了文件，正文尚未读取] '+decoded.text:({3:'[发送了图片，画面尚未读取]',47:'[发送了表情，画面尚未读取]',43:'[发送了视频，内容尚未读取]'})[type];
      if(visible)groupScene=observeGroup({chatId,senderId,text:visible,at:receivedAtMs,key:'u:'+msg.native_message_id},true);
    }
    if(!media&&!trigger)return null;
  } else if (!options.private || !person(senderId) || chatId !== senderId ||
      (options.scope !== 'all' && senderId !== options.peer)) return null;
  if (!media&&(!text.trim() || text.length > 2000)) return null;
  const event = { messageId: String(row.position), kind: isGroup ? 'group' : 'private', chatId, senderId, text, receivedAtMs };
  if (trigger) event.groupTrigger = trigger;
  if(trigger&&Array.isArray(groupScene))event.groupScene=groupScene;
  if (quote) event.quote = quoteFor(quote,options.account,senderId);
  if(media){const result=mediaRoute(event,type,text,row.position);if(result&&isGroup&&Array.isArray(groupScene))result.groupScene=groupScene;return result;}
  return !quote&&mediaRoute?mediaRoute(event,type,text,row.position)||event:event;
}
function quoteFor(quote,account,sender){
 const author=quote.authorId||(/^wxid_/i.test(quote.author||'')?quote.author:'');
 return {text:String(quote.quoted_text||'').slice(0,1600),name:/^(?:wxid_|gh_)|@chatroom$/i.test(quote.author||'')?'':String(quote.author||'').slice(0,80),
  ...author?{authorRole:author===account?'assistant':author===sender?'sender':'other'}:{},kind:String(quote.quoted_type||'').slice(0,4),
  ...quote.nested_quote?{nested:quote.nested_quote}:{}};
}

async function decryptConfig(file) {
  const command = "Add-Type -AssemblyName System.Security; $ErrorActionPreference='Stop';" +
    "[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false);" +
    "[Console]::Write([Text.Encoding]::UTF8.GetString([Security.Cryptography.ProtectedData]::Unprotect(" +
    "[IO.File]::ReadAllBytes($env:WENDI_WERC_CONFIG),$null,'CurrentUser')))";
  try {
    const ps = path.join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe');
    const {stdout} = await run(ps, ['-NoProfile','-NonInteractive','-Command',command], {
      // A cold PowerShell startup under Windows emulation measured about 11s.
      // Keep a bounded startup allowance; subsequent reads use the sealed-file cache.
      windowsHide:true, timeout:20000, maxBuffer:32768, env:{...process.env,WENDI_WERC_CONFIG:file},
    });
    return JSON.parse(stdout);
  } catch(e) { throw failure(e?.code==='ETIMEDOUT'||e?.killed?'werc_status_unavailable':'werc_credentials_unavailable'); }
}

const readConfig=createConfigReader(decryptConfig);

class WercTransport extends EventEmitter {
  constructor(file,libraryRoot=path.join(path.dirname(path.dirname(file)),'素材库'),mediaRoot=path.join(path.dirname(path.dirname(file)),'微信原生连接')) {
    super();
    this.file = file;
    this.media=new IncomingMedia(mediaRoot);
    this.scene=new GroupScene();
    this.libraryRoot=libraryRoot;
    this.imageAssets=new Map();
    this.backend = 'werc';
    this.abort = new AbortController();
    this.permits = new Map();
    this.seen = new Set();
    this.discovered = new Set();
  }
  names() {
    if(!this.contactNames)this.contactNames=new (require('./contact-names.cjs').ContactNames)(this.api,this.abort.signal,{onUpdate:()=>{
      this.publishedNames??=new Map();for(const [chatId,kind] of this.observedNames||[]){const name=this.contactNames.get(chatId);if(name&&this.publishedNames.get(chatId)!==name){this.publishedNames.set(chatId,name);this.emit('chat-seen',{chatId,kind,name});}}
    }});
    return this.contactNames;
  }
  observeName(chatId,kind) {
    this.observedNames??=new Map();this.observedNames.set(chatId,kind);
    if(this.observedNames.size>500)this.observedNames.delete(this.observedNames.keys().next().value);
    const names=this.names(),name=names.get(chatId);
    this.publishedNames??=new Map();if(name)this.publishedNames.set(chatId,name);
    this.emit('chat-seen',{chatId,kind,...name?{name}:{}});
    void names.refresh();
  }
  async senderName(messageId) {
    const permit=this.permits.get(messageId),item=permit?.mediaItem;
    if(!item||this.abort.signal.aborted||Date.now()-permit.at>300000)return {};
    const names=this.names();
    let timer;try{await Promise.race([names.refresh(),new Promise(resolve=>{timer=setTimeout(resolve,3500);})]);}finally{clearTimeout(timer);}
    if(this.abort.signal.aborted||this.permits.get(messageId)!==permit)return {};
    const senderName=names.get(item.senderId,{speaker:true});
    const conversationName=item.kind==='group'?names.get(item.chatId,{speaker:true}):'';
    return {...senderName?{senderName}:{},...conversationName?{conversationName}:{}};
  }
  async chatNames(ids) {
    this.observedNames??=new Map();for(const id of ids.slice(0,500))if(room(id)||person(id))this.observedNames.set(id,room(id)?'group':'private');
    const names=this.names();await names.refresh(true);
    const groupResult=await this.groupNames(ids);
    const rows=new Map(groupResult.names.map(row=>[row.chatId,row]));
    for(const chatId of ids){if(!room(chatId)&&!person(chatId))continue;const name=names.get(chatId);if(name)rows.set(chatId,{chatId,kind:room(chatId)?'group':'private',name});}
    return {...groupResult,names:[...rows.values()],nameDiagnostics:{...groupResult.nameDiagnostics,resolved:rows.size,directoryError:names.lastError}};
  }
  discover(row) {
    const chatId = observedGroup(row, this.accountId, this.options);
    if (!chatId || this.discovered.has(chatId)) return;
    this.discovered.add(chatId);
    if (this.discovered.size > 60) this.discovered.delete(this.discovered.values().next().value);
    this.observeName(chatId,'group');
  }
  async groupNames(ids) {
    if (!this.options?.groups || this.options.scope !== 'all') return {names:[]};
    const end = this.cursor, signal = AbortSignal.any([this.abort.signal,AbortSignal.timeout(6500)]);
    // Recover directory entries after a restart. Historical rows grant no reply permit.
    let discoveryUnavailable = false;
    try {
      const page = await this.api.readMessages(Math.max(0,end-100),signal);
      for (const row of page.data) if (row.position <= end) this.discover(row);
    } catch { discoveryUnavailable = true; }
    const rooms = [...new Set([...this.discovered].reverse().concat(ids.filter(room)))].slice(0,90);
    const names = [];
    let unavailable = false, cacheDenied = false;
    // The account-scoped directory already contains group names. Do not start
    // another full database read for groups resolved by the preceding refresh.
    let cached = new Map(rooms.map(id=>[id,this.names().get(id)]).filter(([,name])=>name));
    const missing=rooms.filter(id=>!cached.has(id));
    if(missing.length && this.api.getCachedGroupNames){
      try {for(const [id,name] of await this.api.getCachedGroupNames(missing,signal))cached.set(id,name);}
      catch(e){cacheDenied=e.status===403;}
    }
    for(const [chatId,name] of cached)names.push({chatId,kind:'group',name,fromCache:true});
    for (const chatId of rooms) {
      if(cached.has(chatId))continue;
      try {
        const name = await this.api.getGroupName(chatId,signal);
        if (name) names.push({chatId,kind:'group',name});
      } catch { unavailable = true; break; }
    }
    return {names,nameDiagnostics:{provider:'werc',groups:rooms.length,resolved:names.length,
      directoryUnavailable:unavailable,discoveryUnavailable,cacheDenied}};
  }
  async profile() {
    if (!this.api) {
      const config = await readConfig(this.file);
      this.providerName=require('./backend-provider.cjs').backendProvider(this.file,config);
      this.accountId = config.accountId;
      this.api = createWercClient(config);
    }
    const signal = this.abort.signal;
    const binding = await this.api.getConnection(signal);
    if (binding.current_connection?.account_id !== this.accountId || binding.current_connection.selection_required ||
        binding.data?.account_id !== this.accountId) throw failure('account_mismatch');
    const page = await this.api.getLatestPage(signal);
    const identity=binding.data.weal_binding;
    // A freshly bound WeAL account may have no messages. Its identity comes from the bound session.
    if(identity?.version===1){
      if(!person(identity.self)||!Array.isArray(page.data)||!Number.isSafeInteger(page.next_cursor)||page.next_cursor<0||
         (page.data.length===0&&page.next_cursor!==0)||page.data.some(row=>row?.payload?.schema_version!==3||
          row.payload.account_id!==this.accountId||row.payload.sender_id!==identity.self))throw failure('account_mismatch');
      return {account:identity.self,cursor:page.next_cursor,version:binding.data.installation?.version,provider:'WeAL'};
    }
    const last = page.data?.at(-1)?.payload;
    if (last?.schema_version !== 3 || last.account_id !== this.accountId || !person(last.sender_id) ||
        !Number.isSafeInteger(page.next_cursor) || page.next_cursor < 0) throw failure('account_not_unique');
    return { account:last.sender_id, cursor:page.next_cursor, version:binding.data.installation?.version,provider:this.providerName||'WeRC' };
  }
  async poll() {
    const signal = this.abort.signal;
    try {
      let idle=false,notifications=typeof this.api.waitForIncoming==='function';
      while (!signal.aborted) {
        if(idle&&notifications){
          try{await this.api.waitForIncoming(this.cursor,signal);}
          catch(e){
            if(signal.aborted||e.status===401||e.status===403)throw e;
            // Keep the same cursor. Unsupported notification streams fall back to the original reader.
            notifications=false;
          }
        }else if(!notifications)await delay(700,undefined,{signal});
        if(signal.aborted)break;
        const page = await this.api.readMessages(this.cursor, signal);
        if (!Array.isArray(page.data) || !Number.isSafeInteger(page.next_cursor) || page.next_cursor < this.cursor) throw failure('native_operation_failed');
        const gaps=page.cursor?.gaps,dropped=page.cursor?.dropped;
        if(Number.isSafeInteger(gaps)&&gaps>=0&&Number.isSafeInteger(dropped)&&dropped>=0&&
           (gaps!==this.gaps||dropped!==this.dropped)){
          if(this.gaps!==undefined)this.scene.clear();
          this.gaps=gaps;this.dropped=dropped;this.emit('receive-gaps',{gaps,dropped});
        }
        for (const row of page.data) {
          if (row.position <= this.cursor || signal.aborted) continue;
          this.discover(row);
          this.scene.selfName=this.nameForChat?.(row.payload?.route?.conversation)||this.options.name||'温迪';
          const item = incomingRow(row, this.accountId,{...this.options,name:this.nameForChat?.(row.payload?.route?.conversation)||this.options.name}, Date.now(), this.groupChanceFor,
            (event,type,raw,position)=>this.media.project(event,type,raw,position,this.mediaTicket?.(event)),
            (record,sampled)=>this.scene.observe(record,this.groupSceneGrant?.(record.chatId),sampled),this.observeUnanswered);
          if (!item) continue;
          const sourceKey=JSON.stringify([item.chatId,row.payload.message.native_message_id]);
          if (this.seen.has(sourceKey)) continue;
          this.seen.add(sourceKey);
          if (this.seen.size>4096) this.seen.delete(this.seen.values().next().value);
          if (item.kind === 'private') this.observeName(item.chatId,'private');
          for (const [id,permit] of this.permits) if (Date.now()-permit.at > 300000) this.permits.delete(id);
          if (this.permits.size >= 96) continue;
          const nativeType=row.payload.message.message_type??row.message_type??1;
          const serverId=row.payload.message.native_message_id;
          // A card's ID is the ID on the received row, never the ID of the text inside it.
          const quoteCard=this.privateQuoteCards && item.kind==='private' && !!item.quote && nativeType===49 &&
            (row.app_subtype===57 || row.app_subtype==null && row.card?.kind==='quote');
          const origin=quoteCard || !item.quote && !row.card && nativeType===1 ?
            {chatId:item.chatId,senderId:item.senderId,serverId,position:row.position,text:item.text,quoteCard:!!quoteCard} : null;
          this.permits.set(item.messageId,{chatId:item.chatId,sourceKey,origin:!item.mediaType?origin:null,mediaItem:item,at:Date.now(),next:0});
          this.emit('incoming',item);
        }
        idle = page.next_cursor === this.cursor;
        this.cursor = page.next_cursor;
      }
    } catch(e) { if (!signal.aborted) this.emit('failure',readFailure(e)); }
  }
  async bindQuoteView(chatId,parent) {
    if ((!room(chatId)&&!person(chatId)) || !quotes.opaque(parent)) throw failure('quote_source_unavailable');
    // Never take a view identifier from a chat message or save it in the event log.
    this.quoteBinding=null;
    const pending={};
    this.bindingAttempt=pending;
    const view=quotes.conversation(await this.api.conversation({action:'open',parent_view_id:parent,username:chatId},
      this.abort.signal),chatId);
    if(this.abort.signal.aborted || pending!==this.bindingAttempt)throw failure('paused');
    this.quoteBinding={chatId,parent,expiresAt:Date.now()+Math.min(120,view.expires_in_seconds)*1000};
    return this.quoteBinding.expiresAt;
  }
  wantsNativeQuote(item) {
    if(!this.positionQuotes || item.mediaType ||
        item.quote && (!this.privateQuoteCards || item.kind!=='private' || !this.permits.get(item.messageId)?.origin?.quoteCard))return false;
    const text=item.text || '';
    if(/(?:别|不用|不要|不必|无需|不要再|不想让你).{0,6}引用/u.test(text))return false;
    return item.kind==='group' ||
      /(?:请|能否|可以|帮我|能不能|麻烦|试试|用微信).{0,8}引用.{0,10}(?:回|这|我)|(?:^|[，。！？、\s])(?:用)?(?:原生)?引用(?:一下)?(?:回复|回我|我这|这条|这句)/u.test(text);
  }
  async prepareNativeQuote(messageId) {
    const permit=this.permits.get(messageId),binding=this.quoteBinding;
    if(!permit?.origin || permit.next!==0 || Date.now()-permit.at>300000 || this.abort.signal.aborted ||
        permit.origin.quoteCard && (!this.privateQuoteCards || !this.positionQuotes || room(permit.chatId)))return false;
    if(this.positionQuotes && Number.isSafeInteger(permit.origin.position) &&
        String(permit.origin.position)===messageId && permit.origin.chatId===permit.chatId){
      permit.quote={original:{accountId:this.accountId,username:permit.chatId,
        position:permit.origin.position,serverId:permit.origin.serverId}};
      return true;
    }
    if(permit.origin.quoteCard||!binding||binding.chatId!==permit.chatId||Date.now()>=binding.expiresAt)return false;
    try{
      const original=await quotes.resolveQuote(this.api,this.accountId,binding.parent,permit.origin,this.abort.signal);
      if(this.permits.get(messageId)!==permit||binding!==this.quoteBinding||this.abort.signal.aborted||
          Date.now()>=binding.expiresAt)return false;
      permit.quote={original,binding};
      return true;
    }catch{return false;}
  }
  async reconcileReceipt(id) {
    let result;
    try{result=await this.api.reconcile(id,this.abort.signal);}
    catch(e){
      if(this.abort.signal.aborted||!Number.isInteger(e.status)||e.status<500||e.status>599)throw e;
      result=await this.api.getSendStatus(id,this.abort.signal);
    }
    const s=result?.data;
    if(this.abort.signal.aborted||s?.metadata?.account_id!==this.accountId||(s.metadata.id||s.metadata.outbox_id)!==id)throw failure('receipt_mismatch');
    return receiptOutcome(s);
  }
  async pictureSupport() {
    try{return await this.api.pictureSupport(this.abort.signal);}
    catch{return {image:false,gif:false};}
  }
  async imageForSend(payload,permit,check) {
    const current=()=>{if(this.abort.signal.aborted||this.permits.get(payload.messageId)!==permit||Date.now()-permit.at>300000)throw failure('picture_unavailable');check?.();};
    const read=()=>new MediaLibrary(this.libraryFor?.(permit.chatId)||this.libraryRoot).enabledImage(payload.assetId,true);
    current();const image=read();
    if(!await this.api.supportsImages(this.abort.signal,image.kind))throw failure('picture_channel_unavailable');
    current();
    let asset=this.imageAssets.get(payload.assetId);
    if(!asset||asset.expiresAt<=Date.now()+60000){
      asset=await this.api.uploadImage(image.bytes,image.kind,this.abort.signal);
      if(this.imageAssets.size>=128)this.imageAssets.delete(this.imageAssets.keys().next().value);
      if(Number.isFinite(asset.expiresAt))this.imageAssets.set(payload.assetId,asset);
    }
    current();
    return {id:asset.id,kind:image.kind};
  }
  rememberMediaRequest(item,grant){
    const original=this.permits.get(item.messageId)?.mediaItem;
    if(original&&grant&&this.mediaTicket?.(original)===grant)this.media.remember(original,grant);
  }
  async transcribeVoice(id){
    const permit=this.permits.get(id),item=permit?.mediaItem,ref=item?.[mediaSource];
    const check=()=>{
      if(!ref||ref.kind!=='voice'||this.abort.signal.aborted||this.permits.get(id)!==permit||
        Date.now()-permit.at>300000||this.mediaTicket?.(item)!==ref.grant)throw failure('voice_cancelled');
    };
    check();if(permit.mediaTaken)throw failure('voice_unavailable');permit.mediaTaken=true;
    this.voiceRecognition??=new (require('./voice-recognition.cjs').VoiceRecognition)();
    return this.voiceRecognition.run(this.api,ref.position,this.abort.signal,check);
  }
  async fetchMedia(action,id){
    const permit=this.permits.get(id),item=permit?.mediaItem,ref=item?.[mediaSource];
    const code=action==='fetch-image'?'image_unavailable':action==='fetch-emoticon'?'emoticon_unavailable':'document_unavailable';
    const current=()=>{
      if(!ref||this.abort.signal.aborted||this.permits.get(id)!==permit||Date.now()-permit.at>300000||
        ref.waiting||this.mediaTicket?.(item)!==ref.grant)throw failure(code);
    };
    current();
    if(permit.mediaTaken||action!==(ref.kind==='image'?'fetch-image':ref.kind==='emoticon'?'fetch-emoticon':'fetch-document'))throw failure(code);
    permit.mediaTaken=true;
    const diagnostic=ref.kind==='emoticon'?'emoticon-diagnostic':ref.kind==='image'?'image-diagnostic':'document-diagnostic';
    let phase='download';
    try{
      const bytes=await this.api.readNativeMedia(ref.position,ref.viaFile?'file':ref.kind,this.abort.signal,current,ref.viaFile?undefined:ref.original,report=>this.emit(diagnostic,report));
      current();phase='save';const result=this.media.save(id,ref,bytes);
      this.emit(diagnostic,{success:true,stage:'downloaded',bytes:bytes.length,report:{bytes:bytes.length}});return result;
    }catch(e){
      this.media.release(id);const status=Number.isInteger(e.status)?e.status:undefined;
      const reason=['sticker_hash_mismatch','invalid_gif','invalid_media','unexpected_media_type','asset_mismatch','too_large','empty_response','sticker_source_unavailable','invalid_attachment'].includes(e.message)?e.message:e.name==='TimeoutError'?'download_timeout':'download_failed';
      const report={phase,reason:e.message==='unsafe_media_directory'?'unsafe_media_directory':reason};
      this.emit(diagnostic,{success:false,stage:status?'http_error':'integrity',reason,code:status,httpStatus:status,report});
      throw failure(code);
    }
  }
  async request(action, payload={},_timeout,hooks={}) {
    if (action === 'probe' || action === 'connect') {
      let p;try{p=await this.profile();}catch(e){throw failure(readFailure(e));}
      let health;
      try { health = await this.api.getReceiverStatus(p.cursor,this.abort.signal); }
      catch(e) { throw failure(e?.status===401||e?.status===403?'werc_credentials_unavailable':'werc_status_unavailable'); }
      if (!health.connected) throw failure('werc_receiver_offline');
      if (action === 'probe') return {profiles:[{compatible:true,account:p.account,name:p.provider==='WeAL'?'微信（WeAL）':'微信（WeRC）'}]};
      if (p.account !== payload.account) throw failure('account_mismatch');
      const quoteSupport=await this.api.quoteSupport?.(this.abort.signal).catch(()=>null);
      this.positionQuotes=quoteSupport?.position===true;
      this.privateQuoteCards=this.positionQuotes && quoteSupport.privateCard===true;
      this.scene.selfName=typeof payload.name==='string'?payload.name.slice(0,20):'温迪';
      this.options=payload; this.cursor=p.cursor; this.scene.nameFor=id=>this.names().get(id,{speaker:true}); void this.names().refresh(); this.nameTimer=setInterval(()=>{void this.names().refresh();},60000);this.nameTimer.unref(); this.loop=this.poll();
      return {version:'WeRC · 微信 '+p.version,backendName:p.provider||'WeRC',positionQuotes:this.positionQuotes,backgroundQuote:false};
    }
    if (action === 'health') {
      const signal=this.abort.signal;
      let binding, health;
      try {
        [binding,health]=await Promise.all([
          this.api.getConnection(signal),this.api.getReceiverStatus(this.cursor,signal),
        ]);
        this.failedChecks=0;
      } catch(e) {
        if(e?.status===401||e?.status===403){if(!signal.aborted)this.emit('failure','werc_credentials_unavailable');return {connected:false};}
        this.failedChecks=(this.failedChecks||0)+1;
        if (!signal.aborted && this.failedChecks>=3) this.emit('failure','werc_status_unavailable');
        return {connected:false};
      }
      const matched=binding.current_connection?.account_id===this.accountId &&
        binding.current_connection?.selection_required===false;
      if (!signal.aborted && (!health.connected || !matched)) this.emit('failure',matched?'werc_receiver_offline':'account_mismatch');
      return {connected:!signal.aborted && matched && health.connected};
    }
    if (action === 'discard') {this.permits.delete(payload.messageId);this.media.release(payload.messageId);return {};}
    if(action==='transcribe-voice')return this.transcribeVoice(payload.messageId);
    if(['release-image','release-emoticon','release-document'].includes(action)){this.media.release(payload.messageId);return {};}
    if(['fetch-image','fetch-emoticon','fetch-document'].includes(action))return this.fetchMedia(action,payload.messageId);
    if(action==='resolve-document-task'){
      const item=this.permits.get(payload.messageId)?.mediaItem,ref=item?.[mediaSource];
      if(!ref?.waiting||this.abort.signal.aborted||ref.grant!==this.mediaTicket?.(item))return {};
      return this.media.resolve(item,payload);
    }
    if (action === 'chat-names') return this.chatNames(payload.ids || []);
    if (action === 'sender-name') return this.senderName(payload.messageId);
    if (!['send','send-part','send-quote','send-image','send-picture-caption'].includes(action)) throw failure('werc_action_unavailable');
    const permit=this.permits.get(payload.messageId), part=payload.partIndex ?? 0, count=payload.partCount ?? 1;
    if (!permit || Date.now()-permit.at>300000 || part!==permit.next || !Number.isInteger(count) ||
        count<=part || (permit.count!==undefined && count!==permit.count)) throw failure('reply_capability_expired');
    const isQuote=action==='send-quote',isImage=action==='send-image',isCaption=action==='send-picture-caption';
    if(permit.imagePending||(permit.imageSeries&&!isCaption)||(isCaption&&(!permit.approvedCaption||part!==1||count!==2||payload.text!==permit.approvedCaption)))throw failure('reply_capability_expired');
    let imageAsset;
    if(isImage){
      if(part!==0||![1,2].includes(count)||(count===2&&(!payload.caption||typeof payload.caption!=='string'))||(count===1&&payload.caption))throw failure('picture_unavailable');
      permit.imagePending=true;
      try {imageAsset=await this.imageForSend(payload,permit,hooks.check);}
      catch(e){throw failure(e.code==='picture_channel_unavailable'?'picture_channel_unavailable':'picture_unavailable');}
      finally{permit.imagePending=false;}
      // Back in the sending continuation, recheck permission immediately before submitting.
      if(this.abort.signal.aborted||this.permits.get(payload.messageId)!==permit||Date.now()-permit.at>300000)throw failure('picture_unavailable');
      hooks.check?.();
      try{new MediaLibrary(this.libraryFor?.(permit.chatId)||this.libraryRoot).enabledImage(payload.assetId,true);}catch{throw failure('picture_unavailable');}
      permit.imageSeries=true;
    }
    if(isQuote){
      const q=permit.quote;
      if(part!==0 || !q || this.abort.signal.aborted)throw failure('quote_source_unavailable');
      if(q.original.position!==undefined){
        if(!this.positionQuotes || q.original.position!==permit.origin?.position ||
            q.original.serverId!==permit.origin.serverId || q.original.username!==permit.chatId ||
            q.original.accountId!==this.accountId ||
            permit.origin.quoteCard && (!this.privateQuoteCards || room(permit.chatId)))throw failure('quote_source_unavailable');
      }else if(!q.binding || q.binding!==this.quoteBinding ||
          Date.now()>=Math.min(q.binding.expiresAt,q.original.expiresAt))throw failure('quote_source_unavailable');
    }
    permit.count=count;permit.next++;
    if (permit.next===count) this.permits.delete(payload.messageId);
    const key=createHash('sha256').update(JSON.stringify([this.accountId,permit.sourceKey,part])).digest('hex');
    const signal=this.abort.signal;
    let status;
    try {
      status=(isImage ? await this.api.sendImage(permit.chatId,imageAsset.id,key,signal,imageAsset.kind) : isQuote ? await this.api.sendQuote(permit.chatId,payload.text,key,permit.quote.original,signal) :
        await this.api.sendText(permit.chatId,payload.text,key,signal)).data;
    } catch(e) {
      if(isImage&&[400,403,404,413,415,422,501].includes(e.status)){this.imageAssets.delete(payload.assetId);throw failure('picture_channel_unavailable');}
      if(!isQuote || signal.aborted || [401,403].includes(e.status)) throw sendFailure(e,signal);
      throw failure([400,404,409,422,501].includes(e.status)?'quote_rejected':'quote_result_unknown');
    }
    const id=status?.metadata?.id || status?.metadata?.outbox_id;
    const sameTask=s=>s?.metadata?.account_id===this.accountId && !!id && (s.metadata.id||s.metadata.outbox_id)===id;
    if((status?.metadata?.account_id&&status.metadata.account_id!==this.accountId)||((isQuote||isImage)&&!sameTask(status)))throw failure(isQuote?'quote_result_unknown':'send_unconfirmed');
    const receiptBound=validReceiptId(id)&&sameTask(status)&&typeof hooks.bindReceipt==='function';
    if(receiptBound)hooks.bindReceipt(id);
    if(id){
      try{status=await waitReceipt({initial:status,signal,fetchStatus:async bounded=>(await this.api.getSendStatus(id,bounded)).data,validate:value=>{
        if((isQuote||isImage||hooks.bindReceipt)&&!sameTask(value))throw failure(isQuote?'quote_result_unknown':'send_unconfirmed');
      }});}
      catch(e){if(isQuote&&!signal.aborted&&![401,403].includes(e.status))throw failure('quote_result_unknown');throw sendFailure(e,signal);}
    }
    if(isQuote&&['rejected','canceled','expired','awaiting_approval'].includes(status?.state))throw failure('quote_rejected');
    if(isQuote&&(!['queued','submitting','unknown','server_accepted','recipient_confirmed'].includes(status?.state) ||
      (status.state==='unknown'&&!['native_queued','local_accepted'].includes(status.evidence))))throw failure('quote_result_unknown');
    if(status?.metadata?.account_id&&status.metadata.account_id!==this.accountId)throw failure('send_unconfirmed');
    const outcome=receiptOutcome(status);
    // A first bubble may quote the original. Subsequent text has its own task and key.
    const textInSeries=count>1&&!permit.imageSeries&&(action==='send-part'||(isQuote&&part===0));
    if(textInSeries&&receiptBound&&sameTask(status)&&
       status.state==='unknown'&&status.evidence==='native_queued')outcome.textPartQueued=true;
    if(isImage&&count===2&&outcome.nativeConfirmed)permit.approvedCaption=payload.caption;
    // Keep only text actually accepted by this account's bound outbox task.
    // Acceptance supports conversational continuity, never a delivery claim.
    if(!isImage&&receiptBound&&sameTask(status)&&(outcome.nativeConfirmed||outcome.queuedUnconfirmed)){
      this.scene.recordReply({chatId:permit.chatId,senderId:this.options?.account,text:payload.text,replyTo:permit.mediaItem?.senderId||permit.origin?.senderId,replyToText:permit.mediaItem?.text||permit.origin?.text,
        at:Date.now(),key:'a:'+payload.messageId,partIndex:part,status:outcome.nativeConfirmed?'sent':'submitted'},this.groupSceneGrant?.(permit.chatId));
    }
    return outcome;
  }
  clearQuoteView() {this.quoteBinding=null;this.bindingAttempt=null;}
  async stop() {clearInterval(this.nameTimer);this.abort.abort();this.clearQuoteView();this.permits.clear();this.media.clear();this.scene.clear();await this.loop;}
}

function receiptOutcome(s){
  return {nativeConfirmed:['server_accepted','recipient_confirmed'].includes(s?.state),
    queuedUnconfirmed:['queued','submitting'].includes(s?.state)||(s?.state==='unknown'&&['native_queued','local_accepted'].includes(s.evidence))};
}
function createWechatTransport(options) {
  const file=require('./backend-provider.cjs').connectionFile(options.dataDir,options.backend);
  if((options.backend||require('./backend-provider.cjs').selectedBackend(options.dataDir)==='weal')&&!fs.existsSync(file))throw failure('werc_credentials_unavailable');
  if(!fs.existsSync(file))return new NativeTransport(options);
  // Windows shortcuts may launch from a junction to the portable installation.
  // Resolve only its containing installation. The data and media directories
  // themselves still have to pass IncomingMedia.save's redirection check.
  const data=path.resolve(options.dataDir);
  const mediaRoot=path.join(fs.realpathSync.native(path.dirname(data)),path.basename(data),'微信原生连接');
  return new WercTransport(file,options.contentDir?path.join(options.contentDir,'素材库'):undefined,mediaRoot);
}
async function readGroupDirectory(dataDir,account,ids) {
  const file=require('./backend-provider.cjs').connectionFile(dataDir);
  if(!fs.existsSync(file))return null;
  const worker=new WercTransport(file), discovered=[];
  try {
    const binding=await worker.profile();
    if(binding.account!==account)throw failure('account_mismatch');
    worker.cursor=binding.cursor;
    worker.options={account,scope:'all',groups:true};
    worker.on('chat-seen',group=>discovered.push(group));
    return {...await worker.chatNames(ids),discovered};
  } finally {await worker.stop();}
}
module.exports={createWechatTransport,WercTransport,incomingRow,readGroupDirectory};
