'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {createHash,createCipheriv,createDecipheriv,randomBytes} = require('node:crypto');
const {DatabaseSync} = require('node:sqlite');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {Backend} = require('../app/backend.cjs');
const {MacManagementHistory} = require('../app/mac/management-history.cjs');
const {MacManagementSnapshots} = require('../app/mac/management-snapshots.cjs');
const {MacManagementExportPlans} = require('../app/mac/management-export-plans.cjs');

const primary='plans-owned-primary', other='plans-owned-secondary';
const self='wxid_owned_alice', peer='wxid_owned_bob', room='plans_owned_room@chatroom';
const exact='18446744073709551615';
const epoch=1780000300;
const sha=value=>createHash('sha256').update(value).digest('hex');
const deny=(promise,code)=>assert.rejects(promise,{code});
function storage() {
  const master=randomBytes(32);
  return {isEncryptionAvailable:()=>true,encryptString(value){
    const nonce=randomBytes(12),cipher=createCipheriv('aes-256-gcm',master,nonce);
    const bytes=Buffer.concat([cipher.update(value),cipher.final()]);
    return Buffer.concat([nonce,cipher.getAuthTag(),bytes]);
  },decryptString(value){
    const cipher=createDecipheriv('aes-256-gcm',master,value.subarray(0,12));
    cipher.setAuthTag(value.subarray(12,28));return Buffer.concat([cipher.update(value.subarray(28)),cipher.final()]).toString();
  }};
}
async function fixture(t) {
  const base=await fs.mkdtemp(path.join(os.tmpdir(),'weal-export-plans-'));
  const directory=path.join(base,'profile'),safeStorage=storage(),approved=new Set();
  const accountExists=id=>[primary,other].includes(id);
  const f={base,directory,time:epoch};
  function open() {
    f.backend=new Backend(directory,0);
    const backend=()=>f.backend;
    f.snapshots=new MacManagementSnapshots({backend,accountExists,safeStorage,
      consumeOpenTarget:({path})=>approved.delete(path)?path:null});
    f.history=new MacManagementHistory({backend,accountExists,snapshots:()=>f.snapshots});
    f.plans=new MacManagementExportPlans({dir:directory,backend,history:()=>f.history,accountExists,safeStorage,now:()=>f.time,schedule:false});
  }
  open();
  f.reopen=async()=>{await f.plans.close();await f.backend.close();open();};
  f.close=async()=>{await f.plans.close();await f.backend.close();};
  t.after(async()=>{await f.close();await fs.rm(base,{recursive:true,force:true});});
  f.incoming=({account=primary,chat=peer,at=f.time-1,server=exact,text='owned export text',kind=1,metadata}={})=>{
    const session=f.backend.receive.session;
    const bind=session?.account===account ? f.binding : f.backend.receive.bind(account,self,'mac-personal-wechat');
    f.binding=bind;
    bind.accept({schema_version:3,account_id:account,sender_id:self,target_id:chat,source:'mac-personal-wechat',
      observed_at:new Date(at*1000).toISOString(),route:{sender:chat,receiver:self,conversation:chat},
      message:{native_message_id:server,message_type:kind,text:chat===room?`${peer}:\n${text}`:text,metadata}});
  };
  f.call=(command,args={})=>f.plans.call(command,{accountId:primary,...args});
  f.source=async()=>((await f.call('export_plan_sources')).data.find(source=>source.data_mode==='weal_local_archive')).id;
  f.spec=async(opts={})=>({title:'Owned scheduled export',source_capture:await f.source(),refresh_source:false,formats:['json'],directory:'',
    options:{filter:{conversations:[],from:null,until:null,deduplicate:true},redact_identifiers:false,omit_text:false,replacements:[],text_template:null},
    interval_seconds:60,lookback_seconds:null,since_last_success:false,enabled:false,next_run:f.time+10,stop_at:null,max_runs:null,...opts});
  f.save=async(opts={},args={})=>f.call('save_export_plan',{id:null,revision:0,spec:await f.spec(opts),...args});
  f.act=(item,action,args={})=>f.call('export_plan_action',{id:item.id,revision:item.revision,action,...args});
  f.runList=async(args={})=>(await f.call('export_runs',args))[0];
  f.plan=async()=>((await f.call('export_plans'))[0])[0];
  f.importSnapshot=async()=>{
    const filename=path.join(base,'selected-import.db');
    const db=new DatabaseSync(filename);
    const table='Msg_'+createHash('md5').update(peer).digest('hex');
    db.exec(`CREATE TABLE Name2Id(user_name TEXT);INSERT INTO Name2Id VALUES('${peer}');
      CREATE TABLE ${table}(local_id INTEGER,create_time INTEGER,local_type INTEGER,content TEXT,server_id TEXT,real_sender_id INTEGER)`);
    db.prepare(`INSERT INTO ${table} VALUES(?,?,?,?,?,?)`).run(1,f.time-1,1,'imported-plan-record',exact,1);
    db.close();approved.add(filename);
    return f.snapshots.call('import_history',{accountId:primary,allowPlaintext:true,confirmed:true,path:filename});
  };
  return f;
}

test('manual plan is durable and idempotent and writes fingerprinted artifacts without an API listener',async t=>{
  const f=await fixture(t);f.incoming();
  const item=await f.save({formats:['json','xlsx'],directory:'owned folder'});
  const key='owned-explicit-manual-001';
  const a=await f.act(item,'run',{idempotencyKey:key});
  assert.deepEqual(await f.act(item,'run',{idempotencyKey:key}),a);
  await deny(f.act({...item,revision:2},'run',{idempotencyKey:key}),'IDEMPOTENCY_CONFLICT');
  await f.reopen();
  assert.equal(f.backend.server,undefined);
  const pending=f.plans.tick();assert.equal(f.plans.tick(),pending);
  assert.equal(await pending,true);
  const [record]=await f.runList();
  assert.equal(record.item.id,a.id);assert.equal(record.item.run.state,'succeeded');
  assert.deepEqual(record.exists,[true,true]);
  assert(!('privacy_key' in record.item.run));
  assert.equal(record.item.run.artifacts.length,2);
  for(const artifact of record.item.run.artifacts) {
    const bytes=await fs.readFile(artifact.path);
    assert.equal(artifact.sha256,sha(bytes));assert.equal(artifact.size,bytes.length);
    assert.equal(artifact.rows,1);assert.equal(artifact.published,true);
    assert.equal(f.plans.hasArtifact(artifact.path),true);
    assert.match(artifact.path,new RegExp(`/exports/${item.id}/owned folder/`));
  }
  const json=JSON.parse(await fs.readFile(record.item.run.artifacts[0].path,'utf8'));
  assert.equal(json.messages[0].server_id,exact);assert.equal(json.data_mode,'weal_local_archive');
  assert.equal(json.historical_complete,false);
  assert.equal(await f.plans.tick(),false);
  assert.equal((await f.plan()).plan.run_count,1);
  assert.equal((await f.plan()).plan.success_count,1);
  assert.equal((await f.plan()).plan.last_success_until,epoch);
  assert.deepEqual(await f.act(item,'run',{idempotencyKey:key}),a);
  assert.equal((await f.runList()).length,1);
});

test('overdue schedule executes once after reopening, honors disable and obeys successful incremental ranges',async t=>{
  const f=await fixture(t);f.incoming();
  const plan=await f.save({enabled:true,next_run:epoch+30,max_runs:2,since_last_success:true});
  assert.equal(await f.plans.tick(),false);
  f.time+=500;
  await f.reopen();
  assert.equal(await f.plans.tick(),true);
  assert.equal(await f.plans.tick(),false);
  assert.equal((await f.plan()).plan.spec.next_run,f.time+60);
  const first=await f.plan();assert.equal(first.plan.run_count,1);
  await f.act(first,'disable');
  f.time+=120;f.incoming({server:'11',at:f.time-30,text:'newly saved'});
  assert.equal(await f.plans.tick(),false);
  const paused=await f.plan();assert.equal(paused.plan.spec.enabled,false);
  await f.act(paused,'enable');
  assert.equal(await f.plans.tick(),true);
  const done=await f.plan();assert.equal(done.plan.spec.enabled,false);assert.equal(done.plan.run_count,2);
  assert.equal(done.plan.success_count,2);
  const [latest,initial]=await f.runList();
  assert.equal(latest.item.run.from,initial.item.run.until);
  const output=JSON.parse(await fs.readFile(latest.item.run.artifacts[0].path,'utf8'));
  assert.deepEqual(output.messages.map(row=>row.text),['newly saved']);
  await deny(f.act(plan,'delete'),'DOCUMENT_CONFLICT');
  await deny(f.act(done,'enable'),'PLAN_COMPLETE');
  await f.act(done,'delete');
  assert.deepEqual((await f.call('export_plans'))[0],[]);
  assert.equal((await f.runList()).length,2);
});

test('plans use actual imported snapshot sources distinctly and apply filters and redaction before artifact generation',async t=>{
  const f=await fixture(t);f.incoming({text:'local source excluded'});
  const imported=await f.importSnapshot();
  const sources=(await f.call('export_plan_sources')).data;
  assert.deepEqual(sources.map(source=>source.data_mode),['weal_local_archive','imported_snapshot']);
  assert.equal(sources[1].id,imported.id);assert.equal(sources[1].imported,true);
  const spec=await f.spec({source_capture:imported.id,formats:['json'],options:{filter:{conversations:[peer],keyword:'imported-plan',message_kinds:['text']},
    redact_identifiers:true,omit_text:true}});
  const item=await f.call('save_export_plan',{spec});
  await f.act(item,'run');await f.plans.tick();
  const [run]=await f.runList();
  assert.equal(run.item.run.state,'succeeded');
  const output=await fs.readFile(run.item.run.artifacts[0].path,'utf8'),parsed=JSON.parse(output);
  assert.equal(parsed.data_mode,'imported_snapshot');
  assert.equal(parsed.messages.length,1);assert.equal(parsed.messages[0].text,null);
  assert.match(parsed.messages[0].sender_id,/^匿名-/);
  assert.match(parsed.messages[0].server_id,/^匿名-/);
  assert.doesNotMatch(output,/plans-owned-primary|local source excluded|imported-plan-record|wxid_owned|18446744/);
});

async function haltAfterFirst(f) {
  const original=f.history.preparePlanExport.bind(f.history);
  let release;
  const paused=new Promise(resolve=>{
    f.history.preparePlanExport=(...args)=>{
      const output=original(...args),render=output.render;
      return {...output,render:format=>format==='html'?new Promise(done=>{release=()=>done(render(format));resolve();}):render(format)};
    };
  });
  const task=f.plans.tick();await paused;
  const stopped=f.plans.close();release();await stopped;await task;
}

test('an interrupted multi-format run resumes after reopening without overwriting earlier bytes',async t=>{
  const f=await fixture(t);f.incoming();
  const plan=await f.save({formats:['json','html']});
  await f.act(plan,'run');
  await haltAfterFirst(f);
  await f.reopen();
  const [before]=await f.runList();assert.equal(before.item.run.artifacts.length,1);
  const original=before.item.run.artifacts[0];
  const oldDate=(await fs.stat(original.path)).mtimeMs;
  await f.plans.tick();
  const [after]=await f.runList();assert.equal(after.item.run.state,'succeeded');
  assert.equal(after.item.run.artifacts.length,2);
  assert.equal((await fs.stat(original.path)).mtimeMs,oldDate);
  assert.equal((await f.plan()).plan.success_count,1);
});

test('changed artifacts and unsafe destination shapes fail without overwriting files',async t=>{
  const f=await fixture(t);f.incoming();
  await deny(f.save({directory:outside(f.base)}),'EXPORT_DIRECTORY_UNSUPPORTED');
  await deny(f.save({refresh_source:true}),'LIVE_REFRESH_UNSUPPORTED');
  await deny(f.save({formats:['chatlab_zip']}),'EXPORT_FORMAT_UNSUPPORTED');
  const plan=await f.save({formats:['json','html']});
  await f.act(plan,'run');await haltAfterFirst(f);await f.reopen();
  const [before]=await f.runList(),filename=before.item.run.artifacts[0].path;
  const replacement=Buffer.alloc(before.item.run.artifacts[0].size,65);
  await fs.writeFile(filename,replacement);
  await f.plans.tick();
  const [after]=await f.runList();assert.equal(after.item.run.state,'failed');
  assert.equal(after.item.run.error.code,'EXPORT_ARTIFACT_CHANGED');
  assert.deepEqual(await fs.readFile(filename),replacement);
  assert.equal(after.item.run.artifacts.length,1);
  assert.notEqual(await f.plans.hasArtifact(outside(f.base)),true);
  const halted=await f.plan();assert.equal(halted.plan.last_success_until,null);
});
function outside(base) {return path.join(base,'a file outside profile.json');}

test('canceled and empty tasks create no output and paged history remains account scoped',async t=>{
  const f=await fixture(t);f.incoming();
  const spec=await f.spec({options:{filter:{keyword:'no matching rows'}}});
  for(let index=0;index<22;index++){
    const plan=await f.call('save_export_plan',{spec:{...spec,title:`Owned ${index}`}});
    await f.act(plan,'run');
    if(index===0){const [row]=await f.runList();await f.act(row.item,'cancel');}
    assert.equal(await f.plans.tick(),true);
  }
  const [first,next]=await f.call('export_runs');
  assert.equal(first.length,20);assert(next);
  const [remaining,end]=await f.call('export_runs',{before:next});
  assert.equal(remaining.length,2);assert.equal(end,null);
  assert.deepEqual(remaining.map(entry=>entry.item.run.state),['no_new_data','canceled']);
  assert(first.every(entry=>entry.item.run.state==='no_new_data'&&entry.item.run.artifacts.length===0));
  for(const request of ['export_plans','export_runs','export_plan_sources']) {
    const response=await f.call(request,{accountId:other});
    assert.deepEqual(request==='export_plan_sources'?response.data:response[0],[]);
  }
  await assert.rejects(fs.stat(path.join(f.directory,'exports')),{code:'ENOENT'});
});
