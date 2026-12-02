// Only an invisible IPC adapter. WeAL's visible interface is the existing Electron app.
import {invoke} from '@tauri-apps/api/core';
import {listen} from '@tauri-apps/api/event';
type Request={id:string;command:string;args:Record<string,unknown>};
async function start(){
 await listen<Request>('weal:request',async({payload})=>{
  try{
   const value=await invoke(payload.command,payload.args);
   await invoke('weal_bridge_reply',{id:payload.id,ok:true,value:value??null});
  }catch(error){
   const e=error as {code?:string;message?:string};
   await invoke('weal_bridge_reply',{id:payload.id,ok:false,value:{code:e?.code??'CORE_ERROR',message:e?.message??'本机后台操作失败'}});
  }
 });
 await invoke('weal_bridge_ready');
}
void start();
