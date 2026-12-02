'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {evidenceAge}=require('../app/ai/evidence-age.cjs');
const {buildContext}=require('../app/memory/context-builder.cjs');
const {qualityGate,packRecent}=require('../app/ai/quality-gate.cjs');
const now=Date.UTC(2026,10,30,11);
test('recency comes from original time, including missing and future timestamps',()=>{
 assert.match(evidenceAge(now-60000,now),/^紧邻/);
 assert.match(evidenceAge(now-3600000,now),/^较早/);
 assert.match(evidenceAge(now-58*3600000,now),/^旧会话/);
 for(const at of [undefined,NaN,'1796036400000',now+1])assert.match(evidenceAge(at,now),/^时间未知/);
});
test('ordinary greeting receives age evidence without presenting historical dates as speech',()=>{
 const old={role:'user',status:'received',content:'在家写作业',at:now-58*3600000};
 const latest={role:'user',status:'received',content:'刚到家',at:now-10000};
 const result=buildContext({system:'原人格逐字保留',current:'晚上好',now,recent:[old,latest]});
 assert.equal(result.messages[0].content,'原人格逐字保留');assert.deepEqual(result.messages[2],{role:'user',content:'刚到家'});
 assert(result.messages[1].content.startsWith('历史背景资料'));assert.equal(JSON.parse(result.messages[1].content.split('：').slice(1).join('：')).content,'在家写作业');
 const metadata=result.messages.at(-2);assert.equal(metadata.role,'system');
 assert(metadata.content.includes('旧会话'));assert(metadata.content.includes('紧邻发言'));
 assert(!metadata.content.includes('2026-'));assert(!metadata.content.includes('内部历史时间元数据'));
 assert.equal(result.messages.at(-1).content,'晚上好');
});
test('explicit recall and task continuation retain past evidence, stale memories stay references',()=>{
 for(const current of ['我前天在干什么','接着上次的作业题']){
  const result=buildContext({system:'人设',current,now,recent:[{role:'user',status:'received',content:'在家写作业',at:now-58*3600000}],memories:['喜欢物理'],summary:'上次在复习平抛'});
  assert(result.messages.some(m=>m.content.includes('在家写作业')));
  const ref=result.messages.find(m=>m.content.includes('上次在复习平抛'));assert.equal(ref.role,'user');
  assert(result.messages.at(-2).content.includes('用户明确回顾过去或要求继续旧任务'));
 }
});
test('review gets time, speaker and document evidence but excludes failed assistant drafts',async()=>{
 const recent=[{role:'user',status:'received',content:'这个文件',image_description:'[文档] 第二段假设不成立',at:now-1000,groupAttribution:{发言人:'朋友'}},{role:'assistant',status:'draft',content:'无依据的活动',at:now}];
 const packed=packRecent(recent,'检查第二段',3000,now);assert.equal(packed.length,1);assert(packed[0].observation.includes('假设不成立'));assert.deepEqual(packed[0].speaker,{发言人:'朋友'});
 let payload;await qualityGate({draft:'第二段的假设不成立',current:'检查第二段',recent,now,body:{model:'test'},request:async body=>{payload=JSON.parse(body.messages[1].content);return {choices:[{message:{content:JSON.stringify({decision:'pass',needsInformation:false,questionUse:'none',stateSources:[],issue:'none',reply:''})}}]};}});
 assert.deepEqual(payload.recent,packed);assert.equal(payload.current,'检查第二段');
});
test('oversized observation cannot bypass reviewer input budget',()=>{
 const rows=packRecent([{role:'user',content:'文件',image_description:'字'.repeat(4000),at:now}],'看文件',3000,now);
 assert.equal(rows.length,1);assert.equal(rows[0].content,'文件');assert.equal(rows[0].partial,true);assert.equal(rows[0].currentStateEvidence,false);assert(JSON.stringify(rows).length<=3000);
});
test('program rejects reviewer approval grounded in old, future, unknown or assistant activity',async()=>{
 for(const row of [{role:'user',at:now-58*3600000},{role:'user',at:now+1},{role:'user'},{role:'assistant',at:now-1000}]){
  await assert.rejects(qualityGate({draft:'路上注意安全',current:'在吗',now,recent:[{...row,content:'去车站'}],body:{model:'test'},request:async()=>({choices:[{message:{content:JSON.stringify({decision:'pass',needsInformation:false,questionUse:'none',stateSources:['recent:0'],issue:'none',reply:''})}}]})}),e=>e.diagnostic.qualityFailure==='unsupported_current_state');
 }
});
test('fresh direct evidence supports an activity and reviewer can remove unsupported activity',async()=>{
 const replies=[{decision:'revise',needsInformation:false,questionUse:'none',stateSources:[],issue:'context',reply:'在呢'},{decision:'pass',needsInformation:false,questionUse:'none',stateSources:[],issue:'none',reply:''}];
 assert.equal(await qualityGate({draft:'在呢，路上注意安全',current:'在吗',now,recent:[{role:'user',at:now-3*3600000,content:'去车站'}],body:{model:'test'},request:async()=>({choices:[{message:{content:JSON.stringify(replies.shift())}}]})}),'在呢');
 assert.equal(packRecent([{role:'user',at:now-1000,content:'刚出门'}],'收到',3000,now)[0].currentStateEvidence,true);
});
test('local chat fallback preserves original timestamps without adding metadata to API messages',()=>{
 const {selectTurns}=require('../app/ai/context.cjs');const rows=[{text:'刚到家',reply:'回来啦',at:now-3000,contextSpeaker:null,persona:'p'}];
 const scoped={now,persona:'p'},plain=selectTurns(rows,scoped),timed=selectTurns(rows,{...scoped,includeTimes:true});
 assert(!('at' in plain[0]));assert.equal(timed[0].at,now-3000);assert.equal(packRecent(timed,'在呢',3000,now)[0].currentStateEvidence,true);
});
test('historical recall may correct its evidence classification in the final review',async()=>{
 const outputs=[['recent:0'],[]];
 assert.equal(await qualityGate({draft:'你之前说在家写作业',current:'我之前在家干什么',now,recent:[{role:'user',content:'在家写作业',at:now-58*3600000}],body:{model:'test'},request:async()=>({choices:[{message:{content:JSON.stringify({decision:'pass',needsInformation:false,questionUse:'none',stateSources:outputs.shift(),issue:'none',reply:''})}}]})}),'你之前说在家写作业');
});
