const {test}=require('node:test'),assert=require('node:assert/strict');
const {qualityGate,packRecent,inspect}=require('../app/ai/quality-gate.cjs');
const {ReplyBudget}=require('../app/ai/reply-budget.cjs');
function harness(outputs){const calls=[];return {calls,request:async body=>{calls.push(body);const v=outputs.shift();if(v instanceof Error)throw v;return {choices:[{message:{content:JSON.stringify(v)}}]};}};}
const pass={decision:'pass',needsInformation:false,questionUse:'none',stateSources:[],issue:'none',reply:''};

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
