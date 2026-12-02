'use strict';
const {setTimeout:delay}=require('node:timers/promises');
const fail=code=>Object.assign(Error(code),{code});
// One local decoder at a time; room schedulers and text reception remain independent.
class VoiceRecognition {
 constructor(){this.tail=Promise.resolve();this.pending=0;}
 async run(api,position,signal,check){
  if(this.pending>=5)throw fail('voice_busy');
  const before=this.tail;let unlock;this.tail=new Promise(r=>{unlock=r;});this.pending++;
  const guard=new AbortController(),deadline=AbortSignal.timeout(90000);
  const combined=AbortSignal.any([signal,guard.signal,deadline]);
  const timer=setInterval(()=>{try{check();}catch{guard.abort();}},250);timer.unref?.();
  try{
   await Promise.race([before,delay(90000,null,{signal:combined})]);
   combined.throwIfAborted();check();
   const status=await api.getAsrStatus(combined);
   if(status?.available!==true||!Array.isArray(status.models)||!status.models.includes('tiny'))throw fail('voice_model_unavailable');
   const result=await api.transcribeVoice(position,combined);
   combined.throwIfAborted();check();
   const text=typeof result?.text==='string'?result.text.trim():'';
   if(!text||text.length>2000||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(text))throw fail('voice_empty');
   return {text,model:'tiny'};
  }catch(e){
   if(signal.aborted||guard.signal.aborted)throw fail('voice_cancelled');
   if(deadline.aborted||e.name==='TimeoutError')throw fail('voice_timeout');
   if(['voice_busy','voice_model_unavailable','voice_empty'].includes(e.code))throw e;
   throw fail(e.status===401||e.status===403?'voice_permission':e.status===404?'voice_missing':'voice_unavailable');
  }finally{
   clearInterval(timer);guard.abort();this.pending--;
   // A cancelled waiter must not release the decoder occupied by its predecessor.
   before.finally(unlock);
  }
 }
}
module.exports={VoiceRecognition};
