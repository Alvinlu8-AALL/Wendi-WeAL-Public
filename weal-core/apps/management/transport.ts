type Listener=(event:{event:string;id:number;payload:unknown})=>void;
const waiting=new Map<string,{resolve:(value:any)=>void;reject:(e:unknown)=>void;timer:number}>();
const listeners=new Map<string,Set<Listener>>();
let sequence=0;
// The embedded view follows the visible host theme, including before React mounts.
function applyAppearance(theme:unknown,motion:unknown){
 document.documentElement.dataset.theme=theme==='light'?'light':'dark';
 document.documentElement.dataset.motion=motion===false||motion==='false'?'off':'full';
}
try{if(window.parent!==window){const host=window.parent.document.documentElement.dataset;applyAppearance(host.theme,host.motion);}}catch{}
export const isTauri=()=>window.parent!==window;
export function invoke<T>(command:string,args:Record<string,unknown>={}):Promise<T>{
 if(!isTauri())return Promise.reject({code:'HOST_REQUIRED',message:'请从 WeAL 打开管理工具'});
 const id=String(++sequence);
 return new Promise((resolve,reject)=>{
  const timer=window.setTimeout(()=>{waiting.delete(id);reject({code:'CORE_TIMEOUT',message:'操作仍未确认，请查看原任务状态，不要重复发送'});},180000);
  waiting.set(id,{resolve,reject,timer});
  window.parent.postMessage({channel:'weal-management',kind:'request',id,command,args},'*');
 });
}
export async function listen<T>(event:string,callback:(event:{event:string;id:number;payload:T})=>void){
 const set=listeners.get(event)||new Set<Listener>();listeners.set(event,set);set.add(callback as Listener);
 return ()=>{set.delete(callback as Listener);};
}
window.addEventListener('message',e=>{
 const localOrigin=location.protocol==='file:'?['null','file://'].includes(e.origin):e.origin===location.origin;
 if(e.source!==window.parent||!localOrigin||e.data?.channel!=='weal-management')return;
 const d=e.data;
 if(d.kind==='reply'){
  const p=waiting.get(d.id);if(!p)return;waiting.delete(d.id);clearTimeout(p.timer);
  if(d.ok)p.resolve(d.value);else p.reject(d.error);
 }
 if(d.kind==='event')for(const callback of listeners.get(d.name)||[])callback({event:d.name,id:0,payload:d.value});
 if(d.kind==='appearance'){
  applyAppearance(d.theme,d.motion);
 }
});
window.parent.postMessage({channel:'weal-management',kind:'ready'},'*');
