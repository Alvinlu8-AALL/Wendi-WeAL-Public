'use strict';
const NO_RETRY=new Set(['QUOTA_EXHAUSTED','RATE_LIMIT','INVALID_CREDENTIAL','AUTHORIZATION_REQUIRED','LANE_LOCKED','REGION_BLOCKED','PERMISSION_DENIED','CLIENT_ERROR','ABORTED']);
function retryDelay(provider,model,error,allowRelay=false,allowOfficial=false){
 const official=allowOfficial&&provider==='deepseek'&&['deepseek-flash','deepseek-v4-pro'].includes(model);
 if(official||allowRelay&&['deepseek','openai','custom'].includes(provider)){
  const d=error.diagnostic||{};
  // The owner explicitly enabled bounded model retries. Generation has no
  // WeChat side effects; transport uncertainty can still incur upstream usage.
  if(NO_RETRY.has(d.upstreamCode)||!(error.code==='network'||error.code==='timeout'||error.code==='unavailable'&&[500,502,503,504].includes(d.httpStatus)||official&&error.code==='empty'&&d.finishReason==='stop'))return null;
  const delay=Math.max(1000,(d.retryAfterSeconds||0)*1000);
  return delay<=5000?delay:null;
 }
 // Only the already-authorized free model; no paid requests or model fallback.
 if(!provider.startsWith('ofm')||model!=='nvidia/nemotron-3.5-lightning:free')return null;
 const d=error.diagnostic||{};
 if(NO_RETRY.has(d.upstreamCode))return null;
 const transient=error.code==='unavailable'&&[502,503,504].includes(d.httpStatus)||error.code==='network'&&d.responseStarted===false;
 if(!transient)return null;
 const delay=Math.max(1500,(d.retryAfterSeconds||0)*1000);
 return delay<=10000?delay:null;
}
function abortableDelay(ms,signal){
 return new Promise((resolve,reject)=>{
  let timer;const abort=()=>{clearTimeout(timer);signal?.removeEventListener('abort',abort);reject(Object.assign(Error('cancelled'),{code:'cancelled'}));};
  if(signal?.aborted)return abort();
  timer=setTimeout(()=>{signal?.removeEventListener('abort',abort);resolve();},ms);
  signal?.addEventListener('abort',abort,{once:true});
 });
}
async function requestWithRetry({provider,model,signal,timeoutMs,operation,canRetry=()=>true,now=Date.now,delay=abortableDelay,allowRelay=false,allowOfficial=false,maxRetries=1,attemptTimeoutMs=Infinity}){
 if(!Number.isInteger(maxRetries)||maxRetries<0||maxRetries>5)throw Error('invalid_retry_limit');
 const started=now(),deadline=started+timeoutMs;let requests=0;
 while(true){
  if(signal?.aborted)throw Object.assign(Error('cancelled'),{code:'cancelled'});
  const remaining=deadline-now();
  if(remaining<=0)throw Object.assign(Error('timeout'),{code:'timeout',diagnostic:{timeoutMs,requests,retries:Math.max(0,requests-1),retryElapsedMs:now()-started,retryStop:'deadline'}});
  requests++;
  try{return {value:await operation(Math.min(remaining,attemptTimeoutMs),requests>1),requests};}
  catch(error){
   error.diagnostic={...error.diagnostic,requests,retries:requests-1,retryElapsedMs:now()-started};
   const basePause=requests<=maxRetries?retryDelay(provider,model,error,allowRelay,allowOfficial):null;
   const pause=basePause===null?null:allowRelay?Math.min(5000,basePause*requests):basePause;
   const stop=signal?.aborted?'cancelled':pause===null?(requests>maxRetries?'attempt_limit':'not_retryable'):deadline-now()<=pause+1000?'deadline':!canRetry()?'budget':null;
   if(stop){error.diagnostic.retryStop=stop;throw error;}
   await delay(pause,signal);
  }
 }
}
module.exports={retryDelay,abortableDelay,requestWithRetry};
