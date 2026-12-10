'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {DatabaseSync} = require('node:sqlite');
const {createHash,createCipheriv,createDecipheriv,randomBytes} = require('node:crypto');
const {zstdCompressSync} = require('node:zlib');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const {Backend} = require('../app/backend.cjs');
const {MacManagementSnapshots} = require('../app/mac/management-snapshots.cjs');
const {MacManagementHistory} = require('../app/mac/management-history.cjs');

const primary='owned-account', other='other-owned-account';
const peer='wxid_owned_peer', own='wxid_owned_self';
const table='Msg_'+createHash('md5').update(peer).digest('hex');
const exact='18446744073709551615';
const maximum='9223372036854775807';
const confirmed={allowPlaintext:true,confirmed:true,keyHex:null};
const time=1780000000;
const sensitive='owned fixture message persisted only via encrypted snapshots';
const rejects=(work,code)=>assert.rejects(work,{code});

async function fixture(t) {
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'weal-snapshot-owned-'));
  const backend=new Backend(path.join(root,'profile'),0);
  const files=new Set(), opened=[];
  const accountExists=id=>[primary,other].includes(id);
  const master=randomBytes(32);
  const safeStorage={isEncryptionAvailable:()=>true,encryptString(value){
    const nonce=randomBytes(12), cipher=createCipheriv('aes-256-gcm',master,nonce);
    const body=Buffer.concat([cipher.update(value),cipher.final()]);
    return Buffer.concat([nonce,cipher.getAuthTag(),body]);
  },decryptString(value){
    const decipher=createDecipheriv('aes-256-gcm',master,value.subarray(0,12));
    decipher.setAuthTag(value.subarray(12,28));
    return Buffer.concat([decipher.update(value.subarray(28)),decipher.final()]).toString();
  }};
  const snapshots=new MacManagementSnapshots({backend:()=>backend,accountExists,safeStorage,
    consumeOpenTarget:({path,kind})=>kind==='history'&&files.delete(path)?path:null});
  const history=new MacManagementHistory({backend:()=>backend,accountExists,snapshots:()=>snapshots});
  t.after(async()=>{for(const db of opened.reverse())db.close();await backend.close();await fs.rm(root,{recursive:true,force:true});});
  const dbPath=filename=>path.join(root,filename);
  const sqlite=(filename,config={})=>{
    const db=new DatabaseSync(dbPath(filename),config); opened.push(db);return db;
  };
  const submit=(filename,extras={})=>snapshots.call('import_history',{accountId:primary,path:dbPath(filename),...confirmed,...extras});
  const importFile=(filename,extras={})=>{files.add(dbPath(filename));return submit(filename,extras);};
  function sources(db,{valid=true,alias=false}={}) {
    db.exec(`CREATE TABLE Name2Id(user_name TEXT);INSERT INTO Name2Id(rowid,user_name) VALUES(1,'${peer}'),(2,'${own}');
      CREATE TABLE contact(username TEXT,nick_name TEXT,remark TEXT,alias TEXT);
      CREATE TABLE SessionTable(username TEXT,last_timestamp INTEGER,summary TEXT,unread_count INTEGER);
      CREATE TABLE ${table}(local_id INTEGER,${alias?'createTime':'create_time'} INTEGER,
        ${valid?'local_type':'localType'} INTEGER,${alias?'messageContent':'message_content'} TEXT,server_id,sort_seq INTEGER,real_sender_id INTEGER,compress_content BLOB)`);
  }
  return {root,backend,snapshots,history,sqlite,files,dbPath,submit,importFile,sources};
}

test('a selected readonly SQLite backup includes committed WAL rows and omits uncommitted rows',async t=>{
  const f=await fixture(t);
  const writer=f.sqlite('messages.db');
  writer.exec('PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0');
  f.sources(writer,{alias:true});
  writer.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  writer.prepare(`INSERT INTO ${table} VALUES(?,?,?,?,?,?,?,?)`).run(1,time,1,sensitive,exact,9,1,null);
  writer.prepare('INSERT INTO contact VALUES(?,?,?,?)').run(peer,'Owned nickname','Owned remark','owned-alias');
  writer.prepare('INSERT INTO SessionTable VALUES(?,?,?,?)').run(peer,time,'Owned session summary',3);
  writer.exec('BEGIN');
  writer.prepare(`INSERT INTO ${table} VALUES(?,?,?,?,?,?,?,?)`).run(2,time+1,1,'never committed','12',10,2,null);
  await fs.copyFile(f.dbPath('messages.db'),f.dbPath('primary-only.db'));
  const handle=f.sqlite('primary-only.db',{readOnly:true});
  assert.equal(handle.prepare(`SELECT count(*) AS found FROM ${table}`).get().found,0);
  const header=await f.importFile('messages.db');
  writer.exec('ROLLBACK');
  assert.equal(header.account_id,primary);
  assert.equal(header.data_mode,'imported_snapshot');
  assert.equal(header.schema,'wechat4_columns_v1');
  assert.equal(header.encryption,'plaintext_explicit');
  assert.equal(header.wal_present,true);
  assert.equal(header.historical_complete,false);
  assert.equal(header.real_wechat_verified,false);
  assert.match(header.source_sha256,/^[a-f0-9]{64}$/);
  assert.deepEqual([header.message_count,header.contact_count,header.session_count],[1,1,1]);
  const commands=await f.history.call('history_messages',{accountId:primary,query:{}});
  assert.equal(commands.data_mode,'imported_snapshot');
  assert.equal(commands.data[0].server_id,exact);
  assert.equal(commands.data[0].sender_id,peer);
  assert.equal(commands.data[0].text,sensitive);
  assert.equal(commands.data.length,1);
  assert.deepEqual(commands.source_ids,[header.id]);
  const clean = f.backend.db.prepare('SELECT value FROM mac_snapshot_records WHERE kind=?').get('message');
  assert(!Buffer.from(clean.value).includes(Buffer.from(sensitive)));
  const contacts=await f.history.call('history_contacts',{accountId:primary});
  assert.deepEqual({...contacts[0]},{username:peer,nickname:'Owned nickname',remark:'Owned remark',alias:'owned-alias'});
  const sessions=await f.history.call('history_sessions',{accountId:primary});
  assert.deepEqual({...sessions[0]},{username:peer,timestamp:time,summary:'Owned session summary',unread_count:3});
  const saved=await f.snapshots.call('history_import_progress',{accountId:primary});
  assert.equal(saved.phase,'complete');
  assert.equal(saved.messages,1);
});

test('repeat imports dedupe after WAL checkpoint and each desktop account owns separate snapshots',async t=>{
  const f=await fixture(t);
  const db=f.sqlite('dup.db');
  db.exec('PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0');
  f.sources(db);
  db.prepare(`INSERT INTO ${table} VALUES(?,?,?,?,?,?,?,?)`).run(1,time,1,'unique',exact,1,1,null);
  const a=await f.importFile('dup.db');
  db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  const b=await f.importFile('dup.db');
  assert.deepEqual(b,a);
  const c=await f.importFile('dup.db',{accountId:other});
  assert.notEqual(c.id,a.id);
  assert.equal(f.history.sources(primary).length,1);
  assert.equal(f.history.sources(other).length,1);
  await rejects(f.history.call('history_messages',{accountId:other,sourceId:a.id}),'SOURCE_NOT_FOUND');
  await rejects(f.snapshots.call('remove_history',{accountId:other,id:a.id}),'SOURCE_NOT_FOUND');
  await f.snapshots.call('remove_history',{accountId:primary,id:a.id});
  assert.deepEqual(f.history.sources(primary),[]);
  assert.equal((await f.history.call('history_messages',{accountId:other})).data.length,1);
});

test('a bad schema, denied picker and encryption request produce precise errors and no source rows',async t=>{
  const f=await fixture(t);
  const db=f.sqlite('unknown.db');
  f.sources(db,{valid:false});
  await rejects(f.submit('unknown.db'),'OPEN_PATH_REQUIRED');
  await rejects(f.importFile('unknown.db',{confirmed:false}),'CONFIRMATION_REQUIRED');
  await rejects(f.importFile('unknown.db',{keyHex:'00'.repeat(32),allowPlaintext:false}),'ENCRYPTED_SNAPSHOT_UNSUPPORTED');
  await rejects(f.importFile('unknown.db'),'SCHEMA_UNSUPPORTED');
  await fs.writeFile(f.dbPath('not.sqlite'),Buffer.alloc(4096,7));
  await rejects(f.importFile('not.sqlite'),'SNAPSHOT_FORMAT_UNSUPPORTED');
  assert.deepEqual(f.history.sources(primary),[]);
});

test('validation fails mid-stream without replacing an earlier imported snapshot',async t=>{
  const f=await fixture(t);
  const db=f.sqlite('partly-bad.db');f.sources(db);
  const insert=db.prepare(`INSERT INTO ${table} VALUES(?,?,?,?,?,?,?,?)`);
  insert.run(1,time,1,'good snapshot',exact,1,1,null);
  const published=await f.importFile('partly-bad.db');
  for(let i=2;i<300;i++)insert.run(i,time+i,1,'valid until last row',String(i),i,i%2+1,null);
  insert.run(300,time+300,1,'malformed author mapping','999',300,'invalid sender',null);
  await rejects(f.importFile('partly-bad.db'),'SCHEMA_UNSUPPORTED');
  assert.deepEqual(f.history.sources(primary),[published]);
  assert.equal(f.backend.db.prepare('SELECT count(*) AS found FROM mac_snapshot_records').get().found,1);
  const progress=await f.snapshots.call('history_import_progress',{accountId:primary});
  assert.equal(progress.phase,'failed');assert.equal(progress.messages,299);
});

test('imported sources page separately from local observations and retain full strings and compressed text',async t=>{
  const f=await fixture(t);
  const db=f.sqlite('paged.db');f.sources(db);
  const insert=db.prepare(`INSERT INTO ${table} VALUES(?,?,?,?,?,?,?,?)`);
  insert.run(BigInt(maximum),time,1,null,exact,BigInt(maximum),1,zstdCompressSync(Buffer.from('first exact owned message')));
  insert.run(2,time+1,BigInt(57)*0x100000000n+49n,'visible card title','33',2,2,null);
  insert.run(3,time+2,49,'<msg><appmsg><identifier>secret credential</identifier></appmsg></msg>','34',3,2,null);
  const header=await f.importFile('paged.db');
  const binding=f.backend.receive.bind(primary,own,'mac-personal-wechat');
  binding.accept({schema_version:3,account_id:primary,sender_id:own,target_id:peer,observed_at:new Date(time*1000).toISOString(),
    route:{receiver:own,sender:peer,conversation:peer},message:{native_message_id:'123',message_type:1,text:'owned WeAL local'}});
  const local=f.history.sources(primary).find(s=>s.data_mode==='weal_local_archive');
  const q={accountId:primary,query:{limit:1,conversation_id:peer}};
  const first=await f.history.call('history_messages',q);
  assert.equal(first.data[0].server_id,'34');assert.equal(first.data[0].text,null);assert.equal(first.data[0].content_status,'binary_or_missing');
  const second=await f.history.call('history_messages',{...q,query:{...q.query,cursor:first.next_cursor}});
  assert.equal(second.data[0].app_subtype,57);assert.equal(second.data[0].sender_id,own);
  const third=await f.history.call('history_messages',{...q,query:{...q.query,cursor:second.next_cursor}});
  assert.equal(third.data[0].server_id,exact);assert.equal(third.data[0].local_id,maximum);
  assert.equal(third.data[0].sequence,maximum);assert.equal(third.data[0].text,'first exact owned message');
  assert.equal(third.next_cursor,null);
  assert.deepEqual((await f.history.call('history_messages',{...q,sourceId:local.id})).data.map(r=>r.server_id),['123']);
  const view=await f.history.call('browse_messages',{accountId:primary,request:{mode:'imported_snapshot',source_id:header.id,
    direction:'latest',request_id:'owned-paged',query:{conversation_id:peer}}});
  assert.equal(view.context.mode,'imported_snapshot');
  assert.deepEqual(view.data.map(row=>row.server_id),[exact,'33','34']);
  assert.equal((await f.history.call('native_messages',{accountId:primary})).data.length,1);
});
