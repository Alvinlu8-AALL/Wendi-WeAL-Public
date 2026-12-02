'use strict';
// Only checks the existing local receiver. Never reconnects, sends, or calls AI.
function createReceiverMonitor({request,isIdle,onResult,now=Date.now,intervalMs=30000,timeoutMs=5000,schedule=setInterval,unschedule=clearInterval}){
 let stopped=false,pending=false,checks=0,failures=0;
 async function check(){
  if(stopped||pending||!isIdle())return null;
  pending=true;let timer,ok=false;
  try{const r=await Promise.race([Promise.resolve().then(()=>request()),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('health_timeout')),timeoutMs);})]);ok=r?.connected===true;}catch{}
  finally{clearTimeout(timer);pending=false;}
  if(stopped)return null;
  checks++;failures=ok?0:failures+1;
  const result={status:ok?'responsive':'unconfirmed',checks,failures,checkedAt:now()};
  try{onResult(result);}catch{}
  return result;
 }
 const handle=schedule(()=>{void check().catch(()=>{});},intervalMs);handle?.unref?.();
 return {check,close(){stopped=true;unschedule(handle);}};
}
module.exports={createReceiverMonitor};
