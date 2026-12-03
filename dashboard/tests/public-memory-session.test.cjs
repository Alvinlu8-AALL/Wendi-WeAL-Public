'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createMemoryManager}=require('../app/memory/manager.cjs');
const {MemoryTransport}=require('../app/memory/transport.cjs');
const python=process.env.WENDI_TEST_PYTHON||path.join(__dirname,'../app/wechat-native/runtime/python.exe');
test('public binding, SQLite session boundary, and archived-message permissions',{skip:!fs.existsSync(python)&&'provide the packaged Python runtime'},async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'public-session-'));
 const dir=path.join(root,'聊天记忆'),chat='sample-peer';
 fs.writeFileSync(path.join(root,'public-binding.dpapi'),'test fixture');
 const manager=createMemoryManager({dataDir:root,safeStorage:{decryptString:()=>JSON.stringify({account:'sample-bot'})},
  makeMemoryTransport:options=>new MemoryTransport({...options,python}),
  getStatus:()=>({connected:true,permissions:{mode:'authorized',chats:[{kind:'private',id:chat,enabled:true}]}})});
 t.after(async()=>{await manager.close();fs.rmSync(root,{recursive:true,force:true});});
 const at=Date.now(),base={kind:'private',chatId:chat,senderId:chat};
 const previous=await manager.prepare({...base,messageId:'first',text:'上次讨论的是地图配色',receivedAtMs:at-4*86400000});
 const worker=new MemoryTransport({directory:dir,python});
 try{for(let i=0;i<31;i++)await worker.request('append',{cid:previous.cid,external_id:'new-'+i,role:'user',sender:chat,content:'本轮讨论园艺 '+i,at:at+i*60000,status:'received'});}
 finally{await worker.close();}
 const ordinary=await manager.prepare({...base,messageId:'ordinary',text:'我昨天去了公园，你呢？',receivedAtMs:at+31*60000});
 assert.deepEqual(ordinary.reference.history,[]);assert(ordinary.recent.some(row=>row.content.includes('园艺')));
 await assert.rejects(manager.agentTools(ordinary,()=>{}).run([{tool:'search_history',args:{query:'配色'}}]),/history_not_requested/);
 const recall=await manager.prepare({...base,messageId:'recall',text:'上回我们聊了什么',receivedAtMs:at+32*60000});
 assert(recall.reference.history.some(s=>s.includes('地图配色')));assert(!recall.reference.history.some(s=>s.includes('园艺')));
});
