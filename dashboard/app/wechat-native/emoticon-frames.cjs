'use strict';
const path=require('node:path'),fs=require('node:fs'),{spawn}=require('node:child_process');
const {readImage}=require('./image-file.cjs'),{identify}=require('../agent/media-library.cjs');
function gifPayload(bytes){
 if(!/^GIF8[79]a$/.test(bytes.toString('ascii',0,6)))return bytes;
 if(bytes.length<14)throw Error('invalid_gif');let at=13+((bytes[10]&128)?3*(1<<((bytes[10]&7)+1)):0),frames=0;
 function blocks(){for(let n=0;n<10000;n++){if(at>=bytes.length)throw Error('invalid_gif');const size=bytes[at++];if(!size)return;at+=size;if(at>bytes.length)throw Error('invalid_gif');}throw Error('invalid_gif');}
 for(let n=0;n<10000&&at<bytes.length;n++){const kind=bytes[at++];if(kind===59&&frames)return bytes.subarray(0,at);if(kind===33){at++;blocks();}else if(kind===44&&at+9<=bytes.length){const packed=bytes[at+8];at+=9+((packed&128)?3*(1<<((packed&7)+1)):0);at++;blocks();if(++frames>300)throw Error('invalid_gif');}else throw Error('invalid_gif');}throw Error('invalid_gif');
}
async function emoticonFrames(root,file,{spawnProcess=spawn}={}){
 const bytes=readImage(root,file);identify(gifPayload(bytes));const output=file+'.png';if(fs.existsSync(output))throw Object.assign(Error('emoticon_unavailable'),{code:'emoticon_unavailable'});
 return new Promise((resolve,reject)=>{let done=false;const child=spawnProcess(path.join(__dirname,'../media/EmoticonFrames.exe'),[file,output],{windowsHide:true,stdio:['ignore','pipe','ignore']});let buffer='';const finish=(error,value)=>{if(done)return;done=true;clearTimeout(timer);error?reject(Object.assign(Error('emoticon_unavailable'),{code:'emoticon_unavailable'})):resolve(value);};const timer=setTimeout(()=>{child.kill();finish(true);},8000);child.on('error',()=>finish(true));child.stdout.on('data',chunk=>{buffer+=chunk.toString();if(buffer.length>500){child.kill();finish(true);}});child.on('close',code=>{try{const info=JSON.parse(buffer);if(code!==0||info.ok!==true||!Number.isInteger(info.frames)||info.frames<1||info.frames>6||!Number.isInteger(info.totalFrames)||info.totalFrames<info.frames||info.totalFrames>300)throw Error();finish(false,{bytes:readImage(root,output),frames:info.frames,totalFrames:info.totalFrames});}catch{finish(true);}});
 });
}
module.exports={emoticonFrames,gifPayload};
