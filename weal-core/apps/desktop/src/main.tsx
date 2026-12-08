// Invisible host bridge; the visible application belongs to WeAL.
import {invoke} from '@tauri-apps/api/core';
import {listen} from '@tauri-apps/api/event';
type Request={id:string;command:string;args:Record<string,unknown>};
function encode(value:unknown):unknown{
 if(value instanceof ArrayBuffer||ArrayBuffer.isView(value)){
  const bytes=value instanceof ArrayBuffer?new Uint8Array(value):new Uint8Array(value.buffer,value.byteOffset,value.byteLength);
  if(bytes.length>32*1024*1024)throw {code:'BRIDGE_SIZE'};
  let raw='';for(let i=0;i<bytes.length;i+=32768)raw+=String.fromCharCode(...bytes.subarray(i,i+32768));
  return {__wealBinary:'base64',data:btoa(raw)};
 }
 return value??null;
}
async function start(){
 await listen<Request>('weal:request',async({payload})=>{
  try{const value=await invoke(payload.command,payload.args);await invoke('weal_bridge_reply',{id:payload.id,ok:true,value:encode(value)});}
  catch(error){const e=error as {code?:string;message?:string};await invoke('weal_bridge_reply',{id:payload.id,ok:false,value:{code:e?.code??'CORE_ERROR',message:e?.message??'本机后台操作失败'}});}
 });
 await invoke('weal_bridge_ready');
}
void start();
