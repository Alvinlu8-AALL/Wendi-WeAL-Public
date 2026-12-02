'use strict';
// Main-process liveness does not depend on a visible or responsive renderer.
function startConnectionMonitor(native,{canRun=()=>true,setTimer=setInterval,clearTimer=clearInterval,intervalMs=5000}={}){
 let stopped=false,pending=null;
 const tick=()=>{
  if(stopped||pending||!canRun())return;
  pending=Promise.resolve().then(()=>{if(!stopped)return native.maintainConnection();})
   .catch(e=>{if(!stopped)native.resumeError=/^[A-Z][A-Z_0-9]{1,70}$/.test(e?.code||'')?e.code:'CONNECTION_CHECK_FAILED';})
   .finally(()=>{pending=null;});
 };
 const timer=setTimer(tick,intervalMs);timer?.unref?.();
 return async()=>{stopped=true;clearTimer(timer);await pending;};
}
module.exports={startConnectionMonitor};
