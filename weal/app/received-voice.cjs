'use strict';
const asr=require('./asr.cjs');
const {decodeReceivedVoice}=require('./voice-codec.cjs');
const {jsonBody}=require('./outbox.cjs');
class ReceivedVoice{
 constructor(db,receive){this.db=db;this.receive=receive;this.job=null;}
 cancelGrant(id){if(this.job?.grant===id)this.job.abort.abort();}
 cancelRequest({account,requestId,grant}){
  if(this.job?.id===requestId&&this.job.account===account&&this.job.grant===grant)this.job.abort.abort();
 }
 async handle(ep,req,res,reply,grant){
  if(req.method!=='POST')return reply(405,{error:'method'});
  let body;try{body=await jsonBody(req);}catch(e){return reply(e.status||400,{error:'invalid_body'});}
  const account=body.account_id,id=body.request_id;
  const allowed=()=>typeof account==='string'&&this.db.prepare('SELECT account FROM receive_permissions WHERE grant_id=?').get(grant)?.account===account;
  if(!allowed())return reply(403,{error:'read_scope_required'});
  if(typeof id!=='string'||!/^[-0-9a-f]{36}$/i.test(id))return reply(400,{error:'invalid_request_id'});
  if(ep.endsWith('/cancel')){
   this.cancelRequest({account,requestId:id,grant});
   return reply(200,{ok:true});
  }
  if(body.model!=='tiny'||body.language!=='auto'||body.source?.kind!=='received'||!Number.isSafeInteger(body.source.position)||body.source.position<1)return reply(400,{error:'invalid_voice_request'});
  const session=this.receive.session;if(session?.account!==account||typeof session.readMedia!=='function')return reply(503,{error:'wechat_channel_unavailable'});
  const payload=this.receive.mediaPayload(session,body.source.position);
  if(payload?.message.message_type!==34)return reply(404,{error:'voice_missing'});
  if(this.job)return reply(429,{error:'asr_busy'});
  const abort=new AbortController(),closed=()=>abort.abort(),job={abort,account,grant,id};this.job=job;
  res.once('close',closed);const signal=AbortSignal.any([abort.signal,session.abort.signal,AbortSignal.timeout(85000)]);
  try{
   const cancelled=new Promise(resolve=>signal.addEventListener('abort',()=>resolve(null),{once:true}));
   const media=await Promise.race([session.readMedia({account,kind:'voice',position:body.source.position,payload,maxBytes:20*1024**2,signal}),cancelled]);
   signal.throwIfAborted();
   if(!Buffer.isBuffer(media?.bytes)||media.bytes.length>20*1024**2)
    return reply(415,{error:'wav_required'});
   const decoded=await decodeReceivedVoice(media,signal);
   const wav=await asr.normalizeReceivedWav(decoded,signal);
   if(!allowed())return reply(403,{error:'read_scope_required'});
   const text=await asr.transcribeBytes(wav,signal);
   signal.throwIfAborted();
   if(!allowed())return reply(403,{error:'read_scope_required'});
   return reply(200,{text,model:'tiny'});
  }catch(e){
   if(!res.destroyed){
    if(signal.aborted)return reply(503,{error:'voice_cancelled'});
    if(e.message==='wavFormat'||e.message==='voiceFormat')return reply(415,{error:'wav_required'});
    return reply(503,{error:'voice_unavailable'});
   }
  }
  finally{res.removeListener('close',closed);if(this.job===job)this.job=null;}
 }
}
module.exports={ReceivedVoice};
