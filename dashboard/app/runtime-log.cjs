'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {failureDetails}=require('./ai/failure.cjs');
const stages=new Set('idle available probing connecting listening reconnecting paused stopping cleanup_pending fixed_sent sending thinking'.split(' '));
const receipts=new Set('submitting not_submitted unknown queued_unconfirmed native_confirmed'.split(' '));
const number=(v,max=Number.MAX_SAFE_INTEGER)=>Number.isSafeInteger(v)&&v>=0&&v<=max?v:null;
function clock(v){
 const ms=typeof v==='number'?v:typeof v==='string'?Date.parse(v):NaN;
 return Number.isFinite(ms)&&ms>0&&ms<8640000000000000?new Date(ms).toISOString():null;
}
function connection(v,knownCodes){
 if(!stages.has(v?.stage))return null;
 return {source:'wechat',status:v.stage,connected:v.connected===true,code:v.error?(knownCodes&&Object.hasOwn(knownCodes,v.error)?v.error:'unknown_error'):null};
}
function diagnostic(v){
 if(typeof v?.result!=='string'||!v.result)return null;
 return {source:'model',status:v.result==='success'?'success':'failed',at:clock(v.at),http:number(v.httpStatus,599),ms:number(v.elapsedMs),...failureDetails(v)};
}
function append(dir,row){
 if(!row)return;
 const file=path.join(dir,'runtime.ndjson');
 try{
   fs.mkdirSync(dir,{recursive:true});
   if((fs.statSync(file,{throwIfNoEntry:false})?.size||0)>262144)fs.renameSync(file,file+'.previous');
   fs.appendFileSync(file,JSON.stringify(row)+'\n','utf8');
 }catch{/* Diagnostics must never stop message processing. */}
}
function trackConnection(dir,knownCodes){
 let previous='';
 return (v,time)=>{
   const row=connection(v,knownCodes);if(!row)return;
   const signature=JSON.stringify(row);
   if(signature!==previous){previous=signature;append(dir,{...row,at:clock(time)});}
 };
}
async function readLogs(dir,source='all'){
 if(!['all','wechat','model','send'].includes(source))throw Error('invalid_log_source');
 const native=path.join(dir,'微信原生连接'),ai=path.join(dir,'AI 本机连接','请求诊断');
 const rows=[], issues=new Set();
 async function read(file,limit,parse=JSON.parse){
   try{const st=await fs.promises.stat(file);if(st.size>limit)throw Error('size');return parse(await fs.promises.readFile(file,'utf8'));}
   catch(e){if(e.code!=='ENOENT')issues.add(file.startsWith(native)?'wechat':'model');return null;}
 }
 async function history(folder,src){
   for(const suffix of ['.previous','']){
    const lines=await read(path.join(folder,'runtime.ndjson'+suffix),300000,text=>text.trim().split('\n'));
    for(const line of lines||[]){try{const v=JSON.parse(line),at=clock(v.at);if(!at)continue;
      if(src==='model'){const row=diagnostic(v.http!==undefined?{...v,result:v.status,at,httpStatus:v.http,elapsedMs:v.ms}:v);if(row)rows.push(row);}
      else if(stages.has(v.stage||v.status))rows.push({source:src,at,status:v.stage||v.status,connected:v.connected===true});
    }catch{if(line)issues.add(src);}}
   }
 }
 if(source==='all'||source==='wechat'){
   await history(native,'wechat');
   const v=await read(path.join(native,'latest.json'),262144),row=connection(v);
   if(row&&clock(v.time)&&!rows.some(r=>r.source==='wechat'))rows.push({...row,at:clock(v.time)});
 }
 if(source==='all'||source==='model'){
   await history(ai,'model');
   const v=diagnostic(await read(path.join(ai,'latest.json'),8192));
   // The detailed latest record can reclassify an older, generic runtime row.
   // Prefer it for the same request; never replace a separate usage row.
   if(v?.at){const i=rows.findIndex(r=>r.source==='model'&&r.at===v.at&&r.status!=='usage');if(i>=0)rows[i]=v;else rows.push(v);}
   const usage=await read(path.join(ai,'usage-recent.json'),131072);
   if(Array.isArray(usage))for(const u of usage){if(clock(u.at))rows.push({source:'model',at:clock(u.at),status:'usage',tokens:number(u.usage?.prompt_tokens),out:number(u.usage?.completion_tokens)});}
 }
 if(source==='all'||source==='send'){
   let files=[];try{files=await fs.promises.readdir(native);}catch(e){if(e.code!=='ENOENT')issues.add('send');}
   for(const name of files.filter(f=>/^send-journal-[a-f0-9]{16}\.json$/.test(f))){
     const v=await read(path.join(native,name),8*1024*1024);
     if(!Array.isArray(v?.rows))continue;
     const queued=new Set(Array.isArray(v.queuedKeys)?v.queuedKeys:[]);
     for(const r of v.rows){if(receipts.has(r?.status)&&clock(r.updatedAt))rows.push({source:'send',at:clock(r.updatedAt),status:r.status==='unknown'&&queued.has(r.key)?'queued_unconfirmed':r.status,part:number(r.partIndex,9999),total:number(r.partCount,10000)});}
   }
 }
 rows.sort((a,b)=>b.at.localeCompare(a.at));
 return {rows:rows.slice(0,200),partial:issues.size>0};
}
module.exports={trackConnection,diagnostic,append,readLogs};
