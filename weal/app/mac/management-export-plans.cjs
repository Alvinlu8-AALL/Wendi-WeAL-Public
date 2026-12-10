'use strict';
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const {createHash,randomBytes,randomUUID} = require('node:crypto');
const {planFormats,planKinds,publish} = require('./management-history.cjs');

const commands = new Set(['export_plan_sources','export_plans','save_export_plan','export_plan_action','export_runs']);
const finalStates = new Set(['succeeded','no_new_data','failed','canceled','interrupted']);
const retryStates = new Set(['failed','canceled','interrupted']);
const limit = 20;
const maxEpoch = 253402300799;
const maxFile = 32*1024*1024;
const validId = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
const time = value=>new Date(value*1000).toISOString();
const digest = value=>createHash('sha256').update(value).digest('hex');
const messages = {
  INVALID_ARGUMENT:'计划名称、来源、导出格式、选项或时间无效',
  DOCUMENT_CONFLICT:'计划已经更新，请刷新后重试',
  IDEMPOTENCY_CONFLICT:'同一个请求键属于其他计划或操作',
  SOURCE_NOT_FOUND:'已保存的资料来源不可用',
  ACCOUNT_NOT_FOUND:'没有找到此资料所属的本机账号',
  EXPORT_ARTIFACT_CHANGED:'已记录的文件内容变化，保留现有产物',
  EXPORT_SOURCE_CHANGED:'源记录在重开或等待期间发生变化，请创建一次新运行',
  EXPORT_DESTINATION_EXISTS_OR_DENIED:'已有不属于此次运行的文件或目标无法访问',
  EXPORT_WRITE_FAILED:'无法安全写入 WeAL 的导出目录',
  EXPORT_LIMIT:'此导出超过本机大小或行数上限',
  LIVE_REFRESH_UNSUPPORTED:'本机导出计划只处理已保存的资料，不能向微信刷新来源',
  EXPORT_DIRECTORY_UNSUPPORTED:'计划仅在 WeAL 自有目录中导出，请使用单层文件夹名',
  EXPORT_FORMAT_UNSUPPORTED:'所选格式还未在本机计划中实现',
  EXPORT_OPTIONS_UNSUPPORTED:'本机计划暂未实现这些媒体或模板选项',
  QUERY_CANCELED:'导出已取消',
  PROTECTION_UNAVAILABLE:'计划资料需要本机加密服务'
};
const failure = code=>Object.assign(new Error(messages[code]??code),{code});

function num(value,min,max) {
  if (!Number.isSafeInteger(value)||value<min||value>max) throw failure('INVALID_ARGUMENT');
  return value;
}
function string(value,max,empty=false) {
  if (typeof value!=='string'||Buffer.byteLength(value)>max||(!empty&&!value.trim())||value.includes('\0'))
    throw failure('INVALID_ARGUMENT');
  return value.trim();
}
function boolean(value,fallback=false) {
  if (value==null) return fallback;
  if (typeof value!=='boolean') throw failure('INVALID_ARGUMENT');
  return value;
}
function list(value,max,parse) {
  if (value==null) return [];
  if (!Array.isArray(value)||value.length>max) throw failure('INVALID_ARGUMENT');
  return value.map(parse);
}
function parseSpec(value) {
  if (!value||typeof value!=='object'||Array.isArray(value)) throw failure('INVALID_ARGUMENT');
  if (boolean(value.refresh_source)) throw failure('LIVE_REFRESH_UNSUPPORTED');
  const formats=list(value.formats,planFormats.size,v=>{
    if (!planFormats.has(v)) throw failure('EXPORT_FORMAT_UNSUPPORTED');
    return v;
  });
  if (!formats.length||new Set(formats).size!==formats.length) throw failure('INVALID_ARGUMENT');
  const folder=typeof value.directory==='string'?value.directory.trim():value.directory??'';
  if (typeof folder==='string'&&(folder==='.'||folder==='..'||/[/\\:\x00-\x1f\x7f]/.test(folder))) throw failure('EXPORT_DIRECTORY_UNSUPPORTED');
  const directory=string(folder,96,true);
  const options=value.options??{},filter=options.filter??{};
  if (options.media_kinds?.length||options.include_transcripts||options.include_avatars||options.xlsx_columns?.length||
      options.text_template!=null||options.display_name&&options.display_name!=='username'||filter.exclude_conversations?.length||
      filter.view&&filter.view!=='all'||filter.from!=null||filter.until!=null) throw failure('EXPORT_OPTIONS_UNSUPPORTED');
  const conversations=[...new Set(list(filter.conversations,128,v=>string(v,512)))];
  const message_kinds=[...new Set(list(filter.message_kinds,planKinds.size,v=>{
    if (!planKinds.has(v)) throw failure('INVALID_ARGUMENT');
    return v;
  }))];
  const replacements=list(options.replacements,64,pair=>{
    if (!Array.isArray(pair)||pair.length!==2||typeof pair[0]!=='string'||!pair[0]||typeof pair[1]!=='string'||
        pair.some(part=>Buffer.byteLength(part)>1024||part.includes('\0'))) throw failure('INVALID_ARGUMENT');
    return pair;
  });
  return {title:string(value.title,256),source_capture:string(value.source_capture,128),refresh_source:false,formats,directory,
    options:{filter:{conversations,message_kinds,keyword:string(filter.keyword??'',256,true),from:null,until:null,
      deduplicate:boolean(filter.deduplicate,true)},redact_identifiers:boolean(options.redact_identifiers),
      omit_text:boolean(options.omit_text),replacements,text_template:null},
    interval_seconds:num(value.interval_seconds,60,31536000),
    lookback_seconds:value.lookback_seconds==null?null:num(value.lookback_seconds,1,315360000),
    since_last_success:boolean(value.since_last_success),enabled:boolean(value.enabled),next_run:num(value.next_run,0,maxEpoch),
    stop_at:value.stop_at==null?null:num(value.stop_at,0,maxEpoch),max_runs:value.max_runs==null?null:num(value.max_runs,1,1000000)};
}
function scopeSignature(spec) {
  return JSON.stringify([spec.source_capture,spec.options.filter,spec.lookback_seconds,spec.since_last_success]);
}
function bounded(plan,now) {
  return plan.spec.stop_at!=null&&now>=plan.spec.stop_at || plan.spec.max_runs!=null&&plan.run_count>=plan.spec.max_runs;
}
function existsFile(filename) {
  try {return fs.lstatSync(filename).isFile();} catch {return false;}
}

class MacManagementExportPlans {
  constructor({dir,backend,history,accountExists,safeStorage,now=()=>Math.floor(Date.now()/1000),schedule=true,onComplete,onError}) {
    Object.assign(this,{dir,backend,history,accountExists,safeStorage,now,schedule,onComplete,onError});
    this.closed=false;
    this.db=backend().db;
    this.db.exec(`CREATE TABLE IF NOT EXISTS mac_export_plans (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,account TEXT NOT NULL,id TEXT NOT NULL UNIQUE,revision INTEGER NOT NULL,
        enabled INTEGER NOT NULL,deleted INTEGER NOT NULL,next_run INTEGER NOT NULL,value BLOB NOT NULL);
      CREATE INDEX IF NOT EXISTS mac_export_plans_scope ON mac_export_plans(account,seq);
      CREATE INDEX IF NOT EXISTS mac_export_plans_due ON mac_export_plans(enabled,deleted,next_run);
      CREATE TABLE IF NOT EXISTS mac_export_runs (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,account TEXT NOT NULL,id TEXT NOT NULL UNIQUE,plan TEXT NOT NULL,
        revision INTEGER NOT NULL,state TEXT NOT NULL,request_key TEXT NOT NULL,request_hash TEXT NOT NULL,value BLOB NOT NULL,
        UNIQUE(account,request_key));
      CREATE INDEX IF NOT EXISTS mac_export_runs_scope ON mac_export_runs(account,seq);
      CREATE INDEX IF NOT EXISTS mac_export_runs_state ON mac_export_runs(state,seq);`);
    this.wake(0);
  }
  supports(command) {return commands.has(command);}
  account(id) {
    if (typeof id!=='string'||!id||!this.accountExists(id)) throw failure('ACCOUNT_NOT_FOUND');
  }
  protect() {
    if (!this.safeStorage?.isEncryptionAvailable?.()) throw failure('PROTECTION_UNAVAILABLE');
    return this.safeStorage;
  }
  encode(account,id,kind,value) {return this.protect().encryptString(JSON.stringify({account,id,kind,value}));}
  decode(row,kind) {
    if (!row) throw failure(kind==='plan'?'PLAN_NOT_FOUND':'RUN_NOT_FOUND');
    const envelope=JSON.parse(this.protect().decryptString(Buffer.from(row.value)));
    if (envelope.account!==row.account||envelope.id!==row.id||envelope.kind!==kind)
      throw failure('PLAN_DATA_CORRUPTED');
    return envelope.value;
  }
  withTransaction(work) {
    this.db.exec('SAVEPOINT mac_export_update');
    try {const value=work();this.db.exec('RELEASE mac_export_update');return value;}
    catch(error) {this.db.exec('ROLLBACK TO mac_export_update; RELEASE mac_export_update');throw error;}
  }
  readPlan(account,id) {
    if (typeof id!=='string'||!validId.test(id)) throw failure('PLAN_NOT_FOUND');
    const row=this.db.prepare('SELECT * FROM mac_export_plans WHERE account=? AND id=?').get(account,id);
    return {id,revision:row?.revision,plan:this.decode(row,'plan')};
  }
  readRun(account,id) {
    if (typeof id!=='string'||!validId.test(id)) throw failure('RUN_NOT_FOUND');
    const row=this.db.prepare('SELECT * FROM mac_export_runs WHERE account=? AND id=?').get(account,id);
    return {id,revision:row?.revision,run:this.decode(row,'run')};
  }
  writePlan(account,item) {
    const {id,revision,plan}=item;
    const changes=this.db.prepare(`UPDATE mac_export_plans SET revision=?,enabled=?,deleted=?,next_run=?,value=?
      WHERE account=? AND id=? AND revision=?`).run(revision+1,Number(plan.spec.enabled),Number(plan.deleted),plan.spec.next_run,
      this.encode(account,id,'plan',plan),account,id,revision).changes;
    if (!changes) throw failure('DOCUMENT_CONFLICT');
    return {...item,revision:revision+1};
  }
  writeRun(account,item) {
    const {id,revision,run}=item;
    const changes=this.db.prepare('UPDATE mac_export_runs SET revision=?,state=?,value=? WHERE account=? AND id=? AND revision=?')
      .run(revision+1,run.state,this.encode(account,id,'run',run),account,id,revision).changes;
    if (!changes) throw failure('DOCUMENT_CONFLICT');
    return {...item,revision:revision+1};
  }
  sourceHeaders(account) {return this.history().sources(account);}
  sourcePage(account,before) {
    const offset=before==null?0:num(before,0,1000000),sources=this.sourceHeaders(account);
    const data=sources.slice(offset,offset+limit).map(source=>({id:source.id,rows:source.message_count,
      started_at:source.observed_at??source.imported_at,label:source.label,imported:source.data_mode==='imported_snapshot',data_mode:source.data_mode}));
    return {data,next_cursor:sources.length>offset+limit?offset+limit:null};
  }
  planPage(account,before,kind) {
    const table=kind==='plan'?'mac_export_plans':'mac_export_runs';
    const cursor=before==null?Number.MAX_SAFE_INTEGER:num(before,1,Number.MAX_SAFE_INTEGER);
    const records=this.db.prepare(`SELECT * FROM ${table} WHERE account=? AND seq<? ${kind==='plan'?'AND deleted=0':''}
      ORDER BY seq DESC LIMIT ?`).all(account,cursor,limit+1);
    const visible=records.slice(0,limit);
    const items=visible.map(row=>{
      const item={id:row.id,revision:row.revision,[kind]:this.decode(row,kind)};
      if (kind==='plan') return item;
      const {privacy_key,source_digest,...run}=item.run;
      return {item:{...item,run},exists:run.artifacts.map(artifact=>existsFile(artifact.path))};
    });
    return [items,records.length>limit?visible.at(-1).seq:null];
  }
  save(account,{id,revision=0,spec:value}) {
    const spec=parseSpec(value);
    if (!this.sourceHeaders(account).some(source=>source.id===spec.source_capture)) throw failure('SOURCE_NOT_FOUND');
    num(revision,0,Number.MAX_SAFE_INTEGER-1);
    if (id!=null) {
      const item=this.readPlan(account,id);
      if (item.revision!==revision) throw failure('DOCUMENT_CONFLICT');
      if (item.plan.active_run||item.plan.deleted) throw failure('BUSY');
      if (scopeSignature(item.plan.spec)!==scopeSignature(spec)) item.plan.last_success_until=null;
      item.plan.spec=spec;
      if (bounded(item.plan,this.now())) item.plan.spec.enabled=false;
      return this.writePlan(account,item);
    }
    if (revision!==0) throw failure('DOCUMENT_CONFLICT');
    id=randomUUID();
    const plan={spec,run_count:0,success_count:0,last_success_until:null,active_run:null,deleted:false};
    if (bounded(plan,this.now())) spec.enabled=false;
    this.db.prepare(`INSERT INTO mac_export_plans(account,id,revision,enabled,deleted,next_run,value) VALUES(?,?,1,?,0,?,?)`)
      .run(account,id,Number(spec.enabled),spec.next_run,this.encode(account,id,'plan',plan));
    return {id,revision:1,plan};
  }
  enqueue(account,id,revision,{manual,key}={}) {
    const requestHash=digest(JSON.stringify([id,revision,!!manual]));
    return this.withTransaction(()=>{
      const previous=this.db.prepare('SELECT id,request_hash,plan FROM mac_export_runs WHERE account=? AND request_key=?').get(account,key);
      if (previous) {
        if (previous.request_hash!==requestHash||previous.plan!==id) throw failure('IDEMPOTENCY_CONFLICT');
        return previous.id;
      }
      const item=this.readPlan(account,id),plan=item.plan,now=this.now();
      if (item.revision!==revision) throw failure('DOCUMENT_CONFLICT');
      if (plan.deleted||plan.active_run) throw failure('BUSY');
      if (bounded(plan,now)) throw failure('PLAN_COMPLETE');
      if (!manual&&(!plan.spec.enabled||plan.spec.next_run>now)) throw failure('NOT_DUE');
      const from=(plan.spec.since_last_success?plan.last_success_until:null)??(plan.spec.lookback_seconds==null?null:Math.max(0,now-plan.spec.lookback_seconds));
      const runId=randomUUID(),empty=from!=null&&from>=now;
      const run={plan_id:id,title:plan.spec.title,spec:structuredClone(plan.spec),state:empty?'no_new_data':'queued',
        from,until:now,capture_id:plan.spec.source_capture,artifacts:[],cancel_requested:false,
        started_at:time(now),ended_at:empty?time(now):null,error:null,source_digest:null,privacy_key:randomBytes(32).toString('hex')};
      plan.active_run=empty?null:runId;
      plan.run_count++;
      plan.spec.next_run=Math.min(maxEpoch,now+plan.spec.interval_seconds);
      if (bounded(plan,now)||plan.spec.stop_at!=null&&plan.spec.next_run>=plan.spec.stop_at) plan.spec.enabled=false;
      this.db.prepare(`INSERT INTO mac_export_runs(account,id,plan,revision,state,request_key,request_hash,value) VALUES(?,?,?,1,?,?,?,?)`)
        .run(account,runId,id,run.state,key,requestHash,this.encode(account,runId,'run',run));
      this.writePlan(account,item);
      return runId;
    });
  }
  action(account,{id,revision,action,idempotencyKey}) {
    if (action==='run') {
      num(revision,1,Number.MAX_SAFE_INTEGER-1);
      const key=idempotencyKey==null?`manual:${id}:${revision}`:string(idempotencyKey,128);
      if (idempotencyKey!=null&&!/^[!-~]{16,128}$/.test(key)) throw failure('INVALID_ARGUMENT');
      return {id:this.enqueue(account,id,revision,{manual:true,key})};
    }
    if (action==='resume'||action==='cancel') return this.withTransaction(()=>{
      const item=this.readRun(account,id),run=item.run;
      if (item.revision!==revision) throw failure('DOCUMENT_CONFLICT');
      if (action==='cancel') {
        if (!finalStates.has(run.state)) {run.cancel_requested=true;this.writeRun(account,item);}
        return null;
      }
      const plan=this.readPlan(account,run.plan_id);
      if (!retryStates.has(run.state)||plan.plan.active_run||plan.plan.deleted) throw failure('BUSY');
      run.state='queued';run.cancel_requested=false;run.error=null;run.ended_at=null;
      plan.plan.active_run=id;
      this.writeRun(account,item);this.writePlan(account,plan);
      return null;
    });
    if (!['delete','enable','disable'].includes(action)) throw failure('INVALID_ARGUMENT');
    const item=this.readPlan(account,id),plan=item.plan;
    if (item.revision!==revision) throw failure('DOCUMENT_CONFLICT');
    if (plan.deleted) throw failure('PLAN_NOT_FOUND');
    if (action==='delete'&&plan.active_run) throw failure('BUSY');
    if (action==='enable'&&bounded(plan,this.now())) throw failure('PLAN_COMPLETE');
    plan.deleted=action==='delete';plan.spec.enabled=action==='enable';
    this.writePlan(account,item);
    return null;
  }
  async call(command,args={}) {
    if (this.closed) throw failure('UNAVAILABLE');
    const account=args.accountId;
    this.account(account);
    switch(command) {
      case 'export_plan_sources':return this.sourcePage(account,args.before);
      case 'export_plans':return this.planPage(account,args.before,'plan');
      case 'export_runs':return this.planPage(account,args.before,'run');
      case 'save_export_plan': {
        const item=this.save(account,args);this.wake(0);return item;
      }
      case 'export_plan_action': {
        const result=this.action(account,args);this.wake(0);return result;
      }
      default:throw failure('FORBIDDEN');
    }
  }
  async directory(planId,name) {
    const profile=await fsp.realpath(this.dir);
    let base=profile;
    for (const piece of ['exports',planId,...name?[name]:[]]) {
      const dest=path.join(base,piece);
      try {await fsp.mkdir(dest,{mode:0o700});} catch(error) {if(error.code!=='EEXIST')throw failure('EXPORT_WRITE_FAILED');}
      if (!(await fsp.lstat(dest)).isDirectory()||await fsp.realpath(dest)!==dest) throw failure('EXPORT_WRITE_FAILED');
      base=dest;
    }
    return base;
  }
  async fileDigest(filename,size) {
    const handle=await fsp.open(filename,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW).catch(error=>{
      if (error.code==='ENOENT') return null;throw failure('EXPORT_DESTINATION_EXISTS_OR_DENIED');
    });
    if (!handle) return null;
    try {
      const stat=await handle.stat();
      if (!stat.isFile()||stat.size!==size||stat.size>maxFile) throw failure('EXPORT_ARTIFACT_CHANGED');
      const hash=createHash('sha256');
      for await (const chunk of handle.createReadStream({autoClose:false})) hash.update(chunk);
      return hash.digest('hex');
    } finally {await handle.close();}
  }
  hasArtifact(file) {
    if (typeof file!=='string'||!path.isAbsolute(file)||!existsFile(file)) return false;
    try {
      const base=path.join(fs.realpathSync(this.dir),'exports')+path.sep;
      if (!file.startsWith(base)||fs.realpathSync(file)!==file) return false;
      const match=/^([a-f0-9-]{36})(?:\/[^/]+)?\/([a-f0-9-]{36})\.[a-z]+$/i.exec(file.slice(base.length));
      if (!match) return false;
      const row=this.db.prepare('SELECT * FROM mac_export_runs WHERE plan=? AND id=?').get(match[1],match[2]);
      return !!row&&this.accountExists(row.account)&&this.decode(row,'run').artifacts.some(artifact=>artifact.published&&artifact.path===file);
    } catch {return false;}
  }
  finish(account,id,state,code=null) {
    const result=this.withTransaction(()=>{
      const item=this.readRun(account,id),run=item.run,plan=this.readPlan(account,run.plan_id);
      if (plan.plan.active_run!==id) return null;
      run.state=run.cancel_requested?'canceled':state;
      run.error=code?{code,message:messages[code]??code}:null;
      run.ended_at=time(this.now());plan.plan.active_run=null;
      if (run.state==='succeeded') {
        plan.plan.success_count++;
        if (scopeSignature(plan.plan.spec)===scopeSignature(run.spec))
          plan.plan.last_success_until=Math.max(run.until,plan.plan.last_success_until??0);
      }
      this.writeRun(account,item);this.writePlan(account,plan);
      return {id,state:run.state,accountId:account,planId:run.plan_id};
    });
    if (result) {try {this.onComplete?.(result);} catch {}}
  }
  async execute(account,id) {
    let item=this.readRun(account,id),run=item.run;
    const check=()=>{
      if (this.closed) throw failure('APP_CLOSING');
      this.account(account);
      if (this.readRun(account,id).run.cancel_requested) throw failure('QUERY_CANCELED');
    };
    try {
      check();
      const snapshot=this.history().preparePlanExport(account,run.capture_id,{from:run.from,until:run.until,
        options:run.spec.options,privacyKey:Buffer.from(run.privacy_key,'hex')},check);
      if (run.source_digest&&run.source_digest!==snapshot.digest) throw failure('EXPORT_SOURCE_CHANGED');
      if (!snapshot.count) {this.finish(account,id,'no_new_data');return;}
      run.source_digest=snapshot.digest;run.state='exporting';item=this.writeRun(account,item);run=item.run;
      const directory=await this.directory(run.plan_id,run.spec.directory);
      for (const format of run.spec.formats) {
        check();
        const filename=path.join(directory,`${id}.${format}`);
        const existing=run.artifacts.find(asset=>asset.format===format);
        if (existing&&existing.path!==filename) throw failure('EXPORT_ARTIFACT_CHANGED');
        if (!existing&&existsFile(filename)) throw failure('EXPORT_DESTINATION_EXISTS_OR_DENIED');
        const previous=existing?await this.fileDigest(filename,existing.size):null;
        if (previous) {
          if (previous!==existing.sha256) throw failure('EXPORT_ARTIFACT_CHANGED');
          if (!existing.published) {existing.published=true;item=this.writeRun(account,item);run=item.run;}
          continue;
        }
        const rendered=await snapshot.render(format), sha256=digest(rendered.bytes);
        if (existing&&(existing.sha256!==sha256||existing.size!==rendered.bytes.length)) throw failure('EXPORT_SOURCE_CHANGED');
        check();
        const artifact={format,path:filename,sha256,size:rendered.bytes.length,rows:rendered.rows,published:false};
        run.artifacts=[...run.artifacts.filter(asset=>asset.format!==format),artifact];
        item=this.writeRun(account,item);run=item.run;
        await publish(filename,rendered.bytes,check);
        check();artifact.published=true;item=this.writeRun(account,item);run=item.run;
      }
      this.finish(account,id,'succeeded');
    } catch(error) {
      if (error.code==='APP_CLOSING'||this.closed) return;
      const code=error.code&&/^[A-Z_]+$/.test(error.code)?error.code:'EXPORT_WRITE_FAILED';
      this.finish(account,id,code==='QUERY_CANCELED'?'canceled':'failed',code);
    }
  }
  async work() {
    if (this.closed||!this.safeStorage?.isEncryptionAvailable?.()) return false;
    let next=this.db.prepare(`SELECT account,id FROM mac_export_runs WHERE state IN ('queued','exporting') ORDER BY seq LIMIT 1`).get();
    if (!next) {
      const now=this.now();
      const due=this.db.prepare('SELECT * FROM mac_export_plans WHERE enabled=1 AND deleted=0 AND next_run<=? ORDER BY next_run,seq LIMIT 32').all(now);
      for (const row of due) {
        const item=this.readPlan(row.account,row.id);
        if (!this.accountExists(row.account)||bounded(item.plan,now)) {
          item.plan.spec.enabled=false;this.writePlan(row.account,item);continue;
        }
        if (item.plan.active_run) continue;
        const id=this.enqueue(row.account,row.id,row.revision,{manual:false,key:`scheduled:${row.id}:${row.next_run}`});
        next={account:row.account,id};break;
      }
    }
    if (!next) return false;
    const state=this.readRun(next.account,next.id).run.state;
    if (!finalStates.has(state)) await this.execute(next.account,next.id);
    return true;
  }
  tick() {
    if (!this.pending) {
      const next=this.work().finally(()=>{if(this.pending===next)this.pending=null;});
      this.pending=next;
    }
    return this.pending;
  }
  wake(delay) {
    if (!this.schedule||this.closed) return;
    clearTimeout(this.timer);
    this.timer=setTimeout(async()=>{
      this.timer=null;
      let more=false;
      try {more=await this.tick();} catch(error) {try {this.onError?.(error.code??'EXPORT_FAILED');} catch {}}
      if (!this.timer) this.wake(more?0:2000);
    },delay);
    this.timer.unref?.();
  }
  async close() {this.closed=true;clearTimeout(this.timer);await this.pending?.catch(()=>{});}
}
module.exports={MacManagementExportPlans};
