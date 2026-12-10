'use strict';
const fs=require('node:fs'),path=require('node:path'),{spawn}=require('node:child_process'),{randomUUID}=require('node:crypto');
const {readImage}=require('../wechat-native/image-file.cjs');
let running=false;
async function videoFrames(rootPath,filePath,{spawnProcess=spawn,timeoutMs=30000}={}){
 try{const root=fs.realpathSync(rootPath),file=fs.realpathSync(filePath),rel=path.relative(root,file),st=fs.statSync(file);if(!rel||rel==='..'||rel.startsWith('..'+path.sep)||path.isAbsolute(rel)||fs.lstatSync(filePath).isSymbolicLink()||fs.lstatSync(rootPath).isSymbolicLink()||!st.isFile()||st.size<16||st.size>20*1024*1024)throw 0;}catch{return {ok:false,error:'video_invalid'};}
 if(running)return {ok:false,error:'video_busy'};running=true;
 const output=path.join(rootPath,'video-frames-'+randomUUID()+'.png');
 try{return await new Promise(resolve=>{
  let child,done=false,buffer='',expired=false,timer;
  const finish=r=>{if(done)return;done=true;clearTimeout(timer);resolve(r);};
  const nativeHelper=path.resolve(__dirname,'../../bin/wendi-video-frames');
  const useNative=process.platform==='darwin' && fs.existsSync(nativeHelper);
  const program=useNative?nativeHelper:require('../platform-services.cjs').pythonPath();
  const args=useNative?[filePath,output]:['-I','-B','-X','utf8',path.join(__dirname,'frames.py'),filePath,output];
  try{child=spawnProcess(program,args,{windowsHide:true,stdio:['ignore','pipe','ignore']});
   timer=setTimeout(()=>{expired=true;child.kill();finish({ok:false,error:'video_timeout'});},timeoutMs);
   child.on('error',()=>finish({ok:false,error:'video_unavailable'}));
   child.stdout.on('data',b=>{buffer+=b.toString();if(buffer.length>2500){expired=true;child.kill();}});
   child.on('close',code=>{if(done){try{fs.unlinkSync(output);}catch{}return;}try{if(expired)return finish({ok:false,error:'video_timeout'});const v=JSON.parse(buffer);if(code!==0||v.ok!==true){const allowed=['video_runtime_missing','video_invalid','unsupported_video','video_dimensions','video_duration_unknown','video_too_long','video_timeout','video_decode_budget','video_no_frames','video_image_too_large'];return finish({ok:false,error:allowed.includes(v.error)?v.error:'video_unavailable'});}if(!Number.isInteger(v.frames)||v.frames<1||v.frames>6||!Number.isFinite(v.duration)||v.duration<=0||v.duration>60.01||!Array.isArray(v.timestamps)||v.timestamps.length!==v.frames||v.timestamps.some((n,i)=>!Number.isFinite(n)||n<0||n>v.duration+.1||i>0&&n<=v.timestamps[i-1])||typeof v.audioPresent!=='boolean'||v.audioRead!==false)throw 0;finish({ok:true,frames:v.frames,duration:v.duration,timestamps:v.timestamps,audioPresent:v.audioPresent,audioRead:false,bytes:readImage(rootPath,output)});}catch{finish({ok:false,error:'video_unavailable'});}});
  }catch{finish({ok:false,error:'video_unavailable'});}
 });}finally{running=false;try{fs.unlinkSync(output);}catch{}}
}
module.exports={videoFrames};
