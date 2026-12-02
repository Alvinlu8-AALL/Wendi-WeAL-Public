'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {GroupScene}=require('../app/wechat-native/group-scene.cjs');
const {incomingRow,WercTransport}=require('../app/wechat-native/werc-transport.cjs');
const {createMemoryManager}=require('../app/memory/manager.cjs');
const room='room@chatroom',opts={account:'bot',scope:'all',groups:true,private:true,name:'温迪'};
test('named and mentioned messages receive the same current room snapshot as sampled turns',t=>{
 const scene=new GroupScene(),now=Date.now();t.after(()=>scene.clear());
 scene.observe({chatId:room,senderId:'bob',text:'今天我们换成讨论联网功能了',at:now-1000,key:'first'},'grant',false,now-1000);
 for(const [text,metadata,trigger] of [['温迪你真聪明','','name'],['这个确实有用','<msgsource><atuserlist>bot</atuserlist></msgsource>','mention']]){
  const row={position:1,payload:{schema_version:3,account_id:'slot',sender_id:'bot',target_id:room,route:{conversation:room,receiver:'bot',sender:'alice'},observed_at:new Date(now).toISOString(),message:{native_message_id:String(trigger==='name'?11:12),message_type:1,text,metadata}}};
  const e=incomingRow(row,'slot',opts,now,()=>5,undefined,(v,pick)=>scene.observe(v,'grant',pick,now));
  assert.equal(e.groupTrigger,trigger);assert.match(e.groupScene[0].content,/联网功能/);
  assert(!JSON.stringify(e.groupScene).includes('bob'));
  let observed=false;incomingRow(row,'slot',opts,now,()=>0,undefined,()=>{observed=true;return [];});assert(observed,'explicit-only rooms also receive scoped live context');
 }
});
test('bound queued bubbles enter live context once, failed and unbound messages never do',async()=>{
 const w=new WercTransport('unused');w.accountId='slot';w.options=opts;w.groupSceneGrant=id=>id===room?'grant':null;
 const now=Date.now();let state='unknown',evidence='native_queued';
 w.api={sendText:async()=>({data:{state,evidence,metadata:{id:randomUUID(),account_id:'slot'}}})};
 w.permits.set('7',{chatId:room,sourceKey:'event',at:now,next:0});
 for(let part=0;part<2;part++)await w.request('send-part',{messageId:'7',text:['我刚查到新版公告','网址在这里'][part],partIndex:part,partCount:3},0,{bindReceipt(){}});
 state='rejected';await w.request('send-part',{messageId:'7',text:'不应进入上下文',partIndex:2,partCount:3},0,{bindReceipt(){}});
 const rows=w.scene.observe({chatId:room,senderId:'alice',text:'那这个改动呢',at:Date.now(),key:'next'},'grant',true);
 assert.equal(rows.length,1);assert.equal(rows[0].status,'submitted');assert.equal(rows[0].content,'我刚查到新版公告\n网址在这里');
 state='unknown';w.permits.set('8',{chatId:room,sourceKey:'event8',at:now,next:0});
 await w.request('send',{messageId:'8',text:'没有保存回执的内容'});
 assert.equal(w.scene.rooms.get(room).rows.filter(x=>x.role==='assistant').length,1);
 const changed=w.scene.observe({chatId:room,senderId:'alice',text:'权限改变',at:Date.now(),key:'new'},'newgrant',true);
 assert.deepEqual(changed,[]);await w.stop();
});
test('group preparation prioritizes fresh room dialogue and leaves archive retrieval on demand',async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'wendi-live-group-'));fs.writeFileSync(path.join(root,'public-binding.dpapi'),Buffer.from('TEST_ONLY_BINDING'));
 const now=Date.now(),calls=[],old={id:'old',role:'user',status:'received',at:now-86400000,content:'前一天的找歌任务'},fresh={id:'fresh',role:'user',status:'received',at:now-1000,content:'正在讨论新版本'};
 const safeStorage={decryptString:()=>JSON.stringify({account:'bot'})};
 const manager=createMemoryManager({dataDir:root,safeStorage,getStatus:()=>({connected:true,permissions:{chats:[{id:room,kind:'group',enabled:true}]}}),makeMemoryTransport:()=>({async close(){},async request(op){calls.push(op);if(op==='open_space')return 'cid';if(op==='reply_language')return null;if(op==='revision')return 0;if(op==='recent')return [old,fresh];if(op==='append')return 'mid';throw Error('unexpected '+op);}})});
 t.after(async()=>{await manager.close();fs.rmSync(root,{recursive:true,force:true});});
 const item={kind:'group',groupTrigger:'name',chatId:room,senderId:'alice',messageId:'m1',text:'温迪，现在好用了',receivedAtMs:now};
 const first=await manager.prepare(item);assert.deepEqual(first.recent,[fresh]);assert.deepEqual(first.reference,{memories:[],summary:'',history:[]});
 const scene=[{role:'assistant',status:'submitted',content:'已换到现在这版',at:now-300}];
 const second=await manager.prepare({...item,messageId:'m2',groupScene:scene});assert.deepEqual(second.recent,scene);
 const empty=await manager.prepare({...item,messageId:'m3',groupScene:[]});assert.deepEqual(empty.recent,[],'an empty current scene must not resurrect sparse older replies');
 assert(!calls.includes('search'));assert(!calls.includes('read_memory'));
});
