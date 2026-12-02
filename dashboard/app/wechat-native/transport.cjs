'use strict';
const path=require('node:path'),{spawn}=require('node:child_process'),{EventEmitter}=require('node:events');
class NativeTransport extends EventEmitter{
 constructor({dataDir,spawnProcess=spawn,root=__dirname}){
  super();this.pending=new Map();this.sequence=0;this.buffer='';this.expectedExit=false;
  this.child=spawnProcess(path.join(root,'runtime','python.exe'),['-I','-B','-X','utf8',path.join(root,'worker.py'),path.join(dataDir,'微信原生连接')],{windowsHide:true,stdio:['pipe','pipe','ignore']});
  this.ready=new Promise((resolve,reject)=>{this.resolveReady=resolve;this.rejectReady=reject;});
  this.ready.catch(()=>{});
  this.startTimer=setTimeout(()=>this.fail('native_start_timeout'),20000);
  this.child.stdout.on('data',chunk=>{
   this.buffer+=chunk.toString('utf8');if(this.buffer.length>200000){this.fail('native_protocol_invalid');return;}
   let at;while((at=this.buffer.indexOf('\n'))>=0){const line=this.buffer.slice(0,at);this.buffer=this.buffer.slice(at+1);let value;try{value=JSON.parse(line);}catch{this.fail('native_protocol_invalid');return;}
    if(value.event==='ready'&&value.version===1){clearTimeout(this.startTimer);this.resolveReady();}
    else if(value.event==='chat-seen')this.emit('chat-seen',value);
    else if(value.event==='incoming')this.emit('incoming',value);
    else if(value.event==='image-diagnostic')this.emit('image-diagnostic',value);
    else if(value.event==='emoticon-diagnostic')this.emit('emoticon-diagnostic',value);
    else if(value.event==='document-diagnostic')this.emit('document-diagnostic',value);
    else if(value.event==='failure'){this.emit('failure',value.error||'native_failure');}
    else if(typeof value.id==='string'&&this.pending.has(value.id)){const task=this.pending.get(value.id);this.pending.delete(value.id);clearTimeout(task.timer);value.ok?task.resolve(value):task.reject(Object.assign(Error(value.error||'native_operation_failed'),{code:value.error||'native_operation_failed'}));}
   }
  });
  this.child.on('error',()=>this.fail('native_start_failed'));
  this.child.stdin.on('error',()=>this.fail('native_exited'));
  this.child.on('exit',()=>{this.fail('native_exited');if(!this.expectedExit)this.emit('failure','native_exited');});
 }
 fail(code){clearTimeout(this.startTimer);this.rejectReady(Object.assign(Error(code),{code}));for(const task of this.pending.values()){clearTimeout(task.timer);task.reject(Object.assign(Error(code),{code}));}this.pending.clear();}
 async request(action,payload={},timeoutMs=180000){
  await this.ready;const id=String(++this.sequence);
  return await new Promise((resolve,reject)=>{const timer=setTimeout(()=>{this.pending.delete(id);reject(Object.assign(Error('native_timeout'),{code:'native_timeout',operation:['fetch-image','fetch-document','fetch-emoticon','send','send-part','send-image','send-picture-caption','health','connect','stop','discard','release-image','release-emoticon','release-document','sender-name','chat-names'].includes(action)?action:'other'}));},timeoutMs);this.pending.set(id,{resolve,reject,timer});this.child.stdin.write(JSON.stringify({id,action,...payload})+'\n',error=>{if(error){clearTimeout(timer);this.pending.delete(id);reject(Object.assign(Error('native_exited'),{code:'native_exited'}));}});});
 }
 async stop(){
  if(this.stopping)return this.stopping;this.expectedExit=true;
  this.stopping=(async()=>{try{await this.request('stop',{},90000);}finally{this.child.stdin.end();}})();return this.stopping;
 }
}
module.exports={NativeTransport};
