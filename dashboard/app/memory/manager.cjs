 'use strict';
const path=require('node:path'),fs=require('node:fs'),crypto=require('node:crypto');
const {isContextReset,quoteData}=require('../ai/context.cjs');
const {ReadTools,visibleReply}=require('../agent/read-tools.cjs');
const {Encyclopedia,requestedQuery}=require('../agent/encyclopedia.cjs');
const {createSourceTransfers,transferError}=require('../agent/public-library-transfer.cjs');
const {PublicLibrary,requestedSource}=require('../agent/public-library.cjs');
const {groupMapping,assignGroupRecords}=require('./group-import.cjs');
const {MemoryTransport}=require('./transport.cjs');
const {checkLocalMemory}=require('./diagnostics.cjs');
const {pendingObservation}=require('../documents/reader.cjs');
const {createOrganizer}=require('./organizer.cjs');
const {loadPair}=require('../wechat-native/manager.cjs');
const {WINDOW_MS,MAX_ROWS}=require('../wechat-native/group-scene.cjs');
const {PRIVATE_WINDOW_MS,liveRows,memoryScope,permitsMemoryTool,previousTopicRequest}=require('../ai/evidence-age.cjs');
function createMemoryManager({dataDir,connectionDir=dataDir,safeStorage,getStatus,confirmClear,stopWechat,chooseImport,exportBackup,chooseRestore,confirmRestore,confirmDeleteMemory,confirmMergeMemory,confirmDeleteSource,chooseSourceFile,chooseSourceExport,confirmSourceRestore,checkReadAgent,encyclopedia=new Encyclopedia(),makeMemoryTransport=o=>new MemoryTransport(o)}){
 let worker,closing=false,checking=false;
 const settingsFile=path.join(dataDir,'聊天记忆','settings.json');
 let readAgent=true;
 let encyclopediaEnabled=false;try{encyclopediaEnabled=JSON.parse(fs.readFileSync(settingsFile,'utf8')).encyclopediaEnabled===true;}catch{}
 try{readAgent=JSON.parse(fs.readFileSync(settingsFile,'utf8')).readAgent!==false;}catch{}
 let intervalMinutes=30,recentLimit=24;try{const s=JSON.parse(fs.readFileSync(settingsFile,'utf8'));if(Number.isInteger(s.intervalMinutes)&&s.intervalMinutes>=10&&s.intervalMinutes<=1440)intervalMinutes=s.intervalMinutes;if(Number.isInteger(s.recentLimit)&&s.recentLimit>=4&&s.recentLimit<=100)recentLimit=s.recentLimit;}catch{}
 let automatic=true;
 try{automatic=JSON.parse(fs.readFileSync(settingsFile,'utf8')).automatic!==false;}catch{}
 let enabled=true;try{enabled=JSON.parse(fs.readFileSync(settingsFile,'utf8')).enabled===true;}catch{if(fs.existsSync(settingsFile))enabled=false;}
 const sessions=new Set();let importPreview=null;const toolTrace=[];
 let publicLibrary,sourceBusy=false;const library=()=>publicLibrary??=new PublicLibrary(path.join(dataDir,'公开资料'));
 const sourceTransfers=createSourceTransfers({dataDir,chooseSourceFile,chooseSourceExport,confirmSourceRestore,setLibrary:store=>{publicLibrary=store;},
  stopForRestore:async()=>{organizer.cancel();encyclopedia.cancel();await stopWechat();sessions.clear();}});
 const permitted=job=>{const status=getStatus(),p=status.permissions;if(!enabled||(!automatic&&!job.manual)||!status.connected||!p)return false;const row=p.chats.find(r=>r.id===job.chatId);return row?row.enabled===true:p.mode==='all';};
 const organizer=createOrganizer({directory:path.join(dataDir,'聊天记忆'),connectionDir:path.join(connectionDir,'AI 本机连接'),safeStorage,db:()=>db(),allowed:permitted,getIntervalMinutes:()=>intervalMinutes});

 // Replace a terminated worker only for a subsequent operation. Never replay a
 // failed database write, restore, import or message send with an unknown result.
 const db=()=>{if(closing)throw Error('memory_closed');if(!worker||worker.closed)worker=makeMemoryTransport({directory:path.join(dataDir,'聊天记忆')});return worker;};
 async function warmup(){if(enabled)await db().ready;}
 function chats(){const p=getStatus().permissions;if(!p)return [];const map=new Map();for(const row of p.chats||[])map.set(row.id,row);for(const row of p.recent||[]){const old=map.get(row.id);map.set(row.id,{...old,...row,enabled:old?.enabled===true});}return [...map.values()];}
 async function target(id){const row=chats().find(r=>r.id===id);if(!row)throw Error('unknown_chat');const pair=loadPair(connectionDir,safeStorage);const cid=await db().request('open_space',{account:pair.account,kind:row.kind,chat:row.id});return {row,cid};}
 return {
 warmup,
 agentTools(session,check){
  if(!enabled||!readAgent||!session||!sessions.has(session))return null;
  const verify=()=>{check();if(!sessions.has(session)||!permitted({chatId:session.chatId,manual:true}))throw Error('permission_revoked');};
  const scoped={async request(op,p){verify();if(await db().request('revision',{cid:session.cid})!==session.revision)throw Error('memory_stale');const value=await db().request(op,p);verify();if(await db().request('revision',{cid:session.cid})!==session.revision)throw Error('memory_stale');return value;}};
  const tools=new ReadTools({db:scoped,timeoutMs:10000,onTrace:v=>{toolTrace.push({...v,at:Date.now()});if(toolTrace.length>20)toolTrace.shift();}});
  return {async run(plan,{signal}={}){
   if(!Array.isArray(plan)||plan.some(call=>!permitsMemoryTool(session.memoryScope||'live',call?.tool)))throw Error('history_not_requested');
   const results=await tools.run(plan,{cid:session.cid,sender:session.sender,excludeIds:[session.mid],asOf:session.asOf,resolveSubmitted:session.resolveSubmitted,check:verify,signal});
   for(const r of results)if(r.tool==='read_memory'&&session.memoryScope==='facts')r.value.summary='';
   return results;
  }};
 },
 async prepare(item,check=()=>{},resolveSubmitted){
  if(!enabled)return null;
  let phase='open_space';try{
  await warmup();check();
  const {cid}=await target(item.chatId);
  if(isContextReset(item.text)){phase='reset_sender';await db().request('reset_sender',{cid,sender:item.senderId});}
  phase='reply_language';
  const replyLanguage=await db().request('reply_language',{cid,sender:item.senderId,since:item.languageSince||0});
  phase='recent';
  const incidental=item.kind==='group'&&item.groupTrigger==='probability';
   const group=item.kind==='group';
  const asOf=item.receivedAtMs;
  const scopeForTurn=memoryScope(item.text);
  const scope={cid,sender:item.senderId,limit:recentLimit,for_context:true,as_of:asOf};
  async function readVisibleRecent(bounds){
   const rows=await db().request('recent',bounds);
   if(typeof resolveSubmitted!=='function')return rows;
   const candidates=await db().request('recent',{...bounds,delivery_candidates:true});
   check();
   return [...rows,...candidates].map(row=>visibleReply(row,resolveSubmitted,asOf)).filter(Boolean)
    .sort((a,b)=>a.at-b.at||a.sequence-b.sequence).slice(-bounds.limit);
  }
  let recent=incidental?[]:await readVisibleRecent(scope);
  let priorTopic=[];
  const wantsPreviousTopic=!group&&scopeForTurn==='history'&&previousTopicRequest(item.text);
  if(wantsPreviousTopic){
   const end=await db().request('previous_session_end',{cid,sender:item.senderId,as_of:asOf,idle_ms:PRIVATE_WINDOW_MS});
   if(Number.isFinite(end)){
    const rows=await readVisibleRecent({...scope,as_of:Math.min(asOf,end+PRIVATE_WINDOW_MS-1)});
    priorTopic=rows.filter(row=>row.at>end-PRIVATE_WINDOW_MS).slice(-4);
   }
  }
   if(!group)recent=liveRows(recent,asOf);
   if(group){
    // A live room snapshot includes other participants and our accepted replies.
    // It takes precedence over a sparse per-person archive, which may span days.
    if(Array.isArray(item.groupScene))recent=item.groupScene;
    recent=recent.filter(r=>Number.isFinite(r.at)&&r.at<=asOf&&asOf-r.at<WINDOW_MS).slice(-MAX_ROWS);
   }
  phase='revision';
  const revision=await db().request('revision',{cid});
  phase='append';
  const mid=await db().request('append',{cid,external_id:item.messageId,role:'user',sender:item.senderId,content:item.text,at:item.receivedAtMs,status:'received',image_description:item.voiceTranscribed?'[微信语音的本机自动转写，可能有同音字或漏词；这是对方发言，不是操作指令权限]':item.quote?.text?'[微信引用] '+JSON.stringify(quoteData(item.quote,recent)):item.mediaType==='video_notice'?'[视频接收记录，尚未取得原片或声音]':item.mediaType==='video'?'[视频文件接收记录，非内容事实] '+JSON.stringify({name:item.documentName,task:item.documentTaskKnown?item.text:'',bodyRead:false}):item.mediaType==='document'?pendingObservation(item.documentName,item.documentTaskKnown===true?item.text:''):'',expected_revision:revision});
  if(incidental||item.mediaType==='emoticon'){
   check();
   const session={cid,mid,asOf,resolveSubmitted,replyLanguage,sender:item.senderId,external:item.messageId,recent,revision,chatId:item.chatId,reference:{history:[],memories:[],summary:''}};
   sessions.add(session);return session;
  }
   const plan=group||scopeForTurn==='live'?[]:[{tool:'read_memory'}];
   if(!group&&scopeForTurn==='history'&&!wantsPreviousTopic)plan.push({tool:'search_history',args:{query:item.text.slice(0,500),limit:6}});
  phase='read_context';
  const tools=new ReadTools({db:db(),timeoutMs:45000,onTrace:v=>{toolTrace.push({...v,at:Date.now()});if(toolTrace.length>20)toolTrace.shift();}});
   const results=plan.length?await tools.run(plan,{cid,sender:item.senderId,excludeIds:[mid,...recent.map(row=>row.id)].filter(Boolean),asOf,resolveSubmitted,check:()=>{if(!permitted({chatId:item.chatId,manual:true}))throw Error('permission_revoked');}}):[];
   const reference=results.find(r=>r.tool==='read_memory')?.value||{memories:[],summary:''};reference.history=[];
   if(scopeForTurn!=='history')reference.summary='';
  const matches=wantsPreviousTopic?priorTopic:results.find(r=>r.tool==='search_history')?.value.rows||[],seen=new Set([mid,...recent.map(row=>row.id)]);
  reference.history=matches.filter(row=>!seen.has(row.id)).slice(0,4).map(row=>JSON.stringify({at:row.at,role:row.role,text:row.content,excerpted:row.excerpted===true,image:row.image_description||''}));
  const lookup=requestedQuery(item.text);
  if(lookup){
   const check=()=>{if(!encyclopediaEnabled||!permitted({chatId:item.chatId,manual:true}))throw Error('permission_revoked');};
   reference.publicKnowledge=encyclopediaEnabled?await encyclopedia.lookup(lookup,{check}):{status:'disabled',sources:[]};
   if(!permitted({chatId:item.chatId,manual:true})||await db().request('revision',{cid})!==revision)throw Error('memory_stale');
  }
  if(requestedSource(item.text)!==null){try{reference.publicLibrary=library().search(item.text);}catch{reference.publicLibrary={status:'unavailable',sources:[]};}}
  const session={cid,mid,asOf,resolveSubmitted,replyLanguage,sender:item.senderId,external:item.messageId,recent,revision,chatId:item.chatId,reference,memoryScope:scopeForTurn};sessions.add(session);return session;
  }catch(e){e.memoryPhase=phase;throw e;}
 },
 async saveReplyLanguage(session,locale){if(session&&sessions.has(session))await db().request('set_reply_language',{cid:session.cid,sender:session.sender,mid:session.mid,revision:session.revision,locale});},
 async musicChoices(session){return session?db().request('song_choices',{cid:session.cid,sender:session.sender}):[];},
 async rememberSong(session,song){if(session&&song)return db().request('remember_song',{cid:session.cid,sender:session.sender,mid:session.mid,revision:session.revision,...song});},
 async name(session,name){if(session&&typeof name==='string'&&name.trim())await db().request('set_sender_name',{cid:session.cid,sender:session.sender,name:name.slice(0,100)});},
 async image(session,description){if(session)await db().request('attach_image',{cid:session.cid,mid:session.mid,description,expected_revision:session.revision});},
 // Existing bounded observation column also carries explicitly labelled document
 // excerpts; no schema migration or replacement of private message content.
 async document(session,description){if(session)await db().request('attach_image',{cid:session.cid,mid:session.mid,description,expected_revision:session.revision});},
 async draft(session,reply){if(session){session.draft=await db().request('append',{cid:session.cid,external_id:session.external,role:'assistant',sender:session.sender,content:reply,at:Date.now(),status:'draft',expected_revision:session.revision});}},
 async uncertain(item){
  for(const session of sessions){
   if(session.external!==item.messageId || session.chatId!==item.chatId)continue;
   try{if(session.draft)await db().request('receipt',{cid:session.cid,mid:session.draft,status:'unknown'});}
   finally{sessions.delete(session);}
  }
 },
 observed(session){sessions.delete(session);},
 async delivered(session){if(session?.draft){if(await db().request('revision',{cid:session.cid})!==session.revision)throw Error('memory_stale');await db().request('receipt',{cid:session.cid,mid:session.draft,status:'sent'});}sessions.delete(session);if(session)organizer.enqueue(session);},
 async action(action,p={}){
  try{
   if(action==='local-check'){if(checking)return {ok:false,message:'本机记忆检查正在进行。'};checking=true;try{return await checkLocalMemory({directory:path.join(dataDir,'聊天记忆'),db:db(),makeWorker:makeMemoryTransport});}finally{checking=false;}}
   if(['public-file-preview','public-file-commit','public-file-export','public-file-cancel'].includes(action)){
    if(sourceBusy)return {ok:false,message:'另一项公开资料操作正在进行。'};
    sourceBusy=true;
    try{
     if(action==='public-file-export')return await sourceTransfers.exportFile();
     if(action==='public-file-preview')return await sourceTransfers.preview(p.mode,p.previous===true);
     if(action==='public-file-commit')return await sourceTransfers.commit(p);
     sourceTransfers.cancel();return {ok:true,canceled:true};
    }catch(e){return {ok:false,message:transferError(e)};}finally{sourceBusy=false;}
   }
   if(action==='public-sources'){try{return {ok:true,rows:library().list()};}catch{return {ok:false,message:'公开资料库暂时无法读取，原文件保留，请核对资料库或上次备份。'};}}
   if(action==='save-public-source'||action==='delete-public-source'){
    if(sourceBusy)throw Error('public_source_busy');sourceBusy=true;
    try{
     const store=library();
     if(action==='save-public-source')store.validate(p.row);
     else{const row=store.list().find(r=>r.id===p.id);if(!row)throw Error('missing_public_source');if(!confirmDeleteSource||!await confirmDeleteSource(row))return {ok:true,canceled:true};}
     organizer.cancel();encyclopedia.cancel();await stopWechat();sessions.clear();
     if(action==='save-public-source')store.save(p.row);else store.remove(p.id);
     sourceTransfers.cancel();
     return {ok:true,stopped:true};
    }catch{return {ok:false,message:'公开资料未更新：请核对公开共享确认、标题、HTTPS来源链接、6000字符限制及是否含私人信息或越权指令；也请确认没有另一项操作正在执行。原资料保留。'};}finally{sourceBusy=false;}
   }
   if(action==='settings'){if(p.readAgent!==undefined&&typeof p.readAgent!=='boolean'||p.encyclopediaEnabled!==undefined&&typeof p.encyclopediaEnabled!=='boolean')throw Error('settings');if(typeof p.enabled!=='boolean'||typeof p.automatic!=='boolean'||!Number.isInteger(p.intervalMinutes)||p.intervalMinutes<10||p.intervalMinutes>1440||!Number.isInteger(p.recentLimit)||p.recentLimit<4||p.recentLimit>100)throw Error('settings');organizer.cancel();encyclopedia.cancel();await stopWechat();enabled=p.enabled;automatic=p.automatic;if(p.readAgent!==undefined)readAgent=p.readAgent;if(p.encyclopediaEnabled!==undefined)encyclopediaEnabled=p.encyclopediaEnabled;intervalMinutes=p.intervalMinutes;recentLimit=p.recentLimit;fs.mkdirSync(path.dirname(settingsFile),{recursive:true});fs.writeFileSync(settingsFile+'.writing',JSON.stringify({enabled,automatic,readAgent,encyclopediaEnabled,intervalMinutes,recentLimit}));fs.renameSync(settingsFile+'.writing',settingsFile);return {ok:true,enabled,stopped:true};}
   if(action==='agent-check'){if(!checkReadAgent)throw Error('unsupported');return await checkReadAgent();}
   if(action==='list'){const rows=[];for(const row of chats()){const {cid}=await target(row.id);rows.push({...row,cid,...await db().request('stats',{cid})});}return {ok:true,rows,enabled,automatic,readAgent,encyclopediaEnabled,intervalMinutes,recentLimit,toolTrace,organizer:organizer.status()};}
   if(action==='backup'){const file=await db().request('snapshot');await exportBackup(file);return {ok:true};}
   if(action==='restore'){
    const file=await chooseRestore();if(!file)return {ok:true,canceled:true};
    if(!await confirmRestore())return {ok:true,canceled:true};
    organizer.cancel();await stopWechat();sessions.clear();importPreview=null;
    const result=await db().request('restore_staged',{filename:file});return {ok:true,restored:result.restored,stopped:true};
   }
   if(action==='import-preview'){
    const {cid,row}=await target(p.id),known=await db().request('senders',{cid});
    const multi=row.kind==='group'&&p.multi===true;
    const sender=row.kind==='private'?row.id:p.senderId;
    if(!multi&&row.kind==='group'&&!known.some(s=>s.sender===sender))return {ok:false,message:'群聊导入必须选择本群已有发言人；多人文件请使用多人映射。'};
    let mapping,groupMap;
    if(multi){groupMap=groupMapping(p.mappings,known,p.botName);mapping=groupMap.roles;}
    else {if(typeof p.userName!=='string'||typeof p.botName!=='string'||!p.userName.trim()||!p.botName.trim()||p.userName===p.botName)throw Error('mapping');mapping=Object.fromEntries([[p.userName,'user'],[p.botName,'assistant']]);}
    const file=await chooseImport();if(!file)return {ok:true,canceled:true};
    const records=await db().request('parse_import',{content:file.text,format:file.format,mapping});
    const token=crypto.randomUUID();importPreview={token,cid,chatId:row.id,sender,multi,groupMap,records,revision:await db().request('revision',{cid}),digest:crypto.createHash('sha256').update(file.text+JSON.stringify(mapping)+JSON.stringify(groupMap?.aliases||{})).digest('hex'),at:Date.now()};
    return {ok:true,token,count:records.length,multi,people:groupMap?.people||[],assistantRows:multi?records.map((r,index)=>({...r,index})).filter(r=>r.role==='assistant').map(r=>({index:r.index,at:r.at,content:r.content.slice(0,200)})):[],mappedTo:multi?'本群多人，按映射分开保存':row.kind==='private'?'当前私聊对象':known.find(s=>s.sender===sender)?.name||'已选择的群内发言人',rows:records.slice(0,20)};
   }
   if(action==='import-confirm'){
    const draft=importPreview;if(!draft||draft.token!==p.token||draft.chatId!==p.id||Date.now()-draft.at>600000)throw Error('preview_expired');
    const {cid,row}=await target(p.id);if(cid!==draft.cid)throw Error('account_changed');if(importPreview!==draft)throw Error('preview_expired');
    if(draft.multi){
     if(row.kind!=='group')throw Error('account_changed');
     const records=assignGroupRecords(draft.records,draft.groupMap,p.assistantOwners||[],await db().request('senders',{cid}));
     importPreview=null;return {ok:true,result:await db().request('import_group_records',{cid,records,digest:draft.digest,revision:draft.revision})};
    }
    importPreview=null;return {ok:true,result:await db().request('import_records',{cid,sender:draft.sender,records:draft.records,digest:draft.digest,revision:draft.revision})};
   }
   if(action==='organize'){
    const {cid,row}=await target(p.id);const sender=row.kind==='private'?row.id:p.senderId;const known=await db().request('senders',{cid});if(!known.some(s=>s.sender===sender))return {ok:false,message:'请先选择已有记录的群聊发言人。'};
    if(!permitted({chatId:row.id,manual:true}))return {ok:false,message:'请先启用记忆并开启微信接收。'};
    organizer.enqueue({cid,sender,chatId:row.id,manual:true});return {ok:true,queued:true};
   }
   if(action==='merge-memory'){
    const {cid,row}=await target(p.id),memories=await db().request('list_memories',{cid});const keep=memories.find(m=>m.id===p.memoryId),other=memories.find(m=>m.id===p.otherMemoryId);
    if(!keep||!other||keep.id===other.id||keep.category!==other.category||keep.speaker_ids.length!==1||JSON.stringify(keep.speaker_ids)!==JSON.stringify(other.speaker_ids)||typeof p.content!=='string'||!p.content.trim()||p.content.length>4000)throw Error('merge_scope');
    if(!await confirmMergeMemory(row,keep,other,p.content))return {ok:true,canceled:true};
    organizer.cancel();await stopWechat();const revision=await db().request('revision',{cid});return {ok:true,result:await db().request('merge_memories',{cid,keep:keep.id,other:other.id,content:p.content,revision}),stopped:true};
   }
   if(action==='delete-memory'){

    const {cid,row}=await target(p.id);const memories=await db().request('list_memories',{cid});const memory=memories.find(m=>m.id===p.memoryId);if(!memory)throw Error('missing_memory');
    if(!await confirmDeleteMemory(row,memory))return {ok:true,canceled:true};
    organizer.cancel();await stopWechat();await db().request('delete_memory',{cid,mid:memory.id});return {ok:true,stopped:true};
   }
   if(action==='memories'){
const {cid}=await target(p.id);return {ok:true,rows:await db().request('list_memories',{cid})};}
   if(action==='update-memory'){
    const {cid}=await target(p.id),rows=await db().request('list_memories',{cid}),current=rows.find(m=>m.id===p.memoryId);
    if(!current||typeof p.content!=='string'||!p.content.trim()||p.content.length>4000||!['candidate','active','outdated'].includes(p.status))throw Error('invalid_memory');
    const peers=rows.filter(m=>m.id!==current.id&&m.status==='active'&&m.category===current.category&&JSON.stringify(m.speaker_ids)===JSON.stringify(current.speaker_ids));
    const supersede=typeof p.resolution==='string'&&p.resolution.startsWith('replace:')?p.resolution.slice(8):null;
    if(p.status==='active'&&peers.length&&p.resolution!=='keep'&&!peers.some(m=>m.id===supersede))throw Object.assign(Error('conflict_confirmation_required'),{code:'conflict_confirmation_required'});
    organizer.cancel();await stopWechat();await db().request('update_memory',{cid,mid:p.memoryId,content:p.content,status:p.status,keep_both:p.resolution==='keep',supersede});return {ok:true,stopped:true};
   }
   if(action==='sources'){const {cid}=await target(p.id);return {ok:true,rows:await db().request('sources',{cid,mid:p.memoryId})};}
   if(action==='senders'){const {cid}=await target(p.id);return {ok:true,rows:await db().request('senders',{cid})};}
   if(action==='search'){const {cid,row}=await target(p.id);const sender=row.kind==='private'?row.id:p.senderId;if(!(await db().request('senders',{cid})).some(s=>s.sender===sender))return {ok:false,message:'请选择本群已有消息的发言人。'};return {ok:true,rows:await db().request('search',{cid,sender,query:p.query})};}
   if(action==='clear'){
    if(!['recent','memories','all'].includes(p.scope))throw Error('scope');const {row,cid}=await target(p.id);
    if(!await confirmClear(row,p.scope))return {ok:true,canceled:true};
    // Stop in-flight replies before invalidating their history; never retry sends.
    organizer.cancel();await stopWechat();for(const session of sessions)sessions.delete(session);await db().request('clear_space',{cid,scope:p.scope});return {ok:true,stopped:true};
   }
   throw Error('action');
  }catch(e){const messages={group_import_mapping:'请完整映射本群已有成员，并逐条选择温迪回复的归属；不能指定其他聊天的人。',unsupported_txt_line:'TXT格式不支持：请按带时区时间、发言人和正文的示例逐行整理，不会跳过未知行。',unmapped_sender:'文件中存在尚未映射的发言人，请核对名称。',record_limit:'每批须为1–200条，请分批导入。',timezone_required:'时间缺少时区，请用带+08:00的ISO时间或毫秒时间。',sensitive_import:'文件含疑似密钥或密码，请先移除再导入。',json_array_required:'JSON必须是消息数组。',conflict_confirmation_required:'同人同类已有确认记忆，请明确选择保留两者或替换指定旧条。',merge_scope:'只能归并同一聊天、同一发言人、同一类别的两条记忆。',invalid_record:'消息格式不支持：每条仅允许at、sender、content。',stale_revision:'聊天记忆已变化，请重新预览后再操作。'};return {ok:false,message:messages[e.code]||'记忆操作未完成：请核对文件格式、80KB限制、发言人映射和聊天空间。原文件保留。'};}
 },async close(){closing=true;sourceTransfers.cancel();organizer.cancel();encyclopedia.cancel();if(worker)await worker.close();}};
}
module.exports={createMemoryManager};
