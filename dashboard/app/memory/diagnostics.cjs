'use strict';
const fs=require('node:fs'),path=require('node:path');
const {MemoryTransport}=require('./transport.cjs');
async function checkLocalMemory({directory,db,makeWorker=o=>new MemoryTransport(o),now=Date.now}){
 const started=now(),steps=[];let phase='snapshot',worker,folder,result;
 const step=async(name,work)=>{phase=name;const at=now(),value=await work();steps.push({operation:name,elapsedMs:now()-at});return value;};
 try{
  await step('write_lock',()=>db.request('probe_write'));
  const snapshot=await step('snapshot',()=>db.request('snapshot'));
  const relative=path.relative(path.resolve(directory,'backups'),path.resolve(snapshot));
  if(!relative||relative.startsWith('..')||path.isAbsolute(relative)||path.dirname(relative)!=='.'||!fs.statSync(snapshot).isFile())throw Error('invalid_snapshot');
  const root=path.join(directory,'diagnostics');fs.mkdirSync(root,{recursive:true});folder=fs.mkdtempSync(path.join(root,'check-'));
  fs.copyFileSync(snapshot,path.join(folder,'memory.sqlite3'));worker=makeWorker({directory:folder});
  const cid=await step('open_space',()=>worker.request('open_space',{account:'wendi-local-diagnostic',kind:'private',chat:'diagnostic-only'}));
  const at=now(),text='本机诊断：记忆读写检查';
  await step('append',()=>worker.request('append',{cid,external_id:'diagnostic-user',role:'user',sender:'diagnostic-only',content:text,at,status:'received'}));
  const mid=await step('draft',()=>worker.request('append',{cid,external_id:'diagnostic-user',role:'assistant',sender:'diagnostic-only',content:'诊断回复',at:at+1,status:'draft'}));
  await step('receipt',()=>worker.request('receipt',{cid,mid,status:'sent'}));
  const rows=await step('recent',()=>worker.request('recent',{cid,sender:'diagnostic-only'}));
  if(rows.length!==2||rows[0].content!==text||rows[1].status!=='sent')throw Error('verification_failed');
  const hits=await step('search',()=>worker.request('search',{cid,sender:'diagnostic-only',query:'读写检查'}));if(hits.length!==1)throw Error('verification_failed');
  await step('reference',()=>worker.request('reference',{cid,sender:'diagnostic-only'}));
  await step('close',()=>worker.close());worker=null;
  worker=makeWorker({directory:folder});
  const restored=await step('restart',()=>worker.request('recent',{cid,sender:'diagnostic-only'}));if(restored.length!==2)throw Error('verification_failed');
  result={ok:true,steps,elapsedMs:now()-started,message:'本机记忆读写检查通过，用时'+((now()-started)/1000).toFixed(1)+'秒。只在备份副本写入测试记录，原聊天未修改，也没有调用AI或发送微信消息。'};
 }catch(e){
  const code=['memory_timeout','memory_closed','memory_start_timeout','memory_unavailable'].includes(e.code||e.message)?e.code||e.message:'memory_check_failed';
  const sqliteCode=Number.isInteger(e.sqliteCode)?e.sqliteCode:null,detail=sqliteCode!==null&&[5,6].includes(sqliteCode%256)?'数据库正在被占用。':sqliteCode===14?'数据文件暂时无法打开。':'';
  result={ok:false,phase,code,sqliteCode,steps,elapsedMs:now()-started,message:'本机记忆检查在“'+phase+'”这一步未完成。'+detail+'原始聊天保留，没有调用AI或发送微信消息。'};
 }finally{
  if(worker)await worker.close().catch(()=>{});
  // Remove only the exact files created inside our own new diagnostic folder.
  const root=path.resolve(directory,'diagnostics');
  if(folder&&path.dirname(path.resolve(folder))===root&&/^check-[A-Za-z0-9_-]+$/.test(path.basename(folder))&&!fs.lstatSync(folder).isSymbolicLink()){
   for(const name of ['memory.sqlite3','memory.sqlite3-wal','memory.sqlite3-shm'])try{fs.unlinkSync(path.join(folder,name));}catch{}
   try{fs.rmdirSync(folder);}catch{}
  }
 }
 return result;
}
module.exports={checkLocalMemory};
