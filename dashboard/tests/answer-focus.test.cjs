'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {questionIntent,answerFocusHint}=require('../app/ai/answer-focus.cjs');
test('material handoffs use nearby speaker context, including image uploads, without treating a prior group reply as a private request',()=>{
 const {materialDiscussion}=require('../app/ai/answer-focus.cjs');
 const at=1000000,recent=[{role:'assistant',at:at-500,content:'你把原文贴过来，我看看'}];
 const task='Write a letter to a neighbour about a lost umbrella and suggest a place to meet.';
 assert.ok(materialDiscussion(task,{recent,at}));
 assert.ok(materialDiscussion('[对方发来一张图片]',{recent,at,attachment:true}));
 assert.equal(materialDiscussion(task,{recent,at:at+400000}),'');
 assert.equal(materialDiscussion(task,{recent,at,group:true}),'');
 assert.equal(materialDiscussion('晚上好',{recent,at}),'');
 assert.equal(materialDiscussion(task,{recent:[],at}),'');
});
test('focus distinguishes a hypothetical question from requested advice across subjects',()=>{
 for(const s of ['你觉得如果化学要难的话他会怎么变难啊喵','如果物理考试变难，会怎么考'])assert.equal(questionIntent(s),'hypothetical');
 assert.equal(questionIntent('如果化学变难，我该怎么办'),'advice');
 assert.equal(questionIntent('为什么这个反应很慢'),'explanation');
 assert.equal(questionIntent('匀速和匀加速有什么不同'),'comparison');
});
test('focus leaves casual chat, literary requests and comeback handling alone',()=>{
 assert.equal(answerFocusHint('今天过得不错呀'),'');
 assert.equal(answerFocusHint('如果风有记忆会怎样，写首诗',{literary:true}),'');
 assert.equal(answerFocusHint('为什么他这样说，帮我怼他',{comeback:true}),'');
 const hint=answerFocusHint('如果化学变难会怎么变');
 assert(hint.includes('直接解释'));assert(hint.includes('答完自然结束'));assert(!hint.includes('退学'));
});

test('quoted and rejected questions do not override the actual request or reply language',()=>{
 assert.equal(questionIntent('他说“该怎么办”，我想知道为什么东西会浮起来'),'explanation');
 assert.equal(questionIntent('我不是问该怎么办，我想知道为什么叶子会变色'),'explanation');
 assert.equal(questionIntent('我不想问该怎么办'),null);
 assert(!answerFocusHint('为什么会这样').includes('自然中文'));
});
test('reference checks use only visible, recent, delivered turns and keep source attribution',async()=>{
 const {nearbyEvidence,needsReferenceCheck,mixedEvidence}=require('../app/ai/reply-language.cjs');
 const t=Date.now(),rows=[{role:'user',status:'received',content:'旧说法',at:t-22*60000},{role:'assistant',status:'unknown',content:'没发出去的猜测',at:t-20},{role:'user',status:'received',content:'没进入预算的内容',at:t},{role:'user',status:'received',content:'甲带钟，乙带表',at:t}];
 const body={messages:[{role:'system',content:'rules'},{role:'user',content:'旧说法'},{role:'assistant',content:'没发出去的猜测'},{role:'user',content:'甲带钟，乙带表'},{role:'user',content:'他的呢？'}]};
 const permitted=nearbyEvidence(rows,body,t);assert.deepEqual(permitted,[{id:'turn0',role:'user',text:'甲带钟，乙带表'}]);
 assert(needsReferenceCheck('他拿什么？',permitted));assert(!needsReferenceCheck('晚上好',permitted));assert(!needsReferenceCheck('他拿什么？',[]));
 const proposed=(id,span)=>async request=>{const data=JSON.parse(request.messages[1].content);assert(!JSON.stringify(data).includes('旧说法'));return {choices:[{message:{tool_calls:[{function:{name:'locate_current_evidence',arguments:JSON.stringify({reading:'ambiguous',relevant:[],superseded:[],context:[{id,span}]})}}]}}]};};
 assert.match(await mixedEvidence('他的呢？',proposed('turn0','甲带钟，乙带表'),body,2000,permitted),/不止一个合理指代/u);
 assert.equal(await mixedEvidence('他的呢？',proposed('turn0','甲带表'),body,2000,permitted),'');
 assert.equal(await mixedEvidence('他的呢？',proposed('other','乙带表'),body,2000,permitted),'');
});
test('clarification names must come from the same cited context',async()=>{
 const {mixedEvidence}=require('../app/ai/reply-language.cjs'),{clarifyReferent}=require('../app/ai/answer-focus.cjs');
 const row={id:'turn0',role:'user',text:'Ren brought the key, Leo brought a map.'};
 const check=async labels=>{let options;await mixedEvidence('Did he bring the key?',async()=>({choices:[{message:{tool_calls:[{function:{name:'locate_current_evidence',arguments:JSON.stringify({reading:'ambiguous',relevant:['he'],superseded:[],context:[{id:'turn0',span:row.text}],alternatives:labels})}}]}}]}),{},500,[row],'',v=>{options=v;});return options;};
 assert.deepEqual(await check(['Ren','Leo']),['Ren','Leo']);assert.deepEqual(await check(['Ren','Unknown']),[]);
 assert.equal(clarifyReferent([], 'en'),'Which one do you mean?');assert.equal(clarifyReferent(['Ren','Leo'],'zh-Hans'),'你指的是Ren还是Leo？');
});
test('unqualified pronouns resolve independently of the question predicate',async()=>{
 const {mixedEvidence}=require('../app/ai/reply-language.cjs');
 const row={id:'turn0',role:'user',text:'Kai had a scarf, Morgan had boots.'};
 async function probe(text){
  let input,alternatives;
  await mixedEvidence(text,async body=>{
   input=JSON.parse(body.messages[1].content);
   const reading={reading:'ambiguous',context:[{id:row.id,span:row.text}],relevant:[],superseded:[],alternatives:['Kai','Morgan']};
   return {choices:[{message:{tool_calls:[{function:{name:'locate_current_evidence',arguments:JSON.stringify(reading)}}]}}]};
  },{model:'unit'},1000,[row],'',value=>{alternatives=value;});
  return {input,alternatives};
 }
 const ambiguous=await probe('Did he bring the scarf?');
 assert.equal(ambiguous.input.pronoun,'he');assert.equal(ambiguous.input.text,undefined);
 assert.deepEqual(ambiguous.alternatives,['Kai','Morgan']);
 const qualified='Did the person wearing boots bring the scarf?';
 assert.equal((await probe(qualified)).input.text,qualified);
});

test('parallel named agents are independent of the object asked about',()=>{
 const {parallelReferents}=require('../app/ai/reply-language.cjs');
 const row={role:'user',text:'Iris chose banners, Oren chose ribbons.'};
 assert.deepEqual(parallelReferents('Did he bring ribbons?',[row]),['Iris','Oren']);
 assert.equal(parallelReferents('Did the person with ribbons attend?',[row]),null);
 assert.equal(parallelReferents('Did he bring ribbons?',[row], 'Oren chose ribbons.'),null);
 assert.equal(parallelReferents('Did he bring ribbons?',[row,{role:'user',text:'I mean Oren.'}]),null);
 assert.equal(parallelReferents('他可真行',[row]),null);
});

test('rhetorical reactions can mention someone without requesting identity clarification',()=>{
 const {needsReferenceCheck}=require('../app/ai/reply-language.cjs');
 const turns=[{id:'turn0',role:'user',text:'组员删掉了文件，还希望我夸他。'}];
 for(const q of ['难道我还得给他颁个奖？','難不成我還要請他吃飯？','Am I seriously supposed to applaud him?'])assert.equal(needsReferenceCheck(q,turns),false);
 assert(needsReferenceCheck('那他删的是哪一份？',turns));
});
