'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {spawn}=require('node:child_process');
const executable=path.resolve(__dirname,'../bin/weal-voice-codec');
const magic=0x43525657,rate=16000,maxSamples=rate*60,maxEncoded=512*1024;
const encodedTypes=new Map([['audio/silk',2],['audio/amr',3]]);
function available(){try{fs.accessSync(executable,fs.constants.X_OK);return process.platform==='darwin';}catch{return false;}}
function pcmWav(pcm){
 const wav=Buffer.alloc(pcm.length+44);
 wav.write('RIFF');wav.writeUInt32LE(pcm.length+36,4);wav.write('WAVEfmt ',8);
 wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);
 wav.writeUInt32LE(rate,24);wav.writeUInt32LE(rate*2,28);wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);
 wav.write('data',36);wav.writeUInt32LE(pcm.length,40);pcm.copy(wav,44);return wav;
}
async function decodeReceivedVoice(media,signal,helper=executable){
 signal.throwIfAborted();
 if(media?.mime==='audio/wav'&&Buffer.isBuffer(media.bytes))return media.bytes;
 const operation=encodedTypes.get(media?.mime),bytes=media?.bytes;
 if(!operation||!Buffer.isBuffer(bytes)||!bytes.length||bytes.length>maxEncoded)throw Error('voiceFormat');
 const header=Buffer.alloc(20);
 [magic,1,operation,rate,bytes.length].forEach((value,index)=>header.writeUInt32LE(value,index*4));
 return new Promise((resolve,reject)=>{
  let child,finished=false,total=0;const chunks=[];
  const finish=(error,value)=>{
   if(finished)return;finished=true;clearTimeout(timer);signal.removeEventListener('abort',abort);
   if(error){child?.kill('SIGKILL');reject(error);}else resolve(value);
  };
  const abort=()=>finish(signal.reason||Error('voiceCancelled'));
  const timer=setTimeout(()=>finish(Error('voiceCodecTimeout')),10000);
  try{child=spawn(helper,[],{stdio:['pipe','pipe','ignore'],windowsHide:true});}
  catch(error){finish(error);return;}
  signal.addEventListener('abort',abort,{once:true});
  child.on('error',error=>finish(error));child.stdin.on('error',error=>finish(error));
  child.stdout.on('error',error=>finish(error));
  child.stdout.on('data',chunk=>{
   total+=chunk.length;
   if(total>24+maxSamples*2){finish(Error('voiceFormat'));return;}
   chunks.push(chunk);
  });
  child.on('close',code=>{
   if(finished)return;
   const result=Buffer.concat(chunks,total);
   if(code!==0||result.length<24||result.readUInt32LE(0)!==magic||result.readUInt32LE(4)!==1||
      result.readUInt32LE(8)!==0||result.readUInt32LE(12)!==rate){finish(Error('voiceFormat'));return;}
   const samples=result.readUInt32LE(16),length=result.readUInt32LE(20);
   if(!samples||samples>maxSamples||samples*2!==length||length+24!==result.length){finish(Error('voiceFormat'));return;}
   finish(null,pcmWav(result.subarray(24)));
  });
  if(signal.aborted){abort();return;}
  child.stdin.end(Buffer.concat([header,bytes]));
 });
}
module.exports={available,decodeReceivedVoice};
