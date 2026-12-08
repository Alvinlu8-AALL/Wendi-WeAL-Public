'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {qualityGate,inspect}=require('../app/ai/quality-gate.cjs');
const {failureDetails}=require('../app/ai/failure.cjs');
const {errorMessage}=require('../app/ai/client.cjs');
const pass={decision:'pass',needsInformation:false,questionUse:'none',stateSources:[],issue:'none',reply:''};
function run(draft,current,outputs=[pass],extra={}){
 const calls=[],reports=[];
 const promise=qualityGate({draft,current,body:{model:'test'},request:async body=>{calls.push(body);return {choices:[{message:{content:JSON.stringify(outputs[Math.min(calls.length-1,outputs.length-1)])},finish_reason:'stop'}]};},onReport:r=>reports.push(r),...extra});
 return {promise,calls,reports};
}
for(const [draft,current] of [
 ['没什么，刚才那句说得不太清楚','你刚刚什么意思'],
 ['我知道该怎么改了','这个步骤可以调整一下'],
 ['《What a Wonderful World》这首可以听听','推荐一首歌'],
 ['This is how inertia works.','Explain inertia in English'],
 ['console.log("what?")','给我一行输出代码'],
 ['何も心配いらないよ','用日语说不用担心'],
 ['怎麼處理取決於資料類型','请用繁体解释这个问题'],
 ['어떻게 작동하는지 이해했어','用韩语说已经理解原理']
])test('semantic non-question survives advisory lexical match: '+current,async()=>{
 assert.equal(inspect(draft).questionLike,true);
 const h=run(draft,current);assert.equal(await h.promise,draft);assert.equal(h.calls.length,1);
 assert.equal(h.reports.at(-1).decision,'pass');
});
test('semantic unnecessary question still requires a verified revision',async()=>{
 const h=run('晚上好，今天过得怎么样','晚上好',[
  {...pass,decision:'pass',questionUse:'unnecessary'},
  {...pass,decision:'pass',questionUse:'unnecessary'}
 ]);
 await assert.rejects(h.promise,e=>e.diagnostic.qualityFailure==='unjustified_question');
 assert.equal(h.reports.at(-1).decision,'reject');assert.equal(h.calls.length,2);
 const fixed=run('晚上好，今天过得怎么样','晚上好',[
  {...pass,decision:'revise',questionUse:'unnecessary',issue:'question',reply:'晚上好呀'},pass
 ]);assert.equal(await fixed.promise,'晚上好呀');assert.equal(fixed.calls.length,2);
});
test('necessary clarification must have coherent necessity evidence; requested questions remain allowed',async()=>{
 for(const bad of [{needsInformation:false,questionUse:'necessary'},{needsInformation:true,questionUse:'none'},{needsInformation:true,questionUse:'requested'},{issue:'context'}]){
  const h=run('请提供代码','帮我改代码',[{...pass,...bad}]);
  await assert.rejects(h.promise,e=>e.diagnostic.qualityFailure==='inconsistent_review');
  assert.equal(h.reports.at(-1).decision,'reject');assert.equal(h.calls.length,2);
 }
 const good=run('请提供代码','帮我改代码',[{...pass,needsInformation:true,questionUse:'necessary'}]);assert.equal(await good.promise,'请提供代码');
 const requested=run('你喜欢哪种音乐？','写一个采访问题',[{...pass,questionUse:'requested'}]);assert.equal(await requested.promise,'你喜欢哪种音乐？');
});
test('local grounding rejection must not leave a false pass in diagnostics',async()=>{
 const h=run('作业慢慢写','晚上好',[{...pass,stateSources:['unsupported']}]);
 await assert.rejects(h.promise,e=>e.diagnostic.qualityFailure==='unsupported_current_state');
 assert.equal(h.reports.at(-1).decision,'reject');assert.equal(h.reports.at(-1).issue,'context');
});
test('known review failures are distinct from wire format errors, including legacy diagnostics',()=>{
 const quality=failureDetails({result:'response_invalid',qualityFailure:'unjustified_question'});
 assert.equal(quality.failureCode,'quality_review');assert.match(quality.failureLabel,/追问/);
 assert.equal(quality.qualityFailure,'unjustified_question');
 assert.equal(failureDetails({result:'response_invalid',qualityFailure:'not_approved',relayRetriesUsed:2}).retries,2);
 assert.match(errorMessage({code:'response_invalid',diagnostic:{qualityFailure:'unjustified_question'}},'deepseek'),/追问/);
 assert.equal(failureDetails({result:'response_invalid'}).failureLabel,'响应格式不兼容');
 assert.equal(failureDetails({result:'network',qualityFailure:'unjustified_question',networkCode:'ECONNRESET'}).failureCode,'network');
 assert(!JSON.stringify(failureDetails({result:'response_invalid',qualityFailure:'SECRET'})).includes('SECRET'));
});
test('health and runtime log reclassify legacy latest evidence and retain safe review reasons',async t=>{
 const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'wendi-quality-log-'));
 t.after(()=>{assert.equal(path.dirname(path.resolve(root)),path.resolve(os.tmpdir()));assert(path.basename(root).startsWith('wendi-quality-log-'));fs.rmSync(root,{recursive:true,force:true});});
 const log=require('../app/runtime-log.cjs'),{readHealth}=require('../app/ai/health.cjs');
 const directory=path.join(root,'AI 本机连接'),folder=path.join(directory,'请求诊断');
 const at=new Date().toISOString(),legacy={at,result:'response_invalid',provider:'deepseek',model:'deepseek-flash',qualityFailure:'unjustified_question',raw:'SECRET',quality:{decision:'pass'}};
 log.append(folder,{source:'model',status:'failed',at,http:null,ms:null,failureCode:'response_invalid',failureLabel:'响应格式不兼容'});
 fs.writeFileSync(path.join(folder,'latest.json'),JSON.stringify(legacy));
 const health=readHealth(directory,{provider:'deepseek',model:'deepseek-flash'});assert.equal(health.failureCode,'quality_review');
 const logs=await log.readLogs(root,'model');assert.equal(logs.rows.length,1);assert.equal(logs.rows[0].failureCode,'quality_review');assert(!JSON.stringify(logs).includes('SECRET'));
 const next=log.diagnostic({...legacy,at:new Date(Date.parse(at)+1000).toISOString()});log.append(folder,next);
 const roundTrip=await log.readLogs(root,'model');assert.equal(roundTrip.rows[0].qualityFailure,'unjustified_question');assert.equal(roundTrip.rows[0].failureCode,'quality_review');
});
