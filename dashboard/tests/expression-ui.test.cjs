const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
test('expression page exposes editing, privacy approval, management and separate comparison without seeding persona',async()=>{
 const calls=[];const ctx={config:{personaId:"wendi",name:"温迪"},window:{desktopBridge:{examples:{action:async(action)=>{calls.push(action);return {ok:true,rows:[]};}}}},renderExpression(){},bind(){},render(){},location:{hash:'#other'},heading:(a,b,c)=>b+c,card:(a,b)=>a+b,field:(a,b)=>a+b,esc:s=>String(s),$:()=>null,document:{querySelectorAll:()=>[]},toast(){},confirm:()=>false};
 vm.createContext(ctx);vm.runInContext(fs.readFileSync(path.join(__dirname,'../app/expression-ui.js'),'utf8'),ctx);await new Promise(r=>setImmediate(r));
 ctx.renderExpression();await new Promise(r=>setImmediate(r));const html=ctx.renderExpression();for(const s of ['expressionForm','exampleInput','exampleReply','shared','enabled','导出我的语料','导入 TXT / JSON','comparisonConsent'])assert(html.includes(s));
 assert.deepEqual(calls,['list']);ctx.window.WendiExpression.capture({text:'你好',reply:'你好呀'});assert.equal(ctx.location.hash,'expression');
 const captured=ctx.renderExpression();assert(captured.includes('你好呀'));assert(!captured.includes('name="enabled" checked'));assert(!captured.includes('name="shared" checked'));
});
test('all renderer scripts parse as complete scripts, including chained bootstrap loading',()=>{
 for(const file of ['app.js','bootstrap.js','expression-ui.js','ai/ui.js','wechat-native/ui.js'])new vm.Script(fs.readFileSync(path.join(__dirname,'../app',file),'utf8'));
 const boot=fs.readFileSync(path.join(__dirname,'../app/bootstrap.js'),'utf8');assert(boot.includes("expression.src='expression-ui.js'"));
});
