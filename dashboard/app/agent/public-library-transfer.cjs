'use strict';
const fs=require('node:fs'),path=require('node:path'),{randomUUID}=require('node:crypto');
const {PublicLibrary,readRows}=require('./public-library.cjs');
const {issue,bytesFrom,parseData,atomicWrite}=require('./public-library-file.cjs');
const sameContent=r=>JSON.stringify([r.title,r.url,r.content]);
function prepare(store,rows,mode){
 const existing=store.list(),byId=new Map(existing.map(r=>[r.id,r]));
 if(mode==='restore'){
  const ids=new Set(rows.map(r=>r.id));
  const removed=existing.filter(r=>!ids.has(r.id)).map(r=>r.title);
  const details=rows.map(row=>{
   const old=byId.get(row.id);
   const status=!old?'add':sameContent(old)===sameContent(row)&&old.enabled===row.enabled?'same':'replace';
   return {row,status};
  });
  const changed=store.damaged||JSON.stringify(existing)!==JSON.stringify(rows);
  return {details,removed,rows,changed};
 }
 const contents=new Set(existing.map(sameContent)),merged=[...existing],details=[];
 for(const row of rows){
  const old=byId.get(row.id),key=sameContent(row);
  const status=old&&sameContent(old)!==key?'conflict':contents.has(key)?'same':'add';
  if(status==='add'){merged.push(row);byId.set(row.id,row);contents.add(key);}
  details.push({row,status});
 }
 if(merged.length>30)throw issue('public_library_full');
 return {details,removed:[],rows:merged,changed:merged.length!==existing.length};
}
function createSourceTransfers({dataDir,chooseSourceFile,chooseSourceExport,confirmSourceRestore,stopForRestore,setLibrary}){
 const directory=path.join(dataDir,'公开资料');let pending=null;
 function current(mode){return new PublicLibrary(directory,{allowDamaged:mode==='restore'});}
 async function preview(mode,previous){
  pending=null;
  if(!['merge','restore'].includes(mode)||previous&&mode!=='restore')throw issue('source_bad_mode');
  const file=previous?path.join(directory,'library.json.previous'):await chooseSourceFile(mode);
  if(!file)return {ok:true,canceled:true};
  let bytes;try{bytes=bytesFrom(file);}catch(e){if(previous&&e.code==='ENOENT')throw issue('source_no_previous');throw e;}
  const store=current(mode),plan=prepare(store,readRows(parseData(bytes),mode==='restore'),mode);
  const token=randomUUID();
  pending={token,mode,plan,revision:store.revision};
  return {ok:true,preview:{token,mode,changed:plan.changed,damaged:store.damaged,currentCount:store.damaged?null:store.rows.length,
   total:plan.rows.length,removed:plan.removed,details:plan.details.map(({row,status})=>({title:row.title,url:row.url,content:row.content,enabled:row.enabled,status}))}};
 }
 async function commit({token,shared}){
  if(!pending||pending.token!==token)throw issue('source_stale');
  if(shared!==true)throw issue('public_confirmation_required');
  const {plan,mode,revision}=pending;pending=null;
  const store=current(mode);if(store.revision!==revision)throw issue('source_stale');
  if(!plan.changed)return {ok:true,unchanged:true};
  if(mode==='restore'){
   if(!await confirmSourceRestore({current:store.damaged?null:store.rows.length,total:plan.rows.length,removed:plan.removed.length,enabled:plan.rows.filter(r=>r.enabled).length}))return {ok:true,canceled:true};
   if(current(mode).revision!==revision)throw issue('source_stale');
   await stopForRestore();
  }
  store.write(plan.rows,{restore:mode==='restore'});setLibrary(store);
  return {ok:true,stopped:mode==='restore',added:plan.details.filter(r=>r.status==='add').length,count:plan.rows.length};
 }
 async function exportFile(){
  const file=await chooseSourceExport();if(!file)return {ok:true,canceled:true};
  const protectedRoot=fs.realpathSync(dataDir),dest=path.join(fs.realpathSync(path.dirname(file)),path.basename(file));
  const relative=path.relative(protectedRoot,dest);
  if(path.extname(dest).toLowerCase()!=='.json'||(!path.isAbsolute(relative)&&relative!=='..'&&!relative.startsWith('..'+path.sep)))throw issue('source_export_path');
  const rows=current('merge').list();
  atomicWrite(dest,Buffer.from(JSON.stringify({format:'wendi-public-sources',version:1,rows},null,2)+'\n'));
  return {ok:true,count:rows.length};
 }
 return {preview,commit,exportFile,cancel(){pending=null;}};
}
function transferError(e){
 if(e.code==='invalid_public_row')return '第 '+e.row+' 份资料未通过校验。请检查标题、公开 HTTPS 来源和正文，移除私人信息后再导入。';
 const messages={source_stale:'资料或预览已经变化，请重新预览。',source_file_changed:'读取期间文件发生变化，请重新选择。',public_library_full:'合并后会超过 30 份。请减少导入条目后再试。',invalid_public_library:'资料文件格式无效。备份恢复需要包含完整条目标识与启用状态的温迪资料库。',source_no_previous:'还没有上一版资料库备份。',source_file_size:'请选择 1 MB 以内的普通资料文件。',source_invalid_json:'文件不是有效的 UTF-8 JSON。',public_confirmation_required:'请先确认所选资料可向授权聊天公开共享。',source_export_path:'请在温迪运行数据目录以外选择一个 JSON 文件。'};
 return messages[e.code]||'公开资料操作未完成，请检查文件、格式或目录写入权限。';
}
module.exports={createSourceTransfers,transferError};
