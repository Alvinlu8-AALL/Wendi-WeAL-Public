'use strict';
// Compile only WeAL's owned media delivery and feed it self-produced audio.
// Usage: node release-tools/test_mac_voice_delivery.cjs CODEC_BINARY OUTPUT_DIR
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {spawnSync}=require('node:child_process');
const {createHash}=require('node:crypto');
const {decodeReceivedVoice}=require('../weal/app/voice-codec.cjs');
const {validateWav,normalizeReceivedWav}=require('../weal/app/asr.cjs');
const root=path.resolve(__dirname,'..');
const [codecArgument,outputArgument]=process.argv.slice(2);
if(!codecArgument||!outputArgument)throw Error('Usage: test_mac_voice_delivery.cjs CODEC_BINARY OUTPUT_DIR');
const codec=path.resolve(codecArgument),output=path.resolve(outputArgument);
fs.mkdirSync(output,{recursive:false});
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
function run(program,args,options={}){
 const result=spawnSync(program,args,{cwd:root,maxBuffer:4*1024*1024,timeout:120000,...options});
 assert.equal(result.status,0,`${program}: ${result.stderr||result.error||''}`);return result;
}
function silk(seconds){
 const pcm=Buffer.alloc(seconds*16000*2);
 for(let i=0;i<seconds*16000;i++)pcm.writeInt16LE(Math.round(12000*Math.sin(i*440*2*Math.PI/16000)),i*2);
 const header=Buffer.alloc(20);[0x43525657,1,1,16000,pcm.length].forEach((v,i)=>header.writeUInt32LE(v,i*4));
 const result=run(codec,[],{input:Buffer.concat([header,pcm])}).stdout;
 assert.equal(result.readUInt32LE(8),0);assert.equal(result.length,24+result.readUInt32LE(20));return result.subarray(24);
}
function amr(seconds){
 const frame=Buffer.alloc(32,0x55);frame[0]=0x3c;frame[31]=0x50;
 return Buffer.concat([Buffer.from('#!AMR\n'),...Array.from({length:seconds*50},()=>frame)]);
}
async function main(){
 const fixture=path.join(output,'voice-delivery-fixture');
 const sources=['release-tools/mac-inline-voice-fixture.mm','weal/native/macos/capture/media_transfer.mm','weal/native/macos/session/media.mm'];
 const args=['clang++','-std=c++17','-O2','-fobjc-arc','-fblocks','-Wall','-Wextra','-Werror','-mmacosx-version-min=13.0',
  ...sources,'-framework','Foundation','-framework','ImageIO','-framework','CoreGraphics','-o',fixture];
 const compile=run('xcrun',args);fs.writeFileSync(path.join(output,'compile.log'),Buffer.concat([compile.stdout,compile.stderr]));
 const bytes=silk(50),records=[];
 const variants=[['tencent-silk','audio/silk',bytes],['standard-silk','audio/silk',Buffer.concat([bytes.subarray(1),Buffer.from([255,255])])],['amr-nb','audio/amr',amr(50)]];
 for(const [name,mime,audio] of variants)for(const group of [false,true]){
  const label=name+(group?'-group':'-private');
  const result=JSON.parse(run(fixture,[],{input:JSON.stringify({mime,data:audio.toString('base64'),duration_ms:50000,group}),encoding:'utf8'}).stdout);
  const joined=Buffer.concat(result.chunks.map(chunk=>Buffer.from(chunk.data,'base64')));
  assert.deepEqual(joined,audio);assert.equal(result.descriptor.sha256,digest(audio));
  assert.equal(result.descriptor.mime,mime);assert.equal(result.download_calls,0);
  const wav=await decodeReceivedVoice({mime:result.descriptor.mime,bytes:joined},new AbortController().signal,codec);
  validateWav(wav);assert.equal(wav.length,1600044);
  assert.deepEqual(await normalizeReceivedWav(wav,new AbortController().signal),wav);
  let energy=0;for(let i=44;i<wav.length;i+=2)energy+=wav.readInt16LE(i)**2;
  const rms=Math.sqrt(energy/800000);assert.ok(rms>1000);
  if(name==='amr-nb')assert.ok(result.chunks.length>=2);
  fs.writeFileSync(path.join(output,label+'.wav'),wav);
  records.push({name:label,mime,encoded_bytes:audio.length,encoded_sha256:digest(audio),chunks:result.chunks.length,
   native_checks:result.checks,wav_bytes:wav.length,wav_sha256:digest(wav),pcm_rms:rms,duration_ms:50000});
 }
 const files=[...sources,'weal/native/macos/capture/native_voice.h','weal/native/macos/capture/native_download.h',
  'weal/native/macos/voice-format.h','weal/native/macos/session/media.h','weal/native/macos/session/capture-scope.h',
  'weal/app/voice-codec.cjs','weal/app/asr.cjs','release-tools/test_mac_voice_delivery.cjs'];
 const record={success:true,tests:records.length,commit:run('git',['rev-parse','HEAD'],{encoding:'utf8'}).stdout.trim(),
  compile:['xcrun',...args],codec_sha256:digest(fs.readFileSync(codec)),fixture_sha256:digest(fs.readFileSync(fixture)),
  source_sha256:Object.fromEntries(files.map(file=>[file,digest(fs.readFileSync(path.join(root,file)))])),cases:records,
  scope:'Owned SILK sine tone and AMR speech-parameter frames; real inline-media chunk delivery, actual codec and WAV validation. No client/private memory objects, network, IPC, account access, or actual speech recognition.'};
 fs.writeFileSync(path.join(output,'result.json'),JSON.stringify(record,null,2)+'\n');
 console.log(JSON.stringify(record,null,2));
}
main().catch(error=>{console.error(error);process.exitCode=1;});
