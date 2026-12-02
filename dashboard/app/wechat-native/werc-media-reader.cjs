'use strict';
const {randomUUID,createHash}=require('node:crypto');
const {identify}=require('../agent/media-library.cjs');
const sax=require('./vendor/sax-1.6.1/lib/sax.js');
const {gifPayload}=require('./emoticon-frames.cjs');
const originalMarker=Symbol('type-47 original');
const legacyHosts=new Set(['wxapp.tc.qq.com','vweixinf.tc.qq.com','vweixin.tc.qq.com']);

// Accept only the original resource declared on the emoji element. Never follow
// an address in chat text, a thumbnail, an encrypted variant or forwarded XML.
function stickerResource(xml){
 if(typeof xml!=='string'||xml.length>20000||/<!DOCTYPE|<!ENTITY/i.test(xml))return null;
 const stack=[];let attrs,roots=0;
 const parser=sax.parser(true,{strictEntities:true});
 parser.onopentag=tag=>{
  stack.push(tag.name);
  if(stack.length>24||(stack.length===1&&++roots>1))throw Error();
  if(stack.join('/')==='msg/emoji'||stack.join('/')==='emoji'){
   if(attrs)throw Error();
   attrs=tag.attributes;
  }
 };
 parser.onclosetag=()=>stack.pop();parser.onerror=e=>{throw e;};
 try{
  parser.write(xml).close();
  const raw=attrs?.cdnurl,md5=attrs?.md5;
  if(typeof raw!=='string'||raw.length>3000||/[\\\\#\x00-\x20\x7f]/u.test(raw)||!/^https?:\/\//i.test(raw)||!/^[a-f0-9]{32}$/i.test(md5||''))return null;
  const url=new URL(raw),legacy=legacyHosts.has(url.hostname);
  if(url.username||url.password||url.port||!legacy&&!url.hostname.endsWith('.qpic.cn')&&!url.hostname.endsWith('.weixin.qq.com'))return null;
  if(!legacy)url.protocol='https:';
  return Object.freeze({[originalMarker]:true,url:url.href,md5:md5.toLowerCase()});
 }catch{return null;}
}

async function readStickerOriginal(source,signal,check,fetchSticker=fetch){
 if(source?.[originalMarker]!==true)throw Error('sticker_source_unavailable');
 check();signal.throwIfAborted();
 const res=await fetchSticker(source.url,{method:'GET',redirect:'error',credentials:'omit',referrerPolicy:'no-referrer',signal:AbortSignal.any([signal,AbortSignal.timeout(10000)])});
 if(res.status!==200){await res.body?.cancel().catch(()=>{});throw Object.assign(Error('sticker_original_http'),{status:res.status});}
 const bytes=await limited(res,specs.get('emoticon').limit,check);
 const payload=gifPayload(bytes);
 // Some original GIFs carry transport bytes after their validated trailer.
 // Require the declared digest of either the exact response or its complete GIF.
 if(createHash('md5').update(bytes).digest('hex')!==source.md5&&createHash('md5').update(payload).digest('hex')!==source.md5)throw Error('sticker_hash_mismatch');
 identify(payload);
 check();return payload;
}

const specs=new Map([
 ['image',{mime:'image/png',limit:8*1024**2}],
 ['emoticon',{mime:'image/gif',limit:2*1024**2}],
 ['file',{mime:'application/octet-stream',limit:8*1024**2}],
 ['video',{mime:'video/mp4',limit:16*1024**2}],
]);
async function limited(response,limit,check){
 const reader=response.body?.getReader();
 if(!reader)throw Error('empty_response');
 const chunks=[];let length=0;
 try{
  if(Number(response.headers.get('content-length'))>limit)throw Error('too_large');
  check();for(;;){
   const {value,done}=await reader.read();check();if(done)break;
   length+=value.byteLength;if(length>limit)throw Error('too_large');
   chunks.push(Buffer.from(value));
  }
  check();if(!length)throw Error('empty_response');
  return Buffer.concat(chunks,length);
 }finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
}
async function readNativeMedia({origin,accountId,token,fetchImpl,fetchSticker},position,kind,signal,check,original,diagnose=()=>{}){
 const spec=specs.get(kind);
 if(!spec||!Number.isSafeInteger(position)||position<1||typeof check!=='function')throw Error('invalid_media');
 const url=new URL('/api/v1/messages/native/'+position+'/'+kind,origin);
 url.search=new URLSearchParams({account_id:accountId});
 const timeout=AbortSignal.any([signal,AbortSignal.timeout(51000)]);
 const request=async(method)=>{
  check();const headers={Authorization:'Bearer '+token,Accept:method==='GET'?spec.mime:'application/json'};
  let body;if(method==='POST'&&kind==='emoticon'){body=JSON.stringify({account_id:accountId,request_id:randomUUID()});headers['Content-Type']='application/json';}
  const res=await fetchImpl(url,{method,headers,body,redirect:'error',signal:timeout});
  if(res.status!==200){await res.body?.cancel().catch(()=>{});throw Object.assign(Error('media_http'),{status:res.status});}
  return res;
 };
 let response,meta;
 try{response=await request('GET');}catch(e){
  const canReadOriginal=err=>kind==='emoticon'&&original?.[originalMarker]===true&&[404,415].includes(err.status);
  const readOriginal=async err=>{
   diagnose({stage:'original_request',nativeHttpStatus:err.status});
   return readStickerOriginal(original,timeout,check,fetchSticker);
  };
  if(e.status!==404){if(canReadOriginal(e))return readOriginal(e);throw e;}
  let created;try{created=await request('POST');}catch(err){if(canReadOriginal(err))return readOriginal(err);throw err;}
  const reply=JSON.parse((await limited(created,32768,check)).toString('utf8'));
  meta=reply.data;
  if(reply.sent===true||(kind!=='emoticon'&&reply.sent!==false)||meta?.account_id!==accountId||
      !/^[a-f0-9]{64}$/i.test(meta.sha256)||!Number.isSafeInteger(meta.size)||meta.size<1||meta.size>spec.limit)throw Error('asset_mismatch');
  response=await request('GET');
 }
 const mime=response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
 const allowedSticker=kind==='emoticon'&&['image/gif','image/png','image/jpeg','application/octet-stream'].includes(mime);
 if(mime!==spec.mime&&!allowedSticker){await response.body?.cancel().catch(()=>{});throw Error('unexpected_media_type');}
 const bytes=await limited(response,spec.limit,check);
 if(meta&&(meta.size!==bytes.length||createHash('sha256').update(bytes).digest('hex')!==meta.sha256.toLowerCase()))throw Error('asset_mismatch');
 if(kind==='image'||kind==='emoticon'){
  const actual=identify(kind==='emoticon'?gifPayload(bytes):bytes).kind;
  if(kind==='image'&&actual!=='png'||kind==='emoticon'&&!['gif','png','jpeg'].includes(actual))throw Error('unexpected_media_type');
 }
 return bytes;
}
module.exports={readNativeMedia,stickerResource};
