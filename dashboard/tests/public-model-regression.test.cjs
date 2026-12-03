'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{EventEmitter}=require('node:events');
const {AiClient,settings}=require('../app/ai/client.cjs');
function fixture(t,provider,statuses){
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'wendi-public-model-'));t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));const calls=[];
 const transport={request(url,options,respond){const q=new EventEmitter();q.destroy=()=>{};q.end=raw=>{calls.push({url,body:JSON.parse(raw)});queueMicrotask(()=>{const r=new EventEmitter();r.statusCode=statuses.shift()??200;r.headers={};r.destroy=()=>{};respond(r);r.emit('data',Buffer.from(JSON.stringify(r.statusCode===200?{choices:[{message:{content:'惯性是物体保持原有运动状态的性质'},finish_reason:'stop'}],usage:{prompt_tokens:10,completion_tokens:8}}:{error:{message:'private-error-not-for-logs'}})));r.emit('end');});};return q;}};
 const ai=new AiClient({directory,transport,safeStorage:{isEncryptionAvailable:()=>true,encryptString:s=>Buffer.from(s),decryptString:b=>b.toString()},getConfig:()=>({name:'温迪',role:'测试人格',paused:false})});
 ai.configure({provider,baseUrl:'https://example.invalid/v1',model:provider==='deepseek'?'deepseek-flash':'example-model',key:'TEST_ONLY_NOT_REAL',remember:false,consent:true,retryCount:5});t.after(()=>ai.dispose());return {ai,calls};
}
test('public OpenAI generation uses its own endpoint and completion budget with tools, and retries transient failure once',async t=>{
 const {ai,calls}=fixture(t,'openai',[503,200]);await ai.send('上次我们讨论过什么物理现象',{persistedRecent:[],readTools:{run:async()=>({})}});
 assert.equal(calls.length,2);assert(calls.every(c=>c.url==='https://api.openai.com/v1/chat/completions'));assert(calls[0].body.tools?.length);assert.equal(calls[0].body.max_tokens,undefined);assert.equal(calls[0].body.max_completion_tokens,2048);assert.deepEqual(calls[0],calls[1]);assert.equal(ai.lastDiagnostic.requests,2);
});
test('public compatible connection exhausts five retries without switching provider or appending duplicate turns',async t=>{
 const {ai,calls}=fixture(t,'custom',[503,502,504,500,503,200]);await ai.send('解释一下惯性',{persistedRecent:[]});assert.equal(calls.length,6);assert.equal(ai.turns.length,1);assert(calls.every(c=>c.url==='https://example.invalid/v1/chat/completions'));assert.equal(ai.lastDiagnostic.relayRetriesUsed,5);
});
test('public default and malformed retry configuration, HTTPS and official endpoints remain protected',()=>{
 const c={provider:'openai',baseUrl:'https://wrong.invalid',model:'example-model'};assert.equal(settings(c).baseUrl,'https://api.openai.com/v1');assert.equal(settings(c).retryCount,5);assert.throws(()=>settings({...c,retryCount:6}));assert.throws(()=>settings({provider:'custom',baseUrl:'http://example.invalid/v1',model:'example-model'}));
});
test('invalid credentials do not retry or generate a successful turn',async t=>{const {ai,calls}=fixture(t,'deepseek',[401,200]);await assert.rejects(ai.send('解释一下惯性'));assert.equal(calls.length,1);assert.equal(ai.turns.length,0);});
