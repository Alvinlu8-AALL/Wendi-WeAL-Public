'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'),path = require('node:path'),os = require('node:os');
const {randomUUID,randomBytes,createCipheriv,createDecipheriv} = require('node:crypto');
const {setImmediate:yieldToIO} = require('node:timers/promises');
const {DatabaseSync} = require('node:sqlite');
const {IncomingMedia} = require('../app/incoming-media.cjs');
const {ReceiveChannel} = require('../app/receive-channel.cjs');
const {ReceivedVoiceCache} = require('../app/received-voice-cache.cjs');
const {MacManagementStore} = require('../app/mac/management-store.cjs');
const {MacManagementMedia} = require('../app/mac/management-media.cjs');
const {decodeImageUpload} = require('../app/image-codec.cjs');
const {decodeReply} = require('../app/management-limits.cjs');
const asr = require('../app/asr.cjs');
const imageHelper = process.env.WEAL_IMAGE_CODEC_TEST_BINARY;
const speechModule = process.env.WEAL_MANAGEMENT_ASR_TEST_MODULE;
const speechInput = process.env.WEAL_MANAGEMENT_ASR_TEST_WAV;
const fixtureBytes = name=>fs.readFileSync(path.join(__dirname,'../../weal-core/tests/fixtures',name));
const rejectsCode = (promise,code)=>assert.rejects(promise,error=>error.code === code);

function storage() {
  const key = randomBytes(32);
  return {isEncryptionAvailable:()=>true,encryptString(text) {
    const iv = randomBytes(12),cipher = createCipheriv('aes-256-gcm',key,iv);
    const encrypted = Buffer.concat([cipher.update(text,'utf8'),cipher.final()]);
    return Buffer.concat([iv,cipher.getAuthTag(),encrypted]);
  },decryptString(bytes) {
    const cipher = createDecipheriv('aes-256-gcm',key,bytes.subarray(0,12));cipher.setAuthTag(bytes.subarray(12,28));
    return Buffer.concat([cipher.update(bytes.subarray(28)),cipher.final()]).toString('utf8');
  }};
}
function wav(rate=16000) {
  const bytes = Buffer.alloc(44+rate*2);
  bytes.write('RIFF');bytes.writeUInt32LE(bytes.length-8,4);bytes.write('WAVEfmt ',8);
  bytes.writeUInt32LE(16,16);bytes.writeUInt16LE(1,20);bytes.writeUInt16LE(1,22);
  bytes.writeUInt32LE(rate,24);bytes.writeUInt32LE(rate*2,28);bytes.writeUInt16LE(2,32);bytes.writeUInt16LE(16,34);
  bytes.write('data',36);bytes.writeUInt32LE(bytes.length-44,40);
  for(let i=0;i<rate;i++)bytes.writeInt16LE(Math.round(Math.sin(i*2*Math.PI*440/rate)*16000),44+i*2);
  return bytes;
}
function fixture(t,{speech=asr}={}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'weal-owned-management-media-'));
  const state = {dir,storage:storage(),speech};
  state.open = ()=>{
    const db = new DatabaseSync(path.join(dir,'alwe.sqlite')),receive = new ReceiveChannel(db);
    receive.voiceCache = new ReceivedVoiceCache(db,state.storage);
    const backend = {db,receive,incomingMedia:new IncomingMedia(db,receive,state.storage)};
    if (imageHelper) backend.incomingMedia.decodeImage = (bytes,kind,signal)=>decodeImageUpload(bytes,kind,signal,imageHelper);
    const store = new MacManagementStore(dir,{backend,safeStorage:state.storage});
    state.backend = backend;state.store = store;state.media = new MacManagementMedia({backend,store,speech:state.speech});
  };
  state.open();
  state.backend.db.prepare('INSERT INTO management_accounts VALUES(?,?,?)').run('slot','Owned offline slot',new Date().toISOString());
  state.backend.db.prepare('INSERT INTO management_accounts VALUES(?,?,?)').run('other','Another offline slot',new Date().toISOString());
  state.call = (command,args={})=>state.media.call(command,{accountId:'slot',...args});
  state.reopen = async()=>{await state.media.dispose();await state.store.dispose();state.backend.db.close();state.open();};
  t.after(async()=>{await state.media.dispose();await state.store.dispose();if(state.backend.db.isOpen)state.backend.db.close();fs.rmSync(dir,{recursive:true,force:true});});
  return state;
}

test('desktop audio and file uploads persist in the encrypted asset pool without a login or Bot grant',async t=>{
  const s = fixture(t),bytes = wav(96000);
  const audio = await s.call('upload_audio',{bytes:Array.from(bytes)});
  const file = await s.call('upload_file',{fileName:'自有附件.txt',bytes:Array.from(Buffer.from('Owned file content'))});
  assert.equal(audio.account_id,'slot');assert.equal(audio.audio.sample_rate,96000);assert.equal(audio.audio.duration_ms,1000);
  assert.equal(s.backend.receive.session,null);assert.equal(s.backend.db.prepare('SELECT COUNT(*) AS n FROM receive_identities').get().n,0);
  assert.equal(s.backend.db.prepare('SELECT COUNT(*) AS n FROM receive_permissions').get().n,0);
  assert.equal(Date.parse(audio.expires_at)-Date.parse(audio.created_at),86400000);
  const raw = s.backend.db.prepare('SELECT ciphertext FROM received_media_assets WHERE id=?').get(audio.id);
  assert(!Buffer.from(raw.ciphertext).includes(bytes));
  await s.reopen();
  assert.deepEqual(s.media.snapshot(['slot']).audio_assets,[audio]);
  assert.deepEqual(s.media.snapshot(['slot']).file_assets,[file]);
  assert.deepEqual(Buffer.from(await s.call('read_audio_preview',{id:audio.id})),bytes);
  const normalized = await asr.normalizeReceivedWav(bytes,new AbortController().signal);
  asr.validateWav(normalized);assert.equal(normalized.readUInt32LE(24),16000);assert.equal(normalized.length,32044);
  assert.deepEqual(await s.call('read_file_preview',{id:file.id}),{asset:file,file_name:'自有附件.txt'});
  await rejectsCode(s.call('read_audio_preview',{accountId:'other',id:audio.id}),'NOT_FOUND');
  await rejectsCode(s.call('upload_audio',{accountId:'missing',bytes}),'ACCOUNT_NOT_FOUND');
  await rejectsCode(s.call('upload_audio',{bytes:[1,2,3]}),'UNSUPPORTED_MEDIA');
  await rejectsCode(s.call('upload_file',{fileName:'../bad',bytes:[1]}),'INVALID_ARGUMENT');
  await rejectsCode(s.call('upload_file',{fileName:'bad',bytes:[256]}),'INVALID_ARGUMENT');
  s.storage.isEncryptionAvailable = ()=>false;
  assert.equal(await s.call('delete_audio',{id:audio.id}),null);
  assert.equal(await s.call('delete_file',{id:file.id}),null);
  assert.equal(s.backend.db.prepare('SELECT COUNT(*) AS n FROM received_media_assets').get().n,0);
});

test('desktop PNG/JPEG, MP4 and GIF use the real packaged codecs and exact Windows preview shapes',
  {skip:!imageHelper},async t=>{
  const s = fixture(t),imageSource = fixtureBytes('owned-photo-orientation-6.jpg');
  const image = await s.call('upload_image',{bytes:Array.from(imageSource)});
  const png = Buffer.from(await s.call('read_image_preview',{id:image.id}));
  assert.equal(png.subarray(1,4).toString(),'PNG');assert.equal(image.image.width,png.readUInt32BE(16));
  assert.notEqual(image.sha256,image.source_sha256);assert.equal(image.size,png.length);
  const videoBytes = fixtureBytes('owned-send-video.mp4'),gifBytes = fixtureBytes('owned-send-emoticon.gif');
  const video = await s.call('upload_video',{fileName:'owned.mp4',bytes:Array.from(videoBytes)});
  const gif = await s.call('upload_emoticon',{fileName:'owned.gif',bytes:Array.from(gifBytes)});
  const preview = await s.call('read_video_preview',{id:video.id});
  assert.deepEqual(preview.file,{asset_id:video.id,sha256:video.sha256,file_name:'owned.mp4',size:video.size});
  assert.equal(preview.info.width,640);assert(preview.info.duration_ms >= 1000);
  const emoticon = await s.call('read_emoticon_preview',{id:gif.id});assert(emoticon.info.frames > 0);
  assert.deepEqual(Buffer.from(decodeReply(await s.call('preview_video_content',{id:video.id}))),videoBytes);
  assert.deepEqual(Buffer.from(decodeReply(await s.call('preview_emoticon_content',{id:gif.id}))),gifBytes);
  await s.reopen();
  assert.equal(s.media.snapshot(['slot']).image_assets[0].id,image.id);
  assert.deepEqual(new Set(s.media.snapshot(['slot']).file_assets.map(x=>x.id)),new Set([video.id,gif.id]));
  await rejectsCode(s.call('read_video_preview',{id:gif.id}),'UNSUPPORTED_VIDEO');
  await rejectsCode(s.call('upload_video',{fileName:'unsupported.mp4',bytes:Array.from(fixtureBytes('owned-video-hevc.mp4'))}),'UNSUPPORTED_VIDEO');
  await rejectsCode(s.call('upload_image',{bytes:[1,2,3]}),'UNSUPPORTED_IMAGE');
  await s.call('delete_image',{id:image.id});await s.call('delete_file',{id:video.id});await s.call('delete_file',{id:gif.id});
  assert.deepEqual(s.media.snapshot(['slot']).image_assets,[]);
});

test('local audio analysis is queued, cancellable, idempotent and persisted with truthful unsent results',async t=>{
  const s = fixture(t),audio = await s.call('upload_audio',{bytes:wav()}),key = randomUUID();
  const queued = await s.call('inspect_audio_task',{assetId:audio.id,key});assert.equal(queued.state,'queued');
  assert.equal((await s.call('inspect_audio_task',{assetId:audio.id,key})).id,queued.id);
  await rejectsCode(s.call('inspect_audio_task',{assetId:randomUUID(),key}),'IDEMPOTENCY_CONFLICT');
  await yieldToIO();await yieldToIO();
  const finished = s.media.snapshot(['slot']).operations.find(row=>row.id === queued.id);
  assert.equal(finished.state,'succeeded');assert.equal(finished.result.sent,false);assert.equal(finished.result.execution,'local_only');
  assert.deepEqual(finished.result.audio,audio.audio);
  const cancelled = await s.call('inspect_audio_task',{assetId:audio.id,key:randomUUID()});
  await s.call('cancel_operation',{id:cancelled.id});await yieldToIO();
  assert.equal(s.media.snapshot(['slot']).operations.find(row=>row.id === cancelled.id).state,'canceled');
  await s.reopen();assert.equal(s.media.snapshot(['slot']).operations.find(row=>row.id === queued.id).state,'succeeded');
  await rejectsCode(s.call('cancel_operation',{accountId:'other',id:queued.id}),'NOT_FOUND');
  await rejectsCode(s.call('cancel_operation',{id:queued.id}),'INVALID_TRANSITION');
});

test('received transcription reads only an authorized existing WeAL cache and rechecks scope before saving',async t=>{
  let transcriptions = 0,allowed = true;
  const speech = {...asr,cacheIdentity:async()=> 'owned-engine',transcribeDetailedBytes:async()=>{
    transcriptions++;allowed = false;
    return {model:'tiny',language:'en',text:'Owned fixture',segments:[{from_ms:0,until_ms:1000,text:'Owned fixture'}]};
  }};
  const s = fixture(t,{speech}),readMedia = ()=>assert.fail('must not ask the native client for any media');
  readMedia.permitsSaved = ()=>allowed;
  const receive = s.backend.receive;
  receive.bind('slot','wxid_owned_self','mac-personal-wechat',null,readMedia,null,null,'owned-login-hash');
  const payload = {source:'mac-personal-wechat',account_id:'slot',sender_id:'wxid_owned_self',target_id:'wxid_owned_peer',
    route:{receiver:'wxid_owned_self',sender:'wxid_owned_peer',conversation:'wxid_owned_peer'},
    message:{message_type:34,native_message_id:'123',attachment:{kind:'voice'}}};
  receive.db.prepare('INSERT INTO receive_messages(account,conversation,message_id,payload,login_hash) VALUES(?,?,?,?,?)')
    .run('slot','wxid_owned_peer','123',JSON.stringify(payload),'owned-login-hash');
  const args = {source:{kind:'received',position:1},model:'tiny',language:'auto',requestId:randomUUID()};
  await rejectsCode(s.call('transcribe_audio',args),'VOICE_CACHE_MISSING');assert.equal(transcriptions,0);
  receive.voiceCache.put(receive.voiceCache.identity(payload,receive.session),{mime:'audio/wav',bytes:wav()});
  await rejectsCode(s.call('transcribe_audio',{...args,requestId:randomUUID()}),'READ_SCOPE_REQUIRED');
  assert.equal(transcriptions,1);assert.equal(s.store.page({accountId:'slot',category:'transcript'}).data.length,0);
  await rejectsCode(s.call('transcribe_audio',{...args,requestId:randomUUID()}),'READ_SCOPE_REQUIRED');
  assert.equal(transcriptions,1);
});

test('transcription cancellation and unsupported sources do not create library entries',async t=>{
  let entered = false;
  const speech = {...asr,cacheIdentity:async()=> 'owned-engine',transcribeDetailedBytes:async(_bytes,signal)=>{
    entered = true;await new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}));
  }};
  const s = fixture(t,{speech}),audio = await s.call('upload_audio',{bytes:wav()});
  const request = randomUUID(),args = {source:{kind:'uploaded',asset_id:audio.id},model:'tiny',language:'en',requestId:request};
  const pending = s.call('transcribe_audio',args);
  while (!entered) await yieldToIO();
  await s.call('cancel_browse',{requestId:request});await rejectsCode(pending,'QUERY_CANCELED');
  assert.equal(s.store.page({accountId:'slot',category:'transcript'}).data.length,0);
  await rejectsCode(s.call('transcribe_audio',{...args,model:'large'}),'INVALID_ARGUMENT');
  await rejectsCode(s.call('transcribe_audio',{...args,source:{kind:'archived',capture_id:'not-present',page:0,row:0}}),'UNSUPPORTED_PLATFORM');
  assert.equal(s.backend.receive.session,null);
});

test('dispose waits for an in-flight transcription cancellation before the backend database closes',async t=>{
  let entered,cleaned=false;const started=new Promise(resolve=>{entered=resolve;});
  const speech={...asr,cacheIdentity:async()=> 'owned-engine',transcribeDetailedBytes:async(_bytes,signal)=>{
    entered();try{await new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}));}
    finally{await yieldToIO();cleaned=true;}
  }};
  const s=fixture(t,{speech}),audio=await s.call('upload_audio',{bytes:wav()});
  const result=s.call('transcribe_audio',{source:{kind:'uploaded',asset_id:audio.id},model:'tiny',language:'en',requestId:randomUUID()});
  const rejected=rejectsCode(result,'QUERY_CANCELED');await started;await s.media.dispose();await rejected;
  assert.equal(cleaned,true);assert.equal(s.media.jobs.size,0);assert.equal(s.media.pending.size,0);
  await s.store.dispose();s.backend.db.close();await yieldToIO();
});

test('real CPU Whisper transcribes owned system speech with actual subtitle offsets and saves/cache-reopens encrypted library entries',
  {skip:!speechModule || !speechInput,timeout:120000},async t=>{
  const actual = require(speechModule);let runs = 0;
  const speech = {...actual,transcribeDetailedBytes:async(...args)=>{runs++;return actual.transcribeDetailedBytes(...args);}};
  const s = fixture(t,{speech});assert.equal((await s.call('asr_status')).available,true);
  const bytes = fs.readFileSync(speechInput),audio = await s.call('upload_audio',{bytes});
  const args = {source:{kind:'uploaded',asset_id:audio.id},model:'tiny',language:'en'};
  const result = await s.call('transcribe_audio',{...args,requestId:randomUUID()});
  assert.equal(result.model,'tiny');assert.equal(result.language,'en');assert.match(result.text,/local|offline|speech|weather/i);
  assert(result.segments.length > 0);assert(result.segments.some(s=>s.until_ms > s.from_ms));
  assert.equal(result.text,result.segments.map(s=>s.text).join('\n'));
  let documents = s.store.page({accountId:'slot',category:'transcript'}).data;
  assert.equal(documents.length,1);assert.deepEqual(documents[0].entry.transcript,result);
  assert.deepEqual(JSON.parse(documents[0].entry.source),args.source);
  const encrypted = s.backend.db.prepare('SELECT ciphertext FROM mac_management_library WHERE id=?').get(documents[0].header.id);
  assert(!Buffer.from(encrypted.ciphertext).includes(Buffer.from(result.text)));
  assert.deepEqual(await s.call('transcribe_audio',{...args,requestId:randomUUID()}),result);assert.equal(runs,1);
  await s.reopen();assert.deepEqual(await s.call('transcribe_audio',{...args,requestId:randomUUID()}),result);assert.equal(runs,1);
  documents = s.store.page({accountId:'slot',category:'transcript'}).data;
  const srtPath = path.join(s.dir,'owned-result.srt');
  await s.store.call('export_transcript',{accountId:'slot',id:documents[0].header.id,format:'srt',path:srtPath});
  assert.match(fs.readFileSync(srtPath,'utf8'),/\d\d:\d\d:\d\d,\d{3} --> /);
  const savedVoice = await s.call('upload_file',{fileName:'owned-saved-voice.wav',bytes});
  const second = await s.call('transcribe_audio',{source:{kind:'saved_voice',file_id:savedVoice.id},model:'tiny',language:'en',requestId:randomUUID()});
  assert.match(second.text,/local|offline|speech|weather/i);assert.equal(runs,2);
  const textOnly = await actual.transcribeBytes(await actual.normalizeReceivedWav(bytes,new AbortController().signal),new AbortController().signal);
  assert.equal(typeof textOnly,'string');assert.match(textOnly,/local|offline|speech|weather/i);
  if (process.env.WEAL_MANAGEMENT_ASR_TEST_RESULT) fs.writeFileSync(process.env.WEAL_MANAGEMENT_ASR_TEST_RESULT,
    JSON.stringify({source:'existing own system Samantha speech fixture',uploaded:result,saved_voice:second,
      legacy_text_only:textOnly,srt:fs.readFileSync(srtPath,'utf8'),engine_identity:await actual.cacheIdentity(new AbortController().signal)},null,2)+'\n');
});
