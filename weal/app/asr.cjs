'use strict';
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const {execFile}=require('node:child_process');
const {promisify}=require('node:util');
const {createHash}=require('node:crypto');
const {setImmediate:yieldToIO}=require('node:timers/promises');
const run=promisify(execFile);
const runtime=path.resolve(__dirname,'../asr');
const exe=path.join(runtime,process.platform==='darwin'?'whisper-cli':'whisper-cli.exe');
const bundledModelDirectory=path.join(runtime,'models');
// Fixed registry shipped with the Windows 1.2.16 source, not a moving download.
const modelRegistry={revision:'5359861c739e955e79d9a303bcbc70fb988958b1',models:[
 {id:'tiny',file:'ggml-tiny.bin',size:77691713,sha256:'be07e048e1e599ad46341c8d2a135645097a538221678b7acdd1b1919c6e1b21'},
 {id:'base',file:'ggml-base.bin',size:147951465,sha256:'60ed5bc3dd14eea856493d334349b405782ddcaf0028d4b5df4088345fba2efe'},
 {id:'small',file:'ggml-small.bin',size:487601967,sha256:'1be3a9b2063867b937e64e2ec7483364a79917e157fa98c5d94b5c1fffea987b'},
 {id:'medium',file:'ggml-medium.bin',size:1533763059,sha256:'6c14d5adee5f86394037b4e4e8b59f1673b6cee10e3cf0b11bbdbee79c156208'},
 {id:'large-v3',file:'ggml-large-v3.bin',size:3095033483,sha256:'64d182b440b98d5203c4f9bd541544d84c605196c4f7b845dfa11fb23594d1e2'},
 {id:'large-v3-turbo',file:'ggml-large-v3-turbo.bin',size:1624555275,sha256:'1fc70f774d38eb169993ac391eea357ef47c88757ef72ee5943879b7e8e2bc69'}
]};
let configuration=Object.freeze({directory:bundledModelDirectory,threads:4,provider:'cpu'});
const inUse=new Map();
function execution(){return {...configuration};}
function configure(value,commit=()=>{}){
 if(!value||value.provider!=='cpu'||!Number.isInteger(value.threads)||value.threads<1||value.threads>32||
   typeof value.directory!=='string'||!path.isAbsolute(value.directory))throw Error('asrConfiguration');
 const result=commit();configuration=Object.freeze({...value,directory:path.resolve(value.directory)});return result;
}
function modelPath(id,settings=configuration){
 const spec=modelRegistry.models.find(model=>model.id===id);if(!spec)throw Error('asrConfiguration');
 for(const root of [...new Set([settings.directory,bundledModelDirectory])]){
  const file=path.join(root,spec.file),stat=fs.statSync(file,{throwIfNoEntry:false});
  if(stat?.isFile()&&stat.size===spec.size)return file;
 }
 throw Error('asrMissing');
}
function engineAvailable(){return !!fs.statSync(exe,{throwIfNoEntry:false})?.isFile();}
function usePath(file){try{return fs.realpathSync(file);}catch{return path.resolve(file);}}
function isModelInUse(file){return (inUse.get(usePath(file))||0)>0;}
function acquire(file){const key=usePath(file);inUse.set(key,(inUse.get(key)||0)+1);return()=>{const left=inUse.get(key)-1;if(left)inUse.set(key,left);else inUse.delete(key);};}
const maxWavBytes=20*1024*1024;
const modelSampleRate=16000;
function status(){
 const models=engineAvailable()?modelRegistry.models.filter(spec=>{try{modelPath(spec.id);return true;}catch{return false;}}).map(spec=>spec.id):[];
 return {available:models.length>0,models,engine:'whisper.cpp'};
}
function pcmWav(bytes){
 if(!Buffer.isBuffer(bytes)||bytes.length<44||bytes.length>maxWavBytes)throw Error('wavFormat');
 const tag=offset=>bytes.toString('latin1',offset,offset+4);
 if(tag(0)!=='RIFF'||tag(8)!=='WAVE'||bytes.readUInt32LE(4)+8!==bytes.length)throw Error('wavFormat');
 let channels,sampleRate,frameBytes,dataOffset,dataBytes;
 let chunks=0;
 for(let offset=12;offset<bytes.length;){
  if(++chunks>4096||bytes.length-offset<8)throw Error('wavFormat');
  const size=bytes.readUInt32LE(offset+4),start=offset+8,end=start+size+size%2;
  if(end>bytes.length)throw Error('wavFormat');
  const type=tag(offset);
  if(type==='fmt '){
   if(channels!==undefined||size<16||bytes.readUInt16LE(start)!==1||bytes.readUInt16LE(start+14)!==16)throw Error('wavFormat');
   channels=bytes.readUInt16LE(start+2);
   sampleRate=bytes.readUInt32LE(start+4);
   frameBytes=channels*2;
   if(![1,2].includes(channels)||sampleRate<8000||sampleRate>96000||
      bytes.readUInt32LE(start+8)!==sampleRate*frameBytes||bytes.readUInt16LE(start+12)!==frameBytes)throw Error('wavFormat');
  }else if(type==='data'){
   if(dataOffset!==undefined||!size)throw Error('wavFormat');
   dataOffset=start;
   dataBytes=size;
  }
  offset=end;
 }
 if(!frameBytes||!dataBytes||dataBytes%frameBytes)throw Error('wavFormat');
 return {channels,sampleRate,frameBytes,dataOffset,frames:dataBytes/frameBytes};
}
function validateWav(bytes){
 if(pcmWav(bytes).sampleRate!==modelSampleRate)throw Error('wavFormat');
}

async function normalizeReceivedWav(bytes,signal){
 signal.throwIfAborted();
 const {channels,sampleRate,frameBytes,dataOffset,frames}=pcmWav(bytes);
 if(sampleRate===modelSampleRate)return bytes;
 const ticks=frames*modelSampleRate;
 const outputFrames=Math.ceil(ticks/sampleRate);
 const dataSize=outputFrames*2;
 if(dataSize+44>maxWavBytes)throw Error('wavFormat');
 const wav=Buffer.allocUnsafe(dataSize+44);
 wav.write('RIFF',0);
 wav.writeUInt32LE(dataSize+36,4);
 wav.write('WAVEfmt ',8);
 wav.writeUInt32LE(16,16);
 wav.writeUInt16LE(1,20);
 wav.writeUInt16LE(1,22);
 wav.writeUInt32LE(modelSampleRate,24);
 wav.writeUInt32LE(modelSampleRate*2,28);
 wav.writeUInt16LE(2,32);
 wav.writeUInt16LE(16,34);
 wav.write('data',36);
 wav.writeUInt32LE(dataSize,40);

 // Average the overlapping source samples for each destination interval.
 // Integer time units keep the final interval within the supplied frames.
 let time=0;
 for(let frame=0;frame<outputFrames;frame++){
  if(frame>0&&frame%32768===0)await yieldToIO(undefined,{signal});
  const end=Math.min(ticks,time+sampleRate);
  const width=end-time;
  let weighted=0;
  while(time<end){
   const source=Math.floor(time/modelSampleRate);
   const next=Math.min(end,(source+1)*modelSampleRate);
   const offset=dataOffset+source*frameBytes;
   const left=bytes.readInt16LE(offset);
   const sample=channels===1?left:(left+bytes.readInt16LE(offset+2))/2;
   weighted+=sample*(next-time);
   time=next;
  }
  wav.writeInt16LE(Math.round(weighted/width),44+frame*2);
 }
 signal.throwIfAborted();
 return wav;
}
async function transcribe(file,signal){
 if(!status().available)throw Error('asrMissing');
 const stat=await fs.promises.stat(file);
 if(!stat.isFile()||stat.size>maxWavBytes)throw Error('wavFormat');
 const bytes=await fs.promises.readFile(file);
 if(bytes.length!==stat.size)throw Error('wavFormat');
 return transcribeBytes(bytes,signal);
}
async function transcribeBytes(bytes,signal){
 if(!engineAvailable())throw Error('asrMissing');
 validateWav(bytes);
 const settings=execution(),model=modelPath('tiny',settings),release=acquire(model);
 let folder,input,output;
 try{
   await cacheIdentity(signal,{model:'tiny',execution:settings});
   folder=await fs.promises.mkdtemp(path.join(os.tmpdir(),'weal-asr-'));
   input=path.join(folder,'input.wav');output=path.join(folder,'transcript');
   await fs.promises.writeFile(input,bytes);
   await run(exe,['-m',model,'-f',input,'-l','auto','-ng','-t',String(settings.threads),'-nt','-otxt','-of',output],{cwd:runtime,windowsHide:true,timeout:300000,maxBuffer:4*1024*1024,signal});
   return (await fs.promises.readFile(output+'.txt','utf8')).trim();
 }finally{
   release();
   if(folder){for(const f of [input,output+'.txt'])await fs.promises.rm(f,{force:true});await fs.promises.rmdir(folder);}
 }
}
const identities=new Map();
async function cacheIdentity(signal,{model:requested='tiny',execution:settings=execution()}={}){
 signal.throwIfAborted();
 if(!engineAvailable())throw Error('asrMissing');
 const model=modelPath(requested,settings),spec=modelRegistry.models.find(item=>item.id===requested);
 const identity=()=>[exe,model].map(file=>{
  const stat=fs.statSync(file,{bigint:true});return [file,String(stat.size),String(stat.mtimeNs),String(stat.ctimeNs)];
 });
 const before=JSON.stringify([identity(),settings.threads,settings.provider]);
 if(identities.has(before))return identities.get(before);
 const hash=createHash('sha256');
 for(const file of [exe,model]){
  const individual=createHash('sha256');
  const input=fs.createReadStream(file,{signal});
  for await(const chunk of input){hash.update(chunk);individual.update(chunk);}
  if(file===model&&individual.digest('hex')!==spec.sha256)throw Error('asrModelHashMismatch');
 }
 if(JSON.stringify([identity(),settings.threads,settings.provider])!==before)throw Error('asrModelChanged');
 hash.update(JSON.stringify([settings.threads,settings.provider]));
 const result=hash.digest('hex');identities.set(before,result);if(identities.size>32)identities.delete(identities.keys().next().value);return result;
}

// Desktop transcription needs real subtitle timings and a selectable language.
// Keep the existing Wendi text-only interface unchanged.
async function transcribeDetailedBytes(bytes,signal,{model:requested='tiny',language='auto',execution:settings=execution()}={}){
 signal.throwIfAborted();
 if(!modelRegistry.models.some(spec=>spec.id===requested)||typeof language!=='string'||!/^[a-z-]{1,8}$/.test(language))throw Error('asrConfiguration');
 if(!engineAvailable())throw Error('asrMissing');
 validateWav(bytes);
 const info=pcmWav(bytes),duration=Math.floor(info.frames*1000/info.sampleRate);
 const model=modelPath(requested,settings),release=acquire(model);let folder,input,output;
 try{
  await cacheIdentity(signal,{model:requested,execution:settings});
  folder=await fs.promises.mkdtemp(path.join(os.tmpdir(),'weal-asr-'));
  input=path.join(folder,'input.wav');output=path.join(folder,'transcript');
  await fs.promises.writeFile(input,bytes);
  await run(exe,['-m',model,'-f',input,'-l',language,'-ng','-t',String(settings.threads),'-np','-oj','-of',output],
   {cwd:runtime,windowsHide:true,timeout:300000,maxBuffer:4*1024*1024,signal});
  signal.throwIfAborted();
  if((await fs.promises.stat(output+'.json')).size>4*1024*1024)throw Error('asrInvalidResult');
  const value=JSON.parse(await fs.promises.readFile(output+'.json','utf8'));
  if(!Array.isArray(value.transcription)||value.transcription.length>100000)throw Error('asrInvalidResult');
  const segments=value.transcription.map(row=>{
   const from_ms=row.offsets?.from,until_ms=row.offsets?.to,text=typeof row.text==='string'?row.text.trim():null;
   if(!Number.isSafeInteger(from_ms)||!Number.isSafeInteger(until_ms)||from_ms<0||until_ms<from_ms||
      until_ms>duration+30000||text===null||Buffer.byteLength(text)>16384)throw Error('asrInvalidResult');
   return {from_ms,until_ms,text};
  });
  return {model:requested,language:typeof value.result?.language==='string'?value.result.language:language,
   text:segments.map(s=>s.text).join('\n'),segments};
 }finally{
  release();
  if(folder){for(const file of [input,output+'.json'])await fs.promises.rm(file,{force:true});await fs.promises.rmdir(folder);}
 }
}
module.exports={status,validateWav,normalizeReceivedWav,transcribe,transcribeBytes,transcribeDetailedBytes,cacheIdentity,
 modelRegistry,bundledModelDirectory,engineAvailable,execution,configure,isModelInUse};
