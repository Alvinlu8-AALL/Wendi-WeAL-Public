'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {DatabaseSync} = require('node:sqlite');
const {randomBytes,randomUUID,createCipheriv,createDecipheriv,pbkdf2Sync} = require('node:crypto');
const {MacManagementStore} = require('../app/mac/management-store.cjs');
const asr = require('../app/asr.cjs');

function keyProtection() {
  const master = randomBytes(32);
  return {isEncryptionAvailable:()=>true,
    encryptString(value) {
      const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm',master,iv);
      const bytes = Buffer.concat([cipher.update(value,'utf8'),cipher.final()]);
      return Buffer.concat([iv,cipher.getAuthTag(),bytes]);
    },
    decryptString(bytes) {
      const cipher = createDecipheriv('aes-256-gcm',master,bytes.subarray(0,12));
      cipher.setAuthTag(bytes.subarray(12,28));
      return Buffer.concat([cipher.update(bytes.subarray(28)),cipher.final()]).toString('utf8');
    }};
}
function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'weal-management-owned-'));
  const s = {dir,storage:keyProtection()};
  s.reopen = ()=>{
    s.db?.close(); s.db = new DatabaseSync(path.join(dir,'alwe.sqlite'));
    s.store = new MacManagementStore(dir,{backend:{db:s.db},safeStorage:s.storage});
  };
  s.reopen();
  s.db.exec("CREATE TABLE receive_identities(account TEXT PRIMARY KEY,self TEXT NOT NULL,created_at TEXT)");
  s.db.prepare('INSERT INTO management_accounts VALUES(?,?,?)').run('slot','Owned slot',new Date().toISOString());
  s.db.prepare('INSERT INTO receive_identities VALUES(?,?,?)').run('verified','owned-self',new Date().toISOString());
  s.call = (command,args={})=>s.store.call(command,args);
  s.save = (kind='note',title='Owned private title',text='Owned private body')=>s.call('library_save',
    {accountId:'slot',id:null,category:kind,revision:0,entry:{title,text}});
  s.page = (accountId='slot',category='note',before=null)=>s.call('library_page',{accountId,category,before});
  s.backup = (file,restore=false,password='owned-password')=>s.call('library_backup',
    {accountId:'slot',path:path.join(dir,file),password,requestId:randomUUID(),restore});
  t.after(()=>{if(s.db.isOpen)s.db.close();fs.rmSync(dir,{recursive:true,force:true});});
  return s;
}
const rejectsCode = (promise,code)=>assert.rejects(promise,error=>error.code === code);

// Independent portable-format fixture following library_backup.rs: raw header
// AAD, PBKDF2-SHA256/600000, 4-byte prefix + u64BE sequence, GCM tag suffix.
function portable(frames,password='owned-password') {
  const salt = Buffer.alloc(16,7),prefix = Buffer.from([1,2,3,4]);
  const aad = Buffer.from(JSON.stringify({format:'WeRC-library-backup',version:1,
    salt:salt.toString('hex'),nonce_prefix:prefix.toString('hex'),rounds:600000}));
  const key = pbkdf2Sync(password,salt,600000,32,'sha256');
  return Buffer.from([aad.toString(),...frames.map((frame,index)=>{
    const iv = Buffer.alloc(12);prefix.copy(iv);iv.writeBigUInt64BE(BigInt(index),4);
    const cipher = createCipheriv('aes-256-gcm',key,iv);cipher.setAAD(aad);
    return Buffer.concat([cipher.update(JSON.stringify(frame),'utf8'),cipher.final(),cipher.getAuthTag()]).toString('hex');
  }),''].join('\n'));
}
function openPortable(bytes,password) {
  const lines = bytes.toString('utf8').split('\n');assert.equal(lines.pop(),'');
  const aad = Buffer.from(lines.shift()),h = JSON.parse(aad.toString());
  assert.deepEqual(Object.keys(h),['format','version','salt','nonce_prefix','rounds']);
  assert.equal(h.format,'WeRC-library-backup');assert.equal(h.version,1);assert.equal(h.rounds,600000);
  const key = pbkdf2Sync(password,Buffer.from(h.salt,'hex'),h.rounds,32,'sha256');
  return lines.map((line,index)=>{
    const iv = Buffer.alloc(12);Buffer.from(h.nonce_prefix,'hex').copy(iv);iv.writeBigUInt64BE(BigInt(index),4);
    const bytes = Buffer.from(line,'hex'),cipher = createDecipheriv('aes-256-gcm',key,iv);
    cipher.setAAD(aad);cipher.setAuthTag(bytes.subarray(-16));
    return JSON.parse(Buffer.concat([cipher.update(bytes.subarray(0,-16)),cipher.final()]).toString());
  });
}

test('offline slots and verified identities own separate persistent encrypted six-category libraries',async t=>{
  const s = fixture(t),items = [];
  for (const category of ['favorite','note','article','template','transcript','report']) {
    const item = await s.save(category);items.push(item);
    assert.deepEqual(item.header,{account_id:'slot',id:item.header.id,kind:category,revision:1});
    assert.deepEqual(item.entry,{title:'Owned private title',text:'Owned private body',tags:[],source:null});
    assert.deepEqual((await s.page('slot',category)).data,[item]);
  }
  assert.equal(s.db.prepare('SELECT COUNT(*) AS n FROM receive_identities').get().n,1);
  for (const row of s.db.prepare('SELECT * FROM mac_management_library').all()) {
    assert(!Buffer.from(row.ciphertext).includes(Buffer.from('Owned private')));
    assert.equal(row.nonce.length,12);assert.equal(row.tag.length,16);
  }
  s.reopen();assert.deepEqual((await s.page()).data,[items[1]]);
  assert.deepEqual((await s.page('verified')).data,[]);
  await rejectsCode(s.page('absent'),'ACCOUNT_NOT_FOUND');
  await rejectsCode(s.call('library_delete',{accountId:'verified',id:items[1].header.id,category:'note',revision:1}),'NOT_FOUND');
  for (let i=0;i<23;i++) await s.save('note','Page '+i,String(i));
  const first = await s.page(),next = await s.page('slot','note',first.next_cursor);
  assert.equal(first.data.length,20);assert.equal(next.data.length,4);assert.equal(next.next_cursor,null);
  assert.equal(new Set([...first.data,...next.data].map(v=>v.header.id)).size,24);
  const original = first.data[0],args = {accountId:'slot',id:original.header.id,category:'note',revision:1,entry:{...original.entry,text:'Edited'}};
  const updated = await s.call('library_save',args);assert.equal(updated.header.revision,2);
  await rejectsCode(s.call('library_save',args),'DOCUMENT_CONFLICT');
  await rejectsCode(s.call('library_delete',{...args,revision:1}),'DOCUMENT_CONFLICT');
  assert.equal(await s.call('library_delete',{...args,revision:2}),null);
});

test('library entry bounds, transcript consistency, authenticated records and unavailable key protection are real failures',async t=>{
  const s = fixture(t);
  for (const entry of [{title:' ',text:'a'},{title:'a',text:'a',tags:Array(33).fill('x')},
    {title:'文'.repeat(171),text:'a'},{title:'a',text:'a',source:'x'.repeat(4097)},
    {title:'a',text:'a',transcript:{model:'tiny',language:'zh',text:'a',segments:[{from_ms:2,until_ms:1,text:'a'}]}}])
    await rejectsCode(s.call('library_save',{accountId:'slot',category:'transcript',revision:0,entry}),'INVALID_ARGUMENT');
  await rejectsCode(s.page('slot','*'),'INVALID_ARGUMENT');
  await rejectsCode(s.page('slot','note',0),'INVALID_ARGUMENT');
  const item = await s.save();
  s.db.prepare('UPDATE mac_management_library SET revision=2 WHERE id=?').run(item.header.id);
  await rejectsCode(s.page(),'DOCUMENT_CORRUPTED');
  s.storage.isEncryptionAvailable = ()=>false;
  await rejectsCode(s.save(),'PROTECTION_UNAVAILABLE');
  assert.equal(s.db.prepare('SELECT COUNT(*) AS n FROM mac_management_library').get().n,1);
});

test('portable backups use the Windows authenticated frame format and import independent encrypted copies atomically',async t=>{
  const s = fixture(t),original = await s.save();
  await s.save('favorite','Favorite','Saved manually');
  assert.equal(await s.backup('owned.werc'),2);
  const bytes = fs.readFileSync(path.join(s.dir,'owned.werc'));assert(!bytes.includes(Buffer.from('Owned private')));
  const frames = openPortable(bytes,'owned-password');assert.equal(frames.length,3);
  assert.deepEqual(frames[2],{frame:'end',documents:2});
  assert.equal(frames.find(v=>v.kind === 'note').data.text,original.entry.text);
  assert.equal(await s.backup('owned.werc',true),2);
  const notes = (await s.page()).data;assert.equal(notes.length,2);
  assert.notEqual(notes[0].header.id,notes[1].header.id);assert(notes.every(v=>v.header.revision === 1));
  assert.equal(s.db.prepare('SELECT COUNT(*) AS n FROM mac_management_library').get().n,4);
  await rejectsCode(s.backup('owned.werc',true,'wrong-password'),'BACKUP_INVALID');
  const valid = {frame:'document',id:'windows-owned-note',kind:'note',data:{title:'From compatible backup',text:'Cross-platform',tags:['owned'],source:null}};
  fs.writeFileSync(path.join(s.dir,'compatible.werc'),portable([valid,{frame:'end',documents:1}]));
  assert.equal(await s.backup('compatible.werc',true),1);
  const before = s.db.prepare('SELECT COUNT(*) AS n FROM mac_management_library').get().n;
  for (const [name,data,code] of [
    ['truncated.werc',portable([valid]),'BACKUP_INVALID'],
    ['count.werc',portable([valid,{frame:'end',documents:9}]),'BACKUP_INVALID'],
    ['duplicate.werc',portable([valid,valid,{frame:'end',documents:2}]),'BACKUP_INVALID'],
    ['complex.werc',portable([valid,{frame:'document',id:'archive',kind:'source_capture',data:{}},{frame:'end',documents:2}]),'BACKUP_UNSUPPORTED_KIND'],
    ['trailing.werc',Buffer.concat([portable([valid,{frame:'end',documents:1}]),Buffer.from('\n')]),'BACKUP_INVALID']
  ]) {
    fs.writeFileSync(path.join(s.dir,name),data);await rejectsCode(s.backup(name,true),code);
    assert.equal(s.db.prepare('SELECT COUNT(*) AS n FROM mac_management_library').get().n,before);
  }
  assert(!fs.readdirSync(s.dir).some(file=>file.startsWith('.library-import-')));
});

test('backup cancellation, concurrent edits and existing destinations never publish partial or replace existing files',async t=>{
  const s = fixture(t),item = await s.save();
  const requestId = randomUUID(),pending = s.call('library_backup',
    {accountId:'slot',path:path.join(s.dir,'cancel.werc'),password:'owned-password',requestId,restore:false});
  await s.call('cancel_browse',{requestId});await rejectsCode(pending,'CANCELLED');
  assert(!fs.existsSync(path.join(s.dir,'cancel.werc')));
  fs.writeFileSync(path.join(s.dir,'existing.werc'),'Keep existing');
  await rejectsCode(s.backup('existing.werc'),'EXPORT_DESTINATION_EXISTS_OR_DENIED');
  assert.equal(fs.readFileSync(path.join(s.dir,'existing.werc'),'utf8'),'Keep existing');
  const open = s.storage.decryptString;
  s.storage.decryptString = bytes=>{
    s.storage.decryptString = open;
    s.db.prepare('UPDATE mac_management_library SET revision=revision+1 WHERE id=?').run(item.header.id);
    return open(bytes);
  };
  await rejectsCode(s.backup('changed.werc'),'DOCUMENT_CONFLICT');
  assert(!fs.existsSync(path.join(s.dir,'changed.werc')));
  assert(!fs.readdirSync(s.dir).some(file=>file.endsWith('.werc-partial')));
});

test('desktop settings persist real CPU execution settings and reject unsupported CUDA options',async t=>{
  const s = fixture(t),initial = await s.call('desktop_preferences');
  assert.equal(initial.asr_provider,'cpu');assert.equal(initial.asr_threads,4);
  assert.equal(initial.close_behavior,'tray');
  const value = {...initial,close_behavior:'ask',message_notifications:false,diagnostics_logging:false,launch_on_login:true};
  const saved = await s.call('save_desktop_preferences',{value});assert.equal(saved.launch_on_login,false);
  s.reopen();assert.deepEqual(await s.call('desktop_preferences'),{...value,launch_on_login:false});
  await rejectsCode(s.call('save_desktop_preferences',{value:{...saved,asr_provider:'cuda'}}),'ASR_CONFIGURATION_UNSUPPORTED');
  for(const change of [{asr_threads:0},{asr_threads:33},{model_directory:'../invalid'}])
    await rejectsCode(s.call('save_desktop_preferences',{value:{...saved,...change}}),'INVALID_ARGUMENT');
  const configured=await s.call('save_desktop_preferences',{value:{...saved,asr_threads:8,model_directory:'custom-models'}});
  assert.deepEqual(asr.execution(),{provider:'cpu',threads:8,directory:path.join(s.dir,'custom-models')});
  await rejectsCode(s.call('save_desktop_preferences',{value:{...saved,close_behavior:'ignore'}}),'INVALID_ARGUMENT');
  assert.deepEqual(await s.call('asr_status'),asr.status());
  const catalog = await s.call('model_catalog');assert.equal(catalog.models.length,6);assert.equal(catalog.models[0].id,'tiny');
  assert.deepEqual(catalog.installed,asr.status().models);assert.deepEqual(catalog.removable,[]);assert.equal(catalog.job,null);
  assert.equal(catalog.directory,path.resolve(s.dir,configured.model_directory));assert.equal((await s.call('sherpa_catalog')).cuda_runtime_available,false);
  await rejectsCode(s.call('install_model',{model:'large'}),'UNSUPPORTED_PLATFORM');
});

test('storage reports only WeAL-owned database files and does not traverse unrelated trees or symlinks',async t=>{
  const s = fixture(t);await s.save();
  const excluded = path.join(s.dir,'unrelated');fs.mkdirSync(excluded);
  fs.writeFileSync(path.join(excluded,'owned-do-not-scan.bin'),Buffer.alloc(4096));
  fs.symlinkSync(excluded,path.join(s.dir,'native-runtime'));
  const usage = await s.call('scan_storage',{requestId:randomUUID()});
  assert.equal(usage.database.protected_records,1);assert.equal(usage.categories.length,1);
  assert.equal(usage.categories[0].bytes,fs.statSync(path.join(s.dir,'alwe.sqlite')).size);
  assert.equal(usage.categories[0].files,1);assert.equal(usage.categories[0].clearable,false);
  assert.equal(usage.database.query_rows,0);assert(usage.database.database_bytes > 0);
  assert.deepEqual(await s.call('storage_location'),{directory:s.dir,pending_directory:null,previous_directory:null,last_error:null});
  const runtime = await s.call('runtime_location');assert.equal(runtime.executable,process.execPath);assert.equal(runtime.data_directory,s.dir);
  await rejectsCode(s.call('clear_storage_category',{id:'database'}),'UNSUPPORTED_PLATFORM');
});

test('saved transcript TXT, SRT and JSON exports preserve actual text and timings',async t=>{
  const s = fixture(t),transcript = {model:'tiny',language:'zh',text:'第一句\n第二句',segments:[
    {from_ms:123,until_ms:1100,text:'第一句'},{from_ms:2000,until_ms:3456,text:'第二句'}]};
  const item = await s.call('library_save',{accountId:'slot',category:'transcript',revision:0,
    entry:{title:'Owned transcript',text:transcript.text,transcript}});
  for (const format of ['txt','srt','json']) {
    const file = path.join(s.dir,'transcript.'+format),count = await s.call('export_transcript',
      {accountId:'slot',id:item.header.id,format,path:file});
    const bytes = fs.readFileSync(file);assert.equal(count,bytes.length);
    if (format === 'txt') assert.equal(bytes.toString(),transcript.text);
    if (format === 'json') assert.deepEqual(JSON.parse(bytes.toString()),transcript);
    if (format === 'srt') assert.equal(bytes.toString(),'1\n00:00:00,123 --> 00:00:01,100\n第一句\n\n2\n00:00:02,000 --> 00:00:03,456\n第二句\n\n');
  }
  const untimed = await s.save('transcript','Old transcript','Owned text');
  await rejectsCode(s.call('export_transcript',{accountId:'slot',id:untimed.header.id,format:'srt',path:path.join(s.dir,'old.srt')}),'TRANSCRIPT_TIMINGS_MISSING');
  await rejectsCode(s.call('export_transcript',{accountId:'slot',id:item.header.id,format:'txt',path:path.join(s.dir,'mismatch.json')}),'INVALID_ARGUMENT');
});

test('dispose cancels and awaits an active backup before allowing the database to close',async t=>{
  const s=fixture(t);await s.save();const pending=s.backup('closing.werc');
  const rejected=rejectsCode(pending,'CANCELLED');await s.store.dispose();await rejected;
  assert.equal(s.store.pending.size,0);assert.equal(s.store.jobs.size,0);assert(!fs.existsSync(path.join(s.dir,'closing.werc')));
  s.db.close();
});
