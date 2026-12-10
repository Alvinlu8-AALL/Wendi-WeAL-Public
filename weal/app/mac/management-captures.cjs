'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const {createHash,createCipheriv,createDecipheriv,createHmac,randomUUID,randomBytes} = require('node:crypto');
const {setImmediate: yieldControl} = require('node:timers/promises');
const {planFormats,planKinds,planKind,publish,renderExport,zipEntries} = require('./management-history.cjs');

const commands = new Set(['capture_sources','capture_start','capture_step','capture_status','capture_list','capture_page',
  'capture_records','capture_records_export','capture_export','capture_bundle_export','capture_message_location',
  'capture_edit_preview','capture_edit_apply','capture_edit_fields','capture_edits','capture_original_preview',
  'capture_delete_preview','capture_report','capture_report_save']);
const pageSize=60,listLimit=20,maxTime=253402300799,maxBytes=32*1024*1024;
const uuid=/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
const jobId=/^[A-Za-z0-9-]{1,64}$/;
const kinds = {transfer:'转账消息',red_packet:'红包消息',friend_request:'好友验证记录',call:'通话记录',revoke:'撤回通知',
  link:'链接',contact:'名片',location:'位置',forward:'合并转发',quote:'引用',share:'分享',system:'系统记录'};
const messages = {SOURCE_NOT_FOUND:'请选择当前账号已保存的资料来源',INVALID_ARGUMENT:'所选范围或归档参数无效',
  DOCUMENT_CONFLICT:'归档或本页已经更新，请重新加载',CAPTURE_CORRUPTED:'归档摘要或账号校验失败',
  EXPORT_OPTIONS_UNSUPPORTED:'此归档只导出保存的可见记录，不附加媒体、头像、原始凭据或其他未支持的内容',
  QUERY_CANCELED:'归档或导出已取消',SAVE_PATH_REQUIRED:'请在系统对话框选择保存位置',
  RECORD_FIELD_UNAVAILABLE:'归档没有保存原始状态码，无法按其筛选',
  EDIT_FIELDS_READ_ONLY:'来源账号、原始消息编号及原始元数据保持原样，可编辑本地可见文字、时间与类型'};
const failure=code=>Object.assign(new Error(messages[code]??code),{code});
const sha=value=>createHash('sha256').update(value).digest('hex');
const associate=(account,id,kind)=>Buffer.from(JSON.stringify([account,id,kind]));

function int(value,min,max) {
  if(!Number.isSafeInteger(value)||value<min||value>max) throw failure('INVALID_ARGUMENT');
  return value;
}
function text(value,max,nullable=false) {
  if (value==null&&nullable) return null;
  if(typeof value!=='string'||value.includes('\0')||Buffer.byteLength(value)>max) throw failure('INVALID_ARGUMENT');
  return value;
}
function list(value,max,fn) {
  if(value==null)return [];
  if(!Array.isArray(value)||value.length>max)throw failure('INVALID_ARGUMENT');
  return value.map(fn);
}
function exactId(id) {
  if(typeof id!=='string'||!/^(?:[1-9]\d{0,19}|-[1-9]\d{0,18})$/.test(id)||
      BigInt(id)>0xffffffffffffffffn||BigInt(id)<-0x8000000000000000n)throw failure('INVALID_ARGUMENT');
  return id;
}
function encode(key,value,aad) {
  const plain=Buffer.from(JSON.stringify(value)),nonce=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,nonce);
  try {
    cipher.setAAD(aad);
    const data=Buffer.concat([cipher.update(plain),cipher.final()]);
    return {hash:sha(plain),bytes:Buffer.concat([nonce,cipher.getAuthTag(),data])};
  }finally{plain.fill(0);}
}
function decode(key,value,aad,hash) {
  let plain;
  try {
    if(value.length<28)throw Error();
    const cipher=createDecipheriv('aes-256-gcm',key,value.subarray(0,12));cipher.setAAD(aad);
    cipher.setAuthTag(value.subarray(12,28));plain=Buffer.concat([cipher.update(value.subarray(28)),cipher.final()]);
    if(hash&&sha(plain)!==hash)throw Error();
    return JSON.parse(plain.toString());
  }catch{throw failure('CAPTURE_CORRUPTED');}finally{plain?.fill(0);}
}
function projection(record) {
  const packed=(BigInt(record.app_subtype??0)<<32n)|BigInt(record.message_type);
  return {username:record.conversation_id,source_index:0,...(record.app_subtype?{app_subtype:record.app_subtype}:{}),
    message:{sender_username:record.sender_id,local_id:String(record.local_id),server_id:record.server_id||null,
      timestamp:record.timestamp,message_type:String(packed),text:record.text,content_status:record.content_status}};
}
function patch(record) {
  const row=projection(record);
  return {text:row.message.text,timestamp:row.message.timestamp,message_type:row.message.message_type,
    extra:{username:row.username,sender_username:row.message.sender_username,server_id:row.message.server_id,metadata:null}};
}
function validPatch(record,change) {
  if(!change||typeof change.message_type!=='string'||!/^(?:0|[1-9]\d{0,19}|-[1-9]\d{0,18})$/.test(change.message_type)) throw failure('INVALID_ARGUMENT');
  const raw=BigInt(change.message_type);
  if(raw>0xffffffffffffffffn||raw < -0x8000000000000000n)throw failure('INVALID_ARGUMENT');
  if(change.extra){
    const original=patch(record).extra;
    if(change.extra.username!==original.username||(change.extra.sender_username||null)!==original.sender_username||
        (change.extra.server_id||null)!==original.server_id||(change.extra.metadata||null)!==null) throw failure('EDIT_FIELDS_READ_ONLY');
  }
  const type=BigInt.asUintN(64,raw);
  return {...record,timestamp:int(change.timestamp,0,maxTime),message_type:Number(type&0xffffffffn),app_subtype:Number(type>>32n),
    text:text(change.text,16384,true),content_status:'edited_local'};
}
function special(row,page,index) {
  const cat=({37:'friend_request',10002:'revoke'})[row.message_type]??planKind(row);
  if(!Object.hasOwn(kinds,cat)||row.content_status==='deleted_local')return null;
  const p=projection(row),fields={'可见消息类型':p.message.message_type};
  if(row.server_id&&row.server_id!=='0')fields['消息编号']=row.server_id;
  return {position:{page,row:index},username:row.conversation_id,sender:row.sender_id,server_id:p.message.server_id,
    timestamp:row.timestamp,local_status:row.content_status,local_id:p.message.local_id,message_type:p.message.message_type,
    direction:row.direction==='self'?'outgoing':row.direction==='peer'?'incoming':'unknown',
    detail:{kind:cat,title:kinds[cat],text:row.text??'',fields,url:null}};
}
function range(from,until,required=false) {
  const lower=from==null&&!required?null:int(from,0,maxTime),upper=until==null&&!required?null:int(until,0,maxTime);
  if(lower!=null&&upper!=null&&lower>=upper)throw failure('INVALID_ARGUMENT');
  return {from:lower,until:upper};
}
function inRange(timestamp,from,until) {
  return (from==null||timestamp>=from)&&(until==null||timestamp<until);
}
function exportFilter(value={}) {
  const view=value.view??'all';
  if(!['all','private','group','publisher'].includes(view))throw failure('INVALID_ARGUMENT');
  const messageKinds=new Set(list(value.message_kinds,planKinds.size,v=>{if(!planKinds.has(v))throw failure('INVALID_ARGUMENT');return v;}));
  return {include:new Set(list(value.conversations,128,v=>text(v,512))),exclude:new Set(list(value.exclude_conversations,128,v=>text(v,512))),
    messageKinds,keyword:(text(value.keyword??'',1024)).toLowerCase(),view,deduplicate:value.deduplicate===true,
    ...range(value.from,value.until)};
}
function matchExport(row,filter) {
  const {include,exclude,keyword,messageKinds,view,from,until}=filter,chat=row.conversation_id;
  if(row.content_status==='deleted_local'||!inRange(row.timestamp,from,until)||exclude.has(chat)||include.size&&!include.has(chat))return false;
  if(view==='group'&&!chat.endsWith('@chatroom')||view==='publisher'&&!chat.startsWith('gh_')||
      view==='private'&&(chat.endsWith('@chatroom')||chat.startsWith('gh_')))return false;
  return (!keyword||row.text?.toLowerCase().includes(keyword))&&(!messageKinds.size||messageKinds.has(planKind(row)));
}
function recordQuery(q={}) {
  if(q.raw_status)throw failure('RECORD_FIELD_UNAVAILABLE');
  if(q.kind!=null&&!Object.hasOwn(kinds,q.kind)||q.direction!=null&&!['incoming','outgoing','unknown'].includes(q.direction))throw failure('INVALID_ARGUMENT');
  const selection=list(q.selected,1000,pos=>`${int(pos?.page,0,50000)}:${int(pos?.row,0,pageSize-1)}`);
  return {kind:q.kind,direction:q.direction,username:text(q.username,512,true),search:(text(q.text??'',1024)).toLowerCase(),
    selection:new Set(selection),...range(q.from,q.until)};
}
function recordMatches(item,q) {
  return (!q.kind||item.detail.kind===q.kind)&&(!q.direction||item.direction===q.direction)&&
    (!q.username||q.username===item.username)&&inRange(item.timestamp,q.from,q.until)&&
    (!q.selection.size||q.selection.has(`${item.position.page}:${item.position.row}`))&&
    (!q.search||[item.detail.title,item.detail.text,...Object.values(item.detail.fields)].some(field=>field.toLowerCase().includes(q.search)));
}
function exporterOptions(value={}) {
  if(value.media_kinds?.length||value.include_transcripts||value.include_avatars||value.xlsx_columns?.length||
      value.display_name&&value.display_name!=='username'||value.text_template!=null) throw failure('EXPORT_OPTIONS_UNSUPPORTED');
  const replacements=list(value.replacements,64,pair=>{
    if(!Array.isArray(pair)||pair.length!==2||!pair[0])throw failure('INVALID_ARGUMENT');
    return [text(pair[0],1024),text(pair[1],1024)];
  });
  return {filter:exportFilter(value.filter),redact:value.redact_identifiers===true,omit:value.omit_text===true,replacements};
}
function redact(rows,options,key) {
  const alias=value=>value?`匿名-${createHmac('sha256',key).update(value).digest('hex').slice(0,16)}`:value;
  return rows.map(original=>{
    const row={...original};
    if(options.redact){
      for(const field of ['id','conversation_id','sender_id','server_id'])row[field]=alias(row[field]);
      row.local_id=0;row.sequence=0;
    }
    if(options.omit&&row.text!=null){row.text=null;row.content_status='text_omitted';}
    else if(row.text!=null)for(const [search,replacement] of options.replacements){
      if(Buffer.byteLength(row.text)+(row.text.split(search).length-1)*Math.max(0,Buffer.byteLength(replacement)-Buffer.byteLength(search))>maxBytes)
        throw failure('EXPORT_LIMIT');
      row.text=row.text.replaceAll(search,()=>replacement);
    }
    return row;
  });
}

class MacManagementCaptures {
  constructor({backend,history,accountExists,safeStorage,consumeSaveTarget,onComplete,now=()=>Date.now()}) {
    Object.assign(this,{backend,history,accountExists,safeStorage,consumeSaveTarget,onComplete,now});
    this.jobs=new Map();this.closed=false;this.db=backend().db;
    this.db.exec(`CREATE TABLE IF NOT EXISTS mac_capture_documents (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,account TEXT NOT NULL,id TEXT NOT NULL UNIQUE,revision INTEGER NOT NULL,
        create_key TEXT NOT NULL,create_hash TEXT NOT NULL,key BLOB NOT NULL,state BLOB NOT NULL,UNIQUE(account,create_key));
      CREATE INDEX IF NOT EXISTS mac_capture_scope ON mac_capture_documents(account,seq);
      CREATE TABLE IF NOT EXISTS mac_capture_pages (
        account TEXT NOT NULL,capture TEXT NOT NULL,page INTEGER NOT NULL,published INTEGER NOT NULL,
        revision INTEGER NOT NULL,original BLOB NOT NULL,overlay BLOB,PRIMARY KEY(account,capture,page));
      CREATE TABLE IF NOT EXISTS mac_capture_steps (
        account TEXT NOT NULL,capture TEXT NOT NULL,request TEXT NOT NULL,PRIMARY KEY(account,capture,request));
      CREATE TABLE IF NOT EXISTS mac_capture_edits (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,account TEXT NOT NULL,id TEXT NOT NULL UNIQUE,capture TEXT NOT NULL,data BLOB NOT NULL);
      CREATE INDEX IF NOT EXISTS mac_capture_edit_scope ON mac_capture_edits(account,seq);`);
  }
  supports(command){return commands.has(command);}
  account(id){if(typeof id!=='string'||!id||!this.accountExists(id))throw failure('ACCOUNT_NOT_FOUND');}
  protect(){if(!this.safeStorage?.isEncryptionAvailable?.())throw failure('PROTECTION_UNAVAILABLE');return this.safeStorage;}
  cancel(id){const job=this.jobs.get(id);if(job)job.canceled=true;return null;}
  close(){this.closed=true;for(const job of this.jobs.values())job.canceled=true;}
  withTransaction(work){
    this.db.exec('SAVEPOINT mac_capture_update');
    try{const result=work();this.db.exec('RELEASE mac_capture_update');return result;}
    catch(error){this.db.exec('ROLLBACK TO mac_capture_update; RELEASE mac_capture_update');throw error;}
  }
  async task(id,work){
    if(typeof id!=='string'||!jobId.test(id))throw failure('INVALID_ARGUMENT');
    if(this.jobs.has(id))throw failure('BUSY');
    const job={canceled:false};this.jobs.set(id,job);
    const check=()=>{if(this.closed||job.canceled)throw failure('QUERY_CANCELED');};
    try{await yieldControl();check();return await work(check);}finally{this.jobs.delete(id);}
  }
  sourceHeaders(account){return this.history().sources(account);}
  sources(account,before=null){
    this.account(account);
    const offset=before==null?0:int(before,0,1000000),headers=this.sourceHeaders(account);
    return {data:headers.slice(offset,offset+listLimit),next_cursor:headers.length>offset+listLimit?offset+listLimit:null};
  }
  load(account,id){
    if(typeof id!=='string'||!uuid.test(id))throw failure('CAPTURE_NOT_FOUND');
    const row=this.db.prepare('SELECT * FROM mac_capture_documents WHERE account=? AND id=?').get(account,id);
    if(!row)throw failure('CAPTURE_NOT_FOUND');
    let key;
    try{
      key=Buffer.from(this.protect().decryptString(Buffer.from(row.key)),'base64');
      if(key.length!==32)throw failure('CAPTURE_CORRUPTED');
      return {account,id,key,revision:row.revision,state:decode(key,row.state,associate(account,id,`state:${row.revision}`))};
    }catch(error){key?.fill(0);throw error.code?error:failure('CAPTURE_CORRUPTED');}
  }
  using(account,id,work){
    const doc=this.load(account,id);
    try{return work(doc);}finally{doc.key.fill(0);}
  }
  status(doc){
    const {state,id,revision}=doc,complete=state.pages===state.page_digests.length;
    return {id,revision,imported:false,can_resume:!complete,started_at:state.started_at,rows:state.rows,pages:state.pages,
      total_rows:state.total_rows,total_pages:state.page_digests.length,source_count:1,source_index:complete?1:0,
      source_id:state.source.id,source_label:state.source.label,source_data_mode:state.source.data_mode,
      source_digest:state.source_digest,complete_selected_sources:complete,cross_page_snapshot:true,
      native_gaps_closed:false,historical_complete:false,query:{from_timestamp:state.from,until_timestamp:state.until}};
  }
  currentRevision(doc){return this.db.prepare('SELECT revision FROM mac_capture_documents WHERE account=? AND id=?').get(doc.account,doc.id)?.revision;}
  update(doc){
    const next=doc.revision+1;
    const state=encode(doc.key,doc.state,associate(doc.account,doc.id,`state:${next}`)).bytes;
    if(!this.db.prepare('UPDATE mac_capture_documents SET revision=?,state=? WHERE account=? AND id=? AND revision=?')
      .run(next,state,doc.account,doc.id,doc.revision).changes)throw failure('DOCUMENT_CONFLICT');
    doc.revision=next;
  }
  async start(account,args){
    const {from,until}=range(args.from,args.until,true);
    const requestId=args.requestId??randomUUID();
    return this.task(requestId,check=>{
      const fingerprint=sha(JSON.stringify([from,until,args.sourceId??null,args.viewId??null]));
      const previous=this.db.prepare('SELECT id,create_hash FROM mac_capture_documents WHERE account=? AND create_key=?').get(account,requestId);
      if(previous){
        if(previous.create_hash!==fingerprint)throw failure('IDEMPOTENCY_CONFLICT');
        return this.using(account,previous.id,doc=>this.status(doc));
      }
      const {source,rows}=this.history().freezeCaptureSource(account,{sourceId:args.sourceId,viewId:args.viewId,from,until},check);
      const id=randomUUID(),key=randomBytes(32),doc={id,account,key,revision:1};
      try{
        const pages=[];
        for(let offset=0;offset<rows.length;offset+=pageSize){
          const index=pages.length;
          pages.push(encode(key,rows.slice(offset,offset+pageSize),associate(account,id,`original:${index}`)));
        }
        const page_digests=pages.map(page=>page.hash);
        doc.state={source,from,until,started_at:new Date(this.now()).toISOString(),total_rows:rows.length,rows:0,pages:0,page_digests,
          source_digest:sha(JSON.stringify([source.id,source.data_mode,from,until,page_digests]))};
        const wrapped=this.protect().encryptString(key.toString('base64'));
        this.withTransaction(()=>{
          this.db.prepare('INSERT INTO mac_capture_documents(account,id,revision,create_key,create_hash,key,state) VALUES(?,?,1,?,?,?,?)')
            .run(account,id,requestId,fingerprint,wrapped,encode(key,doc.state,associate(account,id,'state:1')).bytes);
          const insert=this.db.prepare('INSERT INTO mac_capture_pages VALUES(?,?,?,0,1,?,NULL)');
          pages.forEach((page,index)=>insert.run(account,id,index,page.bytes));
        });
        return this.status(doc);
      }finally{key.fill(0);}
    });
  }
  pageEntry(doc,index,pending=false){
    int(index,0,50000);
    const row=this.db.prepare('SELECT * FROM mac_capture_pages WHERE account=? AND capture=? AND page=?').get(doc.account,doc.id,index);
    if(!row||(!pending&&!row.published))throw failure('CAPTURE_PAGE_NOT_FOUND');
    return row;
  }
  readPage(doc,entry,original=false){
    const useOriginal=original||!entry.overlay,index=entry.page;
    return decode(doc.key,useOriginal?entry.original:entry.overlay,associate(doc.account,doc.id,
      useOriginal?`original:${index}`:`overlay:${index}:${entry.revision}`),useOriginal?doc.state.page_digests[index]:null);
  }
  async step(account,{id,requestId}){
    return this.task(requestId,check=>this.using(account,id,doc=>{
      let advanced=false;
      const result=this.withTransaction(()=>{
        check();
        if(doc.state.pages===doc.state.page_digests.length||
          this.db.prepare('SELECT 1 FROM mac_capture_steps WHERE account=? AND capture=? AND request=?').get(account,id,requestId))
          return this.status(doc);
        const entry=this.pageEntry(doc,doc.state.pages,true);
        const rows=this.readPage(doc,entry,true);
        if(!Array.isArray(rows)||!rows.length||rows.length>pageSize||
            !this.db.prepare('UPDATE mac_capture_pages SET published=1 WHERE account=? AND capture=? AND page=? AND published=0')
              .run(account,id,entry.page).changes) throw failure('CAPTURE_CORRUPTED');
        this.db.prepare('INSERT INTO mac_capture_steps VALUES(?,?,?)').run(account,id,requestId);
        doc.state.rows+=rows.length;doc.state.pages++;
        this.update(doc);advanced=true;
        return this.status(doc);
      });
      if(advanced&&result.complete_selected_sources){try{this.onComplete?.({accountId:account,id});}catch{}}
      return result;
    }));
  }
  captures(account,before){
    const cursor=before==null?Number.MAX_SAFE_INTEGER:int(before,1,Number.MAX_SAFE_INTEGER);
    const rows=this.db.prepare('SELECT id,seq FROM mac_capture_documents WHERE account=? AND seq<? ORDER BY seq DESC LIMIT ?').all(account,cursor,listLimit+1);
    return {data:rows.slice(0,listLimit).map(row=>this.using(account,row.id,doc=>this.status(doc))),
      next_cursor:rows.length>listLimit?rows[listLimit-1].seq:null};
  }
  page(doc,index){
    const entry=this.pageEntry(doc,index);
    return {revision:entry.revision,rows:this.readPage(doc,entry).map(projection),next_page:index+1<doc.state.pages?index+1:null,
      source_digest:doc.state.source_digest};
  }
  *allRows(doc){
    for(const entry of this.db.prepare('SELECT * FROM mac_capture_pages WHERE account=? AND capture=? AND published=1 ORDER BY page').iterate(doc.account,doc.id)){
      const rows=this.readPage(doc,entry);
      for(let row=0;row<rows.length;row++)yield {page:entry.page,row,record:rows[row]};
    }
  }
  selected(doc,filter,check){
    const rows=[],seen=new Set();let duplicates=0;
    for(const position of this.allRows(doc)){
      const row=position.record;
      if(!matchExport(row,filter))continue;
      if(filter.deduplicate&&row.server_id&&row.server_id!=='0'){
        const key=sha(JSON.stringify([row.conversation_id,row.server_id,row.sender_id,row.timestamp,row.message_type,row.app_subtype,row.text]));
        if(seen.has(key)){duplicates++;continue;}seen.add(key);
      }
      rows.push(position);
    }
    check();return {rows,duplicates};
  }
  recordCatalog(doc,args,check,all=false){
    const query=recordQuery(args.query),after=args.after??null;
    if(after){int(after.page,0,50000);int(after.row,0,pageSize-1);}
    const result={data:[],next:null,scanned:0,unreadable:0};
    let position;
    for(const row of this.allRows(doc)){
      if(after&&(row.page<after.page||row.page===after.page&&row.row<=after.row))continue;
      position={page:row.page,row:row.row};result.scanned++;
      const item=special(row.record,row.page,row.row);
      if(item){
        if(!item.detail.text&&row.record.content_status==='binary_or_missing')result.unreadable++;
        if(recordMatches(item,query))result.data.push(item);
      }
      if(!all&&(result.data.length>=100||result.scanned>=2000)){
        if(row.page*pageSize+row.row+1<doc.state.rows)result.next=position;
        break;
      }
    }
    check();return result;
  }
  locate(doc,username,serverId){
    text(username,512);exactId(serverId);
    let position,signature,copies=0;
    for(const p of this.allRows(doc)){
      const r=p.record;if(r.conversation_id!==username||r.server_id!==serverId||r.content_status==='deleted_local')continue;
      const next=JSON.stringify([r.timestamp,r.sender_id,r.message_type,r.app_subtype,r.text]);
      if(signature&&signature!==next)throw failure('MESSAGE_ID_CONFLICT');
      signature=next;position??={page:p.page,row:p.row};copies++;
    }
    if(!position)throw failure('MESSAGE_NOT_FOUND');
    return {position,copies,complete_selected_sources:this.status(doc).complete_selected_sources,historical_complete:false};
  }
  changeView(id,change){
    return {id,operation:change.operation,capture_id:change.capture_id,page:change.page,row:change.row,state:change.state,
      before:patch(change.before),after:patch(change.after),created_at:change.created_at};
  }
  preview(doc,args,operation){
    const entry=this.pageEntry(doc,args.index),index=int(args.row,0,pageSize-1);
    if(args.revision!==entry.revision)throw failure('DOCUMENT_CONFLICT');
    const before=this.readPage(doc,entry)[index];
    if(!before)throw failure('MESSAGE_NOT_FOUND');
    let after;
    if(operation==='restore_original')after=this.readPage(doc,entry,true)[index];
    else if(operation==='delete_system'){
      if(![10000,10002].includes(before.message_type)||before.content_status==='deleted_local')throw failure('INVALID_ARGUMENT');
      after={...before,text:null,content_status:'deleted_local'};
    }else{
      if(before.content_status==='deleted_local')throw failure('INVALID_ARGUMENT');
      after=validPatch(before,args.patch);
    }
    const id=randomUUID();
    const change={capture_id:doc.id,operation,page:entry.page,row:index,page_revision:entry.revision,
      before,after,state:'pending',created_at:new Date(this.now()).toISOString()};
    this.db.prepare('INSERT INTO mac_capture_edits(account,id,capture,data) VALUES(?,?,?,?)')
      .run(doc.account,id,doc.id,encode(doc.key,change,associate(doc.account,doc.id,`edit:${id}`)).bytes);
    return this.changeView(id,change);
  }
  writeEdit(doc,id,change){
    this.db.prepare('UPDATE mac_capture_edits SET data=? WHERE account=? AND capture=? AND id=?')
      .run(encode(doc.key,change,associate(doc.account,doc.id,`edit:${id}`)).bytes,doc.account,doc.id,id);
  }
  apply(account,{id,action}){
    if(!uuid.test(id??'')||!['apply','cancel','restore'].includes(action))throw failure('INVALID_ARGUMENT');
    const row=this.db.prepare('SELECT capture,data FROM mac_capture_edits WHERE account=? AND id=?').get(account,id);
    if(!row)throw failure('CHANGE_NOT_FOUND');
    return this.using(account,row.capture,doc=>this.withTransaction(()=>{
      const change=decode(doc.key,row.data,associate(account,doc.id,`edit:${id}`));
      if(action==='cancel'){
        if(change.state!=='pending')throw failure('DOCUMENT_CONFLICT');
        change.state='canceled';this.writeEdit(doc,id,change);return this.changeView(id,change);
      }
      const restoring=action==='restore',entry=this.pageEntry(doc,change.page);
      if(change.state!==(restoring?'applied':'pending')||entry.revision!==change.page_revision+(restoring?1:0))throw failure('DOCUMENT_CONFLICT');
      const page=this.readPage(doc,entry);
      if(!page[change.row])throw failure('CAPTURE_CORRUPTED');
      page[change.row]=restoring?change.before:change.after;
      const next=entry.revision+1;
      const value=encode(doc.key,page,associate(account,doc.id,`overlay:${entry.page}:${next}`)).bytes;
      if(!this.db.prepare('UPDATE mac_capture_pages SET revision=?,overlay=? WHERE account=? AND capture=? AND page=? AND revision=?')
        .run(next,value,account,doc.id,entry.page,entry.revision).changes)throw failure('DOCUMENT_CONFLICT');
      change.state=restoring?'restored':'applied';this.writeEdit(doc,id,change);this.update(doc);
      return this.changeView(id,change);
    }));
  }
  edits(account,before){
    const cursor=before==null?Number.MAX_SAFE_INTEGER:int(before,1,Number.MAX_SAFE_INTEGER);
    const rows=this.db.prepare('SELECT * FROM mac_capture_edits WHERE account=? AND seq<? ORDER BY seq DESC LIMIT ?').all(account,cursor,listLimit+1);
    const items=rows.slice(0,listLimit).map(row=>this.using(account,row.capture,doc=>this.changeView(row.id,
      decode(doc.key,row.data,associate(account,doc.id,`edit:${row.id}`)))));
    return [items,rows.length>listLimit?rows[listLimit-1].seq:null];
  }
  fields(doc,index,row){
    const value=this.readPage(doc,this.pageEntry(doc,index))[int(row,0,pageSize-1)];
    if(!value)throw failure('MESSAGE_NOT_FOUND');
    return patch(value);
  }
  async saveFile(requested,format,bytes,check){
    if(bytes.length>maxBytes)throw failure('EXPORT_LIMIT');
    const dest=await this.consumeSaveTarget?.({path:requested,format});
    if(typeof dest!=='string'||!path.isAbsolute(dest)||path.extname(dest)!=='.'+format)throw failure('SAVE_PATH_REQUIRED');
    check();await publish(dest,bytes,check);return dest;
  }
  archiveHeader(doc){
    return {id:doc.id,source_id:doc.state.source.id,source_data_mode:doc.state.source.data_mode,
      source_digest:doc.state.source_digest,from:doc.state.from,until:doc.state.until,complete_selected_sources:this.status(doc).complete_selected_sources,
      frozen_at:doc.state.started_at,historical_complete:false};
  }
  async output(account,args,kind,check){
    // Freeze the selected visible rows for this export. No database cursor or
    // plaintext key survives an async file-picker interaction.
    const value=this.using(account,args.id,doc=>{
      const revision=doc.revision,archive=this.archiveHeader(doc);
      const scope={accountId:account,mode:'weal_saved_capture',archive};
      if(kind==='records') return {revision,scope,records:this.recordCatalog(doc,args,check,true).data};
      if(kind==='report')return {revision,scope,report:this.report(doc,args.filter,check)};
      const options=exporterOptions(args.options),selected=this.selected(doc,options.filter,check);
      if(options.redact){
        scope.accountId='匿名';scope.archive={...archive,source_id:null,source_digest:null};
      }
      const stored=selected.rows.map(item=>item.record),rows=redact(stored,options,doc.key);
      return {revision,scope,rows,redacted:options.redact};
    });
    const stable=()=>{
      check();this.account(account);
      if(this.currentRevision({account,id:args.id})!==value.revision)throw failure('DOCUMENT_CONFLICT');
    };
    if(kind==='bundle'){
      const index=await renderExport(value.rows,'html',value.scope,stable),data=await renderExport(value.rows,'json',value.scope,stable);
      const count=value.rows.filter(row=>['image','voice','video','file','emoticon'].includes(planKind(row))).length;
      const summary={rows:value.rows.length,media:0,missing_media:count,transcripts:0,archive:value.scope.archive,
        complete_selected_sources:value.scope.archive.complete_selected_sources,media_packaged:false,historical_complete:false};
      const bytes=zipEntries({'index.html':index.bytes,'messages.json':data.bytes,'manifest.json':JSON.stringify(summary,null,2)+'\n'});
      await this.saveFile(args.path,'zip',bytes,stable);return summary;
    }
    const format=args.format;
    if(!planFormats.has(format)||kind==='report'&&!['json','txt','html'].includes(format))throw failure('EXPORT_FORMAT_UNSUPPORTED');
    if(kind==='report'){
      const json=JSON.stringify(value.report,null,2);
      const printable=format==='html'?`<!doctype html><meta charset="utf-8"><title>WeAL 归档报告</title><h1>WeAL 归档报告</h1><pre>${escapeHtml(json)}</pre>`:json+'\n';
      const bytes=Buffer.from(printable);
      await this.saveFile(args.path,format,bytes,stable);return bytes.length;
    }
    if(kind==='records'){
      const rows=value.records.map(r=>({id:`${r.position.page}:${r.position.row}`,conversation_id:r.username,sender_id:r.sender,
        server_id:r.server_id,local_id:r.local_id,record_kind:r.detail.kind,detail:r.detail,position:r.position,
        timestamp:r.timestamp,message_type:r.message_type,text:[r.detail.title,r.detail.text].filter(Boolean).join('\n'),
        direction:r.direction,content_status:r.local_status,source_kind:`weal_saved_record:${r.detail.kind}`}));
      const {bytes}=await renderExport(rows,format,value.scope,stable);
      await this.saveFile(args.path,format,bytes,stable);return rows.length;
    }
    if(args.conflictPolicy==='replace')throw failure('EXPORT_REPLACE_UNSUPPORTED');
    const content=await renderExport(value.rows,format,value.scope,stable);
    const saved_path=await this.saveFile(args.path,format,content.bytes,stable);
    return {rows:value.rows.length,complete_selected_sources:value.scope.archive.complete_selected_sources,redacted:value.redacted,
      media_written:0,historical_complete:false,data_mode:value.scope.mode,saved_path,skipped_identical:false};
  }
  report(doc,filter,check){
    const selected=this.selected(doc,exportFilter(filter),check);
    const self=this.backend().db.prepare('SELECT self FROM receive_identities WHERE account=?').get(doc.account)?.self??'';
    return summarize(this.archiveHeader(doc),doc.state.rows,selected,self,filter,new Date(this.now()).toISOString());
  }
  async call(command,args={}){
    if(this.closed)throw failure('UNAVAILABLE');
    const account=args.accountId;this.account(account);
    switch(command){
      case 'capture_sources':return this.sources(account,args.before);
      case 'capture_start':return this.start(account,args);
      case 'capture_step':return this.step(account,args);
      case 'capture_status':return this.using(account,args.id,doc=>this.status(doc));
      case 'capture_list':return this.captures(account,args.before);
      case 'capture_page':return this.using(account,args.id,doc=>this.page(doc,args.index));
      case 'capture_records':return this.task(args.requestId,check=>this.using(account,args.id,doc=>this.recordCatalog(doc,args,check)));
      case 'capture_message_location':return this.task(args.requestId,()=>this.using(account,args.id,doc=>this.locate(doc,args.username,args.serverId)));
      case 'capture_export':case 'capture_bundle_export':case 'capture_records_export':case 'capture_report_save':
        return this.task(args.requestId,check=>this.output(account,args,{
          capture_export:'capture',capture_bundle_export:'bundle',capture_records_export:'records',capture_report_save:'report'}[command],check));
      case 'capture_report':return this.task(args.requestId,check=>this.using(account,args.id,doc=>this.report(doc,args.filter,check)));
      case 'capture_edit_preview':case 'capture_original_preview':case 'capture_delete_preview':
        return this.using(account,args.id,doc=>this.preview(doc,args,{
          capture_edit_preview:'edit',capture_original_preview:'restore_original',capture_delete_preview:'delete_system'}[command]));
      case 'capture_edit_fields':return this.using(account,args.id,doc=>this.fields(doc,args.index,args.row));
      case 'capture_edit_apply':return this.apply(account,args);
      case 'capture_edits':return this.edits(account,args.before);
      default:throw failure('FORBIDDEN');
    }
  }
}

const escapeHtml=value=>String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
const counter=()=>Object.create(null);
const tick=(result,key)=>{result[key]=(result[key]??0)+1;};
function longest(days) {
  const sorted=[...days].sort((a,b)=>a-b);let streak=0,best=0,previous=null;
  for(const day of sorted){streak=previous===day-1?streak+1:1;best=Math.max(best,streak);previous=day;}
  return best;
}
function rank(collection,limit=30){return Object.entries(collection).sort(([a,an],[b,bn])=>bn-an||a.localeCompare(b)).slice(0,limit);}
function reportPosition(position){
  const row=position.record;
  return {page:position.page,row:position.row,timestamp:row.timestamp,text:row.message_type===1?row.text?.slice(0,160)??null:null,
    message_type:String(row.message_type),content_status:row.content_status};
}
function conversationStats(ordered){
  const by_sender=counter(),by_type=counter(),dates=counter(),hours=Array(24).fill(0),days=new Set();
  let sent=0,received=0,night=0,myTurns=0,theirTurns=0,myPairs=0,theirPairs=0,myGaps=0,theirGaps=0,previous;
  const privateChat=!ordered[0].record.conversation_id.endsWith('@chatroom')&&!ordered[0].record.conversation_id.startsWith('gh_');
  for(const row of ordered){
    const date=row.date,dir=row.direction;
    if(dir==='sent')sent++;else if(dir==='received')received++;
    if(privateChat&&dir!=='unknown'&&(!previous||row.record.timestamp-previous.record.timestamp>21600)){
      if(dir==='sent')myTurns++;else theirTurns++;
    }
    if(privateChat&&previous&&dir!=='unknown'&&previous.direction!=='unknown'&&dir!==previous.direction){
      const elapsed=row.record.timestamp-previous.record.timestamp;
      if(elapsed>0&&elapsed<=86400){if(dir==='sent'){myPairs++;myGaps+=elapsed;}else{theirPairs++;theirGaps+=elapsed;}}
    }
    if(row.record.sender_id)tick(by_sender,row.record.sender_id);
    tick(by_type,String(row.record.message_type));tick(dates,row.dateKey);hours[date.getHours()]++;
    if(date.getHours()<6)night++;
    days.add(row.day);previous=row;
  }
  return {total:ordered.length,sent,received,unknown:ordered.length-sent-received,first:ordered[0].record.timestamp,
    last:ordered.at(-1).record.timestamp,active_days:days.size,longest_streak:longest(days),my_turns:myTurns,their_turns:theirTurns,
    my_response_pairs:myPairs,their_response_pairs:theirPairs,my_average_gap_seconds:myPairs?myGaps/myPairs:null,
    their_average_gap_seconds:theirPairs?theirGaps/theirPairs:null,last_direction:ordered.at(-1).direction,by_sender,by_type,
    by_hour:hours,night_messages:night,peak_day:rank(dates,1)[0]??null,first_record:reportPosition(ordered[0]),last_record:reportPosition(ordered.at(-1))};
}
function summarize(archive,sourceRows,{rows,duplicates},self,filter,generatedAt){
  const dayCounts=counter(),months=counter(),bySender=counter(),byType=counter(),byChat=counter(),byConversation=counter();
  const hours=Array(24).fill(0),week=Array(7).fill(0),days=new Set(),common=counter(),phrases=new Map(),monthly=new Map();
  let sent=0,received=0,readable=0,characters=0,night=0;
  rows.sort((a,b)=>a.record.timestamp-b.record.timestamp||a.page-b.page||a.row-b.row);
  for(const position of rows){
    const row=position.record,date=new Date(row.timestamp*1000),y=date.getFullYear(),m=date.getMonth(),d=date.getDate();
    const month=`${y}-${String(m+1).padStart(2,'0')}`,dateKey=`${month}-${String(d).padStart(2,'0')}`;
    const day=Date.UTC(y,m,d)/86400000,hour=date.getHours();
    const direction=row.direction==='self'?'sent':row.direction==='peer'?'received':'unknown';
    if(direction==='sent')sent++;else if(direction==='received')received++;
    if(row.text!=null){
      readable++;characters+=[...row.text].length;
      const phrase=row.message_type===1?row.text.trim():'';
      if(phrase.length>=2&&phrase.length<=24&&!/[\r\n]/.test(phrase)){
        tick(common,phrase);
        if(direction!=='unknown'){
          const pair=phrases.get(phrase)??[0,0];pair[direction==='sent'?0:1]++;phrases.set(phrase,pair);
        }
      }
    }
    days.add(day);tick(dayCounts,dateKey);tick(months,month);tick(byChat,row.conversation_id);
    tick(byType,String(row.message_type));if(row.sender_id)tick(bySender,row.sender_id);
    hours[hour]++;week[(date.getDay()+6)%7]++;if(hour<6)night++;
    (byConversation[row.conversation_id]??=[]).push({...position,date,day,dateKey,direction});
    const leaders=monthly.get(month)??counter();tick(leaders,row.conversation_id);monthly.set(month,leaders);
  }
  const comparisons={shared:[],mine_only:[],others_only:[]};
  for(const [phrase,[mine,others]] of [...phrases].sort((a,b)=>(b[1][0]+b[1][1])-(a[1][0]+a[1][1]))){
    const key=mine&&others?'shared':mine?'mine_only':'others_only';
    if(comparisons[key].length<30)comparisons[key].push(key==='shared'?[phrase,mine,others]:[phrase,mine||others]);
  }
  return {generated_at:generatedAt,filter:filter??{},self_username:self,sent,received,unknown_sender:rows.length-sent-received,
    active_days:days.size,longest_streak:longest(days),night_messages:night,
    conversations:Object.fromEntries(Object.entries(byConversation).map(([chat,ordered])=>[chat,conversationStats(ordered)])),
    common_phrases:rank(common),phrase_comparison:comparisons,
    monthly_leaders:Object.fromEntries([...monthly].map(([month,leaders])=>[month,rank(leaders,5).map(([username,messages])=>({username,messages}))])),
    capture_id:archive.id,complete_selected_sources:archive.complete_selected_sources,source_rows:sourceRows,counted_rows:rows.length,
    duplicates_skipped:duplicates,readable_text_rows:readable,text_characters:characters,first_timestamp:rows[0]?.record.timestamp??null,
    last_timestamp:rows.at(-1)?.record.timestamp??null,by_conversation:byChat,by_sender:bySender,by_type:byType,by_day:dayCounts,
    by_month:months,by_hour:hours,by_weekday:week,timezone:Intl.DateTimeFormat().resolvedOptions().timeZone,historical_complete:false};
}
module.exports={MacManagementCaptures};
