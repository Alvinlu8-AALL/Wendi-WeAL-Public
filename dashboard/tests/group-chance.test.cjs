'use strict';
const {test}=require('node:test'), assert=require('node:assert/strict');
const fs=require('node:fs'), os=require('node:os'), path=require('node:path');
const {ChatAccess}=require('../app/wechat-native/access.cjs');
const {incomingRow}=require('../app/wechat-native/werc-transport.cjs');
const opts={account:'bot',peer:'alice',name:'温迪',scope:'all',groups:true,private:true};
const room='class@chatroom', other='music@chatroom', now=Date.now();
function envelope(id,text,group=room,sender='alice'){
 return {position:9,payload:{schema_version:3,account_id:'slot',sender_id:'bot',target_id:group,
  route:{conversation:group,receiver:'bot',sender},observed_at:new Date(now).toISOString(),
  message:{native_message_id:String(id),message_type:1,text}}};
}
test('chance settings persist per authorized group and reset on revocation',t=>{
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'wendi-chance-'));
 t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
 const open=()=>new ChatAccess({directory,account:'bot',tester:'alice',defaultMode:'all'});
 let acl=open();const percent=(id,n)=>acl.change('chance',{id,percent:n});
 assert.equal(acl.groupChance(room),0);assert.throws(()=>percent(room,100));
 acl.change('grant',{id:room,kind:'group'});const ticket=acl.ticket(room,'group');
 for(const n of [-1,101,0.5,'5',null])assert.throws(()=>percent(room,n));
 percent(room,17);assert.equal(acl.ticket(room,'group'),ticket);
 acl=open();assert.equal(acl.groupChance(room),17);assert.equal(acl.groupChance(other),0);
 percent(room,0);assert.equal(acl.snapshot().chats.find(r=>r.id===room).preferredChance,17);
 percent(room,35);acl.change('revoke',{id:room,kind:'group'});assert.throws(()=>percent(room,1));
 acl.change('grant',{id:room,kind:'group'});assert.equal(acl.groupChance(room),0);
});
test('sampling is stable per message, ignores other groups and media, preserves explicit triggers',()=>{
 const parse=(r,n,options=opts)=>incomingRow(r,'slot',options,now,id=>id===room?n:0);
 const text='刚才那个推导，我终于看懂了',r=envelope(111,text);
 assert.equal(parse(r,0),null);assert.equal(parse(r,100).groupTrigger,'probability');assert.equal(parse(r,100).text,text);
 assert.equal(parse(envelope(112,'温迪怎么看'),0).groupTrigger,'name');
 r.payload.message.metadata='<msgsource><atuserlist>bot</atuserlist></msgsource>';
 assert.equal(parse(r,0).groupTrigger,'mention');delete r.payload.message.metadata;
 for(const n of [undefined,-1,'100',101])assert.equal(parse(r,n),null);
 assert.equal(parse(envelope(113,text,other),100),null);
 assert.equal(parse(envelope(114,text,room,'bot'),100),null);
 for(const o of [{...opts,scope:'tester'},{...opts,groups:false}])assert.equal(parse(r,100,o),null);
 assert.equal(parse({...r,card:{kind:'quote',text:'同意'}},100),null);
 r.payload.message.message_type=3;assert.equal(parse(r,100),null);
 let count=0;for(let i=1;i<=2000;i++){const m=envelope(i,text);const selected=!!parse(m,20);
  m.position++;assert.equal(!!parse(m,20),selected);count+=Number(selected);}
 assert(count>310&&count<490);
});

test('unselected ordinary group text contributes only short-lived live context inside the same enabled group',t=>{
 const {GroupScene,WINDOW_MS}=require('../app/wechat-native/group-scene.cjs');
 const scene=new GroupScene();t.after(()=>scene.clear());let grant='first';
 const feed=(id,body,author,percent,group=room,at=now)=>{
  const item=envelope(id,body,group,author);item.payload.observed_at=new Date(at).toISOString();
  return incomingRow(item,'slot',opts,at,()=>percent,undefined,(v,selected)=>scene.observe(v,grant,selected,at));
 };
 let id=1;while(incomingRow(envelope(id,'test'),'slot',opts,now,()=>1))id++;
 assert.equal(feed(id,'群里刚改了回复条件','bob',1),null);
 feed(9000,'别的群讨论买书','bob',100,other);
 const first=feed(9001,'不是改了提示词','alice',100);
 assert.equal(first.groupScene.length,1);assert.match(first.groupScene[0].content,/群友1.*改了回复条件/);
 assert(!JSON.stringify(first.groupScene).includes('bob'));assert(!JSON.stringify(first.groupScene).includes('买书'));
 const next=feed(9002,'那是怎么改的','alice',100);
 assert.match(next.groupScene.at(-1).content,/当前发言人.*提示词/);
 assert.deepEqual(feed(9003,'？','alice',100,room,now+WINDOW_MS+1000).groupScene,[]);
 grant='second';assert.deepEqual(feed(9004,'新权限','bob',100,room,now+WINDOW_MS+2000).groupScene,[]);
 scene.clear(room);assert.deepEqual(feed(9005,'新会话','alice',100,room,now+WINDOW_MS+3000).groupScene,[]);
});
