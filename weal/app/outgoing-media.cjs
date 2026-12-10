'use strict';
const {createHash,randomUUID}=require('node:crypto');
const fail=(status,message)=>Object.assign(Error(message),{status});
const maxImage=8*1024*1024;
function imageKind(bytes){
 if(bytes.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex')))return 'png';
 if(bytes[0]===255&&bytes[1]===216&&bytes[2]===255)return 'jpeg';
 if(['GIF87a','GIF89a'].includes(bytes.toString('ascii',0,6)))return 'gif';
 return null;
}
class OutgoingMedia{
 constructor(){this.assets=new Map();this.pending=0;}
 prune(){for(const [id,a] of this.assets)if(a.expires<=Date.now())this.assets.delete(id);}
 async upload(req,account,gif,check){
  if(this.pending>=2)throw fail(429,'upload_busy');
  this.pending++;try{
   const type=req.headers['content-type']||'';
   if(!type.startsWith('multipart/form-data;'))throw fail(415,'multipart_required');
   const max=gif?1048576:maxImage,chunks=[];let n=0;
   for await(const chunk of req){n+=chunk.length;if(n>max+8192)throw fail(413,'asset_too_large');chunks.push(chunk);}
   let form;try{form=await new Response(Buffer.concat(chunks),{headers:{'Content-Type':type}}).formData();}catch{throw fail(400,'invalid_upload');}
   const files=form.getAll('file');if(files.length!==1||typeof files[0]?.arrayBuffer!=='function'||files[0].size>max)throw fail(400,'invalid_asset');
   const bytes=Buffer.from(await files[0].arrayBuffer()),kind=imageKind(bytes);
   if(!kind||(kind==='gif')!==gif)throw fail(415,'unsupported_media');
   if(!check())throw fail(403,'session_changed');
   this.prune();let size=bytes.length;for(const asset of this.assets.values())size+=asset.bytes.length;
   if(size>32*1024*1024||this.assets.size>=100)throw fail(429,'asset_capacity');
   const id=randomUUID(),expires=Date.now()+300000,hash=createHash('sha256').update(bytes).digest('hex');
   this.assets.set(id,{account,bytes,kind,expires});
   return {sent:false,data:{id,account_id:account,expires_at:new Date(expires).toISOString(),[gif?'sha256':'source_sha256']:hash}};
  }finally{this.pending--;}
 }
 get(account,id,kind){
  const row=this.saved?.byId(account,id);
  if(row&&((kind==='image'&&row.kind==='image_upload')||(kind==='emoticon'&&row.kind==='emoticon'))){
   const asset=this.saved.read(row);
   if(asset&&(kind==='image'?asset.mime==='image/png':asset.mime==='image/gif'))return {account,bytes:asset.bytes,kind:kind==='image'?'png':'gif'};
  }
  // Keep already issued legacy development assets usable until their expiry.
  this.prune();const asset=this.assets.get(id);return asset?.account===account&&(asset.kind==='gif')===(kind==='emoticon')?asset:null;
 }
}
module.exports={OutgoingMedia};
