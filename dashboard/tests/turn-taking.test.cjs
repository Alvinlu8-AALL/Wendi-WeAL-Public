const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {EventEmitter}=require('node:events');
const {AiClient}=require('../app/ai/client.cjs');
const {TURN_TAKING_RULES,TURN_TAKING_REMINDER}=require('../app/ai/turn-taking.cjs');
const {CONTEXT_RULES,GROUP_CONTEXT_RULES}=require('../app/ai/context.cjs');
const {buildHint}=require('../app/ai/learned-style.cjs');
const {exampleHint}=require('../app/ai/style-examples.cjs');
test('a whole acknowledgement may end a settled exchange but still answers an open turn',()=>{
 const {shouldLeaveAcknowledgementQuiet:quiet}=require('../app/ai/turn-taking.cjs');
 const now=Date.now(),row=(role,content,age=1000)=>({role,content,at:now-age});
 const ask=(text,recent,overrides={})=>quiet({kind:'private',receivedAtMs:now,text,...overrides},recent);
 const morning=[row('assistant','上午好呀，小林')];
 for(const text of ['嗯呢','嗯嗯','好的','收到。','哦','OK'])assert.equal(ask(text,morning),true,text);
 for(const text of ['嗯？','嗯……','嗯哼','嗯呢，那个文件怎么改','嗯，继续','唉','好！还有一件事'])assert.equal(ask(text,morning),false,text);
 for(const previous of ['要我继续吗','要不要我接着讲','我可以把它整理成表格','如果可以我就继续','你选第一种还是第二种','我念一个词，你跟读','再见？'])assert.equal(ask('嗯呢',[row('assistant',previous)]),false,previous);
 for(const overrides of [{quote:{text:'原文'}},{pendingDocument:true},{mediaType:'emoticon'},{voiceTranscribed:true},{kind:'group',groupTrigger:'mention'},{kind:'group',groupTrigger:'name'}])assert.equal(ask('嗯呢',morning,overrides),false);
 assert.equal(ask('嗯呢',morning,{kind:'group',groupTrigger:'probability'}),true);
 assert.equal(ask('嗯呢',[row('user','什么是惯性'),row('assistant','物体保持原来运动状态的性质')]),true);
 assert.equal(ask('嗯呢',[row('user','我们来练习跟读'),...morning]),false);
 assert.equal(ask('嗯呢',[...morning,row('user','嗯')]),true);
 assert.equal(ask('嗯呢',[row('assistant','上午好',3600000)]),false);
 assert.equal(ask('嗯呢',[]),false);
});
function harness(t,config,reply){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'wendi-turn-taking-'));t.after(()=>{assert.equal(path.dirname(path.resolve(dir)),path.resolve(os.tmpdir()));assert(path.basename(dir).startsWith('wendi-turn-taking-'));fs.rmSync(dir,{recursive:true,force:true});});
 const bodies=[];const transport={request(url,options,callback){const req=new EventEmitter();req.destroy=()=>{};req.end=wire=>{bodies.push(JSON.parse(wire));queueMicrotask(()=>{const res=new EventEmitter();res.statusCode=200;res.destroy=()=>{};callback(res);res.emit('data',Buffer.from(JSON.stringify({choices:[{message:{content:Array.isArray(reply)?reply[Math.min(bodies.length-1,reply.length-1)]:reply},finish_reason:'stop'}]})));res.emit('end');});};return req;}};
 const ai=new AiClient({directory:dir,safeStorage:{isEncryptionAvailable:()=>false},getConfig:()=>config,transport,timeoutMs:1000});
 ai.configure({provider:'custom',baseUrl:'https://test.invalid/v1',model:'test',key:'test-only-key',remember:false,consent:true});return {ai,bodies};
}
test('refused question-style metadata still produces a deliverable study turn without leaking the failed draft',async t=>{
 const old=JSON.stringify({decision:'pass',needsInformation:false,questionUse:'necessary',stateSources:[],issue:'question',reply:''});
 const config={name:'温迪',naturalDialogue:true,replyTurnReview:true,smallBubbles:true};
 const {ai,bodies}=harness(t,config,['private draft token',old,old]);
 const now=Date.now(),recent=[
  {role:'user',at:now-2000,content:'帮我复习物理'},
  {role:'user',at:now-1000,content:'动量、冲量、机械能'}];
 await ai.send('从第一项开始',{persistedRecent:recent});
 const turn=ai.turns.at(-1);assert.ok(turn.parts.join('').includes('清单第一项'));assert.ok(!turn.reply.includes('private draft token'));assert.equal(ai.lastDiagnostic.quality.method,'local_study_exercise');assert.ok(bodies.length<=3);
});
test('a follow-up to a syllabus uses the teaching review and keeps the operators in every outgoing part',async t=>{
 const draft='等差数列通项 a_n = a_1 + (n-1)*d，前 n 项和 S_n = n*(a_1+a_n)/2。试试 n=3 时是多少？';
 const config={name:'温迪',paused:false,naturalDialogue:true,replyTurnReview:true,smallBubbles:true};
 const {ai,bodies}=harness(t,config,[draft,JSON.stringify({verdict:'exercise',stateSources:[],reply:''})]);
 const now=Date.now();await ai.send('可以一个一个帮我过吗',{persistedRecent:[
  {at:now-10000,role:'user',status:'received',content:'你能带我复习吗'},
  {at:now-9000,role:'user',status:'received',content:'Sequences and series/rational functions/inverse functions'}
 ]});
 const turn=ai.turns.at(-1);assert.equal(bodies.length,2);
 assert.match(bodies[1].messages[0].content,/trim_followup/);assert.match(bodies[0].messages.map(m=>m.content).join('\n'),/Sequences and series/);
 assert.ok(turn.parts.join('').includes('a_1 + (n-1)*d'));assert.ok(turn.parts.join('').includes('n*(a_1+a_n)/2'));
});
for(const [name,config] of [['wendi',{name:'温迪',personaId:'wendi',naturalDialogue:true}],['custom',{name:'独立人格',personaId:'p-test',naturalDialogue:false}]])test('central turn policy reaches '+name+' without modifying persona or raw history',async t=>{
 const c={...config,role:'唯一的经历和个性，不可修改',sharedReplyRules:'保留旧规则',paused:false};const before=JSON.stringify(c);
 const {ai,bodies}=harness(t,c,'在呢');
 await ai.send('听得到我吗',{persistedRecent:[{role:'user',status:'received',content:'刚连上网',at:Date.now()-2000},{role:'assistant',status:'sent',content:'今天过得怎么样？',at:Date.now()-1000}],learnedStyle:'学习样例可能含有问题'});
 const messages=bodies.at(-1).messages;
 assert(messages[0].content.includes(c.role));assert(messages[0].content.includes(TURN_TAKING_RULES));assert(messages.some(m=>m.role==='system'&&m.content.includes(TURN_TAKING_REMINDER)));
 assert(messages.some(m=>m.role==='assistant'&&m.content==='今天过得怎么样？'));assert.equal(JSON.stringify(c),before);assert.equal(ai.turns.at(-1).reply,'在呢');ai.dispose();
});
test('policy applies to a group speaker and keeps required questions intact',async t=>{
 const {ai,bodies}=harness(t,{name:'温迪',role:'保留人格',paused:false,naturalDialogue:true},'你说的是哪份文件？');
 await ai.send('帮我分析一下',{speaker:'test-member',speakerName:'测试成员'});
 assert(bodies[0].messages[0].content.includes(TURN_TAKING_RULES));assert.match(ai.turns.at(-1).reply,/哪份文件[？?]/);ai.dispose();
});
test('question content requested by the user is never stripped',async t=>{
 const {ai}=harness(t,{name:'温迪',role:'保留人格',paused:false,naturalDialogue:true},'你为什么喜欢音乐？');
 await ai.send('帮我写一个采访问题');assert.match(ai.turns.at(-1).reply,/为什么喜欢音乐[？?]/);ai.dispose();
});
test('legacy context and learned examples do not reintroduce optional questioning',()=>{
 assert(!CONTEXT_RULES.includes('可以顺势反问'));assert(!GROUP_CONTEXT_RULES.includes('打趣、反问'));
 assert.match(buildHint([20,15,18,3,0,5]),/不学习或增加追问、反问的频率/);
 assert.match(exampleHint([{input:'你好',reply:'你最近好吗？'}]),/提问必须符合通用接话/);
});

test('semantic editing commits only reviewed reply and retains the task',async t=>{
 const {ai,bodies}=harness(t,{name:'温迪',role:'保留人格',replyTurnReview:true,paused:false},['听得到，想聊什么','{"decision":"revise","needsInformation":false,"questionUse":"none","stateSources":[],"issue":"question","reply":"听得到"}','{"decision":"pass","needsInformation":false,"questionUse":"none","stateSources":[],"issue":"none","reply":""}']);
 await ai.send('信号还好吧');assert.equal(bodies.length,3);assert.equal(ai.turns.at(-1).reply,'听得到');assert.equal(ai.turns.length,1);assert.match(bodies[1].messages[0].content,/质量检查器/);ai.dispose();
});
test('review receives actual document and quote context, not just the short caption',async t=>{
 const {ai,bodies}=harness(t,{name:'温迪',role:'保留人格',replyTurnReview:true,paused:false},['第二段前提不足','{"decision":"pass","needsInformation":false,"questionUse":"none","stateSources":[],"issue":"none","reply":""}']);
 await ai.send('检查第二段',{documentObservation:{ok:true,text:'第一段。第二段声称A就一定B。'},documentName:'test.docx',quote:{text:'帮我检查论证',sender:'test'}});
 assert.match(bodies[1].messages[1].content,/第二段声称/);assert.equal(ai.turns.at(-1).reply,'第二段前提不足');ai.dispose();
});
test('failed review never commits unreviewed question and releases pending request',async t=>{
 const {ai}=harness(t,{name:'温迪',role:'保留人格',replyTurnReview:true,paused:false},['今天过得怎么样','invalid']);
 await assert.rejects(ai.send('晚上好'),{code:'response_invalid'});assert.equal(ai.turns.length,0);assert.equal(ai.pending,null);ai.dispose();
});
test('review receives original timestamps and observations, not retrieval messages as recent speakers',async t=>{
 const {ai,bodies}=harness(t,{name:'温迪',role:'保留人格',replyTurnReview:true,paused:false},['晚上好，今天也见面了','{"decision":"pass","needsInformation":false,"questionUse":"none","stateSources":[],"issue":"none","reply":""}']);
 await ai.send('晚上好',{persistedRecent:[{role:'user',status:'received',content:'在家写作业',at:Date.now()-58*3600000}],memoryReference:{memories:['喜欢音乐'],summary:'上次正在做作业',history:['过去的资料']}});
 assert.equal(bodies.length,2);assert.match(bodies[1].messages[0].content,/质量检查器/);
 const review=JSON.parse(bodies[1].messages[1].content);assert.deepEqual(review.recent,[]);assert(!JSON.stringify(review).includes('在家写作业'));assert(!JSON.stringify(review).includes('过去的资料'));ai.dispose();
});
test('review preserves necessary clarification and user-requested questions',async()=>{
 const {qualityGate:reviewTurn}=require('../app/ai/quality-gate.cjs');
 for(const draft of ['需要查哪个城市？','你为什么开始写歌？','console.log("?")']){
  const value=await reviewTurn({draft,current:'任务',request:async()=>({choices:[{message:{content:'{"decision":"pass","needsInformation":false,"questionUse":"requested","stateSources":[],"issue":"none","reply":""}'}}]}),body:{model:'test'},timeoutMs:1000});assert.equal(value,draft);
 }
});

const plainLesson='奇函数的图像绕原点转半圈以后，会和原来的图像重合。先看定义域是否关于原点对称。再看相反的输入是否总能得到相反的输出。';
test('a prose definition uses conversational bubbles when enabled even while tutoring',async t=>{
 for(const smallBubbles of [true,false]){
  const {ai,bodies}=harness(t,{name:'温迪',naturalDialogue:true,smallBubbles,replyTurnReview:true},[plainLesson,JSON.stringify({verdict:'answer',stateSources:[],reply:''})]);
  await ai.send('帮我复习奇函数的概念');const turn=ai.turns[0];assert.equal(turn.parts.length,smallBubbles?3:1);assert.equal(bodies.length,2);ai.dispose();
 }
});
test('an actual formula in a short follow-up gets longer bubbles with either toggle setting',async t=>{
 const sentence='我们先把相反的输入分别代入 f(x) = x² + 1，得到相同的值，再用定义检查两边。';
 for(const smallBubbles of [true,false]){
  const {ai,bodies}=harness(t,{name:'温迪',naturalDialogue:true,smallBubbles},sentence.repeat(10));
  await ai.send('那这个呢');const turn=ai.turns[0];
  assert.equal(turn.lengthTarget,150);assert(turn.parts.length>=3&&turn.parts.length<10);
  assert(turn.parts.every(p=>p.includes('f(x) = x² + 1')&&Array.from(p).length<=150));assert.equal(bodies.length,1);ai.dispose();
 }
});
test('asking about formulas can still get a prose-only explanation in small bubbles',async t=>{
 const {ai}=harness(t,{name:'温迪',naturalDialogue:true,smallBubbles:true},plainLesson);
 await ai.send('帮我复习这个公式的概念，不用写式子');assert.equal(ai.turns[0].parts.length,3);ai.dispose();
});

test('a follow-up can deliver literal Python without the user restating that it is code',async t=>{
 const fence=String.fromCharCode(96).repeat(3);
 const short=fence+'python\ndef twice(x):\n    return x * 2\n'+fence;
 const long=fence+'python\ndef sample():\n'+Array.from({length:65},(_,i)=>'    step_'+i+' = '+i+'  # keep indentation').join('\n')+'\n'+fence;
 for(const [message,draft] of [['那这个呢',short],['那另一种写法呢',long]]){
  const {ai,bodies}=harness(t,{name:'温迪',naturalDialogue:true,smallBubbles:true},draft);
  await ai.send(message);const turn=ai.turns[0];assert.equal(turn.reply,draft);assert.equal(turn.parts.join(''),draft);assert(turn.parts.every(part=>Buffer.byteLength(part)<=900));
  if(draft===short)assert.deepEqual(turn.parts,[draft]);else assert(turn.parts.slice(0,-1).every(part=>part.endsWith('\n')));
  assert.equal(bodies.length,1);ai.dispose();
 }
});
test('a fenced math answer still gets the formula layout',async t=>{
 const fence=String.fromCharCode(96).repeat(3),equation=fence+'math\nf(x) = x² + 1\n'+fence;
 const draft='先把横坐标取反。'.repeat(13)+'\n'+equation+'\n'+'比较两个对应点。'.repeat(17);
 const {ai}=harness(t,{name:'温迪',naturalDialogue:true,smallBubbles:true},draft);
 await ai.send('这道数学题怎么求');const turn=ai.turns[0];assert.equal(turn.lengthTarget,150);assert(turn.parts.length>=2);assert(turn.parts.some(p=>p.includes(equation)));ai.dispose();
});
