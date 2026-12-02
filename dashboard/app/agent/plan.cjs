'use strict';
// Pure plan validation and execution contract. No model, network, files or WeChat access.
// Production keeps this detached until media adapters have passed live verification.
const TYPES=new Set(['reply_text','reply_image','reply_voice','draft_moments']);
const invalid=code=>Object.assign(Error(code),{code});
function fields(value,names){if(!value||Array.isArray(value)||typeof value!=='object'||Object.keys(value).some(k=>!names.includes(k)))throw invalid('invalid_plan');}
function text(v,max){if(typeof v!=='string'||!v.trim()||v.includes('\0')||[...v].length>max)throw invalid('invalid_text');return v.trim();}
function id(v){if(typeof v!=='string'||!/^[-A-Za-z0-9_]{1,80}$/.test(v))throw invalid('invalid_resource_id');return v;}
function validatePlan(value){
 fields(value,['type','text','assetId','voiceProfileId','assetIds']);if(!TYPES.has(value.type))throw invalid('unknown_tool');
 const result={type:value.type};
 const allowed={reply_text:['type','text'],reply_image:['type','assetId'],reply_voice:['type','text','voiceProfileId'],draft_moments:['type','text','assetIds']}[value.type];fields(value,allowed);
 if(value.type==='reply_text')result.text=text(value.text,12000);
 if(value.type==='reply_image')result.assetId=id(value.assetId);
 if(value.type==='reply_voice'){result.text=text(value.text,200);result.voiceProfileId=id(value.voiceProfileId);}
 if(value.type==='draft_moments'){result.text=text(value.text,2000);if(!Array.isArray(value.assetIds)||value.assetIds.length>9)throw invalid('invalid_assets');result.assetIds=value.assetIds.map(id);if(new Set(result.assetIds).size!==result.assetIds.length)throw invalid('duplicate_assets');}
 return Object.freeze(result);
}
class AgentExecutor{
 constructor({tools,isAllowed,resolveAsset,resolveVoice,saveDraft}){Object.assign(this,{tools,isAllowed,resolveAsset,resolveVoice,saveDraft});this.seen=new Set();this.epoch=0;}
 stop(){this.epoch++;}
 async run(raw,context){
  const plan=validatePlan(raw);if(!context||typeof context.messageId!=='string'||typeof context.chatId!=='string'||!context.ticket)throw invalid('missing_message_capability');
  const g=this.epoch,check=()=>{if(g!==this.epoch)throw invalid('cancelled');if(!this.isAllowed(context,plan.type))throw invalid('permission_revoked');};check();
  const key=context.chatId+'\0'+context.messageId;if(this.seen.has(key))throw invalid('already_consumed');this.seen.add(key);
  if(this.seen.size>4096)this.seen.delete(this.seen.values().next().value);
  if(plan.type==='draft_moments'){
   const assets=await Promise.all(plan.assetIds.map(x=>this.resolveAsset(x)));check();
   const draft=await this.saveDraft({text:plan.text,assets,sourceChat:context.chatId});return {status:'draft',draftId:draft.id,published:false};
  }
  const tool=this.tools[plan.type];if(typeof tool!=='function')throw invalid('tool_unavailable');
  let payload={text:plan.text};
  if(plan.type==='reply_image')payload={asset:await this.resolveAsset(plan.assetId)};
  if(plan.type==='reply_voice')payload={text:plan.text,voice:await this.resolveVoice(plan.voiceProfileId)};
  check();const result=await tool(payload,context); // target is bound by trusted context, never in the model plan
  if(result?.nativeConfirmed!==true)return {status:'unknown',retry:false};
  return {status:'confirmed',retry:false};
 }
}
module.exports={validatePlan,AgentExecutor};
