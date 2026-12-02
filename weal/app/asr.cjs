'use strict';
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const {execFile}=require('node:child_process');
const {promisify}=require('node:util');
const run=promisify(execFile);
const runtime=path.resolve(__dirname,'../asr');
const exe=path.join(runtime,'whisper-cli.exe');
const model=path.join(runtime,'models','ggml-tiny.bin');
function status(){
 const installed=fs.statSync(exe,{throwIfNoEntry:false})?.isFile() &&
   fs.statSync(model,{throwIfNoEntry:false})?.size===77691713;
 return {available:!!installed,models:installed?['tiny']:[],engine:'whisper.cpp'};
}
function validateWav(b){
 const tag=i=>b.toString('ascii',i,i+4);
 if(b.length<44||tag(0)!=='RIFF'||tag(8)!=='WAVE'||b.readUInt32LE(4)+8!==b.length)throw Error('wavFormat');
 let fmt=false,data=false;
 for(let off=12;off+8<=b.length;){
   const n=b.readUInt32LE(off+4),p=off+8;
   if(p+n>b.length)throw Error('wavFormat');
   if(tag(off)==='fmt '){
     const channels=n>=16?b.readUInt16LE(p+2):0;
     if(n<16||b.readUInt16LE(p)!==1||![1,2].includes(channels)||b.readUInt32LE(p+4)!==16000||b.readUInt16LE(p+14)!==16)throw Error('wavFormat');
     fmt=true;
   }else if(tag(off)==='data'&&n>0)data=true;
   off=p+n+(n%2);
 }
 if(!fmt||!data)throw Error('wavFormat');
}
async function transcribe(file,signal){
 if(!status().available)throw Error('asrMissing');
 const stat=await fs.promises.stat(file);
 if(!stat.isFile()||stat.size>20*1024*1024)throw Error('wavFormat');
 const bytes=await fs.promises.readFile(file);
 if(bytes.length!==stat.size)throw Error('wavFormat');
 return transcribeBytes(bytes,signal);
}
async function transcribeBytes(bytes,signal){
 if(!status().available)throw Error('asrMissing');
 validateWav(bytes);
 const folder=await fs.promises.mkdtemp(path.join(os.tmpdir(),'weal-asr-'));
 const input=path.join(folder,'input.wav'),output=path.join(folder,'transcript');
 try{
   await fs.promises.writeFile(input,bytes);
   await run(exe,['-m',model,'-f',input,'-l','auto','-ng','-t','4','-nt','-otxt','-of',output],{cwd:runtime,windowsHide:true,timeout:300000,maxBuffer:4*1024*1024,signal});
   return (await fs.promises.readFile(output+'.txt','utf8')).trim();
 }finally{
   for(const f of [input,output+'.txt'])await fs.promises.rm(f,{force:true});
   await fs.promises.rmdir(folder);
 }
}
module.exports={status,validateWav,transcribe,transcribeBytes};
