const {test}=require('node:test'),assert=require('node:assert/strict');
const {qualityGate,packRecent,inspect}=require('../app/ai/quality-gate.cjs');
const {ReplyBudget}=require('../app/ai/reply-budget.cjs');
function harness(outputs){const calls=[];return {calls,request:async body=>{calls.push(body);const v=outputs.shift();if(v instanceof Error)throw v;return {choices:[{message:{content:JSON.stringify(v)}}]};}};}
const pass={decision:'pass',needsInformation:false,questionUse:'none',stateSources:[],issue:'none',reply:''};

test('tutoring follows the same speaker and a fresh syllabus across languages',()=>{
 const {studyTurn}=require('../app/ai/quality-gate.cjs');
 const now=Date.now(),row={role:'user',content:'能带我复习吗',at:now-30000};
 const topics='Sequence and series/rational functions/inverse function';
 for(const text of [topics,'可以一个一个帮我过吗','one at a time','下一个'])assert.ok(studyTurn(text,[row],now),text);
 for(const text of ['我想听一个笑话','先不复习了，换个话题','给我推荐一首歌'])assert.equal(studyTurn(text,[row],now),false,text);
 assert.equal(studyTurn(topics,[{...row,at:now-21*60000}],now),false);
 const member=who=>({...row,content:JSON.stringify({发言者:who,原话:row.content})});
 assert.equal(studyTurn(topics,[member('其他群友')],now,true),false);
 assert.equal(studyTurn(topics,[member('当前发言人')],now,true),true);
});

test('a teaching question, a necessary clarification and a complete lesson can each pass first time',async()=>{
 for(const [verdict,draft] of [['exercise','数列 3，6，9 的下一项是多少？'],['clarify','你这次想复习哪门课？'],['answer','等差数列相邻两项的差相同。']]){
  const h=harness([{verdict,stateSources:[],reply:''}]);let clarified;
  const result=await qualityGate({tutoring:true,current:'带我复习',draft,body:{model:'test'},request:h.request,onClarification:v=>clarified=v});
  assert.equal(result,draft);assert.equal(clarified,verdict==='clarify');assert.equal(h.calls.length,1);
 }
});

test('only the reviewed final optional follow-up can be trimmed; revisions still need approval',async()=>{
 const run=(draft,outputs)=>qualityGate({tutoring:true,current:'可以带我逐项复习吗',draft,body:{model:'test'},request:harness(outputs).request});
 const good='相邻两项都加三。第五项是多少？',tail='你还想聊什么？';
 const v=(verdict,reply='',stateSources=[])=>({verdict,reply,stateSources});
 assert.equal(await run(good+tail,[v('trim_followup',tail)]),good);
 assert.equal(await run('我们从哪开始？',[v('revise',good),v('exercise')]),good);
 assert.notEqual(await run(good,[v('trim_followup','没有的末句？')]),good);
 await assert.rejects(run(good,[v('reject')]),{code:'response_invalid'});
 assert.notEqual(await run(good,[v('answer','',['unsupported']),v('answer','',['unsupported'])]),good);
});

test('style-review failures offer one authored exercise, with no draft fragments or extra model call',async()=>{
 const draft='UNREVIEWED DRAFT',legacy={...pass,needsInformation:true,issue:'question'};
 for(const [locale,fragment] of [['zh-Hans','清单第一项'],['zh-Hant','清單第一項'],['en-US','first item'],['en-GB','first item'],['ja','一つ目'],['ko','첫 번째']]){
  for(const reviews of [[legacy,legacy],[{verdict:'revise',stateSources:[],reply:'unverified correction'},{verdict:'revise',stateSources:[],reply:'another correction'}]]){
   const h=harness(reviews);let report;
   const reply=await qualityGate({tutoring:true,knownOutline:true,replyLanguage:locale,draft,current:'逐项复习',recent:[{role:'assistant',content:'上次讲过一个笑话'}],body:{model:'test'},request:h.request,canRepair:()=>true,onReport:r=>report=r});
   assert.ok(reply.includes(fragment));assert.ok(!reply.includes(draft)&&!reply.includes('correction'));assert.equal(h.calls.length,2);assert.equal(report.method,'local_study_exercise');
  }
 }
});
test('explicit refusal, safety filtering, and unavailable transport cannot turn into an authored exercise',async()=>{
 const legacy=harness([{...pass,decision:'reject',issue:'question'}]);let report;
 const alternative=await qualityGate({tutoring:true,knownOutline:true,draft:'老师说过的私密草稿',current:'带我复习',body:{model:'test'},request:legacy.request,onReport:r=>report=r});
 assert.ok(alternative.includes('清单第一项'));assert.ok(!alternative.includes('私密'));assert.equal(report.recoveryReason,'style_rejection');assert.equal(legacy.calls.length,1);
 for(const result of [{finish_reason:'content_filter',message:{content:'{}'}},{message:{refusal:'declined',content:'{}'}},{message:{content:'{"verdict":"reject","reply":"bad extra"}'}}]){
  let calls=0;await assert.rejects(qualityGate({tutoring:true,knownOutline:true,draft:'valid text',current:'复习',body:{model:'test'},canRepair:()=>true,request:async()=>{calls++;return {choices:[result]};}}),{code:'response_invalid'});assert.equal(calls,1);
 }
 const timeout=Object.assign(Error('offline'),{code:'timeout'});await assert.rejects(qualityGate({tutoring:true,current:'教我',draft:'草稿',body:{model:'test'},request:async()=>{throw timeout;}}),{code:'timeout'});
});
test('follow-up step uses the learner’s own recent request even in a busy group, and stops on topic change',()=>{
 const {studyTurn}=require('../app/ai/quality-gate.cjs');const now=Date.now();
 const row=(who,text)=>({role:'user',at:now-100,content:JSON.stringify({发言者:who,原话:text})});
 const lesson=[row('当前发言人','Quiz me on optics'),...Array(8).fill(row('别的成员','你好'))];
 for(const step of ['从第一项开始','下一题','Start with the first'])assert.equal(studyTurn(step,lesson,now,true),true,step);
 assert.equal(studyTurn('下一题',[...lesson,row('当前发言人','换个话题')],now,true),false);
 assert.equal(studyTurn('下一题',lesson.slice(1),now,true),false);
});

test('review receives the request clock independently of delayed message time and untrusted claims',async()=>{
 const at=Date.parse('2026-12-05T16:00:01Z'),old=at-3600000,h=harness([pass]);
 const reply=await qualityGate({draft:'现在是零点，今天周日',current:'现在几点？旧记录说今天是2020年',now:old,clockAt:at,recent:[],body:{model:'test'},request:h.request});
 assert.equal(reply,'现在是零点，今天周日');
 const system=h.calls[0].messages[0].content;
 assert(system.includes('2026-12-06 00:00:01'));assert(system.includes('星期日'));
 assert(system.includes('不需要联网查询'));assert(system.includes('默认北京时间已经确定'));
 assert(!system.includes('2020年'));assert(!system.includes('本条接收'));
 assert.equal(h.calls.length,1);
});

test('review clock is internal context and never a reason to add time or assume current activity',async()=>{
 const h=harness([pass]);await qualityGate({draft:'晚上好呀',current:'晚上好',clockAt:Date.parse('2026-12-05T12:00:00Z'),body:{model:'test'},request:h.request});
 const system=h.calls[0].messages[0].content;
 assert(system.includes('不主动报时、报日期或提醒作息'));assert(system.includes('时钟也不能证明用户此刻在学习'));
 const denied=harness([{...pass,stateSources:['unsupported']},{...pass,stateSources:['unsupported']}]);
 await assert.rejects(qualityGate({draft:'晚上好，作业慢慢写',current:'晚上好',body:{model:'test'},request:denied.request}),e=>e.diagnostic.qualityFailure==='unsupported_current_state');
});
test('humor verdict needs a consistent explicit premise check; missing or contradictory checks cannot pass',async()=>{
 const h={kind:'joke',intelligible:true,unsupportedBridge:true,reason:'结尾依赖未交代的前提'};
 const bad=harness([{...pass,humorCheck:h},{...pass,humorCheck:h}]);
 await assert.rejects(qualityGate({draft:'一个不完整的笑话',current:'讲个笑话',body:{model:'test'},request:bad.request}),e=>e.diagnostic.qualityFailure==='humor_not_grounded');assert.equal(bad.calls.length,2);
 const missing=harness([pass]);await assert.rejects(qualityGate({draft:'一个笑话',current:'Tell me a joke',body:{model:'test'},request:missing.request}),{code:'response_invalid'});
 const good=harness([{...pass,decision:'revise',issue:'task',reply:'我每天都在跑，逃避跑步计划',humorCheck:h},{...pass,humorCheck:{...h,unsupportedBridge:false,reason:'跑步与逃避的反差'}}]);
 assert.equal(await qualityGate({draft:'一个没讲通的笑话',current:'讲个健身笑话',body:{model:'test'},request:good.request}),'我每天都在跑，逃避跑步计划');
});

test('closed local social grammar can verify a revision without a second remote check',async()=>{
 const {safeSocialReply}=require('../app/ai/social-fast-path.cjs');
 for(const reply of ['在呢','在呢，怎么了']){
  const h=harness([{...pass,decision:'revise',issue:'question',reply},reply==='在呢'?pass:{...pass,questionUse:'unnecessary'}]);
  if(reply==='在呢'){
   let report;assert.equal(await qualityGate({draft:'在呢，怎么了',current:'在吗',body:{model:'test'},request:h.request,localApproval:d=>safeSocialReply('在吗',d),onReport:r=>report=r}),'在呢');
   assert.equal(h.calls.length,1);assert.equal(report.method,'local_social_grammar');
  }else{
   await assert.rejects(qualityGate({draft:'在呢，找我啥事',current:'在吗',body:{model:'test'},request:h.request,localApproval:d=>safeSocialReply('在吗',d)}),{code:'response_invalid'});assert.equal(h.calls.length,2);
  }
 }
});
test('normal reply passes in one review with fixed rubric, without repeating persona',async()=>{
 const h=harness([pass]);assert.equal(await qualityGate({draft:'晚上好呀',current:'晚上好',body:{model:'test'},request:h.request}),'晚上好呀');assert.equal(h.calls.length,1);assert(!h.calls[0].tools);assert(h.calls[0].max_tokens<2048);
});
test('source-bearing review knows validated links are attached separately',async()=>{
 const h=harness([pass]);await qualityGate({draft:'版本已发布',current:'给我链接',sourcesAttached:true,body:{model:'test'},request:h.request});assert(h.calls[0].messages[0].content.includes('正文没有网址不算任务缺失'));
});
test('pass may echo the exact draft but cannot smuggle an unreviewed rewrite',async()=>{
 const h=harness([{...pass,reply:'晚上好呀'}]);assert.equal(await qualityGate({draft:'晚上好呀',current:'晚上好',body:{model:'test'},request:h.request}),'晚上好呀');
 for(const reply of ['晚上好呀，作业慢慢写','晚上好呀 ']){const bad=harness([{...pass,reply}]);await assert.rejects(qualityGate({draft:'晚上好呀',current:'晚上好',body:{model:'test'},request:bad.request}),{code:'response_invalid'});}
});
test('rewritten draft must pass a separate verification before delivery',async()=>{
 const h=harness([{decision:'revise',needsInformation:false,questionUse:'none',stateSources:[],issue:'question',reply:'在呢'},pass]);
 assert.equal(await qualityGate({draft:'在呢，怎么了',current:'在吗',body:{model:'test'},request:h.request}),'在呢');assert.equal(h.calls.length,2);const next=JSON.parse(h.calls[1].messages[1].content);assert.equal(next.verification,true);assert.equal(next.draft,'在呢');
});
test('second rejection or rewrite ends the turn instead of regenerating forever',async()=>{
 for(const decision of ['reject','revise']){const item={decision,needsInformation:false,questionUse:'none',stateSources:[],issue:'question',reply:decision==='revise'?'还想聊什么':''};const h=harness([{decision:'revise',needsInformation:false,questionUse:'none',stateSources:[],issue:'question',reply:'你说吧'},item]);await assert.rejects(qualityGate({draft:'找我干嘛',current:'在吗',body:{model:'test'},request:h.request}),e=>e.code==='response_invalid'&&e.diagnostic.qualityFailure==='not_approved');assert.equal(h.calls.length,2);}
});
test('required clarification is retained and communicated to source formatting',async()=>{
 const h=harness([{...pass,needsInformation:true,questionUse:'necessary'}]);let needed=false;assert.equal(await qualityGate({draft:'请发一下代码和报错',current:'帮我修一下代码',body:{model:'test'},request:h.request,onClarification:v=>needed=v}),'请发一下代码和报错');assert.equal(needed,true);
});
test('asked-for questions and code are not mechanically changed',async()=>{
 for(const draft of ['你为什么喜欢音乐？','```python\ndef add(a,b):\n    return a+b\n```']){const h=harness([{...pass,questionUse:'requested'}]);assert.equal(await qualityGate({draft,current:'写给我',body:{model:'test'},request:h.request}),draft);}
});
test('no empty, control-character or malformed gate output can be sent',async()=>{
 assert.throws(()=>inspect(''),/quality_gate/);assert.throws(()=>inspect('x\u0000'),/quality_gate/);const h=harness([{...pass,reply:'unexpected'}]);await assert.rejects(qualityGate({draft:'你好',current:'你好',body:{model:'test'},request:h.request}),{code:'response_invalid'});
});
test('history is bounded and current content is not duplicated',()=>{
 const rows=[{role:'user',content:'a'.repeat(4000)},{role:'assistant',content:'周日去电影院'},{role:'user',content:'还是周日吧'}];const packed=packRecent(rows,'还是周日吧');assert.equal(packed[0].partial,true);assert.deepEqual(packed.at(-1),{role:'assistant',content:'周日去电影院',recency:'时间未知，不能认作当前状态',currentStateEvidence:false});assert(!packed.some(r=>r.content==='还是周日吧'));assert(JSON.stringify(packed).length<=3000);
});
test('expression calls have a hard total of three, tools cannot run forever',()=>{
 const b=new ReplyBudget();b.take('generation');b.take('review');b.take('review');assert.equal(b.expression,3);assert(!b.canReview());assert.throws(()=>b.take('generation'),{code:'response_invalid'});for(let i=0;i<5;i++)b.take('tools');assert.equal(b.total,8);assert.throws(()=>b.take('tools'),{code:'response_invalid'});
});
test('budget exhaustion prevents another API request',async()=>{
 const h=harness([]);await assert.rejects(qualityGate({draft:'在呢',current:'在吗',request:h.request,body:{model:'test'},canReview:()=>false}),{code:'response_invalid'});assert.equal(h.calls.length,0);
});

test('a long recent document cannot erase all nearby conversation from the reviewer',()=>{
 const now=Date.now();
 const rows=[{role:'user',status:'received',content:'重点检查第二段的假设',at:now-2000},
 {role:'assistant',status:'sent',content:'分析正文'.repeat(1500),at:now-1000}];
 const packed=packRecent(rows,'按刚才的要求检查',3000,now);
 assert(packed.some(r=>r.content==='重点检查第二段的假设'));
 assert.equal(packed.at(-1).role,'assistant');assert.equal(packed.at(-1).partial,true);
 assert.equal(packed.at(-1).currentStateEvidence,false);
 assert(JSON.stringify(packed).length<=3000);
});

test('quoted clock questions do not grant permission to tell time in the review',async()=>{
 const h=harness([pass]);
 await qualityGate({draft:'这个可以改',current:'帮我改这段对白\n引用的稿件：你知道现在几点吗？',clockText:'帮我改这段对白',body:{model:'test'},request:h.request});
 assert(h.calls[0].messages[0].content.includes('本轮未识别到直接时间请求'));
 assert(JSON.parse(h.calls[0].messages[1].content).current.includes('稿件'));
});
