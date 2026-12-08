const {test}=require('node:test'),assert=require('node:assert/strict');
const {createAiManager}=require('../app/ai/manager.cjs');
test('comparison requires approval, isolates two fresh histories and counts both requests without saving settings',async()=>{
 const made=[],requests=[],config={role:'珍贵的温迪人设'};
 const make=options=>{const c={...options,connection:{provider:'ofm-desktop',baseUrl:'http://127.0.0.1:18900/v1',model:'nvidia/nemotron-3.5-lightning:free'},secret:'fake-only',turns:[],attempts:0,requestLimit:options.requestLimit||20,modelEfforts:new Map(),load(){},configure(p){assert.equal(p.remember,false);assert.equal(p.consent,true);},summary(){return {attempts:this.attempts};},dispose(){},async send(input){this.attempts++;requests.push({input,references:this.getExamples(input),previous:this.turns.length,limit:this.requestLimit});this.turns.push({reply:'你好呀，我叫温迪'});}};made.push(c);return c;};
 const manager=createAiManager({dataDir:__dirname,safeStorage:{},getConfig:()=>config,getExamples:()=>[{input:'你是谁',reply:'你好呀，我叫温迪'}],createClient:make});
 assert.equal((await manager.action('compare-style',{text:'你是谁'})).ok,false);assert.equal(requests.length,0);
 made[0].turns=[{text:'既有私人对话',reply:'保留'}];const r=await manager.action('compare-style',{text:'你是谁',consent:true});
 assert(r.ok);assert.equal(r.results.length,2);assert.equal(requests[0].references.length,0);assert.equal(requests[1].references.length,1);
 assert(requests.every(x=>x.previous===0&&x.limit===1));assert.equal(made[0].attempts,2);assert.equal(made[0].turns[0].text,'既有私人对话');assert.equal(config.role,'珍贵的温迪人设');manager.dispose();
});

test('official DeepSeek comparison supports reviewed replies with bounded requests',async()=>{
 const made=[],requests=[],config={role:'珍贵的温迪人设'};
 const make=options=>{const c={...options,connection:{provider:'deepseek',baseUrl:'https://api.deepseek.com',model:'deepseek-flash'},secret:'fake-only',turns:[],attempts:0,requestLimit:options.requestLimit||20,modelEfforts:new Map(),load(){},configure(p){assert.equal(p.remember,false);assert.equal(p.consent,true);},summary(){return {attempts:this.attempts};},dispose(){},async send(input){this.attempts++;requests.push({input,references:this.getExamples(input),previous:this.turns.length,limit:this.requestLimit});this.turns.push({reply:'你好呀，我叫温迪'});}};made.push(c);return c;};
 const manager=createAiManager({dataDir:__dirname,safeStorage:{},getConfig:()=>config,getExamples:()=>[{input:'你是谁',reply:'你好呀，我叫温迪'}],createClient:make});
 assert.equal((await manager.action('compare-style',{text:'你是谁'})).ok,false);assert.equal(requests.length,0);
 made[0].turns=[{text:'既有私人对话',reply:'保留'}];const r=await manager.action('compare-style',{text:'你是谁',consent:true});
 assert(r.ok);assert.equal(r.results.length,2);assert.equal(requests[0].references.length,0);assert.equal(requests[1].references.length,1);
 assert(requests.every(x=>x.previous===0&&x.limit>1&&x.limit<=12));assert.equal(made[0].attempts,2);assert.equal(made[0].turns[0].text,'既有私人对话');assert.equal(config.role,'珍贵的温迪人设');manager.dispose();
});
