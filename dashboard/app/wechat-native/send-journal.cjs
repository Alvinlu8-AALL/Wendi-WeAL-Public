'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const hash=v=>crypto.createHash('sha256').update(JSON.stringify(v)).digest('hex');
const failure=code=>Object.assign(Error(code),{code});
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(v);
const lockDelay=new Int32Array(new SharedArrayBuffer(4));
const statuses=['submitting','native_confirmed','native_failed','unknown','not_submitted'];
// An audit/duplicate guard, never a replay queue. No message bodies or raw account IDs.
class SendJournal{
 constructor(directory,account,{now=Date.now,maxRows=4096,maxBytes=2097152}={}){
  this.now=now;this.maxRows=maxRows;this.maxBytes=maxBytes;this.accountHash=hash(account);
  this.file=path.join(directory,'send-journal-'+this.accountHash.slice(0,16)+'.json');this.rows=[];this.queuedKeys=new Set();this.receipts=new Map();this.broken=false;
  try{
   fs.mkdirSync(directory,{recursive:true});
   if(fs.existsSync(this.file)){
    if(fs.statSync(this.file).size>maxBytes)throw 0;
    const record=JSON.parse(fs.readFileSync(this.file,'utf8'));
    if(record.version!==1||record.accountHash!==this.accountHash||!Array.isArray(record.rows)||record.rows.length>maxRows)throw 0;
    const keys=new Set();
    for(const r of record.rows){
     if(Object.keys(r).sort().join(',')!=='chatHash,createdAt,key,kind,partCount,partIndex,payloadHash,status,updatedAt'||!hex(r.key)||!hex(r.chatHash)||!hex(r.payloadHash)||!['text','image','quote'].includes(r.kind)||!statuses.includes(r.status)||!Number.isInteger(r.partIndex)||!Number.isInteger(r.partCount)||r.partIndex<0||r.partCount<1||r.partIndex>=r.partCount||!Number.isFinite(r.createdAt)||!Number.isFinite(r.updatedAt)||keys.has(r.key))throw 0;
     keys.add(r.key);
    }
    this.rows=record.rows;
    const bindings=record.receipts||[];
    if(!Array.isArray(bindings)||bindings.length>this.rows.length)throw 0;
    const ids=new Set();
    for(const pair of bindings){
     if(!Array.isArray(pair)||pair.length!==2||!keys.has(pair[0])||!uuid(pair[1])||this.receipts.has(pair[0])||ids.has(pair[1]))throw 0;
     this.receipts.set(pair[0],pair[1]);ids.add(pair[1]);
    }
    const queuedKeys=new Set(Array.isArray(record.queuedKeys)?record.queuedKeys:[]);
    for(const row of this.rows)if(row.status==='unknown'&&queuedKeys.has(row.key))this.queuedKeys.add(row.key);
    if(this.rows.some(r=>r.status==='submitting')){this.rows=this.rows.map(r=>r.status==='submitting'?{...r,status:'unknown',updatedAt:now()}:r);this.save();}
   }
  }catch(e){this.markBroken('open',e);}
 }
 markBroken(operation,cause){
  this.broken=true;
  const code=['EPERM','EACCES','EBUSY','ENOSPC','EROFS','EIO','ENOENT','EMFILE','ENFILE'].includes(cause?.code)?cause.code:'unavailable';
  this.lastFailure??={operation,code};
 }
 save(){
  if(this.broken)throw failure('send_journal_unavailable');
  const bytes=JSON.stringify({version:1,accountHash:this.accountHash,rows:this.rows,queuedKeys:[...this.queuedKeys],receipts:[...this.receipts]});
  if(Buffer.byteLength(bytes)>this.maxBytes){this.markBroken('capacity');throw failure('send_journal_unavailable');}
  const tmp=this.file+'.'+crypto.randomBytes(8).toString('hex')+'.tmp';let fd,operation='create';
  try{
   fd=fs.openSync(tmp,'wx');operation='write';fs.writeFileSync(fd,bytes);
   operation='sync';fs.fsyncSync(fd);operation='close';fs.closeSync(fd);fd=undefined;
   operation='replace';
   for(let attempt=0;;attempt++){
    try{fs.renameSync(tmp,this.file);break;}
    catch(e){
     if(attempt>=3||!['EPERM','EBUSY','EACCES'].includes(e.code))throw e;
     // Reuse the already-synced snapshot. Never retry the WeChat submission.
     Atomics.wait(lockDelay,0,0,10*(attempt+1));
    }
   }
  }catch(e){this.markBroken(operation,e);throw failure('send_journal_unavailable');}
  finally{if(fd!==undefined)try{fs.closeSync(fd);}catch{}try{fs.unlinkSync(tmp);}catch{}}
 }
 async send({chatId,messageId,kind,partIndex=0,partCount=1,payload},submit){
  if(this.broken)throw failure('send_journal_unavailable');
  if(typeof chatId!=='string'||typeof messageId!=='string'||!['text','image','quote'].includes(kind)||!Number.isInteger(partIndex)||!Number.isInteger(partCount)||partIndex<0||partCount<1||partIndex>=partCount)throw failure('send_journal_unavailable');
  const key=hash([this.accountHash,chatId,messageId,partIndex]),payloadHash=hash([key,kind,partCount,payload]);
  const previous=this.rows.find(r=>r.key===key);
  if(previous)throw failure(previous.payloadHash===payloadHash?'send_already_recorded':'send_journal_conflict');
  // Keep unresolved outcomes even when the bounded confirmed-history buffer fills.
  if(this.rows.length>=this.maxRows){const i=this.rows.findIndex(r=>['native_confirmed','not_submitted'].includes(r.status));if(i<0){this.lastFailure={operation:'capacity',code:'unavailable'};throw failure('send_journal_unavailable');}const [old]=this.rows.splice(i,1);this.queuedKeys.delete(old.key);this.receipts.delete(old.key);}
  const row={key,chatHash:hash([this.accountHash,chatId]),payloadHash,kind,partIndex,partCount,createdAt:this.now(),updatedAt:this.now(),status:'submitting'};
  this.rows.push(row);this.save();
  let result;
  try{result=await submit(id=>{
   if(!uuid(id)||this.receipts.has(key)||[...this.receipts.values()].includes(id))throw failure('send_receipt_conflict');
   this.receipts.set(key,id);this.save();
  });}
  catch(e){row.status=e.code==='reply_origin_changed'||(kind==='image'&&['picture_unavailable','picture_channel_unavailable'].includes(e.code))||(kind==='quote'&&e.code==='quote_source_unavailable')?'not_submitted':'unknown';row.updatedAt=this.now();this.save();throw e;}
  if(result?.nativeConfirmed===true){
   row.status='native_confirmed';this.receipts.delete(key);
  }else if(result?.nativeFailed===true&&this.receipts.has(key))row.status='native_failed';
  else{
   row.status='unknown';
   if(result?.queuedUnconfirmed===true)this.queuedKeys.add(key);
  }
  row.updatedAt=this.now();this.save();
  return result;
 }
 pendingReceipts(){
  const jobs=[],length=this.rows.length;
  const last=this.rows.findIndex(r=>r.key===this.lastCheckedReceipt);
  const start=last<0?length-1:last-1+length;
  for(let i=0;i<length&&jobs.length<10;i++){
   const row=this.rows[(start-i+length)%length],id=this.receipts.get(row.key);
   if(row.status==='unknown'&&id)jobs.push({key:row.key,id});
  }
  if(jobs.length)this.lastCheckedReceipt=jobs.at(-1).key;
  return jobs;
 }
 applyReceipt(key,id,result){
  const row=this.rows.find(r=>r.key===key);
  if(row?.status!=='unknown'||this.receipts.get(key)!==id)return;
  if(result?.nativeConfirmed===true){row.status='native_confirmed';this.receipts.delete(key);this.queuedKeys.delete(key);}
  else if(result?.nativeFailed===true){row.status='native_failed';this.queuedKeys.delete(key);}
  else if(result?.queuedUnconfirmed===true&&!this.queuedKeys.has(key))this.queuedKeys.add(key);
  else return;
  row.updatedAt=this.now();this.save();
 }
 // Project only exact text for which this account's journal has submission evidence.
 // This is a read-only view; it never promotes a receipt or resends a bubble.
 contextText(chatId,messageId,content,asOf,status){
  if(status!=='sent')return this.submittedText(chatId,messageId,content,asOf);
  // Imported and older confirmed messages may predate this journal. SQLite has
  // already checked their message timestamp. For a tracked multipart reply use
  // only bubbles that had started submission when the incoming message arrived.
  const key=index=>hash([this.accountHash,chatId,messageId,index]);
  const firstKey=key(0),first=this.rows.find(row=>row.key===firstKey);
  if(!first)return {content,status};
  if(first.createdAt>asOf)return null;
  const lastKey=key(first.partCount-1);
  if(first.partCount===1||this.rows.some(row=>row.key===lastKey&&row.createdAt<=asOf))return {content,status};
  return this.submittedText(chatId,messageId,content,asOf);
 }
 submittedText(chatId,messageId,content,asOf=Infinity){
  if(this.broken||typeof content!=='string'||!content.trim())return null;
  let rest=content,allConfirmed=true,partCount;
  const parts=[];
  for(let index=0;index<(partCount??1);index++){
   const key=hash([this.accountHash,chatId,messageId,index]),row=this.rows.find(r=>r.key===key);
   if(!row||row.createdAt>asOf||!['text','quote'].includes(row.kind)||row.partIndex!==index||
      (partCount!==undefined&&row.partCount!==partCount)||
      (row.status!=='native_confirmed'&&!this.queuedKeys.has(key)))break;
   partCount=row.partCount;
   const matches=text=>hash([key,row.kind,partCount,text])===row.payloadHash;
   const candidates=[rest];
   if(index>0&&/^[，。！？、；：,.!?]/u.test(rest))candidates.push(rest.replace(/^[，。！？、；：,.!?]+\s*/u,''));
   let part='',remainder='';
   for(const candidateText of candidates){
    if(matches(candidateText)){part=candidateText;break;}
    if(partCount===1)break;
    // Drafts created before individual bubbles were separated may retain boundary punctuation.
    // Only a byte-exact payload match is evidence, even for a partial submission.
    const chars=Array.from(candidateText.slice(0,1800));
    for(let n=1,candidate='';n<=chars.length&&n<=900;n++){
     candidate+=chars[n-1];
     if(matches(candidate)){part=candidate;remainder=candidateText.slice(candidate.length);break;}
    }
    if(part)break;
   }
   if(!part)break;
   parts.push(part);
   if(row.status!=='native_confirmed')allConfirmed=false;
   rest=remainder.trimStart();
  }
  return parts.length?{content:parts.join('\n\n'),status:allConfirmed?'sent':'submitted'}:null;
 }
 matchesChat(chatHash,chatId){return chatHash===hash([this.accountHash,chatId]);}
 snapshot(){
  if(this.broken)throw failure('send_journal_unavailable');
  return this.rows.slice(-10).reverse().map(({key,chatHash,kind,partIndex,partCount,status,updatedAt})=>({
   chatHash,kind,partIndex,partCount,updatedAt,
   status:status==='native_failed'?'unknown':this.queuedKeys.has(key)?'queued_unconfirmed':status,
   ...status==='native_failed'?{evidence:status}:{}
  }));
 }
}
module.exports={SendJournal};
