'use strict';
const {randomUUID,createHash}=require('node:crypto');
const {setTimeout:delay}=require('node:timers/promises');
const {attachmentFormat,nativeMediaSpec}=require('./mac/onebot-attachment.cjs');
const fail=(status,error)=>Object.assign(Error(error),{status});
const digest=value=>createHash('sha256').update(value).digest('hex');
const order=new Map([['unknown',0],['local_accepted',1],['native_queued',2],['native_failed',3],['server_accepted',3],['recipient_confirmed',4]]);
const routes=new Map([['/api/v1/messages/send-text','text'],['/api/v1/messages/send/quote','quote'],['/api/v1/messages/send-image','image'],['/api/v1/messages/send-emoticon','emoticon']]);
const replyRoutes=new Map([['/api/v1/messages/send-text/from-message','text'],['/api/v1/messages/send/quote/from-message','quote']]);
const taskPath=/^\/api\/v1\/outbox\/([0-9a-f-]{36})(\/reconcile)?$/;

async function jsonBody(req){
 if((req.headers['content-type']||'').split(';')[0]!=='application/json')throw fail(415,'json_required');
 const chunks=[];let bytes=0;
 for await(const chunk of req){bytes+=chunk.length;if(bytes>65536)throw fail(413,'body_too_large');chunks.push(chunk);}
 try{const value=JSON.parse(Buffer.concat(chunks).toString('utf8'));if(value&&typeof value==='object'&&!Array.isArray(value))return value;}catch{}
 throw fail(400,'invalid_body');
}
class Outbox{
 constructor(db,receive){
  this.db=db;this.receive=receive;this.jobs=new Set();this.media=new (require('./outgoing-media.cjs').OutgoingMedia)();
  db.exec(`CREATE TABLE IF NOT EXISTS send_permissions(grant_id TEXT PRIMARY KEY,account TEXT NOT NULL);
   CREATE TABLE IF NOT EXISTS send_tasks(id TEXT PRIMARY KEY,account TEXT NOT NULL,key_hash TEXT NOT NULL,payload_hash TEXT NOT NULL,
   outcome TEXT NOT NULL,updated_at INTEGER,UNIQUE(account,key_hash));`);
  if(!db.prepare('PRAGMA table_info(send_tasks)').all().some(column=>column.name==='updated_at'))
   db.exec('ALTER TABLE send_tasks ADD COLUMN updated_at INTEGER');
  db.exec('CREATE INDEX IF NOT EXISTS send_tasks_by_account ON send_tasks(account)');
 }
 allow(grant,account){this.db.prepare('INSERT INTO send_permissions VALUES(?,?)').run(grant,account);}
 permitted(grant,account){return !!account&&this.db.prepare('SELECT account FROM send_permissions WHERE grant_id=?').get(grant)?.account===account;}
 revoke(grant){
  this.db.prepare('DELETE FROM send_permissions WHERE grant_id=?').run(grant);
  for(const job of this.jobs)if(job.grant===grant)job.abort.abort();
 }
 lookup(account,id){return this.db.prepare('SELECT * FROM send_tasks WHERE account=? AND id=?').get(account,id);}
 view(row){
  const failed=row.outcome==='native_failed';
  const client=failed||['local_accepted','native_queued'].includes(row.outcome);
  return {data:{metadata:{account_id:row.account,id:row.id},state:client?'unknown':row.outcome,
   ...client?{evidence:row.outcome}:{},...failed?{evidence_source:'mac-personal-wechat'}:{}}};
 }
 canReconcile(session,row){
  return !!row&&session?.account===row.account&&session===this.receive.session&&
    typeof session.sender?.lookup==='function'&&!['recipient_confirmed','native_failed'].includes(row.outcome);
 }
 recent(session){
  if(!session||session!==this.receive.session)return [];
  const rows=this.db.prepare('SELECT id,account,outcome,updated_at FROM send_tasks WHERE account=? ORDER BY rowid DESC LIMIT 100')
    .all(session.account);
  return rows.map(row=>{
   const {state,evidence}=this.view(row).data;
   return {id:row.id,state,...evidence?{evidence}:{},updatedAt:row.updated_at,canReconcile:this.canReconcile(session,row)};
  });
 }
 update(session,id,outcome){
  if(!session||session!==this.receive.session||!order.has(outcome))return false;
  const row=this.lookup(session.account,id);
  if(!row||row.outcome==='native_failed'||order.get(row.outcome)>=order.get(outcome))return false;
  this.db.prepare('UPDATE send_tasks SET outcome=?,updated_at=unixepoch() WHERE id=?').run(outcome,id);return true;
 }
 async reconcile(session,row){
  if(!this.canReconcile(session,row))return row;
  const signal=AbortSignal.any([session.abort.signal,AbortSignal.timeout(3000)]);
  let finish;
  const interrupted=new Promise(resolve=>{
   finish=resolve;
   if(signal.aborted)resolve();else signal.addEventListener('abort',finish,{once:true});
  });
  try{
   signal.throwIfAborted();
   // The native stored-message lookup starts an account-thread read and may
   // return the prior queued evidence before that read completes. Re-read only
   // that pending state, within the same deadline; never submit a message here.
   for(const pause of [0,100,250]){
    if(pause)await delay(pause,undefined,{signal});
    signal.throwIfAborted();
    if(session!==this.receive.session)break;
    const result=await Promise.race([session.sender.lookup({account:row.account,id:row.id,signal}),interrupted]);
    if(signal.aborted)break;
    this.update(session,row.id,result);
    if(session.version!=='mac-personal-wechat'||result!=='native_queued'||
       this.lookup(row.account,row.id)?.outcome!=='native_queued')break;
   }
  }catch{/* Retain the evidence already received. */}
  finally{signal.removeEventListener('abort',finish);}
  return this.lookup(row.account,row.id);
 }
 async handle(ep,req,res,reply,grant){
  const guardedKind=replyRoutes.get(ep),kind=guardedKind||routes.get(ep),task=taskPath.exec(ep);
  if(!kind&&!task)return false;
  try{
   const initialSession=this.receive.session;
   const post=kind||task[2];if(req.method!==(post?'POST':'GET'))throw fail(405,'method');
   if(kind&&!this.receive.session?.sender)throw fail(503,'wechat_channel_unavailable');
   const body=post?await jsonBody(req):{},account=post?body.account_id:new URL(req.url,'http://localhost').searchParams.get('account_id');
   if(typeof account!=='string'||!this.permitted(grant,account))throw fail(403,'send_scope_required');
   if(task){
    let row=this.lookup(account,task[1]);if(!row)throw fail(404,'receipt_missing');
    if(task[2])row=await this.reconcile(this.receive.session,row);
    if(!res.destroyed){if(!this.permitted(grant,account))throw fail(403,'send_scope_required');reply(200,this.view(row));}return true;
   }
   const m=kind==='quote'?body.message:body,key=kind==='quote'?m?.idempotency_key:req.headers['idempotency-key'];
   if(typeof key!=='string'||!/^[!-~]{16,128}$/.test(key)||typeof m?.username!=='string'||!/^[A-Za-z0-9_.@-]{1,160}$/.test(m.username)||
      (['text','quote'].includes(kind)&&(typeof m.text!=='string'||!m.text.trim()||m.text.length>16000||m.text.includes('\0'))))throw fail(400,'invalid_message');
   const isMedia=kind==='image'||kind==='emoticon';
   if(isMedia&&(typeof m.asset_id!=='string'||!/^[a-f0-9-]{36}$/.test(m.asset_id)))throw fail(400,'invalid_asset');
   const message={kind,username:m.username,...isMedia?{assetId:m.asset_id}:{text:m.text}};
   if(guardedKind||Object.hasOwn(body,'reply_origin')){
    const origin=body.reply_origin;
    if(!['text','quote'].includes(kind)||!Number.isSafeInteger(origin?.position)||origin.position<1||
       typeof origin.server_id!=='string'||!/^[1-9]\d{0,19}$/.test(origin.server_id)||
       BigInt(origin.server_id)>18446744073709551615n)throw fail(400,'invalid_reply_origin');
    if(kind==='quote'&&(origin.position!==m.position||origin.server_id!==m.server_id))throw fail(409,'quote_mismatch');
    message.replyOrigin={position:origin.position,server_id:origin.server_id};
   }
   let mediaQuote=false, privateQuoteCard=false;
   if(kind==='quote'){
    if(!Number.isSafeInteger(m.position)||m.position<1||typeof m.server_id!=='string'||!/^[1-9]\d{0,19}$/.test(m.server_id))throw fail(400,'invalid_quote');
    const original=this.db.prepare(`SELECT json_type(payload,'$.message.attachment') AS attachment_type,
      json_extract(payload,'$.source') AS source, json_extract(payload,'$.message.message_type') AS message_type,
      json_extract(payload,'$.message.app_subtype') AS app_subtype
      FROM receive_deliveries WHERE account=? AND conversation=? AND position=? AND message_id=?`)
      .get(account,m.username,m.position,m.server_id);
    if(!original)throw fail(409,'quote_mismatch');
    mediaQuote=original.attachment_type==='object';
    privateQuoteCard=original.source==='mac-personal-wechat' && !m.username.endsWith('@chatroom') &&
      original.message_type===49 && original.app_subtype===57;
    message.position=m.position;message.serverId=m.server_id;
   }
   const keyHash=digest(key),fingerprint=digest(JSON.stringify(message)),old=this.db.prepare('SELECT * FROM send_tasks WHERE account=? AND key_hash=?').get(account,keyHash);
   if(old){
    if(old.payload_hash!==fingerprint)throw fail(409,'key_conflict');
    reply(200,this.view(old));return true;
   }
   const session=this.receive.session;
   if(session!==initialSession)throw fail(409,'session_changed');
   if(!session||session.account!==account||typeof session.sender?.[kind]!=='function')throw fail(503,'wechat_channel_unavailable');
   if(message.replyOrigin){
    message.replyOrigin=this.receive.resolveReplyOrigin(session,m.username,message.replyOrigin);
    if(!message.replyOrigin)throw fail(412,'reply_origin_changed');
   }
   if(mediaQuote){
    if(guardedKind!=='quote')throw fail(412,'reply_origin_changed');
    const original=this.receive.mediaPayload(session,m.position);
    if(!original)throw fail(412,'reply_origin_changed');
    const descriptor=original.message.attachment;
    const native=session.version==='mac-personal-wechat';
    const format=native && descriptor?.native_lookup===true ? nativeMediaSpec(descriptor.kind) : attachmentFormat(descriptor);
    if((!native && session.version!=='mac-onebot-development')||original.source!==session.version||!format||
       (native && (descriptor.native_lookup!==true||descriptor.sender_wxid!==message.replyOrigin.sender_id))||
       format.type!==original.message.message_type||!session.sender.canQuoteMedia?.(descriptor))
      throw fail(409,'quote_media_unavailable');
    // Use the descriptor already stored by WeAL. Ignore caller media fields.
    message.quotedMedia=descriptor;
   }
   if(privateQuoteCard){
    if(guardedKind!=='quote')throw fail(412,'reply_origin_changed');
    const original=this.receive.mediaPayload(session,m.position);
    if(!original || session.version!=='mac-personal-wechat' || original.source!==session.version ||
       original.route.conversation!==m.username || original.message.native_message_id!==m.server_id ||
       original.message.message_type!==49 || original.message.app_subtype!==57 ||
       original.message.attachment || message.replyOrigin.sender_id!==m.username)
      throw fail(412,'reply_origin_changed');
    if(session.sender.privateQuoteCards?.()!==true)throw fail(409,'quote_card_unavailable');
    message.quotedCardSubtype=57;
   }
   if(res.destroyed)return true;
   const asset=isMedia?this.media.get(account,message.assetId,kind):null;
   if(isMedia&&!asset)throw fail(404,'asset_missing');
   const id=randomUUID();
   this.db.prepare("INSERT INTO send_tasks(id,account,key_hash,payload_hash,outcome,updated_at) VALUES(?,?,?,?,'unknown',unixepoch())")
     .run(id,account,keyHash,fingerprint);
   // Persist before handing off. A crash or ambiguous result must never trigger another submission.
   const abort=new AbortController(),job={grant,abort},closed=()=>abort.abort();
   this.jobs.add(job);res.once('close',closed);
   const signal=AbortSignal.any([abort.signal,session.abort.signal,AbortSignal.timeout(8000)]);
   const receipt=outcome=>this.update(session,id,outcome);
   let interrupted;
   const timeout=new Promise(resolve=>{
    interrupted=resolve;
    if(signal.aborted)resolve();else signal.addEventListener('abort',interrupted,{once:true});
   });
   try{
    signal.throwIfAborted();
    const result=await Promise.race([Promise.resolve(session.sender[kind]({...message,...asset?{bytes:Buffer.from(asset.bytes),format:asset.kind}:{},id,account,signal,receipt})),timeout]);
    receipt(result);
   }catch{/* Cancellation cannot establish whether an earlier submission reached WeChat. */}
   finally{this.jobs.delete(job);res.removeListener('close',closed);signal.removeEventListener('abort',interrupted);}
   if(!res.destroyed){if(!this.permitted(grant,account))throw fail(403,'send_scope_required');reply(200,this.view(this.lookup(account,id)));}
  }catch(e){if(!res.destroyed)reply(e.status||500,{error:e.status?e.message:'outbox_error'});}
  return true;
 }
}
module.exports={Outbox,jsonBody};
