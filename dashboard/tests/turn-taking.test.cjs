const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {EventEmitter}=require('node:events');
const {AiClient}=require('../app/ai/client.cjs');
const {TURN_TAKING_RULES,TURN_TAKING_REMINDER}=require('../app/ai/turn-taking.cjs');
const {CONTEXT_RULES,GROUP_CONTEXT_RULES}=require('../app/ai/context.cjs');
const {buildHint}=require('../app/ai/learned-style.cjs');
const {exampleHint}=require('../app/ai/style-examples.cjs');
function harness(t,config,reply){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'wendi-turn-taking-'));t.after(()=>{assert.equal(path.dirname(path.resolve(dir)),path.resolve(os.tmpdir()));assert(path.basename(dir).startsWith('wendi-turn-taking-'));fs.rmSync(dir,{recursive:true,force:true});});
 const bodies=[];const transport={request(url,options,callback){const req=new EventEmitter();req.destroy=()=>{};req.end=wire=>{bodies.push(JSON.parse(wire));queueMicrotask(()=>{const res=new EventEmitter();res.statusCode=200;res.destroy=()=>{};callback(res);res.emit('data',Buffer.from(JSON.stringify({choices:[{message:{content:Array.isArray(reply)?reply[Math.min(bodies.length-1,reply.length-1)]:reply},finish_reason:'stop'}]})));res.emit('end');});};return req;}};
 const ai=new AiClient({directory:dir,safeStorage:{isEncryptionAvailable:()=>false},getConfig:()=>config,transport,timeoutMs:1000});
 ai.configure({provider:'custom',baseUrl:'https://test.invalid/v1',model:'test',key:'test-only-key',remember:false,consent:true});return {ai,bodies};
}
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
 const review=JSON.parse(bodies[1].messages[1].content);assert.equal(review.recent.length,1);assert.equal(review.recent[0].content,'在家写作业');assert.equal(review.recent[0].currentStateEvidence,false);assert(!JSON.stringify(review.recent).includes('过去的资料'));ai.dispose();
});
test('review preserves necessary clarification and user-requested questions',async()=>{
 const {qualityGate:reviewTurn}=require('../app/ai/quality-gate.cjs');
 for(const draft of ['需要查哪个城市？','你为什么开始写歌？','console.log("?")']){
  const value=await reviewTurn({draft,current:'任务',request:async()=>({choices:[{message:{content:'{"decision":"pass","needsInformation":false,"questionUse":"requested","stateSources":[],"issue":"none","reply":""}'}}]}),body:{model:'test'},timeoutMs:1000});assert.equal(value,draft);
 }
});
