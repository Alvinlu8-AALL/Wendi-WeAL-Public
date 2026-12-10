'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {DatabaseSync} = require('node:sqlite');
const {randomBytes, randomUUID, createHash, createCipheriv, createDecipheriv, pbkdf2} = require('node:crypto');
const {promisify} = require('node:util');
const asr = require('../asr.cjs');

const deriveKey = promisify(pbkdf2);
const categories = new Set(['favorite', 'note', 'article', 'template', 'transcript', 'report']);
const maxDocument = 4 * 1024 * 1024;
const maxBackupLine = maxDocument * 2 + 16384;
const rounds = 600000;
const defaults = Object.freeze({diagnostics_logging:true, message_notifications:true,
  notification_preview:false, task_notifications:true, close_behavior:'tray', launch_on_login:false,
  model_directory:'models', asr_provider:'cpu', asr_threads:4});
const schema = `CREATE TABLE IF NOT EXISTS mac_management_library(
  position INTEGER PRIMARY KEY AUTOINCREMENT, account TEXT NOT NULL, id TEXT NOT NULL,
  kind TEXT NOT NULL, revision INTEGER NOT NULL, wrapped_key BLOB NOT NULL,
  nonce BLOB NOT NULL, tag BLOB NOT NULL, ciphertext BLOB NOT NULL, UNIQUE(account,id));`;
const insert = 'INSERT INTO mac_management_library(account,id,kind,revision,wrapped_key,nonce,tag,ciphertext) VALUES(?,?,?,?,?,?,?,?)';
function failure(code, message) { return Object.assign(new Error(message), {code}); }
function invalid(message = '参数无效') { return failure('INVALID_ARGUMENT', message); }
function backupInvalid() { return failure('BACKUP_INVALID', '备份密码错误、内容不完整或格式无效；未导入任何资料'); }
function object(value) { return !!value && typeof value === 'object' && !Array.isArray(value); }
function text(value, limit) { return typeof value === 'string' && Buffer.byteLength(value) <= limit; }
function category(value) { if (!categories.has(value)) throw invalid('资料分类无效'); return value; }
function header(row) { return {account_id:row.account, id:row.id, kind:row.kind, revision:row.revision}; }
function values(row) { return [row.account, row.id, row.kind, row.revision, row.wrapped_key, row.nonce, row.tag, row.ciphertext]; }
function entryValue(kind, value) {
  if (!object(value) || !text(value.title,512) || !value.title.trim() || !text(value.text,2*1024*1024) ||
      (value.tags !== undefined && (!Array.isArray(value.tags) || value.tags.length > 32 || value.tags.some(v=>!text(v,128)))) ||
      (value.source != null && !text(value.source,4096))) throw invalid('资料标题、正文、标签或来源无效');
  const result = {title:value.title, text:value.text, tags:value.tags ?? [], source:value.source ?? null};
  if (value.transcript != null) {
    const t = value.transcript;
    if (kind !== 'transcript' || !object(t) || typeof t.model !== 'string' || typeof t.language !== 'string' ||
        t.text !== value.text || !Array.isArray(t.segments) || t.segments.length > 100000 || t.segments.some(s=>
          !object(s) || !Number.isSafeInteger(s.from_ms) || !Number.isSafeInteger(s.until_ms) ||
          s.from_ms < 0 || s.from_ms > s.until_ms || s.until_ms > 86400000 || !text(s.text,16384)) ||
        t.segments.map(s=>s.text).join('\n') !== t.text) throw invalid('转写稿时间或正文无效');
    result.transcript = {model:t.model, language:t.language, text:t.text,
      segments:t.segments.map(s=>({from_ms:s.from_ms, until_ms:s.until_ms, text:s.text}))};
  }
  if (Buffer.byteLength(JSON.stringify(result)) > maxDocument) throw failure('QUOTA_EXCEEDED', '单份资料超过4MiB，请拆分');
  return result;
}
function nonce(prefix, sequence) {
  const result = Buffer.alloc(12); prefix.copy(result); result.writeBigUInt64BE(BigInt(sequence),4); return result;
}
function encrypt(key, iv, aad, plain) {
  const cipher = createCipheriv('aes-256-gcm',key,iv); cipher.setAAD(aad);
  return Buffer.concat([cipher.update(plain),cipher.final(),cipher.getAuthTag()]);
}
function decrypt(key, iv, aad, bytes) {
  if (bytes.length < 16) throw backupInvalid();
  const cipher = createDecipheriv('aes-256-gcm',key,iv); cipher.setAAD(aad); cipher.setAuthTag(bytes.subarray(-16));
  return Buffer.concat([cipher.update(bytes.subarray(0,-16)),cipher.final()]);
}
function fileDestination(supplied, extension) {
  if (typeof supplied !== 'string' || !supplied.trim() || /[\x00-\x1f\x7f]/.test(supplied) ||
      supplied.startsWith('//') || supplied.startsWith('\\\\') || supplied.split(/[\\/]/).includes('..')) throw invalid('需要本机导出路径');
  const destination = path.isAbsolute(supplied) ? supplied : path.join(os.homedir(),'Downloads',supplied);
  if (path.extname(destination) !== '.'+extension) throw invalid('文件名与所选格式不符');
  if (!fs.statSync(path.dirname(destination),{throwIfNoEntry:false})?.isDirectory()) throw invalid('目标目录不存在');
  return destination;
}
async function publish(destination, write) {
  const temporary = destination+'.'+randomUUID()+'.werc-partial';
  let handle;
  try {
    handle = await fs.promises.open(temporary,'wx',0o600);
    const value = await write(handle);
    await handle.sync(); await handle.close(); handle = null;
    try { await fs.promises.link(temporary,destination); }
    catch { throw failure('EXPORT_DESTINATION_EXISTS_OR_DENIED','目标已存在或无法创建；不会覆盖已有文件'); }
    return value;
  } catch (error) {
    if (error.code && !/^E[A-Z]+$/.test(error.code)) throw error;
    throw failure('EXPORT_WRITE_FAILED','导出文件无法完成写入');
  } finally {
    if (handle) await handle.close().catch(()=>{});
    await fs.promises.rm(temporary,{force:true}).catch(()=>{});
  }
}
async function* backupLines(file) {
  const stream = fs.createReadStream(file,{highWaterMark:65536});
  let pending = Buffer.alloc(0);
  try {
    for await (const chunk of stream) {
      pending = Buffer.concat([pending,chunk]);
      let end;
      while ((end = pending.indexOf(10)) !== -1) {
        if (end > maxBackupLine) throw backupInvalid();
        yield pending.subarray(0,end); pending = pending.subarray(end+1);
      }
      if (pending.length > maxBackupLine) throw backupInvalid();
    }
    if (pending.length) throw backupInvalid();
  } finally { stream.destroy(); }
}
function srtTime(ms) {
  return `${String(Math.floor(ms/3600000)).padStart(2,'0')}:${String(Math.floor(ms/60000)%60).padStart(2,'0')}:${String(Math.floor(ms/1000)%60).padStart(2,'0')},${String(ms%1000).padStart(3,'0')}`;
}

// These records are created by the user in WeAL. This store never opens a
// WeChat account database or promotes an offline account slot to a login.
class MacManagementStore {
  constructor(dir, {backend, safeStorage, speech=asr} = {}) {
    if (!backend?.db) throw failure('STORAGE_UNAVAILABLE','WeAL 本机数据库未打开');
    this.dir = path.resolve(dir); this.db = backend.db; this.backend = backend;
    this.storage = safeStorage; this.jobs = new Map(); this.speech = speech; this.pending = new Set(); this.closed=false;
    this.db.exec(schema+`CREATE TABLE IF NOT EXISTS management_accounts(id TEXT PRIMARY KEY,label TEXT NOT NULL,created_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS mac_management_preferences(id INTEGER PRIMARY KEY CHECK(id=1),value TEXT NOT NULL);`);
    const preferences=this.preferences();
    this.speech.configure({directory:this.resolveModels(preferences.model_directory),threads:preferences.asr_threads,provider:preferences.asr_provider});
  }
  account(id) {
    if (typeof id !== 'string' || !id) throw failure('ACCOUNT_NOT_FOUND','所选账号不存在');
    const exists = this.db.prepare('SELECT 1 FROM management_accounts WHERE id=?').get(id) ||
      (this.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='receive_identities'").get() &&
        this.db.prepare('SELECT 1 FROM receive_identities WHERE account=?').get(id));
    if (!exists) throw failure('ACCOUNT_NOT_FOUND','所选账号不存在');
    return id;
  }
  protectedStorage() {
    if (!this.storage?.isEncryptionAvailable?.()) throw failure('PROTECTION_UNAVAILABLE','系统钥匙串保护尚不可用，未保存明文资料');
    return this.storage;
  }
  seal(account, id, kind, revision, entry) {
    const storage = this.protectedStorage(), key = randomBytes(32), iv = randomBytes(12);
    const row = {account,id,kind,revision};
    const plain = Buffer.from(JSON.stringify(entry));
    try {
      const bytes = encrypt(key,iv,Buffer.from(JSON.stringify(header(row))),plain);
      return {...row, wrapped_key:storage.encryptString(key.toString('base64')), nonce:iv,
        tag:bytes.subarray(-16),ciphertext:bytes.subarray(0,-16)};
    } finally { key.fill(0); plain.fill(0); }
  }
  open(row) {
    const storage = this.protectedStorage(); let key, plain;
    try {
      key = Buffer.from(storage.decryptString(Buffer.from(row.wrapped_key)),'base64');
      if (key.length !== 32 || row.nonce.length !== 12 || row.tag.length !== 16 || row.revision < 1) throw Error('invalid');
      plain = decrypt(key,Buffer.from(row.nonce),Buffer.from(JSON.stringify(header(row))),
        Buffer.concat([row.ciphertext,row.tag]));
      return {header:header(row),entry:entryValue(row.kind,JSON.parse(plain.toString('utf8')))};
    } catch { throw failure('DOCUMENT_CORRUPTED','资料完整性校验失败'); }
    finally { key?.fill(0); plain?.fill(0); }
  }
  item(account, id, kind) {
    this.account(account); category(kind);
    const row = this.db.prepare('SELECT * FROM mac_management_library WHERE account=? AND id=?').get(account,id);
    if (!row) throw failure('NOT_FOUND','资料不存在');
    if (row.kind !== kind) throw failure('DOCUMENT_CORRUPTED','资料分类不符');
    return this.open(row);
  }
  page({accountId,category:kind,before=null}) {
    this.account(accountId); category(kind);
    if (before !== null && (!Number.isSafeInteger(before) || before <= 0)) throw invalid('分页位置无效');
    const rows = this.db.prepare(`SELECT * FROM mac_management_library WHERE account=? AND kind=?
      AND (? IS NULL OR position<?) ORDER BY position DESC LIMIT 21`).all(accountId,kind,before,before);
    return {data:rows.slice(0,20).map(row=>this.open(row)),next_cursor:rows.length > 20 ? rows[19].position : null};
  }
  save({accountId,id=null,category:kind,revision,entry}) {
    this.account(accountId); category(kind);
    if (!Number.isSafeInteger(revision) || revision < 0 || revision >= Number.MAX_SAFE_INTEGER) throw invalid('资料版本无效');
    const value = entryValue(kind,entry);
    if (id !== null) {
      if (typeof id !== 'string') throw invalid('资料编号无效');
      const current = this.item(accountId,id,kind);
      if (current.header.revision !== revision) throw failure('DOCUMENT_CONFLICT','资料已更新，请重新加载');
    } else if (revision !== 0) throw invalid('新资料版本应为0');
    const row = this.seal(accountId,id ?? randomUUID(),kind,revision+1,value);
    if (id === null) this.db.prepare(insert).run(...values(row));
    else if (!this.db.prepare(`UPDATE mac_management_library SET revision=?,wrapped_key=?,nonce=?,tag=?,ciphertext=?
      WHERE account=? AND id=? AND revision=?`).run(row.revision,row.wrapped_key,row.nonce,row.tag,row.ciphertext,
        accountId,id,revision).changes) throw failure('DOCUMENT_CONFLICT','资料已更新，请重新加载');
    return {header:header(row),entry:value};
  }
  remove({accountId,id,category:kind,revision}) {
    const current = this.item(accountId,id,kind);
    if (current.header.revision !== revision || !this.db.prepare('DELETE FROM mac_management_library WHERE account=? AND id=? AND revision=?')
      .run(accountId,id,revision).changes) throw failure('DOCUMENT_CONFLICT','资料已更新，请重新加载');
    return null;
  }
  preferences() {
    const row = this.db.prepare('SELECT value FROM mac_management_preferences WHERE id=1').get();
    if (!row) return {...defaults};
    try {
      const value=JSON.parse(row.value);
      // Earlier Mac preferences could only save the read-only bundled directory.
      if(value.model_directory===this.speech.bundledModelDirectory)value.model_directory='models';
      return this.validatePreferences(value);
    }
    catch { throw failure('SETTINGS_INVALID','WeAL 本机设置无法读取'); }
  }
  validatePreferences(value) {
    if (!object(value) || Object.keys(value).some(key=>!Object.hasOwn(defaults,key))) throw invalid('桌面设置字段无效');
    const next = {...defaults,...value};
    if(next.model_directory===this.speech.bundledModelDirectory)next.model_directory='models';
    if (['diagnostics_logging','message_notifications','notification_preview','task_notifications','launch_on_login'].some(k=>typeof next[k] !== 'boolean') ||
      !['ask','tray','exit'].includes(next.close_behavior)) throw invalid('桌面设置无效');
    if(next.asr_provider!=='cpu')throw failure('ASR_CONFIGURATION_UNSUPPORTED','此 Mac 版本使用 CPU，尚未提供 CUDA 或其他加速运行时');
    if(!Number.isInteger(next.asr_threads)||next.asr_threads<1||next.asr_threads>32)throw invalid('转写线程数应为1至32');
    this.resolveModels(next.model_directory);
    // The Electron IPC owns the real Login Items setting, not this persistence layer.
    next.launch_on_login = false;
    return next;
  }
  savePreferences(value) {
    const next = this.validatePreferences(value);
    const directory=this.resolveModels(next.model_directory),previous=this.preferences();
    if(directory!==this.resolveModels(previous.model_directory))this.models?.assertIdle();
    try{fs.mkdirSync(directory,{recursive:true});}catch{throw failure('SETTINGS_IO_FAILED','无法创建模型目录');}
    this.speech.configure({directory,threads:next.asr_threads,provider:next.asr_provider},()=>
      this.db.prepare('INSERT INTO mac_management_preferences(id,value) VALUES(1,?) ON CONFLICT(id) DO UPDATE SET value=excluded.value')
        .run(JSON.stringify(next)));
    return next;
  }
  resolveModels(value) {
    if(typeof value!=='string'||!value.trim()||/[\x00-\x1f\x7f]/.test(value)||value.split(/[\\/]/).includes('..'))throw invalid('模型目录无效');
    return path.resolve(this.dir,value);
  }
  begin(requestId) {
    if (typeof requestId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(requestId)) throw invalid('请求编号无效');
    if (this.jobs.has(requestId)) throw failure('REQUEST_IN_PROGRESS','请求仍在进行');
    const job = {cancelled:false,check(){if (this.cancelled) throw failure('CANCELLED','操作已取消');}};
    this.jobs.set(requestId,job); return job;
  }
  cancel(requestId) { const job = this.jobs.get(requestId); if (job) job.cancelled = true; return null; }
  async backup({accountId,path:filename,password,requestId,restore}) {
    this.account(accountId);
    if (!text(password,1024) || Buffer.byteLength(password) < 8 || typeof restore !== 'boolean') throw invalid('备份密码需为8至1024字节');
    const destination = fileDestination(filename,'werc');
    const job = this.begin(requestId);
    try { return await (restore ? this.restore(accountId,destination,password,job) : this.exportBackup(accountId,destination,password,job)); }
    finally { this.jobs.delete(requestId); }
  }
  async exportBackup(account, destination, password, job) {
    const salt = randomBytes(16), prefix = randomBytes(4);
    const aad = Buffer.from(JSON.stringify({format:'WeRC-library-backup',version:1,salt:salt.toString('hex'),nonce_prefix:prefix.toString('hex'),rounds}));
    const key = await deriveKey(password,salt,rounds,32,'sha256');
    try {
      job.check(); this.account(account);
      const snapshot = this.db.prepare('SELECT id,revision FROM mac_management_library WHERE account=? ORDER BY position DESC').all(account);
      return await publish(destination,async file=>{
        await file.writeFile(Buffer.concat([aad,Buffer.from('\n')]));
        let count = 0;
        const write = async frame=>{
          const plain = Buffer.from(JSON.stringify(frame));
          try { await file.writeFile(encrypt(key,nonce(prefix,count),aad,plain).toString('hex')+'\n'); }
          finally { plain.fill(0); }
        };
        for (const expected of snapshot) {
          job.check(); this.account(account);
          const row = this.db.prepare('SELECT * FROM mac_management_library WHERE account=? AND id=?').get(account,expected.id);
          if (!row || row.revision !== expected.revision) throw failure('DOCUMENT_CONFLICT','备份期间资料变化；未发布备份');
          const item = this.open(row);
          await write({frame:'document',id:row.id,kind:row.kind,data:item.entry}); count++;
        }
        for (const expected of snapshot) {
          if (this.db.prepare('SELECT revision FROM mac_management_library WHERE account=? AND id=?').get(account,expected.id)?.revision !== expected.revision)
            throw failure('DOCUMENT_CONFLICT','备份期间资料变化；未发布备份');
        }
        job.check(); this.account(account); await write({frame:'end',documents:count});
        job.check(); return count;
      });
    } finally { key.fill(0); }
  }
  async restore(account, destination, password, job) {
    if (!fs.statSync(destination,{throwIfNoEntry:false})?.isFile()) throw failure('SOURCE_NOT_FOUND','备份文件无法打开');
    const stagingPath = path.join(this.dir,'.library-import-'+randomUUID()+'.sqlite');
    let staging,key;
    try {
      fs.closeSync(fs.openSync(stagingPath,'wx',0o600));
      staging = new DatabaseSync(stagingPath); staging.exec(schema);
      const add = staging.prepare(insert), namespace = randomUUID();
      let aad,prefix,count = 0,ended = false;
      for await (const line of backupLines(destination)) {
        job.check(); this.account(account);
        if (!aad) {
          let h; try { h = JSON.parse(line.toString('utf8')); } catch { throw backupInvalid(); }
          if (!object(h) || Object.keys(h).sort().join(',') !== 'format,nonce_prefix,rounds,salt,version' || h.format !== 'WeRC-library-backup' ||
            h.version !== 1 || h.rounds !== rounds || !/^[a-f0-9]{32}$/i.test(h.salt) || !/^[a-f0-9]{8}$/i.test(h.nonce_prefix)) throw backupInvalid();
          aad = Buffer.from(line); prefix = Buffer.from(h.nonce_prefix,'hex');
          key = await deriveKey(password,Buffer.from(h.salt,'hex'),rounds,32,'sha256'); job.check(); continue;
        }
        if (ended || !line.length || line.length%2 || !/^[a-f0-9]+$/i.test(line.toString('ascii'))) throw backupInvalid();
        let plain,frame;
        try { plain = decrypt(key,nonce(prefix,count),aad,Buffer.from(line.toString('ascii'),'hex')); frame = JSON.parse(plain.toString('utf8')); }
        catch { throw backupInvalid(); } finally { plain?.fill(0); }
        if (object(frame) && frame.frame === 'end' && Object.keys(frame).sort().join(',') === 'documents,frame' && frame.documents === count) { ended = true; continue; }
        if (!object(frame) || frame.frame !== 'document' || Object.keys(frame).sort().join(',') !== 'data,frame,id,kind' ||
          typeof frame.id !== 'string' || !/^[a-z0-9:-]{1,128}$/i.test(frame.id) || !object(frame.data)) throw backupInvalid();
        if (!categories.has(frame.kind)) throw failure('BACKUP_UNSUPPORTED_KIND','此备份含此 Mac 版本尚未支持的归档类型，未导入任何资料：'+frame.kind);
        let entry; try { entry = entryValue(frame.kind,frame.data); } catch { throw backupInvalid(); }
        if (frame.kind === 'transcript' && entry.source) {
          let source; try { source = JSON.parse(entry.source); } catch {}
          if (source?.kind === 'archived') throw failure('BACKUP_UNSUPPORTED_KIND','此转写稿依赖聊天归档，当前导入仅支持独立资料');
        }
        const id = createHash('sha256').update(namespace+':'+frame.id).digest('hex');
        try { add.run(...values(this.seal(account,id,frame.kind,1,entry))); }
        catch (error) { if (error.code === 'ERR_SQLITE_ERROR') throw backupInvalid(); throw error; }
        count++;
      }
      if (!ended) throw backupInvalid();
      job.check(); this.account(account);
      // The staging database contains only newly encrypted records. No target
      // transaction is held across file I/O or password derivation.
      this.db.exec('BEGIN IMMEDIATE');
      try {
        const target = this.db.prepare(insert);
        for (const row of staging.prepare('SELECT * FROM mac_management_library ORDER BY position').iterate()) target.run(...values(row));
        this.db.exec('COMMIT');
      } catch (error) { this.db.exec('ROLLBACK'); throw error; }
      return count;
    } catch (error) {
      if (error.code?.startsWith('E') && error.code !== 'ERR_SQLITE_ERROR') throw backupInvalid();
      throw error;
    } finally {
      key?.fill(0); staging?.close();
      await fs.promises.rm(stagingPath,{force:true}).catch(()=>{});
      await fs.promises.rm(stagingPath+'-journal',{force:true}).catch(()=>{});
    }
  }
  async exportTranscript({accountId,id,format,path:filename}) {
    const {entry} = this.item(accountId,id,'transcript');
    if (!['txt','json','srt'].includes(format)) throw invalid('转写稿支持TXT、SRT、JSON');
    if (format !== 'txt' && !entry.transcript) throw failure('TRANSCRIPT_TIMINGS_MISSING','旧转写稿没有字幕时间');
    const data = format === 'txt' ? entry.text : format === 'json' ? JSON.stringify(entry.transcript,null,2) :
      entry.transcript.segments.map((s,i)=>`${i+1}\n${srtTime(s.from_ms)} --> ${srtTime(s.until_ms)}\n${s.text}\n\n`).join('');
    const bytes = Buffer.from(data);
    return publish(fileDestination(filename,format),async file=>{await file.writeFile(bytes);return bytes.length;});
  }
  async scan(requestId) {
    const job = this.begin(requestId);
    try {
      let bytes = 0, files = 0;
      // The database and its journals are the complete storage owned by this
      // module. Never recurse through native-runtime copies or account paths.
      for (const name of ['alwe.sqlite','alwe.sqlite-wal','alwe.sqlite-shm']) {
        const stat = await fs.promises.lstat(path.join(this.dir,name)).catch(error=>{if(error.code === 'ENOENT')return null;throw error;});
        job.check(); if (stat?.isFile()) {bytes += stat.size; files++;}
      }
      const pragma = name=>Number(Object.values(this.db.prepare('PRAGMA '+name).get())[0]);
      let protectedRecords = 0;
      for (const table of ['mac_management_library','received_media_assets','received_voice_cache']) {
        if (this.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table))
          protectedRecords += this.db.prepare('SELECT COUNT(*) AS n FROM '+table).get().n;
      }
      return {database:{database_bytes:pragma('page_size')*pragma('page_count'),reusable_bytes:pragma('page_size')*pragma('freelist_count'),
        query_bytes:0,query_rows:0,protected_records:protectedRecords},categories:[{id:'database',label:'WeAL 本机数据库',bytes,files,clearable:false,
        note:'仅统计 WeAL 的 alwe.sqlite 及其日志；包含资料、授权和已保存记录，不扫描微信目录。'}]};
    } finally { this.jobs.delete(requestId); }
  }
  async dispose(){this.closed=true;for(const job of this.jobs.values())job.cancelled=true;await Promise.allSettled([...this.pending]);}
  call(command,args = {}){
    const work=this.dispatch(command,args);this.pending.add(work);
    work.then(()=>this.pending.delete(work),()=>this.pending.delete(work));return work;
  }
  async dispatch(command,args = {}) {
    if(this.closed)throw failure('UNAVAILABLE','本机资料库已关闭');
    if (!object(args)) throw invalid();
    switch (command) {
      case 'library_page': return this.page(args);
      case 'library_save': return this.save(args);
      case 'library_delete': return this.remove(args);
      case 'library_backup': return this.backup(args);
      case 'export_transcript': return this.exportTranscript(args);
      case 'cancel_browse': case 'cancel_storage_scan': return this.cancel(args.requestId);
      case 'desktop_preferences': return this.preferences();
      case 'save_desktop_preferences': return this.savePreferences(args.value);
      case 'runtime_location': return {executable:process.execPath,identifier:'org.wendi.public.weal',data_directory:this.dir,
        mcp_stdio_executable:path.resolve(__dirname,'../../bin/werc-mcp-stdio')};
      case 'storage_location': return {directory:this.dir,pending_directory:null,previous_directory:null,last_error:null};
      case 'scan_storage': return this.scan(args.requestId);
      case 'asr_status': return this.speech.status();
      case 'model_catalog': return this.models ? this.models.call(command,args) : {models:this.speech.modelRegistry.models.map(item=>({...item})),
        installed:this.speech.status().models,removable:[],job:null,directory:this.speech.execution().directory,engine_available:this.speech.engineAvailable()};
      case 'sherpa_catalog': return {runtime_available:false,cpu_runtime_available:false,cuda_runtime_available:false,provider:'cpu',removable_runtime:false,removable_cuda_runtime:false,models:[]};
      default: throw failure('UNSUPPORTED_PLATFORM','此 Mac 本机管理功能尚不可用：'+command);
    }
  }
}
module.exports = {MacManagementStore};
