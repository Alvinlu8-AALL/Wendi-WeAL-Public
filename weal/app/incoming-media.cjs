'use strict';
const {wxgfMime,renderWxgf}=require('./mac/wxgf-codec.cjs');
const {ReceivedMediaAssets,videoInfo}=require('./received-media-assets.cjs');
const {readUpload,audioInfo}=require('./media-upload.cjs');
const {decodeImageUpload}=require('./image-codec.cjs');
const {randomUUID}=require('node:crypto');
const types={
 image:{type:3,max:8*1024**2,mime:['image/png']},
 emoticon:{type:47,max:2*1024**2,mime:['image/gif','image/png','image/jpeg']},
 file:{type:49,max:8*1024**2,mime:['application/octet-stream']},
 video:{type:43,max:16*1024**2,mime:['video/mp4']}
};
const deletable=new Set(['emoticon','video']);
const failure=(status,message)=>Object.assign(Error(message),{status});
function accountParam(params){
 return params.getAll('account_id').length===1?params.get('account_id'):null;
}
async function emoticonSave(req){
 if(req.headers['content-type']?.split(';')[0]!=='application/json')throw failure(415,'json_required');
 const chunks=[];let size=0;
 for await(const chunk of req){size+=chunk.length;if(size>1024)throw failure(413,'body_too_large');chunks.push(chunk);}
 let body;
 try{body=JSON.parse(Buffer.concat(chunks));}catch{throw failure(400,'invalid_body');}
 if(!body||typeof body.account_id!=='string'||typeof body.request_id!=='string' ||
    !/^[a-zA-Z0-9-]{16,80}$/.test(body.request_id)||Object.keys(body).length!==2)throw failure(400,'invalid_body');
 return body.account_id;
}
function serveBytes(res,asset,downloadFile=false){
 const headers={'Content-Type':downloadFile?'application/octet-stream':asset.mime,'Cache-Control':'no-store',
  'X-Content-Type-Options':'nosniff','Content-Length':asset.bytes.length};
 if(asset.mime==='video/mp4')headers['Accept-Ranges']='none';
 if(asset.mime==='audio/wav')headers['Content-Disposition']='attachment; filename=audio.wav';
 if(downloadFile){
  const encoded=Buffer.from(asset.name,'utf8').toString('hex').match(/../g).map(byte=>'%'+byte.toUpperCase()).join('');
  headers['Content-Disposition']="attachment; filename*=UTF-8''"+encoded;
 }
 res.writeHead(200,headers);res.end(asset.bytes);
}
class IncomingMedia{
 constructor(db,receive,storage){
  this.db=db;this.receive=receive;this.previewWxgf=renderWxgf;this.active=0;
  this.assets=new ReceivedMediaAssets(db,storage);
  this.saving=new Set();this.uploads=0;this.decodeImage=decodeImageUpload;
 }
 permitted(grant,account,write){
  if(!account||this.db.prepare('SELECT account FROM receive_permissions WHERE grant_id=?').get(grant)?.account!==account)return false;
  return !write||this.db.prepare('SELECT account FROM send_permissions WHERE grant_id=?').get(grant)?.account===account;
 }
 serveSaved(req,res,reply,grant,collection,id){
  const remove=req.method==='DELETE',account=accountParam(new URL(req.url,'http://localhost').searchParams);
  if((req.method!=='GET'&&!remove)||(remove&&!id))return reply(405,{error:'method'});
  if(!this.permitted(grant,account,remove))return reply(403,{error:remove?'media_write_scope_required':'read_scope_required'});
  if(!id){
   try{return reply(200,{data:collection==='audio'?this.assets.audio(account):collection==='images'?this.assets.images(account):this.assets.files(account)});}
   catch{return reply(503,{error:'media_storage_unavailable'});}
  }
  const row=this.assets.byId(account,id);
  const fileFamily=row&&!['video','audio','image_upload'].includes(row.kind);
  const matches=row&&(collection==='files'?fileFamily:collection==='audio'?row.kind==='audio':
   collection==='images'?row.kind==='image_upload':
   collection===row.kind+'s'||(collection==='videos'&&fileFamily));
  if(!matches)return reply(404,{error:'asset_missing'});
  if(remove){this.assets.remove(row);res.writeHead(204,{'Cache-Control':'no-store'}).end();return;}
  const asset=this.assets.read(row);
  if(!asset)return reply(503,{error:'media_storage_unavailable'});
  if(collection==='videos'&&row.kind!=='video'){
   try{
    if(!asset.name.toLowerCase().endsWith('.mp4'))throw Error('unsupported_video');
    videoInfo(asset.bytes,{send:true});asset.mime='video/mp4';
   }catch{return reply(415,{error:'unsupported_format'});}
  }
  serveBytes(res,asset,collection==='files');
 }
 async upload(req,res,reply,grant,kind){
  if(req.method!=='POST')return reply(405,{error:'method'});
  const account=accountParam(new URL(req.url,'http://localhost').searchParams);
  const permitted=()=>this.permitted(grant,account,true);
  if(!permitted())return reply(403,{error:'media_write_scope_required'});
  if(!this.assets.available())return reply(503,{error:'media_storage_unavailable'});
  if(this.uploads>=2)return reply(429,{error:'upload_busy'});
  this.uploads++;
  const closed=new AbortController(),onClose=()=>closed.abort();
  res.once('close',onClose);
  const signal=AbortSignal.any([closed.signal,AbortSignal.timeout(60000)]);
  try{
   let asset=await readUpload(req,signal,kind);
   let audio;
   if(kind==='audio'){audio=audioInfo(asset.bytes);asset.mime='audio/wav';asset.audio=audio;}
   else if(kind==='video'){
    if(!asset.name.toLowerCase().endsWith('.mp4'))throw failure(415,'unsupported_video');
    videoInfo(asset.bytes,{send:true});asset.mime='video/mp4';
   }else if(kind==='image'||kind==='emoticon')asset={name:asset.name,...await this.decodeImage(asset.bytes,kind,signal)};
   else asset.mime='application/octet-stream';
   if(res.destroyed)return;
   if(signal.aborted)throw failure(408,'upload_interrupted');
   if(!permitted())return reply(403,{error:'media_write_scope_required'});
   const storedKind=kind==='audio'?'audio':kind==='image'?'image_upload':kind==='emoticon'?'emoticon':'file';
   const row=this.assets.save(account,'upload/'+account+'/'+randomUUID(),storedKind,asset);
   return reply(201,{data:this.assets.metadata(row,asset),sent:false});
  }catch(error){
   if(res.destroyed)return;
   if(error.status)return reply(error.status,{error:error.message});
   if(error.message==='unsupported_video')return reply(415,{error:'unsupported_video'});
   if(error.message==='media_storage_full')return reply(429,{error:error.message});
   reply(503,{error:'media_storage_unavailable'});
  }finally{res.removeListener('close',onClose);this.uploads--;}
 }
 async serve(req,res,reply,grant,position,kind){
  const save=req.method==='POST', remove=req.method==='DELETE', write=save||remove;
  if((!write&&req.method!=='GET')||(remove&&!deletable.has(kind)))return reply(405,{error:'method'});
  const params=new URL(req.url,'http://localhost').searchParams;
  let account=accountParam(params);
  if(save&&kind==='emoticon'){
   try{
    const requested=await emoticonSave(req);
    if(params.has('account_id')&&account!==requested)return reply(400,{error:'invalid_account'});
    account=requested;
   }catch(error){return reply(error.status??400,{error:error.status?error.message:'invalid_body'});}
  }
  const session=this.receive.session,permitted=()=>this.permitted(grant,account,write);
  const scopeError=write?'media_write_scope_required':'read_scope_required';
  if(!permitted())return reply(403,{error:scopeError});
  if(session?.account!==account||typeof session?.readMedia!=='function')return reply(503,{error:'wechat_channel_unavailable'});
  const payload=this.receive.mediaPayload(session,position),spec=types[kind];
  const appEmoticon=kind==='emoticon'&&payload?.message.message_type===49&&payload.message.attachment?.kind==='emoticon'&&payload.message.attachment.converted_cache===true;
  if(!payload||(!appEmoticon&&payload.message.message_type!==spec.type)||payload.message.file_name_only===true)return reply(404,{error:'asset_missing'});
  const allowed=()=>session.readMedia.permitsSaved?.(payload,kind)===true;
  if(write&&!allowed())return reply(403,{error:'media_scope_required'});
  const binding=this.assets.binding(session,payload,position,kind);
  if(this.saving.has(binding)&&write)return reply(409,{error:'media_busy'});
  if(this.active>=5)return reply(429,{error:'media_busy'});
  this.active++;
  if(write)this.saving.add(binding);
  const client=new AbortController(),closed=()=>client.abort();
  res.once('close',closed);
  try{
   const signal=AbortSignal.any([client.signal,session.abort.signal,AbortSignal.timeout(45000)]);
   const verified=async()=>{
    const current=await this.receive.verified(session);
    if(!current||signal.aborted||session!==this.receive.session)throw failure(503,'read_interrupted');
    if(!permitted())throw failure(403,scopeError);
   };
   const saved=allowed()?this.assets.at(binding):null;
   const savedAsset=remove?null:this.assets.read(saved);
   if(remove||savedAsset){
    await verified();
    if(!allowed())return reply(403,{error:'media_scope_required'});
    if(res.destroyed)return;
    if(remove){
     if(!this.assets.remove(saved))return reply(404,{error:'asset_missing'});
     return reply(200,{deleted:true,sent:false});
    }
    if(save){
     const data=this.assets.metadata(saved,savedAsset);
     return reply(200,kind==='emoticon'?data:{data,sent:false});
    }
    return serveBytes(res,savedAsset,kind==='file');
   }
   if(save&&!this.assets.available())return reply(503,{error:'media_storage_unavailable'});
   const stopped=new Promise(resolve=>signal.addEventListener('abort',()=>resolve(null),{once:true}));
   let asset=await Promise.race([session.readMedia({account,position,kind,payload,signal,maxBytes:spec.max}),stopped]);
   if(res.destroyed)return;
   if(signal.aborted||session!==this.receive.session)return reply(503,{error:'read_interrupted'});
   if(!permitted())return reply(403,{error:scopeError});
   if(!Buffer.isBuffer(asset?.bytes)||asset.bytes.length===0)return reply(404,{error:'asset_missing'});
   if(asset.bytes.length>spec.max)return reply(413,{error:'asset_too_large'});
   if(kind==='emoticon'&&asset.mime===wxgfMime){
    const bytes=await this.previewWxgf(asset.bytes,spec.max,signal);
    await verified();
    if(res.destroyed)return;
    asset={bytes,mime:'image/png'};
    if(asset.bytes.length>spec.max)return reply(413,{error:'asset_too_large'});
   }
   if(!spec.mime.includes(asset.mime))return reply(415,{error:'unsupported_format'});
   if(save){
    const name=kind==='file'?payload.message.attachment?.name??'received-file':
     'received-'+kind+'.'+({'image/png':'png','image/gif':'gif','image/jpeg':'jpg','video/mp4':'mp4'})[asset.mime];
    const video=kind==='video'?videoInfo(asset.bytes):undefined;
    await verified();
    if(!allowed())return reply(403,{error:'media_scope_required'});
    if(res.destroyed)return;
    const row=this.assets.save(account,binding,kind,{...asset,name,video});
    const data=this.assets.metadata(row,{video});
    return reply(200,kind==='emoticon'?data:{data,sent:false});
   }
   serveBytes(res,asset);
  }catch(error){
   if(!res.destroyed){
    if(error.status)reply(error.status,{error:error.message});
    else if(['unsupportedWxgf','unsupported_video'].includes(error.message))reply(415,{error:'unsupported_format'});
    else if(error.message==='wxgfPreviewTooLarge')reply(413,{error:'asset_too_large'});
    else if(error.message==='media_storage_full')reply(429,{error:error.message});
    else if(error.message.startsWith('media_storage_'))reply(503,{error:error.message});
    else reply(503,{error:'media_read_failed'});
   }
  }
  finally{res.removeListener('close',closed);this.active--;if(write)this.saving.delete(binding);}
 }
}
module.exports={IncomingMedia,mediaTypes:types};
