'use strict';
const {randomUUID,createHash}=require('node:crypto');
const fail=(status,error)=>Object.assign(Error(error),{status});
const digest=value=>createHash('sha256').update(value).digest('hex');
const order=new Map([['unknown',0],['native_queued',1],['server_accepted',2],['recipient_confirmed',3]]);
const routes=new Map([['/api/v1/messages/send-text','text'],['/api/v1/messages/send/quote','quote'],['/api/v1/messages/send-image','image'],['/api/v1/messages/send-emoticon','emoticon']]);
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
  this.db=db;this.receive=receive;this.media=new (require('./outgoing-media.cjs').OutgoingMedia)();
  db.exec(`CREATE TABLE IF NOT EXISTS send_permissions(grant_id TEXT PRIMARY KEY,account TEXT NOT NULL);
   CREATE TABLE IF NOT EXISTS send_tasks(id TEXT PRIMARY KEY,account TEXT NOT NULL,key_hash TEXT NOT NULL,payload_hash TEXT NOT NULL,
   outcome TEXT NOT NULL,UNIQUE(account,key_hash));`);
 }
 allow(grant,account){this.db.prepare('INSERT INTO send_permissions VALUES(?,?)').run(grant,account);}
 permitted(grant,account){return !!account&&this.db.prepare('SELECT account FROM send_permissions WHERE grant_id=?').get(grant)?.account===account;}
 revoke(grant){this.db.prepare('DELETE FROM send_permissions WHERE grant_id=?').run(grant);}
 lookup(account,id){return this.db.prepare('SELECT * FROM send_tasks WHERE account=? AND id=?').get(account,id);}
 view(row){return {data:{metadata:{account_id:row.account,id:row.id},state:row.outcome==='native_queued'?'unknown':row.outcome,...row.outcome==='native_queued'?{evidence:'native_queued'}:{}}};}
 update(session,id,outcome){
  if(!session||session!==this.receive.session||!order.has(outcome))return false;
  const row=this.lookup(session.account,id);
  if(!row||order.get(row.outcome)>=order.get(outcome))return false;
  this.db.prepare('UPDATE send_tasks SET outcome=? WHERE id=?').run(outcome,id);return true;
 }
 async handle(ep,req,res,reply,grant){
  const kind=routes.get(ep),task=taskPath.exec(ep);
  const upload=ep==='/api/v1/media/images'||ep==='/api/v1/media/emoticons';
  if(!kind&&!task&&!upload)return false;
  try{
   if(upload){
    if(req.method!=='POST')throw fail(405,'method');
    const account=new URL(req.url,'http://localhost').searchParams.get('account_id'),session=this.receive.session,gif=ep.endsWith('/emoticons');
    const check=()=>session&&this.receive.session===session&&session.account===account&&this.permitted(grant,account);
    if(!check())throw fail(403,'send_scope_required');
    if(typeof session.sender?.[gif?'emoticon':'image']!=='function')throw fail(503,'wechat_channel_unavailable');
    reply(200,await this.media.upload(req,account,gif,check));return true;
   }
   const initialSession=this.receive.session;
   const post=kind||task[2];if(req.method!==(post?'POST':'GET'))throw fail(405,'method');
   if(kind&&!this.receive.session?.sender)throw fail(503,'wechat_channel_unavailable');
   const body=post?await jsonBody(req):{},account=post?body.account_id:new URL(req.url,'http://localhost').searchParams.get('account_id');
   if(typeof account!=='string'||!this.permitted(grant,account))throw fail(403,'send_scope_required');
   if(task){
    let row=this.lookup(account,task[1]);if(!row)throw fail(404,'receipt_missing');
    const session=this.receive.session;
    if(task[2]&&session?.account===account&&typeof session.sender?.lookup==='function'&&row.outcome!=='recipient_confirmed'){
     const signal=AbortSignal.any([session.abort.signal,AbortSignal.timeout(3000)]);
     try{
      const timeout=new Promise(resolve=>signal.addEventListener('abort',resolve,{once:true}));
      const result=await Promise.race([session.sender.lookup({account,id:row.id,signal}),timeout]);
      this.update(session,row.id,result);
     }catch{/* Retain the evidence already received. */}
     if(!res.destroyed)row=this.lookup(account,task[1]);
    }
    if(!res.destroyed){if(!this.permitted(grant,account))throw fail(403,'send_scope_required');reply(200,this.view(row));}return true;
   }
   const m=kind==='quote'?body.message:body,key=kind==='quote'?m?.idempotency_key:req.headers['idempotency-key'];
   if(typeof key!=='string'||!/^[!-~]{16,128}$/.test(key)||typeof m?.username!=='string'||!/^[A-Za-z0-9_.@-]{1,160}$/.test(m.username)||
      (['text','quote'].includes(kind)&&(typeof m.text!=='string'||!m.text.trim()||m.text.length>16000||m.text.includes('\0'))))throw fail(400,'invalid_message');
   const isMedia=kind==='image'||kind==='emoticon';
   if(isMedia&&(typeof m.asset_id!=='string'||!/^[a-f0-9-]{36}$/.test(m.asset_id)))throw fail(400,'invalid_asset');
   const message={kind,username:m.username,...isMedia?{assetId:m.asset_id}:{text:m.text}};
   if(kind==='quote'){
    if(!Number.isSafeInteger(m.position)||m.position<1||typeof m.server_id!=='string'||!/^[1-9]\d{0,19}$/.test(m.server_id))throw fail(400,'invalid_quote');
    if(!this.db.prepare('SELECT 1 FROM receive_messages WHERE account=? AND conversation=? AND position=? AND message_id=?').get(account,m.username,m.position,m.server_id))throw fail(409,'quote_mismatch');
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
   const asset=isMedia?this.media.get(account,message.assetId,kind):null;
   if(isMedia&&!asset)throw fail(404,'asset_missing');
   const id=randomUUID();
   this.db.prepare("INSERT INTO send_tasks VALUES(?,?,?,?,'unknown')").run(id,account,keyHash,fingerprint);
   // Persist before handing off. A crash or ambiguous result must never trigger another submission.
   const signal=AbortSignal.any([session.abort.signal,AbortSignal.timeout(8000)]);
   const receipt=outcome=>this.update(session,id,outcome);
   const settled=()=>new Promise(resolve=>signal.addEventListener('abort',resolve,{once:true}));
   const timeout=settled();
   try{
    const result=await Promise.race([Promise.resolve(session.sender[kind]({...message,...asset?{bytes:Buffer.from(asset.bytes),format:asset.kind}:{},id,account,signal,receipt})),timeout]);
    receipt(result);
   }catch{/* An exception cannot establish whether the provider submitted. */}
   if(!res.destroyed){if(!this.permitted(grant,account))throw fail(403,'send_scope_required');reply(200,this.view(this.lookup(account,id)));}
  }catch(e){if(!res.destroyed)reply(e.status||500,{error:e.status?e.message:'outbox_error'});}
  return true;
 }
}
module.exports={Outbox,jsonBody};