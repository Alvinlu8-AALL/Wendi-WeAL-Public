'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {spawnSync}=require('node:child_process');
const {EventEmitter}=require('node:events');
const {Readable}=require('node:stream');
const Module=require('node:module');
const {createHash}=require('node:crypto');
const {decodeReceivedVoice}=require('../app/voice-codec.cjs');
const asr=require('../app/asr.cjs');
const {attachmentFormat}=require('../app/mac/onebot-attachment.cjs');
const helper=process.env.WEAL_VOICE_CODEC_TEST_BINARY;
const native=helper?test:test.skip;
function pcm(rate=16000){
 const bytes=Buffer.alloc(rate*2);
 for(let i=0;i<rate;i++)bytes.writeInt16LE(Math.round(12000*Math.sin(i*440*2*Math.PI/rate)),i*2);
 return bytes;
}
function wav(bytes,rate=16000){
 const out=Buffer.alloc(bytes.length+44);out.write('RIFF');out.writeUInt32LE(bytes.length+36,4);
 out.write('WAVEfmt ',8);out.writeUInt32LE(16,16);out.writeUInt16LE(1,20);out.writeUInt16LE(1,22);
 out.writeUInt32LE(rate,24);out.writeUInt32LE(rate*2,28);out.writeUInt16LE(2,32);out.writeUInt16LE(16,34);
 out.write('data',36);out.writeUInt32LE(bytes.length,40);bytes.copy(out,44);return out;
}
function encode(bytes){
 const header=Buffer.alloc(20);
 [0x43525657,1,1,16000,bytes.length].forEach((value,i)=>header.writeUInt32LE(value,i*4));
 const run=spawnSync(helper,[],{input:Buffer.concat([header,bytes]),timeout:10000,maxBuffer:2*1024**2});
 assert.equal(run.status,0);assert.equal(run.stdout.readUInt32LE(8),0);
 assert.equal(run.stdout.length,24+run.stdout.readUInt32LE(20));return run.stdout.subarray(24);
}
function rms(bytes){let sum=0;for(let i=44;i<bytes.length;i+=2)sum+=bytes.readInt16LE(i)**2;return Math.sqrt(sum/((bytes.length-44)/2));}

native('source-built helper decodes actual SILK 20/40/100ms packets and AMR via its native self-check',()=>{
 const run=spawnSync(helper,['--self-test'],{encoding:'utf8',timeout:15000});
 assert.equal(run.status,0,run.stderr);
 const result=JSON.parse(run.stdout);assert.equal(result.silk,true);assert.equal(result.amr,true);assert.equal(result.checks,15);
});
native('Node received-voice decoder produces voiced PCM16 WAV from Tencent and standard SILK',async()=>{
 const silk=encode(pcm()),signal=new AbortController().signal;
 const tencent=await decodeReceivedVoice({mime:'audio/silk',bytes:silk},signal,helper);
 asr.validateWav(tencent);assert.equal(tencent.length,32044);assert.ok(rms(tencent)>1000);
 const standard=Buffer.concat([silk.subarray(1),Buffer.from([255,255])]);
 assert.deepEqual(await decodeReceivedVoice({mime:'audio/silk',bytes:standard},signal,helper),tencent);
});
native('AMR system decoder produces nonzero PCM from owned speech-mode frames',async()=>{
 // Locally constructed AMR-NB FT=7 speech parameters, not an external recording.
 // 244 payload bits occupy 31 bytes; the four trailing padding bits are zero.
 const frame=Buffer.alloc(32,0x55);frame[0]=0x3c;frame[31]=0x50;
 const bytes=Buffer.concat([Buffer.from('#!AMR\n'),...Array.from({length:50},()=>frame)]);
 const decoded=await decodeReceivedVoice({mime:'audio/amr',bytes},new AbortController().signal,helper);
 asr.validateWav(decoded);assert.equal(decoded.length,32044);assert.ok(rms(decoded)>1000);
});
native('truncated encoded voice is rejected by the real decoder',async()=>{
 const silk=encode(pcm());
 await assert.rejects(decodeReceivedVoice({mime:'audio/silk',bytes:silk.subarray(0,-1)},new AbortController().signal,helper),{message:'voiceFormat'});
});
test('WAV voice remains unchanged and a cancelled request does not invoke a decoder',async()=>{
 const bytes=wav(pcm());assert.strictEqual(await decodeReceivedVoice({mime:'audio/wav',bytes},new AbortController().signal),bytes);
 const abort=new AbortController();abort.abort();
 await assert.rejects(decodeReceivedVoice({mime:'audio/silk',bytes:Buffer.from('owned')},abort.signal),{name:'AbortError'});
});
test('encoded MIME descriptors coexist with historical implicit WAV descriptors',()=>{
 const descriptor={kind:'voice',size:12,sha256:createHash('sha256').update('owned').digest('hex')};
 assert.equal(attachmentFormat(descriptor).mime,'audio/wav');
 for(const mime of ['audio/silk','audio/amr'])assert.equal(attachmentFormat({...descriptor,mime}).mime,mime);
 assert.equal(attachmentFormat({...descriptor,mime:'audio/mpeg'}),null);
});
native('received voice API passes actual decoded PCM to transcription under its existing account permission',async()=>{
 const file=require.resolve('../app/received-voice.cjs'),loaded=new Module(file,module);
 loaded.filename=file;loaded.paths=module.paths;
 let transcribed=0;
 loaded.require=name=>name==='./voice-codec.cjs'?{decodeReceivedVoice:(media,signal)=>decodeReceivedVoice(media,signal,helper)}:
  name==='./asr.cjs'?{...asr,transcribeBytes:async(bytes,signal)=>{
   signal.throwIfAborted();asr.validateWav(bytes);assert.equal(bytes.length,32044);assert.ok(rms(bytes)>1000);++transcribed;return '合成转写结果';
  }}:Module.prototype.require.call(loaded,name);
 loaded._compile(fs.readFileSync(file,'utf8'),file);
 const {ReceivedVoice}=loaded.exports,account='fixture-account',scopeAbort=new AbortController();
 const silk=encode(pcm());
 const receive={session:{account,abort:scopeAbort,readMedia:async()=>({mime:'audio/silk',bytes:silk})},mediaPayload:()=>({message:{message_type:34}})};
 const db={prepare:()=>({get:()=>({account})})};
 const service=new ReceivedVoice(db,receive);
 const body={account_id:account,request_id:'3f77d7ee-6470-440f-a454-c8b8d09a0a56',model:'tiny',language:'auto',source:{kind:'received',position:1}};
 const req=Readable.from([Buffer.from(JSON.stringify(body))]);req.method='POST';req.headers={'content-type':'application/json'};
 const res=new EventEmitter();res.destroyed=false;let response;
 await service.handle('/api/v1/voices/transcribe',req,res,(status,value)=>{response={status,value};},'fixture-grant');
 assert.equal(transcribed,1);assert.deepEqual(response,{status:200,value:{text:'合成转写结果',model:'tiny'}});assert.equal(service.job,null);
});
