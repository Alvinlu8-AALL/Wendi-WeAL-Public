'use strict';
const fs=require('node:fs'),path=require('node:path');
const FIELDS=['prompt_tokens','completion_tokens','total_tokens','prompt_cache_hit_tokens','prompt_cache_miss_tokens'];
function usageOf(raw){const out={};for(const k of FIELDS)if(Number.isSafeInteger(raw?.[k])&&raw[k]>=0)out[k]=raw[k];return out;}
function addUsage(total,raw){for(const [k,v] of Object.entries(usageOf(raw)))if(Number.isSafeInteger((total[k]||0)+v))total[k]=(total[k]||0)+v;return total;}
function recordUsage(directory,{provider,model,kind,usage,inputEstimate}){
 // Counts only: never serialize request bodies, responses, headers, chat IDs or keys.
 if(!['deepseek','ofm','ofm-desktop','custom','rcapi'].includes(provider)||!/^[-A-Za-z0-9_./:@]{1,160}$/.test(model)||!['chat','vision','organizer'].includes(kind))return;
 try{
  const folder=path.join(directory,'请求诊断'),file=path.join(folder,'usage-recent.json');let rows=[];
  if(fs.existsSync(file)&&fs.statSync(file).size<=131072){const saved=JSON.parse(fs.readFileSync(file,'utf8'));if(Array.isArray(saved))rows=saved.slice(-99).filter(r=>r&&typeof r==='object').map(r=>({at:typeof r.at==='string'?r.at.slice(0,40):'',provider:['deepseek','ofm','ofm-desktop','custom','rcapi'].includes(r.provider)?r.provider:'custom',model:typeof r.model==='string'&&/^[-A-Za-z0-9_./:@]{1,160}$/.test(r.model)?r.model:'unknown',kind:['chat','vision','organizer'].includes(r.kind)?r.kind:'chat',usage:usageOf(r.usage),...Number.isSafeInteger(r.inputEstimate)&&r.inputEstimate>=0?{inputEstimate:r.inputEstimate}:{}}));}
  const row={at:new Date().toISOString(),provider,model,kind,usage:usageOf(usage),...Number.isSafeInteger(inputEstimate)&&inputEstimate>=0?{inputEstimate}:{}};
  rows.push(row);fs.mkdirSync(folder,{recursive:true});fs.writeFileSync(file+'.writing',JSON.stringify(rows));fs.renameSync(file+'.writing',file);
 }catch{/* Metrics failure must not interrupt a reply or cause another API request. */}
}
module.exports={usageOf,addUsage,recordUsage};
