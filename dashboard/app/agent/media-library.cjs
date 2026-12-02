'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const MAX=8*1024*1024;
const MAX_ROWS=1200;
const numberedLabel=/^收藏栏目([1-9]\d{0,8})$/u;
function identify(b){
 let kind,w,h;
 if(b.length>=24&&b.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex'))){kind='png';w=b.readUInt32BE(16);h=b.readUInt32BE(20);}
 else if(b.length>=14&&/^GIF8[79]a$/.test(b.toString('ascii',0,6))&&b.at(-1)===59){kind='gif';w=b.readUInt16LE(6);h=b.readUInt16LE(8);}
 else if(b.length>4&&b[0]===255&&b[1]===216){kind='jpeg';let i=2;while(i+3<b.length){if(b[i++]!==255)break;while(b[i]===255)i++;const marker=b[i++];if(marker===217||marker===218)break;const n=b.readUInt16BE(i);if(n<2||i+n>b.length)break;if([192,193,194].includes(marker)&&n>=8){h=b.readUInt16BE(i+3);w=b.readUInt16BE(i+5);break;}i+=n;}}
 if(!kind||!w||!h||w>4096||h>4096||w*h>16000000||b.length>MAX)throw Error('invalid_media');return {kind,width:w,height:h};
}
function label(v,cap){if(typeof v!=='string'||!v.trim()||v.length>cap||/[\p{Cc}\p{Cf}]/u.test(v))throw Error('invalid_label');return v.trim();}
function sourceInfo(raw){
 if(raw==null)return undefined;
 if(typeof raw!=='object'||Array.isArray(raw))throw Error('invalid_source');
 const name=label(raw.name,80),license=label(raw.license,100),author=label(raw.author,120);
 const url=label(raw.url,600),u=new URL(url);
 if(u.protocol!=='https:'||u.username||u.password||u.hash||raw.modified!==false)throw Error('invalid_source');
 return {name,license,author,url,modified:false};
}
class MediaLibrary{
 constructor(directory){this.root=directory;this.file=path.join(directory,'catalog.json');this.rows=[];if(fs.existsSync(this.file)){const b=fs.readFileSync(this.file);if(b.length>3*1024*1024)throw Error('invalid_catalog');const d=JSON.parse(b);if(d.version!==1||!Array.isArray(d.rows)||d.rows.length>MAX_ROWS)throw Error('invalid_catalog');const seen=new Set();this.rows=d.rows.map(r=>{if(!r||!/^([a-f0-9]{64})$/.test(r.id)||seen.has(r.id)||!['png','jpeg','gif'].includes(r.kind)||typeof r.enabled!=='boolean'||!Number.isInteger(r.width)||!Number.isInteger(r.height)||r.width<1||r.height<1||r.width>4096||r.height>4096||r.width*r.height>16000000)throw Error('invalid_catalog');seen.add(r.id);return {...r,label:label(r.label,80),tags:typeof r.tags==='string'?r.tags.slice(0,120):''};});}}
 list(){return this.rows.map(({id,label,tags,kind,enabled,width,height,source})=>({id,label,tags,kind,enabled,width,height,source:sourceInfo(source)}));}
 write(rows){fs.mkdirSync(this.root,{recursive:true});if(fs.existsSync(this.file))fs.copyFileSync(this.file,this.file+'.previous');fs.writeFileSync(this.file+'.writing',JSON.stringify({version:1,rows}));fs.renameSync(this.file+'.writing',this.file);this.rows=rows;}
 import(file,approved){if(approved!==true)throw Error('approval_required');const st=fs.lstatSync(file);if(st.isSymbolicLink()||!st.isFile()||st.size>MAX||st.size<14)throw Error('invalid_media');const b=fs.readFileSync(file);return this.addBytes(b,path.basename(file,path.extname(file)).slice(0,80),'',false);}
 nextCollectionNumber(){
  return 1+this.rows.reduce((max,row)=>Math.max(max,Number.isSafeInteger(row.collectionNumber)?row.collectionNumber:0,Number(numberedLabel.exec(row.label)?.[1]||0)),0);
 }
 addNumbered(b,sendable){
  const id=crypto.createHash('sha256').update(b).digest('hex'),row=this.rows.find(r=>r.id===id);
  const existingNumber=row&&(row.collectionNumber||Number(numberedLabel.exec(row.label)?.[1]));
  if(row&&!this.imageBytes(row).equals(b))throw Error('media_changed');
  if(existingNumber)return {duplicate:true,name:row.label,number:existingNumber,enabled:row.enabled};
  const number=this.nextCollectionNumber(),name='收藏栏目'+number;
  if(row){
   const tags=[row.tags,row.label].filter(Boolean).join('，').slice(0,120);
   this.write(this.rows.map(r=>r===row?{...r,collectionNumber:number,label:name,tags,enabled:r.enabled&&sendable}:r));
   return {name,number,enabled:row.enabled&&sendable};
  }
  this.addBytes(b,name,'微信收藏表情',sendable,number);
  return {name,number,enabled:sendable};
 }
 addBytes(b,name,tags,enabled,collectionNumber){if(!Buffer.isBuffer(b)||typeof enabled!=='boolean')throw Error('invalid_media');name=label(name,80);if(typeof tags!=='string'||tags.length>120||/[\p{Cc}\p{Cf}]/u.test(tags))throw Error('invalid_label');const info=identify(b),id=crypto.createHash('sha256').update(b).digest('hex');if(this.rows.some(r=>r.id===id))return {duplicate:true,id};if(this.rows.length>=MAX_ROWS)throw Error('library_full');fs.mkdirSync(this.root,{recursive:true});const target=path.join(this.root,id+'.'+info.kind);if(!fs.existsSync(target))fs.writeFileSync(target,b,{flag:'wx'});else if(!this.imageBytes({id,kind:info.kind}).equals(b))throw Error('media_changed');this.write([...this.rows,{id,label:name,tags,enabled,...(collectionNumber?{collectionNumber}:{}),...info,createdAt:Date.now()}]);return {duplicate:false,id};}
 importPack(manifest,approved,enable=false){
  if(approved!==true||typeof enable!=='boolean')throw Error('approval_required');
  const stat=fs.lstatSync(manifest);
  if(stat.isSymbolicLink()||!stat.isFile()||stat.size>100000)throw Error('invalid_pack');
  const pack=JSON.parse(fs.readFileSync(manifest,'utf8'));
  if(pack.version!==1||!Array.isArray(pack.rows)||pack.rows.length<1||pack.rows.length>32)throw Error('invalid_pack');
  const root=fs.realpathSync(path.dirname(manifest)),prepared=[],seen=new Set(this.rows.map(r=>r.id));let total=0,duplicates=0;
  for(const item of pack.rows){
   if(!item||typeof item.file!=='string'||!/^[a-zA-Z0-9_-]{1,90}\.(png|jpe?g|gif)$/i.test(item.file)||!/^([a-f0-9]{64})$/.test(item.sha256))throw Error('invalid_pack');
   const file=path.join(root,item.file),st=fs.lstatSync(file);
   if(st.isSymbolicLink()||!st.isFile()||st.size>MAX||st.size<14||(total+=st.size)>32*1024*1024)throw Error('invalid_pack');
   const b=fs.readFileSync(file),info=identify(b),id=crypto.createHash('sha256').update(b).digest('hex');
   if(id!==item.sha256)throw Error('media_changed');
   const name=label(item.label,80);
   if(typeof item.tags!=='string'||item.tags.length>120||/[\p{Cc}\p{Cf}]/u.test(item.tags))throw Error('invalid_pack');
   const source=sourceInfo(item.source);
   if(!source)throw Error('missing_source');
   if(seen.has(id)){duplicates++;continue;}
   seen.add(id);prepared.push({b,row:{id,label:name,tags:item.tags.trim(),enabled:enable,...info,source,createdAt:Date.now()}});
  }
  if(this.rows.length+prepared.length>MAX_ROWS)throw Error('library_full');
  // Validate every entry before writing a catalog; duplicate assets never change existing user choices.
  fs.mkdirSync(this.root,{recursive:true});
  for(const {b,row} of prepared){const target=path.join(this.root,row.id+'.'+row.kind);
   if(fs.existsSync(target)){const st=fs.lstatSync(target);if(st.isSymbolicLink()||!st.isFile()||st.size>MAX||crypto.createHash('sha256').update(fs.readFileSync(target)).digest('hex')!==row.id)throw Error('media_changed');}
   else fs.writeFileSync(target,b,{flag:'wx'});
  }
  if(prepared.length)this.write([...this.rows,...prepared.map(p=>p.row)]);
  return {imported:prepared.length,duplicates};
 }
 edit(raw){const old=this.rows.find(r=>r.id===raw?.id);if(!old||typeof raw.enabled!=='boolean'||typeof raw.tags!=='string'||raw.tags.length>120||/[\p{Cc}\p{Cf}]/u.test(raw.tags))throw Error('invalid_media');this.write(this.rows.map(r=>r.id===old.id?{...old,label:label(raw.label,80),tags:raw.tags.trim(),enabled:raw.enabled}:r));}
 imageBytes(r){if(!/^[a-f0-9]{64}$/.test(r.id)||!['png','jpeg','gif'].includes(r.kind))throw Error('invalid_media');const file=path.join(this.root,r.id+'.'+r.kind);const st=fs.lstatSync(file);if(st.isSymbolicLink()||!st.isFile()||st.size>MAX)throw Error('invalid_media');const b=fs.readFileSync(file);identify(b);if(crypto.createHash('sha256').update(b).digest('hex')!==r.id)throw Error('media_changed');return b;}
 enabledImage(id,allowGif=false){const r=this.rows.find(row=>row.id===id&&row.enabled===true&&sendableKind(row.kind,allowGif));if(!r)throw Error('missing_media');const bytes=this.imageBytes(r),info=identify(bytes);if(r.kind==='gif')require('./sticker-file.cjs').checkSticker(bytes);if(info.kind!==r.kind||info.width*info.height>4194304||Math.max(info.width,info.height)>4096)throw Error('invalid_media');return {bytes,kind:r.kind};}
 preview(id){const r=this.rows.find(row=>row.id===id);if(!r)throw Error('missing_media');return 'data:image/'+r.kind+';base64,'+this.imageBytes(r).toString('base64');}
}
function sendableKind(kind,allowGif=false){return kind==='png'||kind==='jpeg'||(allowGif&&kind==='gif');}
module.exports={MediaLibrary,identify,sendableKind};
