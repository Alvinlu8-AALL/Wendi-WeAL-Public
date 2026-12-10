'use strict';
const path=require('node:path'),fs=require('node:fs'),{spawn}=require('node:child_process');
const {readImage}=require('./image-file.cjs'),{identify}=require('../agent/media-library.cjs');
function gifPayload(bytes){
 if(!/^GIF8[79]a$/.test(bytes.toString('ascii',0,6)))return bytes;
 if(bytes.length<14)throw Error('invalid_gif');let at=13+((bytes[10]&128)?3*(1<<((bytes[10]&7)+1)):0),frames=0;
 function blocks(){for(let n=0;n<10000;n++){if(at>=bytes.length)throw Error('invalid_gif');const size=bytes[at++];if(!size)return;at+=size;if(at>bytes.length)throw Error('invalid_gif');}throw Error('invalid_gif');}
 for(let n=0;n<10000&&at<bytes.length;n++){const kind=bytes[at++];if(kind===59&&frames)return bytes.subarray(0,at);if(kind===33){at++;blocks();}else if(kind===44&&at+9<=bytes.length){const packed=bytes[at+8];at+=9+((packed&128)?3*(1<<((packed&7)+1)):0);at++;blocks();if(++frames>300)throw Error('invalid_gif');}else throw Error('invalid_gif');}throw Error('invalid_gif');
}
async function emoticonFrames(root,file,{spawnProcess=spawn,timeoutMs=25000}={}){
 const bytes=readImage(root,file);identify(gifPayload(bytes));const output=file+'.png';if(fs.existsSync(output))throw Object.assign(Error('emoticon_unavailable'),{code:'emoticon_unavailable'});
 return new Promise((resolve,reject)=>{
  const child=spawnProcess(process.platform==='darwin'?require('../platform-services.cjs').pythonPath():path.join(__dirname,'../media/EmoticonFrames.exe'),process.platform==='darwin'?['-I','-B',path.join(__dirname,'../media/emoticon_frames.py'),file,output]:[file,output],{windowsHide:true,stdio:['ignore','pipe','ignore']});
  let done=false,buffer='';
  function finish(error,value){
   if(done)return;
   done=true;clearTimeout(timer);
   if(error)reject(Object.assign(Error(error),{code:error}));else resolve(value);
  }
  const timer=setTimeout(()=>{finish('emoticon_timeout');child.kill();},timeoutMs);
  child.on('error',()=>finish('emoticon_unavailable'));
  child.stdout.on('data',chunk=>{
   if(done)return;
   buffer+=chunk.toString();
   if(buffer.length>500){finish('emoticon_unavailable');child.kill();}
  });
  child.on('close',code=>{
   if(done)return;
   try{
    const info=JSON.parse(buffer);
    if(code!==0||info.ok!==true||!Number.isInteger(info.frames)||info.frames<1||info.frames>6||!Number.isInteger(info.totalFrames)||info.totalFrames<info.frames||info.totalFrames>300)throw Error();
    finish(null,{bytes:readImage(root,output),frames:info.frames,totalFrames:info.totalFrames});
   }catch{finish('emoticon_unavailable');}
  });
 });
}
module.exports={emoticonFrames,gifPayload};
