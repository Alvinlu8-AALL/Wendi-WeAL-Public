'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'),path = require('node:path'),os = require('node:os'),http = require('node:http');
const Module = require('node:module');
const {DatabaseSync} = require('node:sqlite');
const {createHash} = require('node:crypto');
const {setImmediate:yieldToIO} = require('node:timers/promises');
const {MacManagementModels} = require('../app/mac/management-models.cjs');
const {MacManagementStore} = require('../app/mac/management-store.cjs');
const asr = require('../app/asr.cjs');
const sha = bytes=>createHash('sha256').update(bytes).digest('hex');
const rejectsCode = (promise,code)=>assert.rejects(promise,error=>error.code===code);
const speechModule = process.env.WEAL_MANAGEMENT_ASR_TEST_MODULE;
const speechInput = process.env.WEAL_MANAGEMENT_ASR_TEST_WAV;
const ownBytes = Buffer.alloc(128*1024,42);
const ownRegistry = {revision:asr.modelRegistry.revision,models:[{id:'owned-fixture',file:'ggml-owned-fixture.bin',size:ownBytes.length,sha256:sha(ownBytes)}]};
function fixture(t,{speech=asr,registry=ownRegistry,request}={}) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'weal-owned-models-')),db=new DatabaseSync(path.join(dir,'alwe.sqlite'));
  const store=new MacManagementStore(dir,{backend:{db},speech});
  const selected=new Map(),read=[];
  const models=new MacManagementModels({store,speech,registry,fetch:request,consumeLocalFile:async value=>{
    const file=selected.get(value);if(!file)throw Object.assign(Error('Select file first'),{code:'FILE_SELECTION_REQUIRED'});
    selected.delete(value);const handle=await fs.promises.open(file,'r');read.push(handle);return handle;
  }});
  t.after(async()=>{await models.dispose();await store.dispose();db.close();fs.rmSync(dir,{recursive:true,force:true});});
  return {dir,db,store,models,selected,read,directory:path.join(dir,'models')};
}
async function network(t,handler) {
  const server=http.createServer(handler);await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(async()=>{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));});
  return 'http://127.0.0.1:'+server.address().port;
}
test('registry and pinned official/mirror URLs exactly match the released Windows source and never auto-download',async t=>{
  const windows=JSON.parse(fs.readFileSync(path.join(__dirname,'../../weal-core/native/asr/MODELS.json'),'utf8'));
  assert.deepEqual(asr.modelRegistry,{revision:windows.revision,models:windows.models.map(({id,file,size,sha256})=>({id,file,size,sha256}))});
  const requests=[],url=await network(t,(_req,res)=>res.end(ownBytes));
  const s=fixture(t,{request:(requested,options)=>{requests.push(requested);return fetch(url,options);}});
  assert.equal(requests.length,0);assert.equal((await s.models.call('model_catalog')).job,null);
  for(const source of ['official','mirror']) {
    const progress=await s.models.call('install_model',{model:'owned-fixture',source});assert.equal(progress.phase,'starting');
    await s.models.job.promise;assert.equal(s.models.job.progress.phase,'complete');
    assert.deepEqual(fs.readFileSync(path.join(s.directory,ownRegistry.models[0].file)),ownBytes);
    assert.equal(requests.at(-1),`https://${source==='official'?'huggingface.co':'hf-mirror.com'}/ggerganov/whisper.cpp/resolve/${windows.revision}/ggml-owned-fixture.bin`);
    assert.deepEqual((await s.models.call('model_catalog')).removable,['owned-fixture']);
    await s.models.call('remove_model',{model:'owned-fixture'});
  }
  assert.equal(requests.length,2);
});

test('explicit local selections stream through size/SHA checks, close handles and survive manager restart',async t=>{
  const s=fixture(t),input=path.join(s.dir,'owned-input.bin');fs.writeFileSync(input,ownBytes);
  await s.models.call('install_model',{model:'owned-fixture',source:'local',path:input});await s.models.job.promise;
  assert.equal(s.models.job.progress.error.code,'FILE_SELECTION_REQUIRED');assert(!fs.existsSync(s.directory));
  s.selected.set('selected-owned-model',input);
  await s.models.call('install_model',{model:'owned-fixture',source:'local',path:'selected-owned-model'});await s.models.job.promise;
  assert.equal(s.models.job.progress.phase,'complete');assert.equal(s.read[0].fd,-1);
  await rejectsCode(s.models.call('install_model',{model:'owned-fixture',source:'official'}),'MODEL_EXISTS');
  await s.models.dispose();
  const reopened=new MacManagementModels({store:s.store,registry:ownRegistry});
  assert.deepEqual((await reopened.call('model_catalog')).removable,['owned-fixture']);
  assert.deepEqual(fs.readFileSync(path.join(s.directory,ownRegistry.models[0].file)),ownBytes);
  await reopened.dispose();
});

test('download hash mismatch, cancellation and concurrent publication never leave a usable partial or overwrite a model',async t=>{
  let mode='bad',started,finish;
  const url=await network(t,(_req,res)=>{
    if(mode==='bad'){res.end(Buffer.alloc(ownBytes.length,99));return;}
    res.write(ownBytes.subarray(0,4096));started?.();finish=()=>res.end(ownBytes.subarray(4096));
  });
  const s=fixture(t,{request:(_url,options)=>fetch(url,options)});
  await s.models.call('install_model',{model:'owned-fixture',source:'official'});await s.models.job.promise;
  assert.equal(s.models.job.progress.phase,'failed');assert.equal(s.models.job.progress.error.code,'MODEL_HASH_MISMATCH');
  assert.deepEqual(fs.readdirSync(s.directory),[]);
  mode='slow';let start=new Promise(resolve=>{started=resolve;});
  const progress=await s.models.call('install_model',{model:'owned-fixture',source:'official'});await start;
  await rejectsCode(s.store.call('save_desktop_preferences',{value:{...s.store.preferences(),model_directory:'different-models'}}),'MODEL_BUSY');
  await rejectsCode(s.models.call('install_model',{model:'owned-fixture',source:'mirror'}),'MODEL_BUSY');
  await s.models.call('cancel_model_install',{id:progress.id});await s.models.job.promise;
  assert.equal(s.models.job.progress.phase,'canceled');assert.deepEqual(fs.readdirSync(s.directory),[]);
  start=new Promise(resolve=>{started=resolve;});
  await s.models.call('install_model',{model:'owned-fixture',source:'official'});await start;
  const final=path.join(s.directory,ownRegistry.models[0].file);fs.writeFileSync(final,'Existing complete file');finish();await s.models.job.promise;
  assert.equal(s.models.job.progress.error.code,'MODEL_EXISTS');assert.equal(fs.readFileSync(final,'utf8'),'Existing complete file');
  assert.deepEqual(fs.readdirSync(s.directory),[ownRegistry.models[0].file]);
});

test('disposing the model controller waits for cancellation and temporary-file cleanup',async t=>{
  let started;const start=new Promise(resolve=>{started=resolve;});
  const url=await network(t,(_req,res)=>{res.write(ownBytes.subarray(0,4096));started();});
  const s=fixture(t,{request:(_url,options)=>fetch(url,options)});
  await s.models.call('install_model',{model:'owned-fixture',source:'official'});await start;
  await s.models.dispose();assert.equal(s.models.job.progress.phase,'canceled');assert.deepEqual(fs.readdirSync(s.directory),[]);
  await rejectsCode(s.models.call('model_catalog'),'UNAVAILABLE');
});

test('actual tiny import, persisted CPU threads and execution snapshots drive the real Whisper command while keeping bundled fallback',
  {skip:!speechModule||!speechInput,timeout:120000},async t=>{
  const launched=[],child=require('node:child_process'),loaded=new Module(speechModule,module);
  loaded.filename=speechModule;loaded.paths=module.paths;
  loaded.require=name=>name==='node:child_process'?{...child,execFile(...args){launched.push(args[1]);return child.execFile(...args);}}:Module.prototype.require.call(loaded,name);
  loaded._compile(fs.readFileSync(speechModule,'utf8'),speechModule);const speech=loaded.exports;
  const s=fixture(t,{speech,registry:speech.modelRegistry});
  const source=path.join(speech.bundledModelDirectory,'ggml-tiny.bin'),before=sha(fs.readFileSync(source));
  await s.store.call('save_desktop_preferences',{value:{...s.store.preferences(),asr_threads:1,model_directory:'cpu-models'}});
  s.selected.set('bundled-tiny-selection',source);
  await s.models.call('install_model',{model:'tiny',source:'local',path:'bundled-tiny-selection'});await s.models.job.promise;
  assert.equal(s.models.job.progress.phase,'complete');assert((await s.models.call('model_catalog')).installed.includes('tiny'));
  const userModel=path.join(s.dir,'cpu-models','ggml-tiny.bin'),execution=speech.execution();
  const signal=new AbortController().signal,wav=await speech.normalizeReceivedWav(fs.readFileSync(speechInput),signal);
  const first=speech.transcribeDetailedBytes(wav,signal,{model:'tiny',language:'en',execution});
  assert(speech.isModelInUse(userModel));await rejectsCode(s.models.call('remove_model',{model:'tiny'}),'ASR_BUSY');
  await s.store.call('save_desktop_preferences',{value:{...s.store.preferences(),asr_threads:2}});
  const result=await first;assert.match(result.text,/local|offline|speech/i);
  const next=await speech.transcribeDetailedBytes(wav,signal,{model:'tiny',language:'en'});assert.match(next.text,/local|offline|speech/i);
  assert.equal(launched[0][launched[0].indexOf('-t')+1],'1');assert.equal(launched[1][launched[1].indexOf('-t')+1],'2');
  assert.equal(launched[0][launched[0].indexOf('-m')+1],userModel);assert(launched.every(args=>args.includes('-ng')));
  const restored=new MacManagementStore(s.dir,{backend:{db:s.db},speech});assert.equal(restored.preferences().asr_threads,2);assert.equal(speech.execution().threads,2);
  await s.models.call('remove_model',{model:'tiny'});assert(!fs.existsSync(userModel));
  assert(speech.status().models.includes('tiny'));assert.equal(sha(fs.readFileSync(source)),before);
  const fallback=await speech.transcribeBytes(wav,signal);assert.match(fallback,/local|offline|speech/i);
  assert.equal(launched.at(-1)[launched.at(-1).indexOf('-m')+1],source);
  if(process.env.WEAL_MANAGEMENT_MODEL_TEST_RESULT)fs.writeFileSync(process.env.WEAL_MANAGEMENT_MODEL_TEST_RESULT,
    JSON.stringify({registry_revision:speech.modelRegistry.revision,first_thread_1:result,second_thread_2:next,
      legacy_fallback:fallback,commands:launched,verified_sha256:before},null,2)+'\n');
  await restored.dispose();
});
