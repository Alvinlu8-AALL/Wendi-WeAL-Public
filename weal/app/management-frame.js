'use strict';
function syncManagementAppearance(){
 const frame=document.querySelector('#managementFrame');if(!frame)return;
 const settings=document.documentElement.dataset;
 frame.contentWindow.postMessage({channel:'weal-management',kind:'appearance',theme:settings.theme==='light'?'light':'dark',motion:settings.motion!=='false'},'*');
}
new MutationObserver(syncManagementAppearance).observe(document.documentElement,{attributes:true,attributeFilter:['data-theme','data-motion']});
window.management.onEvent(value=>{const frame=document.querySelector('#managementFrame');if(frame&&['key-scan-progress','werc-lock-changed'].includes(value.name))frame.contentWindow.postMessage({channel:'weal-management',kind:'event',...value},'*');});
window.addEventListener('message',async event=>{
 const frame=document.querySelector('#managementFrame');
 const localOrigin=location.protocol==='file:'?['null','file://'].includes(event.origin):event.origin===location.origin;
 if(!frame||event.source!==frame.contentWindow||!localOrigin||event.data?.channel!=='weal-management')return;
 const data=event.data;
 if(data.kind==='ready'){
  syncManagementAppearance();
  return;
 }
 if(data.kind!=='request'||typeof data.id!=='string'||!/^\d{1,12}$/.test(data.id)||typeof data.command!=='string')return;
 const target=frame.contentWindow;
 try{
  const reply=await window.management.command(data.command,data.args);
  if(frame.isConnected&&frame.contentWindow===target)target.postMessage({channel:'weal-management',kind:'reply',id:data.id,...reply},'*');
 }catch{
  if(frame.isConnected&&frame.contentWindow===target)target.postMessage({channel:'weal-management',kind:'reply',id:data.id,ok:false,error:{code:'CORE_ERROR',message:'WeAL 管理连接暂不可用'}},'*');
 }
});
