'use strict';
const {spawn}=require('node:child_process');
const path=require('node:path');
class MemoryTransport{
 constructor({directory,python=path.join(__dirname,'../wechat-native/runtime/python.exe'),spawnProcess=spawn,requestTimeoutMs=45000,startTimeoutMs=90000,closeTimeoutMs=5000}){
  this.tasks=new Map();this.sequence=0;this.buffer='';this.closed=false;this.exited=false;this.requestTimeoutMs=requestTimeoutMs;this.closeTimeoutMs=closeTimeoutMs;
  this.ready=new Promise((resolve,reject)=>{this.resolveReady=resolve;this.rejectReady=reject;});this.ready.catch(()=>{});
  this.child=spawnProcess(python,['-I','-B','-X','utf8',path.join(__dirname,'worker.py'),directory],{windowsHide:true,stdio:['pipe','pipe','ignore']});
  this.timer=setTimeout(()=>this.fail('memory_start_timeout'),startTimeoutMs);
  this.child.on('error',()=>{this.exited=true;this.fail('memory_unavailable');});this.child.on('exit',()=>{this.exited=true;this.fail('memory_closed');});
  this.child.stdin.on('error',()=>this.fail('memory_closed'));
  this.child.stdout.setEncoding('utf8');
  this.child.stdout.on('data',chunk=>{
   this.buffer+=chunk;if(this.buffer.length>4000000){this.fail('memory_protocol');return;}
   let at;while((at=this.buffer.indexOf('\n'))>=0){const line=this.buffer.slice(0,at);this.buffer=this.buffer.slice(at+1);let v;try{v=JSON.parse(line);}catch{this.fail('memory_protocol');return;}
    if(v.event==='ready'&&v.version===1){clearTimeout(this.timer);this.resolveReady();continue;}
    const t=this.tasks.get(v.id);if(!t)continue;this.tasks.delete(v.id);clearTimeout(t.timer);v.ok?t.resolve(v.value):t.reject(Object.assign(Error('memory_operation_failed'),{code:v.error,sqliteCode:Number.isInteger(v.sqliteCode)?v.sqliteCode:null}));
   }
  });
 }
 fail(code){this.closed=true;clearTimeout(this.timer);this.rejectReady(Error(code));for(const t of this.tasks.values()){clearTimeout(t.timer);t.reject(Error(code));}this.tasks.clear();this.child?.stdin?.end();}
 async request(action,payload={},timeoutMs=this.requestTimeoutMs){
  if(this.closed)throw Error('memory_closed');if(this.tasks.size>=100)throw Error('memory_busy');await this.ready;if(this.closed)throw Error('memory_closed');
  const id=String(++this.sequence),line=JSON.stringify({id,action,payload})+'\n';if(Buffer.byteLength(line)>131072)throw Error('memory_request_large');
  return new Promise((resolve,reject)=>{const timer=setTimeout(()=>{this.tasks.delete(id);reject(Object.assign(Error('memory_timeout'),{code:'memory_timeout',operation:['open_space','append','receipt','recent','search','revision','reference','snapshot','close'].includes(action)?action:'other',pending:this.tasks.size}));},timeoutMs);this.tasks.set(id,{resolve,reject,timer});this.child.stdin.write(line,error=>{if(error)this.fail('memory_closed');});});
 }
 async close(){
  if(this.closing)return this.closing;
  this.closing=(async()=>{let error;try{if(!this.closed)await this.request('close',{},this.closeTimeoutMs);}catch(e){error=e;}finally{
   this.fail('memory_closed');if(!this.exited){let timer;const ended=new Promise(resolve=>{const done=()=>{clearTimeout(timer);resolve();};this.child.once('exit',done);timer=setTimeout(done,this.closeTimeoutMs);});await ended;if(!this.exited)this.child.kill();}
  }if(error)throw error;})();return this.closing;
 }
}
module.exports={MemoryTransport};
