'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {stripDetachedDirections,expressionSignals}=require('../app/ai/chat-expression.cjs');
const {qualityGate}=require('../app/ai/quality-gate.cjs');
const {sanitizePunctuation}=require('../app/ai/punctuation.cjs');
test('gesture annotations are removed before punctuation can expose them as bare text',()=>{
 for(const raw of ['314，记下了 挑眉','314，记下了[挑眉]','314，记下了（微微挑眉）','挑眉，314，记下了','314，记下了 *轻笑*']){
  const result=stripDetachedDirections(raw,{input:'帮我记一下314'});
  assert.equal(result,'314，记下了');
  assert(!sanitizePunctuation(result,{wechatFaces:true}).includes('挑眉'));
 }
 assert.equal(stripDetachedDirections('[挑眉]',{input:'好耶'}),'');
 for(const face of ['[微笑]','[捂脸]','[发呆]','[皱眉]'])assert.equal(stripDetachedDirections('好呀'+face,{input:'嗯'}),'好呀'+face);
});
test('ordinary prose, technical literals, translation and requested creative actions are preserved',()=>{
 for(const [input,reply] of [
  ['这是什么意思','挑眉表示惊讶'],['翻译挑眉','挑眉'],['写一段小说','他微微挑眉，放下茶杯'],
  ['解释这段Python代码','print("[挑眉]")'],['你看到他的反应了吗','他挑眉示意我往旁边看'],
  ['这种心情正常吗','这种心情很正常'],['日语怎么说挑眉','眉を上げる']]){
  assert.equal(stripDetachedDirections(reply,{input}),reply);assert(!expressionSignals(reply,{input}).emotionVerdict);
 }
 for(const reply of ['这也太折腾了','那一段确实挺难受的','笑到一半突然被刀了','你笑了我也想笑'])assert.deepEqual(expressionSignals(reply,{input:'哈哈哈哈'}),{detachedDirection:false,emotionVerdict:false});
});
test('empty emotion verdict variants require rewriting, not merely deleting a forbidden word',async()=>{
 const drafts=['这心情很真实','原来是又想笑又难过，这种感觉很有共鸣','你又开心又失落，这份情绪值得被看见','这反差还挺真实的'];
 for(const draft of drafts){
  assert(expressionSignals(draft,{input:'有点难过，刚才又笑了'}).emotionVerdict);
  let calls=0;
  const result=await qualityGate({current:'有点难过，刚才又笑了',draft,body:{model:'test'},request:async body=>{
   calls++;assert(body.messages[0].content.includes('审核发现时应删去'));
   return {choices:[{message:{content:JSON.stringify(calls===1?{decision:'revise',needsInformation:false,questionUse:'none',stateSources:[],issue:'template',reply:'刚笑出来就被刀了'}:{decision:'pass',needsInformation:false,questionUse:'none',stateSources:[],issue:'none',reply:''})}}]};
  }});
  assert.equal(result,'刚笑出来就被刀了');assert.equal(calls,2);
 }
});
test('a reviewer cannot repeatedly approve the same explicit defect',async()=>{
 let calls=0;await assert.rejects(qualityGate({current:'有点伤感哈哈',draft:'这心情很真实',body:{model:'test'},request:async()=>{calls++;return {choices:[{message:{content:JSON.stringify({decision:'pass',needsInformation:false,questionUse:'none',stateSources:[],issue:'none',reply:''})}}]};}}),{code:'response_invalid'});
 assert.equal(calls,2);
});

test('laughter repetition uses only this conversation recent assistant turns, not user laughs or stale replies',()=>{
 const now=Date.now(),own=content=>({role:'assistant',content,at:now-1000});
 const testSignal=recent=>expressionSignals('哈哈，那就定啦',{input:'可以',recent,now}).repetitiveLaughter===true;
 assert(testSignal([own('哈哈好呀'),own('我也这么想'),own('哈哈哈，这可真巧')]));
 assert(!testSignal([own('哈哈好呀')]));
 assert(!testSignal([{role:'user',content:'哈哈哈',at:now-1000},own('哈哈好呀')]));
 assert(!testSignal([own('哈哈好呀'),{...own('哈哈'),at:now-3600000}]));
 assert(!testSignal([own('哈哈'),{...own('哈哈'),at:now+10000}]));
 assert(!expressionSignals('那就定啦',{input:'可以',recent:[own('哈哈'),own('哈哈')],now}).repetitiveLaughter);
 assert(!expressionSignals('哈哈',{input:'请原样引用哈哈',recent:[own('哈哈'),own('哈哈')],now}).repetitiveLaughter);
});

test('a repeated laughter draft must be rewritten without replacing it with a fixed catchphrase',async()=>{
 const now=Date.now(),recent=[{role:'assistant',content:'哈哈，好呀',at:now-2000},{role:'assistant',content:'哈哈哈，巧了',at:now-1000}];
 let calls=0;const result=await qualityGate({current:'可以',draft:'哈哈，那就定啦',recent,now,body:{model:'test'},request:async body=>{
  const input=JSON.parse(body.messages[1].content);assert(body.messages[0].content.includes('不把“哈哈”当默认'));
  if(calls++===0){assert.equal(input.signals.repetitiveLaughter,true);return {choices:[{message:{content:JSON.stringify({decision:'revise',needsInformation:false,questionUse:'none',stateSources:[],issue:'repetition',reply:'那就定啦'})}}]};}
  assert(!input.signals.repetitiveLaughter);return {choices:[{message:{content:JSON.stringify({decision:'pass',needsInformation:false,questionUse:'none',stateSources:[],issue:'none',reply:''})}}]};
 }});assert.equal(result,'那就定啦');assert.equal(calls,2);
});
