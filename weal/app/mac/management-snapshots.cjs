'use strict';
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID} = require('node:crypto');
const {DatabaseSync, backup} = require('node:sqlite');
const {constants, zstdDecompressSync} = require('node:zlib');
const {setImmediate: yieldControl} = require('node:timers/promises');

const schemaName = 'wechat4_columns_v1';
const schemaVersion = Buffer.from('SQLite format 3\0');
const tableName = /^[A-Za-z0-9_]{1,128}$/;
const messageTable = /^Msg_[A-Fa-f0-9]{32}$/;
const mapperTable = /^Name2Id(?:_[A-Za-z0-9_]{1,120})?$/;
const sourceMode = 'imported_snapshot';
const limitRows = 50000;
const limitField = 1024*1024;
const limitBundle = 32*limitField;
const limitDb = 256*limitField;
const limitWal = 128*limitField;
const commands = new Set(['import_history','remove_history','history_import_progress']);
const messages = {
  SCHEMA_UNSUPPORTED:'快照的消息、联系人或会话表不符合已支持的结构',
  DATABASE_LIMIT_EXCEEDED:'快照超过本机导入上限',
  SOURCE_BUSY_OR_DENIED:'请提供可读取的离线副本',
  SOURCE_CHANGED:'所选主库或 WAL 已变化，请重新选择副本',
  ENCRYPTED_SNAPSHOT_UNSUPPORTED:'本版仅支持明文 SQLite 离线快照；不会尝试解密',
  SNAPSHOT_FORMAT_UNSUPPORTED:'所选文件缺少明文 SQLite 文件头，加密或未知格式无法导入',
  QUERY_CANCELED:'导入已取消',
};
const failure = code => Object.assign(new Error(messages[code] ?? code),{code});
const decoder = new TextDecoder('utf-8',{fatal:true});

const dbSchema = `CREATE TABLE IF NOT EXISTS mac_snapshot_sources(
    account TEXT NOT NULL,id TEXT NOT NULL,dedupe TEXT NOT NULL,header TEXT NOT NULL,key BLOB NOT NULL,
    PRIMARY KEY(account,id),UNIQUE(account,dedupe));
  CREATE TABLE IF NOT EXISTS mac_snapshot_records(
    account TEXT NOT NULL,source TEXT NOT NULL,kind TEXT NOT NULL,ordinal INTEGER NOT NULL,value BLOB NOT NULL,
    PRIMARY KEY(account,source,kind,ordinal));`;

function quoted(name) {
  if (!tableName.test(name)) throw failure('SCHEMA_UNSUPPORTED');
  return `"${name}"`;
}
function columns(db,table) {
  return db.prepare(`PRAGMA main.table_xinfo(${quoted(table)})`).all().filter(col=>col.hidden===0).map(col=>col.name);
}
function column(cols, names, required = false) {
  const value = names.find(name=>cols.includes(name)) ?? names.map(name=>cols.find(col=>col.toLowerCase()===name.toLowerCase())).find(Boolean);
  if (value) return quoted(value);
  if (required) throw failure('SCHEMA_UNSUPPORTED');
  return 'NULL';
}
function tablePlans(db) {
  const list = db.prepare("SELECT * FROM pragma_table_list WHERE schema='main' LIMIT 4099").all();
  if (list.length >= 4099) throw failure('DATABASE_LIMIT_EXCEEDED');
  const plans = [];
  for (const row of list.sort((a,b)=>a.name.localeCompare(b.name))) {
    const table = row.name, recognized = ['contact','SessionTable'].includes(table) || table.startsWith('Msg_') || mapperTable.test(table);
    if (!recognized) continue;
    if (row.schema!=='main' || row.type!=='table' || !tableName.test(table)) throw failure('SCHEMA_UNSUPPORTED');
    const fields=columns(db,table);
    const pick=(...names)=>column(fields,names,true);
    const maybe=(name)=>column(fields,[name]);
    let kind, values, order;
    if (mapperTable.test(table)) {
      if (row.wr) throw failure('SCHEMA_UNSUPPORTED');
      kind='identity'; values=`rowid AS local_id,${pick('user_name')} AS username`;order='local_id';
    } else if (table==='contact') {
      kind='contact'; values=`${pick('username')} AS username,${maybe('nick_name')} AS nickname,${maybe('remark')} AS remark,${maybe('alias')} AS alias`;
      order='username,nickname,remark,alias';
    } else if (table==='SessionTable') {
      kind='session'; values=`${pick('username')} AS username,${pick('last_timestamp')} AS timestamp,${maybe('summary')} AS summary,${maybe('unread_count')} AS unread_count`;
      order='timestamp,username,summary,unread_count';
    } else {
      if (!messageTable.test(table)) throw failure('SCHEMA_UNSUPPORTED');
      kind='message'; values=`${pick('local_id')} AS local_id,${pick('create_time','createTime')} AS timestamp,
        ${pick('local_type')} AS message_type,${pick('message_content','messageContent','content')} AS body,
        ${maybe('server_id')} AS server_id,${maybe('sort_seq')} AS sequence,${maybe('real_sender_id')} AS sender,
        ${maybe('compress_content')} AS compressed`;
      order='timestamp,local_id';
    }
    plans.push({table,kind,sql:`SELECT ${values} FROM main.${quoted(table)} ORDER BY ${order} LIMIT ${limitRows+1}`});
  }
  if (!plans.some(plan=>plan.kind!=='identity')) throw failure('SCHEMA_UNSUPPORTED');
  return plans;
}
function scalar(value,max) {
  if (typeof value!=='bigint' || value<0n || value>BigInt(max)) throw failure('SCHEMA_UNSUPPORTED');
  return Number(value);
}
function integerText(value) {
  if (typeof value!=='bigint') throw failure('SCHEMA_UNSUPPORTED');
  return value.toString();
}
function exactServerId(value) {
  if (value == null) return '0';
  if (typeof value==='bigint') return value.toString();
  if (typeof value==='string' && /^\d{1,20}$/.test(value) && BigInt(value)<=0xffffffffffffffffn) return value;
  throw failure('SCHEMA_UNSUPPORTED');
}
function takeText(value,cap=limitField) {
  if (value==null) return null;
  if (typeof value==='string') {
    if (Buffer.byteLength(value)>cap) throw failure('DATABASE_LIMIT_EXCEEDED');
    return value;
  }
  if (!(value instanceof Uint8Array)) throw failure('SCHEMA_UNSUPPORTED');
  let bytes = Buffer.from(value);
  if (bytes.length > cap) throw failure('DATABASE_LIMIT_EXCEEDED');
  if (bytes.length>=4 && bytes.readUInt32LE()===0xfd2fb528) {
    try {bytes=zstdDecompressSync(bytes,{maxOutputLength:cap,params:{[constants.ZSTD_d_windowLogMax]:23}});}
    catch {throw failure('COMPRESSED_CONTENT_INVALID');}
  }
  try {return decoder.decode(bytes);} catch {return null;}
}
function identity(value) {
  const id = takeText(value,4096);
  if (!id || /[\x00-\x1f\x7f]/.test(id)) throw failure('SCHEMA_UNSUPPORTED');
  return id;
}
function projectedBody(raw,type) {
  if (raw == null) return null;
  if (type!==1 && /^(?:<\?xml\b|<\/?(?:msg|appmsg|sysmsg|refermsg|img|videomsg|voicemsg|emoji)(?:\s|[/>]))/i.test(raw.trimStart())) return null;
  return raw.replace(/\0/g,'');
}
function fromPlan(plan,row,identities,conversations) {
  switch (plan.kind) {
    case 'contact': return {username:identity(row.username),nickname:takeText(row.nickname),remark:takeText(row.remark),alias:takeText(row.alias)};
    case 'session': return {username:identity(row.username),timestamp:scalar(row.timestamp,253402300800),summary:takeText(row.summary),
      unread_count:row.unread_count==null?null:scalar(row.unread_count,Number.MAX_SAFE_INTEGER)};
    case 'message': {
      const local=integerText(row.local_id), type=BigInt.asUintN(64,BigInt(integerText(row.message_type)));
      const message_type=Number(type&0xffffffffn),app_subtype=Number(type>>32n);
      const text=projectedBody(takeText(row.compressed)||takeText(row.body),message_type);
      return {id:`${plan.table}:${local}`,conversation_id:conversations.get(plan.table.toLowerCase())??`table:${plan.table}`,
        sender_id:row.sender==null?null:identities.get(integerText(row.sender))??null,
        local_id:local,server_id:exactServerId(row.server_id),timestamp:scalar(row.timestamp,253402300800),
        sequence:row.sequence==null?local:integerText(row.sequence),message_type,app_subtype,text,direction:'unknown',
        content_status:text!=null?'decoded':'binary_or_missing'};
    }
  }
}
async function regular(filename,maximum,required) {
  const meta = await fsp.lstat(filename).catch(err=>{if (!required && err.code==='ENOENT') return null;throw failure('SOURCE_BUSY_OR_DENIED');});
  if (!meta) return null;
  if (!meta.isFile()) throw failure('UNSAFE_PATH');
  if (meta.size>maximum) throw failure('DATABASE_LIMIT_EXCEEDED');
  return meta;
}
function unchanged(before,after) {
  return before===null?after===null:!!after&&before.dev===after.dev&&before.ino===after.ino&&
    before.size===after.size&&before.mtimeMs===after.mtimeMs&&before.ctimeMs===after.ctimeMs;
}
async function pinSource(selected) {
  if (typeof selected!=='string' || !path.isAbsolute(selected) || selected.startsWith('//') || /[\x00-\x1f\x7f]/.test(selected))
    throw failure('UNSAFE_PATH');
  const initial = await regular(selected,limitDb,true);
  const filename = await fsp.realpath(selected);
  const main = await regular(filename,limitDb,true);
  if (!unchanged(initial,main)) throw failure('SOURCE_CHANGED');
  const wal = await regular(filename+'-wal',limitWal,false);
  await regular(filename+'-shm',limitWal,false);
  const fh = await fsp.open(filename,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);
  try {
    const bytes=Buffer.alloc(schemaVersion.length);
    if ((await fh.read(bytes,0,bytes.length,0)).bytesRead!==bytes.length || !bytes.equals(schemaVersion))
      throw failure('SNAPSHOT_FORMAT_UNSUPPORTED');
  } finally {await fh.close();}
  return {filename,main,wal};
}
async function imageDigest(filename) {
  const hash=createHash('sha256');
  for await (const chunk of fs.createReadStream(filename)) hash.update(chunk);
  return hash.digest('hex');
}
function aad(account,id,kind,ordinal) {return Buffer.from(JSON.stringify([account,id,kind,ordinal]));}
function seal(key,plaintext,associated) {
  const nonce=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,nonce);
  cipher.setAAD(associated);
  const ciphertext=Buffer.concat([cipher.update(plaintext),cipher.final()]);
  return Buffer.concat([nonce,cipher.getAuthTag(),ciphertext]);
}

class MacManagementSnapshots {
  constructor({backend,accountExists,safeStorage,consumeOpenTarget}) {
    Object.assign(this,{backend,accountExists,safeStorage,consumeOpenTarget});
    this.active=new Map();this.progress=new Map();this.registered=new WeakSet();
    this.ensure(this.backend().db);
  }
  supports(command) {return commands.has(command);}
  account(id) {
    if (typeof id!=='string' || !id || id==='weal-local-imports' || !this.accountExists(id)) throw failure('ACCOUNT_NOT_FOUND');
  }
  protect() {
    if (!this.safeStorage?.isEncryptionAvailable?.()) throw failure('PROTECTION_UNAVAILABLE');
    return this.safeStorage;
  }
  ensure(db) {
    if (this.registered.has(db)) return;
    db.exec(dbSchema);
    // The wrapped key is retained only during a statement. Decrypted record data
    // is projected inside SQLite without persisting any additional plaintext table.
    let last=null;
    const clear=()=>{if(last)last.key.fill(0);last=null;};
    db.function('weal_snapshot_read',{deterministic:true},(account,id,kind,ordinal,wrapped,value)=>{
      try {
        const stamp=Buffer.from(wrapped).toString('base64');
        if (!last || last.stamp!==stamp) {
          clear();
          const key=Buffer.from(this.protect().decryptString(Buffer.from(wrapped)),'base64');
          if (key.length!==32) {key.fill(0);throw Error();}
          last={stamp,key};queueMicrotask(clear);
        }
        if (value.length<28) throw Error();
        const decipher=createDecipheriv('aes-256-gcm',last.key,value.subarray(0,12));
        decipher.setAAD(aad(account,id,kind,ordinal));decipher.setAuthTag(value.subarray(12,28));
        const text=Buffer.concat([decipher.update(value.subarray(28)),decipher.final()]);
        try {return text.toString();} finally {text.fill(0);}
      } catch {clear();throw failure('SNAPSHOT_CORRUPTED');}
    });
    this.registered.add(db);
  }
  sources(account) {
    if (account==='weal-local-imports') return [];
    this.account(account);
    const db=this.backend().db;this.ensure(db);
    return db.prepare('SELECT header FROM mac_snapshot_sources WHERE account=? ORDER BY rowid DESC').all(account).map(row=>JSON.parse(row.header));
  }
  rowsSql(kind,filterSource) {
    if (!['message','session','contact'].includes(kind)) throw failure('INVALID_ARGUMENT');
    return `SELECT s.id AS source_id,weal_snapshot_read(r.account,r.source,r.kind,r.ordinal,s.key,r.value) AS item
      FROM mac_snapshot_records r JOIN mac_snapshot_sources s ON s.account=r.account AND s.id=r.source
      WHERE r.account=? AND r.kind='${kind}' ${filterSource?'AND r.source=?':''}`;
  }
  close() {for (const job of this.active.values()) job.canceled=true;}
  cancel(id) {const job=this.active.get(id);if(job)job.canceled=true;return null;}
  async call(command,args={}) {
    this.account(args.accountId);
    switch(command) {
      case 'import_history':return this.import(args);
      case 'history_import_progress':return {...(this.progress.get(args.accountId)??{phase:'idle',messages:0,contacts:0,sessions:0,error:null})};
      case 'remove_history': {
        const db=this.backend().db;this.ensure(db);db.exec('SAVEPOINT snapshot_remove');
        try {
          const removed=db.prepare('DELETE FROM mac_snapshot_sources WHERE account=? AND id=?').run(args.accountId,args.id);
          if (!removed.changes) throw failure('SOURCE_NOT_FOUND');
          db.prepare('DELETE FROM mac_snapshot_records WHERE account=? AND source=?').run(args.accountId,args.id);
          db.exec('RELEASE snapshot_remove');return null;
        } catch(error) {db.exec('ROLLBACK TO snapshot_remove; RELEASE snapshot_remove');throw error;}
      }
      default:throw failure('FORBIDDEN');
    }
  }
  async import({accountId,path:requested,allowPlaintext,keyHex,confirmed,requestId=randomUUID()}) {
    if (confirmed!==true) throw failure('CONFIRMATION_REQUIRED');
    if (allowPlaintext!==true || (keyHex!=null&&keyHex!=='')) throw failure('ENCRYPTED_SNAPSHOT_UNSUPPORTED');
    if (typeof requestId!=='string' || !/^[A-Za-z0-9-]{1,64}$/.test(requestId)) throw failure('INVALID_ARGUMENT');
    if (this.active.size) throw failure('BUSY');
    this.protect();
    const job={canceled:false}, progress={request_id:requestId,phase:'waiting',messages:0,contacts:0,sessions:0,error:null};
    this.active.set(requestId,job);this.progress.set(accountId,progress);
    if (this.progress.size>100) this.progress.delete(this.progress.keys().next().value);
    const started=Date.now();
    const check=()=>{
      if (job.canceled) throw failure('QUERY_CANCELED');
      if (Date.now()-started>60000) throw failure('SOURCE_BUSY_OR_DENIED');
    };
    let scratch,connection,copy,key;
    try {
      const selected=await this.consumeOpenTarget?.({path:requested,kind:'history'});
      if (!selected) throw failure('OPEN_PATH_REQUIRED');
      check();
      progress.phase='reading';
      const pin=await pinSource(selected);
      scratch=await fsp.mkdtemp(path.join(os.tmpdir(),'weal-offline-snapshot-'));
      const destination=path.join(scratch,'snapshot.db');
      connection=new DatabaseSync(pin.filename,{readOnly:true,allowExtension:false,timeout:1000});
      connection.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON; PRAGMA temp_store=MEMORY');
      const page=connection.prepare('PRAGMA page_size').get().page_size;
      const total=connection.prepare('PRAGMA page_count').get().page_count;
      if (page*total>limitDb) throw failure('DATABASE_LIMIT_EXCEEDED');
      await backup(connection,destination,{rate:256,progress:({totalPages})=>{
        check(); if (totalPages*page>limitDb) throw failure('DATABASE_LIMIT_EXCEEDED');
      }});
      connection.close();connection=null;
      check();
      if (!unchanged(pin.main,await regular(pin.filename,limitDb,true)) ||
          !unchanged(pin.wal,await regular(pin.filename+'-wal',limitWal,false))) throw failure('SOURCE_CHANGED');
      await fsp.chmod(destination,0o600);
      if ((await fsp.stat(destination)).size>limitDb) throw failure('DATABASE_LIMIT_EXCEEDED');
      // Backup may inherit WAL mode from the source. Switch only the private
      // staging image to a self-contained file before unlinking its pathname.
      const staging=new DatabaseSync(destination,{allowExtension:false});
      try {
        staging.exec('PRAGMA trusted_schema=OFF');
        if (staging.prepare('PRAGMA journal_mode=DELETE').get().journal_mode!=='delete') throw failure('DATABASE_READ_FAILED');
      } finally {staging.close();}
      const source_sha256=await imageDigest(destination);
      copy=new DatabaseSync(destination,{readOnly:true,allowExtension:false});
      copy.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON; PRAGMA temp_store=MEMORY');
      // The open descriptor suffices on macOS and the staging plaintext has
      // no remaining directory entry while the rows are validated and sealed.
      await fsp.unlink(destination);
      const plans=tablePlans(copy);
      progress.phase='validating';
      if (copy.prepare('PRAGMA quick_check(1)').get().quick_check!=='ok') throw failure('DATABASE_CORRUPT');
      check();
      const id=randomUUID(), digest=createHash('sha256').update(schemaName);
      const identities=new Map(),conversations=new Map(),records=[];
      key=randomBytes(32);
      let size=0;
      for (const plan of plans.filter(item=>item.kind==='identity')) {
        let perTable=0;
        const query=copy.prepare(plan.sql);query.setReadBigInts(true);
        for (const row of query.iterate()) {
          if (++perTable>limitRows) throw failure('ROW_LIMIT_EXCEEDED');
          const username=identity(row.username), tag=integerText(row.local_id);
          if (identities.has(tag) && identities.get(tag)!==username) throw failure('SCHEMA_UNSUPPORTED');
          identities.set(tag,username);conversations.set('msg_'+createHash('md5').update(username).digest('hex'),username);
          size+=Buffer.byteLength(username)+96;
          if (identities.size>100000 || size>limitBundle) throw failure('DATABASE_LIMIT_EXCEEDED');
          if (perTable%256===0) {await yieldControl();check();}
        }
      }
      progress.phase='importing';
      const knownKeys = new Set();
      for (const plan of plans.filter(item=>item.kind!=='identity')) {
        let perTable=0;
        const query=copy.prepare(plan.sql);query.setReadBigInts(true);
        for (const row of query.iterate()) {
          if (++perTable>limitRows) throw failure('ROW_LIMIT_EXCEEDED');
          const value=fromPlan(plan,row,identities,conversations);
          if (plan.kind==='message') {
            if (knownKeys.has(value.id)) throw failure('SCHEMA_UNSUPPORTED');
            knownKeys.add(value.id);
          }
          const bytes=Buffer.from(JSON.stringify(value));
          try {
            size+=bytes.length+128;
            if (size>limitBundle || records.length>=limitRows*2) throw failure('DATABASE_LIMIT_EXCEEDED');
            const ordinal=records.length;
            digest.update(plan.kind).update('\0').update(bytes).update('\0');
            records.push({kind:plan.kind,ordinal,value:seal(key,bytes,aad(accountId,id,plan.kind,ordinal))});
            const counter={message:'messages',contact:'contacts',session:'sessions'}[plan.kind];
            progress[counter]++;
            if (records.length%256===0) {await yieldControl();check();}
          } finally {bytes.fill(0);}
        }
      }
      check();this.account(accountId);
      const db=this.backend().db;this.ensure(db);
      const dedupe=digest.digest('hex');
      const old=db.prepare('SELECT header FROM mac_snapshot_sources WHERE account=? AND dedupe=?').get(accountId,dedupe);
      if (old) {progress.phase='complete';return JSON.parse(old.header);}
      const header={id,account_id:accountId,source_sha256,schema:schemaName,encryption:'plaintext_explicit',
        label:'导入的离线 SQLite 快照',imported_at:new Date().toISOString(),data_mode:sourceMode,
        message_count:progress.messages,contact_count:progress.contacts,session_count:progress.sessions,
        wal_present:!!pin.wal?.size,real_wechat_verified:false,historical_complete:false};
      const wrapped=this.protect().encryptString(key.toString('base64'));
      db.exec('SAVEPOINT snapshot_import');
      try {
        db.prepare('INSERT INTO mac_snapshot_sources VALUES(?,?,?,?,?)').run(accountId,id,dedupe,JSON.stringify(header),wrapped);
        const insert=db.prepare('INSERT INTO mac_snapshot_records VALUES(?,?,?,?,?)');
        for (const record of records) insert.run(accountId,id,record.kind,record.ordinal,record.value);
        db.exec('RELEASE snapshot_import');
      } catch(error) {db.exec('ROLLBACK TO snapshot_import; RELEASE snapshot_import');throw error;}
      progress.phase='complete';return header;
    } catch(error) {
      const extensionMissing = /no such (?:module|tokenizer):/.test(error.message??'');
      const code = extensionMissing?'SCHEMA_EXTENSION_UNSUPPORTED':
        error.code&&!error.code.startsWith('ERR_')?error.code:'DATABASE_READ_FAILED';
      progress.phase=code==='QUERY_CANCELED'?'canceled':'failed';progress.error=code;
      throw failure(code);
    } finally {
      key?.fill(0);if (copy) copy.close();if (connection) connection.close();
      this.active.delete(requestId);
      if (scratch) await fsp.rm(scratch,{recursive:true,force:true});
    }
  }
}
module.exports={MacManagementSnapshots,sourceMode};
