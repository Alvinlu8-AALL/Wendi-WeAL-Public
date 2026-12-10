'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createHash,createCipheriv,createDecipheriv,randomBytes}=require('node:crypto');
const {PassThrough}=require('node:stream');
const {EventEmitter}=require('node:events');
const {DatabaseSync}=require('node:sqlite');
const {spawnSync}=require('node:child_process');
const {Backend}=require('../app/backend.cjs');
const {audioInfo}=require('../app/media-upload.cjs');
const {ReceivedMediaAssets,videoInfo}=require('../app/received-media-assets.cjs');
const {decodeReceivedVoice}=require('../app/voice-codec.cjs');
const {decodeImageUpload}=require('../app/image-codec.cjs');
const helper=process.env.WEAL_VOICE_CODEC_TEST_BINARY;
const imageHelper=process.env.WEAL_IMAGE_CODEC_TEST_BINARY;
const account='owned-media-account';
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const own=name=>fs.readFileSync(path.join(__dirname,'../../weal-core/tests/fixtures',name));
function wave(rate=16000,channels=1,frames=rate){
 const bytes=Buffer.alloc(44+frames*channels*2);
 bytes.write('RIFF');bytes.writeUInt32LE(bytes.length-8,4);bytes.write('WAVEfmt ',8);
 bytes.writeUInt32LE(16,16);bytes.writeUInt16LE(1,20);bytes.writeUInt16LE(channels,22);
 bytes.writeUInt32LE(rate,24);bytes.writeUInt32LE(rate*channels*2,28);
 bytes.writeUInt16LE(channels*2,32);bytes.writeUInt16LE(16,34);bytes.write('data',36);bytes.writeUInt32LE(bytes.length-44,40);
 for(let i=44;i<bytes.length;i+=2)bytes.writeInt16LE((i-44)%4===0?-32768:0,i);
 return bytes;
}
function storage(){
 const key=randomBytes(32);
 return {isEncryptionAvailable:()=>true,encryptString(value){
  const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,iv);
  const body=Buffer.concat([cipher.update(value,'utf8'),cipher.final()]);
  return Buffer.concat([iv,cipher.getAuthTag(),body]);
 },decryptString(bytes){
  const decipher=createDecipheriv('aes-256-gcm',key,bytes.subarray(0,12));
  decipher.setAuthTag(bytes.subarray(12,28));
  return Buffer.concat([decipher.update(bytes.subarray(28)),decipher.final()]).toString('utf8');
 }};
}
function form(bytes,name='自有文件.txt'){
 const body=new FormData();body.append('file',new Blob([bytes],{type:'application/octet-stream'}),name);return body;
}
async function fixture(t){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'weal-upload-assets-')),encryption=storage();
 const state={backend:new Backend(dir,0,null,{voiceStorage:encryption}),dir,encryption};
 if(imageHelper)state.backend.incomingMedia.decodeImage=(bytes,kind,signal)=>decodeImageUpload(bytes,kind,signal,imageHelper);
 state.backend.receive.bind(account,'wxid_owned_upload','mac-personal-wechat',{
  text:()=>assert.fail('asset operation must never submit a message')
 });
 await state.backend.start();
 state.writer=state.backend.grant('Owned media writer',{receive:true,send:true});
 state.reader=state.backend.grant('Owned media reader',{receive:true});
 state.backend.receive.disconnect(); // Assets belong to WeAL and work while the native sender is absent.
 state.request=(grant,route,method='GET',body,owner=account)=>fetch(
  'http://127.0.0.1:'+state.backend.server.address().port+'/api/v1'+route+'?account_id='+owner,
  {method,headers:grant.headers,body});
 t.after(async()=>{if(state.backend.db.isOpen)await state.backend.close();fs.rmSync(dir,{recursive:true,force:true});});
 return state;
}
test('PCM16 upload metadata matches the Windows sample contract including 96 kHz stereo',()=>{
 for(const [rate,channels] of [[8000,1],[16000,1],[48000,2],[96000,2]]){
  const info=audioInfo(wave(rate,channels));
  assert.deepEqual(info,{format:'wav_pcm16',sample_rate:rate,channels,bits_per_sample:16,
   frames:rate,duration_ms:1000,peak:1,rms:Math.SQRT1_2});
 }
 const short=wave(16000,1,2);assert.equal(audioInfo(short).duration_ms,0);
 const invalid=wave();invalid.writeUInt16LE(3,20);
 for(const bytes of [Buffer.from('not PCM'),wave().subarray(0,-1),invalid])assert.throws(()=>audioInfo(bytes),{message:'unsupported_audio'});
});
test('uploaded MP4 inspects H.264/AAC and verifies the referenced sample bytes',()=>{
 const bytes=own('owned-send-video.mp4'),info=videoInfo(bytes,{send:true});
 assert.equal(info.width,640);assert.equal(info.height,360);assert(info.duration_ms>=1000&&info.duration_ms<=60000);
 assert.throws(()=>videoInfo(own('owned-video.mp4'),{send:true}),{message:'unsupported_video'});
 assert.throws(()=>videoInfo(own('owned-video-hevc.mp4'),{send:true}),{message:'unsupported_video'});
 const changed=Buffer.from(bytes),offset=changed.indexOf(Buffer.from('stco'));
 assert(offset>0);changed.writeUInt32BE(changed.length+8,offset+12);
 assert.throws(()=>videoInfo(changed,{send:true}),{message:'unsupported_video'});
});
test('file, video and audio uploads survive restart and are retrievable/deletable without a native sender',async t=>{
 const s=await fixture(t),items=[
  {kind:'files',name:'自有文件.txt',bytes:Buffer.from('owned-file contents\n')},
  {kind:'videos',name:'自有视频.mp4',bytes:own('owned-send-video.mp4')},
  {kind:'audio',name:'ignored-name.bin',bytes:wave(96000,2)}
 ];
 for(const item of items){
  const response=await s.request(s.writer,'/media/'+item.kind,'POST',form(item.bytes,item.name));
  assert.equal(response.status,201,await response.clone().text());
  const value=await response.json();assert.equal(value.sent,false);item.asset=value.data;
  assert.equal(item.asset.account_id,account);assert.equal(item.asset.size,item.bytes.length);assert.equal(item.asset.sha256,hash(item.bytes));
  assert.equal(Date.parse(item.asset.expires_at)-Date.parse(item.asset.created_at),86400000);
  if(item.kind==='audio')assert.deepEqual(item.asset.audio,audioInfo(item.bytes));
  const row=s.backend.db.prepare('SELECT ciphertext FROM received_media_assets WHERE id=?').get(item.asset.id);
  assert(!Buffer.from(row.ciphertext).includes(item.bytes));
 }
 assert.equal(s.backend.db.prepare('SELECT COUNT(*) AS count FROM send_tasks').get().count,0);
 await s.backend.close();s.backend=new Backend(s.dir,0,null,{voiceStorage:s.encryption});await s.backend.start();
 const files=await(await s.request(s.reader,'/media/files')).json();
 assert.deepEqual(new Set(files.data.map(row=>row.id)),new Set(items.slice(0,2).map(item=>item.asset.id)));
 const audios=await(await s.request(s.reader,'/media/audio')).json();assert.deepEqual(audios.data,[items[2].asset]);
 for(const item of items){
  const target='/media/'+item.kind+'/'+item.asset.id;
  const response=await s.request(s.reader,target);assert.equal(response.status,200);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()),item.bytes);
  if(item.kind==='files')assert.match(response.headers.get('content-disposition'),/filename\*=UTF-8''%E8/);
  if(item.kind==='videos')assert.equal(response.headers.get('content-type'),'video/mp4');
  if(item.kind==='audio')assert.equal(response.headers.get('content-type'),'audio/wav');
  const other=await s.request(s.reader,target,'GET',undefined,'different-account');assert.equal(other.status,403);await other.body.cancel();
  const denied=await s.request(s.reader,target,'DELETE');assert.equal(denied.status,403);await denied.body.cancel();
  assert.equal((await s.request(s.writer,target,'DELETE')).status,204);
  const removed=await s.request(s.reader,target);assert.equal(removed.status,404);await removed.body.cancel();
 }
});
test('uploads enforce write permission, actual media format and revocation during upload',async t=>{
 const s=await fixture(t);
 const denied=await s.request(s.reader,'/media/files','POST',form(Buffer.from('owned')));
 assert.equal(denied.status,403);await denied.body.cancel();
 for(const [kind,bytes,name,status] of [
  ['files',Buffer.from('owned'),'CON.txt',400],['audio',Buffer.from('fake WAV'),'fake.wav',415],
  ['videos',Buffer.from('fake MP4'),'fake.mp4',415],['videos',own('owned-video-hevc.mp4'),'hevc.mp4',415]
 ]){
  const response=await s.request(s.writer,'/media/'+kind,'POST',form(bytes,name));
  assert.equal(response.status,status);await response.body.cancel();
 }
 const encoded=new Request('http://localhost',{method:'POST',body:form(wave(),'owned.wav')});
 const req=new PassThrough();req.headers={'content-type':encoded.headers.get('content-type')};
 req.method='POST';req.url='/api/v1/media/audio?account_id='+account;
 const res=new EventEmitter();res.destroyed=false;let response;
 const grant=s.backend.db.prepare('SELECT grant_id FROM send_permissions').get().grant_id;
 const pending=s.backend.incomingMedia.upload(req,res,(status,body)=>{response={status,body};},grant,'audio');
 s.backend.revoke(grant);req.end(Buffer.from(await encoded.arrayBuffer()));await pending;
 assert.equal(response.status,403);assert.equal(s.backend.db.prepare('SELECT COUNT(*) AS n FROM received_media_assets').get().n,0);
});
test('audio assets have an independent 128-item quota and 24-hour expiry',()=>{
 const db=new DatabaseSync(':memory:');let now=1780000000000;
 try{
  const assets=new ReceivedMediaAssets(db,storage(),{now:()=>now}),bytes=wave(8000,1,2);
  const asset={bytes,mime:'audio/wav',name:'audio.wav',audio:audioInfo(bytes)};
  for(let i=0;i<128;i++)assets.save(account,'audio/'+i,'audio',asset);
  assert.throws(()=>assets.save(account,'audio/full','audio',asset),{message:'media_storage_full'});
  assets.save(account,'file/separate','file',{bytes:Buffer.from('owned'),mime:'application/octet-stream',name:'owned.txt'});
  assert.equal(assets.files(account).length,1);assert.equal(assets.audio(account).length,128);
  now+=86400001;assets.purgeExpired();assert.equal(assets.audio(account).length,0);
  assert(assets.save(account,'audio/after-expiry','audio',asset));
 }finally{db.close();}
});
(helper?test:test.skip)('real source-built SILK decoder output uploads as actual PCM16 and downloads byte-for-byte',async t=>{
 const s=await fixture(t),pcm=wave().subarray(44),header=Buffer.alloc(20);
 [0x43525657,1,1,16000,pcm.length].forEach((value,i)=>header.writeUInt32LE(value,i*4));
 const encoded=spawnSync(helper,[],{input:Buffer.concat([header,pcm]),timeout:10000});
 assert.equal(encoded.status,0);assert.equal(encoded.stdout.readUInt32LE(8),0);
 const wav=await decodeReceivedVoice({bytes:encoded.stdout.subarray(24),mime:'audio/silk'},new AbortController().signal,helper);
 const response=await s.request(s.writer,'/media/audio','POST',form(wav,'decoded-owned.wav'));
 assert.equal(response.status,201);const asset=(await response.json()).data;
 assert.equal(asset.audio.sample_rate,16000);assert.equal(asset.audio.frames,16000);assert(asset.audio.rms>0.01);
 const downloaded=await s.request(s.reader,'/media/audio/'+asset.id);
 assert.deepEqual(Buffer.from(await downloaded.arrayBuffer()),wav);
});

(imageHelper?test:test.skip)('real image decoder strips metadata, applies JPEG orientation and fully validates GIF frames',async()=>{
 const signal=new AbortController().signal;
 for(const file of ['owned-image.png','owned-image.jpg','owned-photo-orientation-6.jpg']){
  const source=own(file),result=await decodeImageUpload(source,'image',signal,imageHelper);
  assert.deepEqual(result.image,file.includes('orientation')?{width:640,height:360}:{width:2,height:2});
  assert.equal(result.source_sha256,hash(source));assert.equal(result.mime,'image/png');
  assert(!result.bytes.includes(Buffer.from('Exif')));assert(!result.bytes.includes(Buffer.from('owned')));
  const again=await decodeImageUpload(result.bytes,'image',signal,imageHelper);
  assert.deepEqual(again.bytes,result.bytes);
  if(file.includes('orientation')){
   // Change only our fixture's EXIF orientation, then compare the four pixel
   // corners using the public Windows orientation-6 transform.
   const plain=Buffer.from(source),tiff=plain.indexOf(Buffer.from('Exif\0\0'))+6;
   assert(tiff>=6);const le=plain.toString('ascii',tiff,tiff+2)==='II';
   const word=at=>le?plain.readUInt16LE(at):plain.readUInt16BE(at);
   const dword=at=>le?plain.readUInt32LE(at):plain.readUInt32BE(at);
   const directory=tiff+dword(tiff+4);let replaced=false;
   for(let i=0;i<word(directory);i++){
    const at=directory+2+i*12;
    if(word(at)===0x112){assert.equal(word(at+8),6);le?plain.writeUInt16LE(1,at+8):plain.writeUInt16BE(1,at+8);replaced=true;}
   }
   assert(replaced);
   const unrotated=await decodeImageUpload(plain,'image',signal,imageHelper);
   assert.deepEqual(unrotated.image,{width:360,height:640});
   const pixels=image=>{
    const parts=[];for(let at=8;at<image.bytes.length;){const n=image.bytes.readUInt32BE(at);if(image.bytes.toString('ascii',at+4,at+8)==='IDAT')parts.push(image.bytes.subarray(at+8,at+8+n));at+=n+12;}
    const rows=require('node:zlib').inflateSync(Buffer.concat(parts)),rgba=Buffer.alloc(image.image.width*image.image.height*4),stride=image.image.width*4;
    for(let y=0;y<image.image.height;y++){assert.equal(rows[y*(stride+1)],0);rows.copy(rgba,y*stride,y*(stride+1)+1,(y+1)*(stride+1));}return rgba;
   };
   const rotated=pixels(result),raw=pixels(unrotated);
   for(const [destination,original] of [[0,639*360],[639,0],[359*640,640*360-1],[360*640-1,359]])
    assert.deepEqual(rotated.subarray(destination*4,destination*4+4),raw.subarray(original*4,original*4+4));
  }
 }
 const gif=own('owned-send-emoticon.gif');
 const result=await decodeImageUpload(gif,'emoticon',signal,imageHelper);
 assert.deepEqual(result.emoticon,{width:320,height:180,frames:2,duration_ms:1600});assert.deepEqual(result.bytes,gif);
 for(const bytes of [gif.subarray(0,-1),Buffer.concat([gif,Buffer.from('tail')]),Buffer.from('GIF89a-invalid')])
  await assert.rejects(decodeImageUpload(bytes,'emoticon',signal,imageHelper),{message:'unsupported_image'});
 const png=own('owned-image.png'),bad=Buffer.from(png);bad[29]^=1;
 for(const bytes of [bad,png.subarray(0,-1),Buffer.concat([png,Buffer.from([0])])])
  await assert.rejects(decodeImageUpload(bytes,'image',signal,imageHelper),{message:'unsupported_image'});
 const jpeg=own('owned-image.jpg');
 await assert.rejects(decodeImageUpload(Buffer.concat([jpeg,jpeg]),'image',signal,imageHelper),{message:'unsupported_image'});
});

(imageHelper?test:test.skip)('durable images and GIFs upload offline and the existing sender reads them only when separately capable',async t=>{
 const s=await fixture(t),uploaded=[];
 for(const [collection,filename,kind] of [['images','owned-photo-orientation-6.jpg','image'],['emoticons','owned-send-emoticon.gif','emoticon']]){
  const source=own(filename),response=await s.request(s.writer,'/media/'+collection,'POST',form(source,filename));
  assert.equal(response.status,201,await response.clone().text());const value=await response.json();assert.equal(value.sent,false);
  assert.equal(value.data.account_id,account);
  if(kind==='image'){assert.deepEqual(value.data.image,{width:640,height:360});assert.equal(value.data.source_sha256,hash(source));}
  else assert.equal(value.data.sha256,hash(source));
  const downloaded=await s.request(s.reader,'/media/'+collection+'/'+value.data.id);assert.equal(downloaded.status,200);
  const bytes=Buffer.from(await downloaded.arrayBuffer());assert.equal(hash(bytes),value.data.sha256);
  uploaded.push({collection,kind,bytes,asset:value.data});
 }
 await s.backend.close();s.backend=new Backend(s.dir,0,null,{voiceStorage:s.encryption});await s.backend.start();
 const images=await(await s.request(s.reader,'/media/images')).json();assert.deepEqual(images.data,[uploaded[0].asset]);
 const files=await(await s.request(s.reader,'/media/files')).json();assert.deepEqual(files.data,[uploaded[1].asset]);
 let calls=0;
 s.backend.receive.bind(account,'wxid_owned_upload','mac-onebot-development',{});
 const send=async(item,key)=>fetch('http://127.0.0.1:'+s.backend.server.address().port+'/api/v1/messages/send-'+item.kind,{
  method:'POST',headers:{...s.writer.headers,'Content-Type':'application/json','Idempotency-Key':key},
  body:JSON.stringify({account_id:account,username:'wxid_owned_target',asset_id:item.asset.id})
 });
 for(const item of uploaded){const denied=await send(item,'owned-no-capability-'+item.kind);assert.equal(denied.status,503);await denied.body.cancel();}
 const sender=Object.fromEntries(uploaded.map(item=>[item.kind,async request=>{
  calls++;assert.deepEqual(request.bytes,item.bytes);assert.equal(request.format,item.kind==='image'?'png':'gif');return 'server_accepted';
 }]));
 s.backend.receive.bind(account,'wxid_owned_upload','mac-onebot-development',sender);
 for(const item of uploaded){
  const sent=await send(item,'owned-asset-send-'+item.kind);assert.equal(sent.status,200);assert.equal((await sent.json()).data.state,'server_accepted');
  const denied=await s.request(s.reader,'/media/'+item.collection+'/'+item.asset.id,'DELETE');assert.equal(denied.status,403);await denied.body.cancel();
  assert.equal((await s.request(s.writer,'/media/'+item.collection+'/'+item.asset.id,'DELETE')).status,204);
  const missing=await send(item,'owned-after-delete-'+item.kind);assert.equal(missing.status,404);await missing.body.cancel();
 }
 assert.equal(calls,2); // Both are explicit owned development sender calls, never native WeChat.
 const legacy=s.backend.outbox.media;legacy.assets.set('legacy',{account,kind:'png',expires:Date.now()+1000,bytes:Buffer.from('owned')});
 assert.equal(legacy.get(account,'legacy','image').bytes.toString(),'owned');
 assert.equal(legacy.get('other','legacy','image'),null);
});
