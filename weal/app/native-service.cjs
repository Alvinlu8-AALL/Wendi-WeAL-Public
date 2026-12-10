'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {spawn}=require('node:child_process');
const {EventEmitter}=require('node:events');
const {StringDecoder}=require('node:string_decoder');
const {requestLimit,decodeReply}=require('./management-limits.cjs');
const fault=(code,message='')=>Object.assign(new Error(code),{code,...(/Windows\s*状态\s*(\d{1,10})/.test(message)?{windowsStatus:Number(message.match(/Windows\s*状态\s*(\d{1,10})/)[1])}:{})});
class NativeService extends EventEmitter{
 constructor(profile,{directory=path.resolve(__dirname,'../../native-core'),launch=spawn,platform=process.platform,arch=process.arch}={}){
  super();
  this.profile=profile;
  this.directory=directory;
  this.launch=launch;
  this.platform=platform;
  this.arch=arch;
  this.executable=platform==='darwin'?'WeALService':platform==='win32'?'WeALService.exe':null;
  this.child=null;this.starting=null;this.pending=new Map();this.sequence=0;this.closing=false;
 }
 available(){return this.executable!==null&&fs.existsSync(path.join(this.directory,'weal-build.json'));}
 async verify(){
  if(!this.executable)throw fault('CORE_UNSUPPORTED');
  const manifest=JSON.parse(await fs.promises.readFile(path.join(this.directory,'weal-build.json'),'utf8'));
  if(manifest?.product!=='WeAL Service'||manifest.executable!==this.executable||!Array.isArray(manifest.files))throw fault('CORE_INVALID');
  const mac=this.platform==='darwin';
  if(mac&&(!['arm64','x64'].includes(this.arch)||manifest.platform!==`darwin-${this.arch}`))throw fault('CORE_INVALID');
  const directory=mac?await fs.promises.realpath(this.directory):this.directory;
  const seen=new Set();
  for(const file of manifest.files){
   if(typeof file?.path!=='string'||path.isAbsolute(file.path)||file.path.split(/[\\/]/).some(p=>!p||p==='.'||p==='..')||!/^[a-f0-9]{64}$/i.test(file.sha256))throw fault('CORE_INVALID');
   const key=file.path.toLowerCase();if(seen.has(key)||['werc-desktop.exe','wealcore.exe'].includes(key))throw fault('CORE_INVALID');seen.add(key);
   const filePath=path.join(directory,file.path);
   if(mac&&(!(await fs.promises.lstat(filePath)).isFile()||await fs.promises.realpath(filePath)!==filePath))throw fault('CORE_INVALID');
   const hash=crypto.createHash('sha256');for await(const chunk of fs.createReadStream(filePath))hash.update(chunk);
   if(hash.digest('hex')!==file.sha256.toLowerCase())throw fault('CORE_INVALID');
  }
  if(!seen.has(this.executable.toLowerCase()))throw fault('CORE_INVALID');
  const executable=path.join(directory,this.executable);
  if(mac)await fs.promises.access(executable,fs.constants.X_OK);
  return executable;
 }
 start(){
  if(this.closing)return Promise.reject(fault('CORE_CLOSED'));
  if(!this.starting){
   this.transportReady=new Promise((resolve,reject)=>{this.resolveTransport=resolve;this.rejectTransport=reject;});
   this.transportReady.catch(()=>{});
   const rejectTransport=this.rejectTransport;
   const attempt=this.open().catch(e=>{
    rejectTransport(e);
    // The exit handler may have already allowed a newer recovery attempt.
    // A late rejection belongs only to the startup that created it.
    if(this.starting===attempt){this.child?.kill();this.starting=null;}
    throw e;
   });
   this.starting=attempt;
  }
  return this.starting;
 }
 async open(){
  const executable=await this.verify();await fs.promises.mkdir(this.profile,{recursive:true});
  if(this.closing)throw fault('CORE_CLOSED');
  await new Promise((resolve,reject)=>{
   const child=this.launch(executable,['--weal-service','--data-directory',this.profile],{cwd:this.directory,windowsHide:true,shell:false,stdio:['pipe','pipe','pipe']});
   this.child=child;const decoder=new StringDecoder('utf8');let buffer='';
   // Cold WebView startup on ARM64/x64 emulation can exceed 30s; request deadlines stay unchanged.
   const timer=setTimeout(()=>reject(fault('CORE_START_TIMEOUT')),120000);
   const fail=(code='CORE_EXITED')=>{clearTimeout(timer);if(this.child===child){this.rejectTransport?.(fault(code));this.child=null;this.starting=null;for(const p of this.pending.values()){clearTimeout(p.timer);p.reject(fault(code));}this.pending.clear();}reject(fault(code));};
   const terminate=code=>{fail(code);child.kill();};
   child.once('error',()=>fail());child.once('exit',()=>fail());child.stderr.on('data',()=>{});
   for(const stream of [child.stdin,child.stdout,child.stderr])stream.on('error',()=>terminate('CORE_CLOSED'));
   child.stdout.on('data',chunk=>{
    if(this.child!==child)return;
    buffer+=decoder.write(chunk);
    if(Buffer.byteLength(buffer)>64*1024*1024){terminate('CORE_PROTOCOL');return;}
    let end;while((end=buffer.indexOf('\n'))>=0){
     const line=buffer.slice(0,end);buffer=buffer.slice(end+1);let data;
     try{data=JSON.parse(line);}catch{terminate('CORE_PROTOCOL');return;}
     if(!data||typeof data!=='object'||Array.isArray(data)){terminate('CORE_PROTOCOL');return;}
     if(data.event==='ready'){if(data.protocol!==1){terminate('CORE_PROTOCOL');return;}clearTimeout(timer);this.resolveTransport?.();resolve();continue;}
     if(data.event==='notification'){this.emit('notification',data.value);continue;}
     if(data.event==='service-event'&&['key-scan-progress','werc-lock-changed'].includes(data.name)){this.emit('service-event',{name:data.name,value:data.value});continue;}
     const p=this.pending.get(data.id);if(!p)continue;
     if(typeof data.ok!=='boolean'){terminate('CORE_PROTOCOL');return;}
     this.pending.delete(data.id);clearTimeout(p.timer);
     if(data.ok){try{p.resolve(decodeReply(data.value));}catch(e){p.reject(e);}}else p.reject(fault(data.value?.code||'CORE_ERROR',typeof data.value?.message==='string'?data.value.message:''));
    }
   });
  });
  // Storage migration can outlast an ordinary command. Keep progress/cancel IPC
  // responsive while all actual management operations remain behind startup.
  let progress='',deadline=Date.now()+120000;
  while(Date.now()<deadline){const status=await this.send('startup_status',{});if(status.phase==='ready')return;if(status.phase==='failed')throw fault('CORE_START_FAILED');
   const next=JSON.stringify([status.phase,status.copied,status.total]);if(next!==progress){progress=next;deadline=Date.now()+(['migrating','canceling','verifying'].includes(status.phase)?600000:120000);}
   await new Promise(r=>setTimeout(r,500));}
  throw fault('CORE_START_TIMEOUT');
 }
 async call(command,args={},timeout=30000){const starting=this.start();if(['startup_status','cancel_startup_migration'].includes(command)){starting.catch(()=>{});await this.transportReady;}else await starting;return this.send(command,args,timeout);}
 send(command,args={},timeout=30000){
  if(!this.child||this.child.stdin.destroyed)return Promise.reject(fault('CORE_NOT_RUNNING'));
  if(this.pending.size>=8)return Promise.reject(fault('BUSY'));
  let limit;try{limit=requestLimit(command,args);}catch(e){return Promise.reject(e);}
  const id=String(++this.sequence),payload=JSON.stringify({id,command,args})+'\n';
  if(Buffer.byteLength(payload)>limit)return Promise.reject(fault('REQUEST_TOO_LARGE'));
  return new Promise((resolve,reject)=>{
   const timer=setTimeout(()=>{this.pending.delete(id);reject(fault('CORE_TIMEOUT'));},timeout);
   this.pending.set(id,{resolve,reject,timer});
   this.child.stdin.write(payload,error=>{if(error){clearTimeout(timer);this.pending.delete(id);reject(fault('CORE_CLOSED'));}});
  });
 }
 async stop(){
  this.closing=true;
  if(!this.child)await this.starting?.catch(()=>{});
  const child=this.child;if(!child)return;
  await new Promise(resolve=>{const timer=setTimeout(()=>{child.kill();resolve();},15000);child.once('exit',()=>{clearTimeout(timer);resolve();});child.stdin.end();});
 }
}
module.exports={NativeService,fault};
