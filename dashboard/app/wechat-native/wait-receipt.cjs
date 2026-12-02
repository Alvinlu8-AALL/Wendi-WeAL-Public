'use strict';
const {setTimeout:pause}=require('node:timers/promises');
const pending=s=>['queued','submitting'].includes(s?.state);
const transient=e=>[408,429,500,502,503,504].includes(e?.status)||['ECONNRESET','ECONNREFUSED','ETIMEDOUT','EPIPE','UND_ERR_SOCKET','UND_ERR_CONNECT_TIMEOUT','UND_ERR_HEADERS_TIMEOUT','UND_ERR_BODY_TIMEOUT'].includes(e?.cause?.code||e?.code);
// Read-only reconciliation of one bound task. Never calls a send endpoint.
async function waitReceipt({initial,fetchStatus,validate=()=>{},signal,timeoutMs=20000,now=Date.now,delay=pause}){
 let status=initial;const deadline=now()+timeoutMs;
 while(pending(status)&&now()<deadline){
  signal?.throwIfAborted();
  await delay(Math.min(600,deadline-now()),undefined,{signal});
  const remaining=deadline-now();if(remaining<=0)break;
  const controller=new AbortController();let timer,onAbort;
  try{
   const bounded=AbortSignal.any([controller.signal,...signal?[signal]:[]]);
   const value=await Promise.race([
    Promise.resolve().then(()=>fetchStatus(bounded)),
    new Promise((_,reject)=>{
     timer=setTimeout(()=>{controller.abort();reject(new DOMException('Receipt deadline','TimeoutError'));},remaining);
     onAbort=()=>{controller.abort();reject(signal.reason||new DOMException('Cancelled','AbortError'));};
     signal?.addEventListener('abort',onAbort,{once:true});if(signal?.aborted)onAbort();
    })
   ]);
   signal?.throwIfAborted();validate(value);status=value;
  }catch(e){if(signal?.aborted||!transient(e))throw e;}
  finally{clearTimeout(timer);signal?.removeEventListener('abort',onAbort);controller.abort();}
 }
 signal?.throwIfAborted();return status;
}
module.exports={waitReceipt};
