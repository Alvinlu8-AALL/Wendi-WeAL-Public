'use strict';
const types={
 image:{type:3,max:8*1024**2,mime:['image/png']},
 emoticon:{type:47,max:2*1024**2,mime:['image/gif','image/png','image/jpeg']},
 file:{type:49,max:8*1024**2,mime:['application/octet-stream']},
 video:{type:43,max:16*1024**2,mime:['video/mp4']}
};
class IncomingMedia{
 constructor(db,receive){this.db=db;this.receive=receive;this.active=0;}
 async serve(req,res,reply,grant,position,kind){
  if(req.method!=='GET')return reply(405,{error:'method'});
  const params=new URL(req.url,'http://localhost').searchParams,account=params.get('account_id'),session=this.receive.session;
  const permitted=()=>!!account&&params.getAll('account_id').length===1&&this.db.prepare('SELECT account FROM receive_permissions WHERE grant_id=?').get(grant)?.account===account;
  if(!permitted())return reply(403,{error:'read_scope_required'});
  if(session?.account!==account||typeof session?.readMedia!=='function')return reply(503,{error:'wechat_channel_unavailable'});
  const row=this.db.prepare('SELECT payload FROM receive_messages WHERE position=? AND account=?').get(position,account),spec=types[kind];
  if(!row||JSON.parse(row.payload).message.message_type!==spec.type)return reply(404,{error:'asset_missing'});
  if(this.active>=5)return reply(429,{error:'media_busy'});
  this.active++;
  const client=new AbortController(),closed=()=>client.abort();
  res.once('close',closed);
  try{
   const signal=AbortSignal.any([client.signal,session.abort.signal,AbortSignal.timeout(45000)]);
   const stopped=new Promise(resolve=>signal.addEventListener('abort',()=>resolve(null),{once:true}));
   const asset=await Promise.race([session.readMedia({account,position,kind,payload:JSON.parse(row.payload),signal,maxBytes:spec.max}),stopped]);
   if(res.destroyed)return;
   if(signal.aborted||session!==this.receive.session)return reply(503,{error:'read_interrupted'});
   if(!permitted())return reply(403,{error:'read_scope_required'});
   if(!Buffer.isBuffer(asset?.bytes)||asset.bytes.length===0)return reply(404,{error:'asset_missing'});
   if(asset.bytes.length>spec.max)return reply(413,{error:'asset_too_large'});
   if(!spec.mime.includes(asset.mime))return reply(415,{error:'unsupported_format'});
   res.writeHead(200,{'Content-Type':asset.mime,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Content-Length':asset.bytes.length});
   res.end(asset.bytes);
  }catch{if(!res.destroyed)reply(503,{error:'media_read_failed'});}
  finally{res.removeListener('close',closed);this.active--;}
 }
}
module.exports={IncomingMedia};