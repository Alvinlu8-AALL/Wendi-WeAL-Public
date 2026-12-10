'use strict';

const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const {appendFileSync,writeFileSync}=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const {execFileSync}=require('node:child_process');
const {DatabaseSync}=require('node:sqlite');
const {prepareWorkspace}=require('../app/mac/management-storage.cjs');

async function fixture(t) {
  const base=await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()),'weal-owned-relocation-'));
  t.after(()=>fs.rm(base,{recursive:true,force:true}));
  const profile=path.join(base,'stable-profile'), legacy=path.join(profile,'workspace');
  const destination=path.join(base,'external-disk'), neighbor=path.join(base,'other-data');
  await fs.mkdir(profile);
  await fs.mkdir(destination);
  await fs.mkdir(neighbor);
  await fs.writeFile(path.join(neighbor,'unrelated.sqlite'),'unrelated owned data');
  let chooser=destination;
  const open=extras=>prepareWorkspace(legacy,{chooseDirectory:async()=>chooser,...extras});
  const {control}=await open();
  const setChoice=value=>{chooser=value;};
  const plan=async(controlValue=control)=>{
    const parent=await controlValue.call('choose_storage_directory');
    return controlValue.call('plan_storage_migration',{parent});
  };
  return {base,profile,legacy,destination,neighbor,control,open,plan,setChoice};
}
async function absent(filename) { await assert.rejects(fs.lstat(filename),{code:'ENOENT'}); }

test('planning requires a one-time directory picker grant; cancellation preserves the original',async t=>{
  const f=await fixture(t);
  const {control}=f;
  await assert.rejects(control.call('plan_storage_migration',{parent:f.destination}),{code:'STORAGE_DIRECTORY_REQUIRED'});
  f.setChoice(path.join(f.legacy,'models'));
  await fs.mkdir(path.join(f.legacy,'models'));
  await assert.rejects(f.plan(),{code:'STORAGE_NESTED'});
  f.setChoice(f.destination);
  await control.call('choose_storage_directory');
  await fs.rename(f.destination,f.destination+'-removed');
  await fs.mkdir(f.destination);
  await assert.rejects(control.call('plan_storage_migration',{parent:f.destination}),{code:'STORAGE_DIRECTORY_REQUIRED'});
  const pending=await f.plan();
  assert.equal(pending.directory,f.legacy);
  assert.ok(pending.pending_directory.startsWith(f.destination+path.sep));
  assert.deepEqual(await fs.readdir(f.destination),[]);
  await assert.rejects(control.call('plan_storage_migration',{parent:f.destination}),{code:'STORAGE_DIRECTORY_REQUIRED'});
  await assert.rejects(f.plan(),{code:'STORAGE_PENDING'});
  assert.equal((await control.call('cancel_storage_migration')).pending_directory,null);
  const again=await f.open();
  assert.equal(again.directory,f.legacy);
  assert.deepEqual(await fs.readdir(f.destination),[]);
  await f.plan(again.control);
  await fs.rename(f.legacy,f.legacy+'-away');
  await assert.rejects(f.open(),{code:'STORAGE_ACTIVE_UNAVAILABLE'});
  await absent(f.legacy);
});

test('the startup copy retains a committed SQLite WAL, private files and models, and switches atomically',async t=>{
  const f=await fixture(t);
  const dbFile=path.join(f.legacy,'alwe.sqlite');
  execFileSync(process.execPath,['-e',`
    const {DatabaseSync}=require('node:sqlite');
    const database=new DatabaseSync(process.argv[1]);
    database.exec("PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0; CREATE TABLE fixture(id INTEGER PRIMARY KEY, body TEXT)");
    database.exec("PRAGMA wal_checkpoint(TRUNCATE); INSERT INTO fixture VALUES(1,'from committed WAL')");
    database.exec("BEGIN; INSERT INTO fixture VALUES(2,'uncommitted')");
    process.exit(0);
  `,dbFile]);
  const wal=await fs.readFile(dbFile+'-wal');
  assert.ok(wal.length>32);
  await fs.copyFile(dbFile,path.join(f.base,'bare.sqlite'));
  const bare=new DatabaseSync(path.join(f.base,'bare.sqlite'),{readOnly:true});
  try { assert.equal(bare.prepare('SELECT COUNT(*) AS n FROM fixture').get().n,0); } finally { bare.close(); }
  const model=path.join(f.legacy,'models','owned-runtime');
  await fs.mkdir(path.dirname(model));
  await fs.writeFile(model,'owned runtime',{mode:0o755});
  await fs.mkdir(path.join(f.legacy,'empty-owned-folder'));
  await fs.writeFile(path.join(f.legacy,'desktop-lock.bin'),'owned encrypted workspace material');
  await fs.writeFile(path.join(f.profile,'local-neighbor'),'outside the WeAL data tree');
  const status=await f.plan();
  const progress=[];
  const migrated=await f.open({progress:state=>progress.push(state)});
  assert.equal(migrated.directory,status.pending_directory);
  assert.equal(migrated.control.status().directory,status.pending_directory);
  assert.equal(migrated.control.status().previous_directory,f.legacy);
  assert.equal(migrated.control.status().pending_directory,null);
  assert.equal(migrated.control.status().last_error,null);
  assert.deepEqual(new Set(progress.map(row=>row.phase)),new Set(['inventory','copying','verifying']));
  assert.equal(progress.at(-1).bytes,progress.at(-1).total_bytes);
  assert.equal(progress.at(-1).files,progress.at(-1).total_files);
  assert.deepEqual(await fs.readFile(path.join(migrated.directory,'alwe.sqlite-wal')),wal);
  assert.deepEqual(await fs.readFile(dbFile+'-wal'),wal);
  assert.equal(await fs.readFile(path.join(migrated.directory,'desktop-lock.bin'),'utf8'),'owned encrypted workspace material');
  assert.equal((await fs.stat(path.join(migrated.directory,'models','owned-runtime'))).mode&0o777,0o700);
  assert.deepEqual(await fs.readdir(path.join(migrated.directory,'empty-owned-folder')),[]);
  await absent(path.join(migrated.directory,'local-neighbor'));
  const copied=new DatabaseSync(path.join(migrated.directory,'alwe.sqlite'));
  try {
    assert.deepEqual(copied.prepare('SELECT body FROM fixture ORDER BY id').all().map(row=>row.body),['from committed WAL']);
    copied.exec("INSERT INTO fixture VALUES(3,'new-location-only')");
  } finally { copied.close(); }
  const original=new DatabaseSync(dbFile);
  try { assert.equal(original.prepare('SELECT COUNT(*) AS n FROM fixture').get().n,1); } finally { original.close(); }
  assert.equal((await f.open()).directory,migrated.directory);
  assert.equal(await fs.readFile(path.join(f.neighbor,'unrelated.sqlite'),'utf8'),'unrelated owned data');

  // Missing external volume must block startup instead of silently forking the old DB.
  await fs.rename(f.destination,f.destination+'-away');
  await assert.rejects(f.open(),{code:'STORAGE_ACTIVE_UNAVAILABLE'});
  assert.ok(await fs.lstat(dbFile));
});

test('copy and verify reject source modifications or changed copied bytes and keep the old pointer',async t=>{
  const f=await fixture(t);
  const source=path.join(f.legacy,'notes.enc');
  await fs.writeFile(source,'owned fixture original');
  const pending=await f.plan();
  let changed=false;
  const first=await f.open({progress:state=>{
    if (state.phase==='copying'&&state.files===1&&!changed) {
      changed=true;
      appendFileSync(source,' updated by an outside writer');
    }
  }});
  assert.ok(changed);
  assert.equal(first.directory,f.legacy);
  assert.match(first.control.status().last_error,/原资料发生变化/u);
  assert.equal(first.control.status().pending_directory,null);
  await absent(path.dirname(pending.pending_directory));

  const next=await f.plan(first.control);
  let corrupted=false;
  const failed=await f.open({progress:state=>{
    if (state.phase==='verifying'&&state.files===1&&!corrupted) {
      corrupted=true;
      const unexpected=Buffer.alloc(Buffer.byteLength('owned fixture original updated by an outside writer'),8);
      writeFileSync(path.join(next.pending_directory,'notes.enc'),unexpected);
    }
  }});
  assert.ok(corrupted);
  assert.equal(failed.directory,f.legacy);
  assert.match(failed.control.status().last_error,/副本校验未通过/u);
  await absent(path.dirname(next.pending_directory));
  assert.equal((await f.open()).control.status().last_error,failed.control.status().last_error);
});

test('startup cancellation cleans our private staged tree without touching other files',async t=>{
  const f=await fixture(t);
  await fs.writeFile(path.join(f.legacy,'large-model.bin'),Buffer.alloc(2*1024*1024,15));
  const pending=await f.plan();
  const abort=new AbortController();
  let started=false;
  const opened=await f.open({signal:abort.signal,progress:state=>{
    if (state.phase==='copying'&&state.bytes>0) { started=true;abort.abort(); }
  }});
  assert.ok(started);
  assert.equal(opened.directory,f.legacy);
  assert.match(opened.control.status().last_error,/已取消/u);
  assert.equal(opened.control.status().pending_directory,null);
  await absent(path.dirname(pending.pending_directory));
  assert.equal((await fs.stat(path.join(f.legacy,'large-model.bin'))).size,2*1024*1024);
  assert.deepEqual(await fs.readdir(f.destination),[]);
});

test('symlinks, pre-existing destination folders and malformed locators are left untouched',async t=>{
  const f=await fixture(t);
  const outside=path.join(f.neighbor,'unrelated.sqlite');
  const link=path.join(f.legacy,'unrelated-link');
  await fs.symlink(outside,link);
  const pending=await f.plan();
  const refused=await f.open();
  assert.match(refused.control.status().last_error,/链接/u);
  assert.equal(refused.directory,f.legacy);
  await absent(path.dirname(pending.pending_directory));
  await fs.unlink(link);
  const next=await f.plan(refused.control);
  const occupied=path.dirname(next.pending_directory);
  await fs.mkdir(occupied);
  await fs.writeFile(path.join(occupied,'untouched'),'pre-existing fixture');
  const failed=await f.open();
  assert.equal(failed.directory,f.legacy);
  assert.equal(await fs.readFile(path.join(occupied,'untouched'),'utf8'),'pre-existing fixture');
  await fs.writeFile(path.join(f.profile,'weal-workspace-location.json'),'incorrect locator');
  await assert.rejects(f.open(),{code:'STORAGE_LOCATION_INVALID'});
  assert.equal(await fs.readFile(outside,'utf8'),'unrelated owned data');
});
