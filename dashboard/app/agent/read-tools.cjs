'use strict';
// Read-only tool boundary. The model never supplies a conversation, author, path or SQL.
const {stamp}=require('../ai/time-context.cjs');
function fields(value,allowed){if(!value||Array.isArray(value)||typeof value!=='object'||Object.keys(value).some(k=>!allowed.includes(k)))throw Error('invalid_tool_arguments');}
function validate(call){
 fields(call,['tool','args']);const args=call.args||{};
 if(call.tool==='read_memory'||call.tool==='current_time'){fields(args,[]);return {tool:call.tool,args:{}};}
 if(call.tool==='search_history'){fields(args,['query','limit']);if(typeof args.query!=='string'||!args.query.trim()||args.query.length>500||args.limit!==undefined&&(!Number.isInteger(args.limit)||args.limit<1||args.limit>6))throw Error('invalid_tool_arguments');return {tool:call.tool,args:{query:args.query.trim(),limit:args.limit||4}};}
 throw Error('unknown_read_tool');
}
function fit(rows,budget){const out=[];let size=0;for(const row of rows){const n=JSON.stringify(row).length;if(size+n>budget)break;out.push(row);size+=n;}return out;}
function visibleReply(row,resolve,asOf){
 if(row.role!=='assistant'||typeof resolve!=='function')return row;
 const proof=resolve(row.external_id,row.content,asOf,row.status);
 if(!proof)return null;
 if(proof.content===row.content)return {...row,status:proof.status};
 // A stored excerpt can describe a later bubble. Expose only the verified prefix.
 const {excerpt,...rest}=row;
 return {...rest,content:proof.content,status:proof.status,image_description:''};
}
class ReadTools{
 constructor({db,now=Date.now,timeoutMs=5000,maxCalls=3,onTrace=()=>{}}){Object.assign(this,{db,now,timeoutMs,maxCalls,onTrace});}
 async run(raw,context){
  if(!Array.isArray(raw)||raw.length>this.maxCalls||!context||typeof context.cid!=='string'||typeof context.sender!=='string'||typeof context.check!=='function')throw Error('invalid_tool_plan');
  const plan=raw.map(validate),started=this.now(),results=[];
  const timeBound=context.asOf===undefined?{}:{as_of:context.asOf};
  for(const call of plan){
   context.check();if(context.signal?.aborted)throw Error('cancelled');const remaining=this.timeoutMs-(this.now()-started);if(remaining<=0)throw Error('tool_timeout');
   let timer;
   try{
    const work=(async()=>{
     if(call.tool==='current_time')return {time:stamp(this.now()),timeZone:'Asia/Shanghai'};
     if(call.tool==='read_memory'){const v=await this.db.request('reference',{cid:context.cid,sender:context.sender,...timeBound});return {memories:fit(v.memories||[],8000),summary:v.summary||''};}
     const rows=await this.db.request('search',{cid:context.cid,sender:context.sender,...call.args,...timeBound,recall:true,exclude_ids:context.excludeIds||[]});
     const visible=rows.map(row=>visibleReply(row,context.resolveSubmitted,context.asOf)).filter(Boolean);
     return {rows:fit(visible.map(r=>({id:r.id,role:r.role,content:r.excerpt??r.content,excerpted:typeof r.excerpt==='string'&&(r.excerpt!==r.content||!!r.image_description),image_description:r.excerpt!==undefined?'':r.image_description||'',at:r.at})),10000)};
    })();
    const value=await Promise.race([work,new Promise((_,reject)=>timer=setTimeout(()=>reject(Error('tool_timeout')),remaining))]);
    context.check();if(context.signal?.aborted)throw Error('cancelled');
    results.push({tool:call.tool,value,untrusted:true});this.onTrace({tool:call.tool,status:'ok',elapsedMs:this.now()-started});
   }catch(e){this.onTrace({tool:call.tool,status:e.message==='tool_timeout'?'timeout':'failed',elapsedMs:this.now()-started});throw e;}finally{clearTimeout(timer);}
  }
  return results;
 }
}
module.exports={ReadTools,validate,visibleReply};
