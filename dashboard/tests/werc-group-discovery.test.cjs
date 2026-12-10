'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { WercTransport, incomingRow } = require('../app/wechat-native/werc-transport.cjs');
const { createWercClient } = require('../app/wechat-native/werc-client.cjs');
const { ChatAccess } = require('../app/wechat-native/access.cjs');
const { SendJournal } = require('../app/wechat-native/send-journal.cjs');
const { observedGroup } = require('../app/wechat-native/werc-groups.cjs');
const opts = {account:'my_bot', scope:'all', groups:true, name:'温迪'}, id='newroom@chatroom', now=Date.now();
function row(text='你好', metadata=null) {
  return {position:4,payload:{schema_version:3,account_id:'slot',sender_id:'my_bot',target_id:id,
    observed_at:new Date(now).toISOString(),route:{conversation:id,sender:id,receiver:'my_bot'},
    message:{text:'alice:\n'+text,metadata,native_message_id:'120',message_type:1}}};
}
const mention='<msgsource><atuserlist><![CDATA[my_bot,other]]></atuserlist></msgsource>';
test('native mention targets the logged-in account, not Wendy or ウェンティ display text',()=>{
  for(const name of ['温迪','测试角色','ウェンティ']) {
    const options={...opts,name};
    const trigger=(text,source)=>incomingRow(row(text,source),'slot',options,now)?.groupTrigger;
    assert.equal(trigger('@ウェンティ 你怎么看',mention),'mention');
    assert.equal(trigger('@改名后的账号 你怎么看',mention),'mention');
    assert.equal(trigger(`@另一个 ${name}\u2005你好`,mention.replace('my_bot,other','someone_else')),undefined);
    assert.equal(trigger(`@其他 人\u2005${name}，你也来看看`,null),'name');
    for(const text of [`@${name} 你好`,`＠${name} 你好`,`@ ${name} 你好`,`＠　${name} 你好`]) {
      assert.equal(trigger(text,null),undefined);
      assert.equal(trigger(text,mention.replace('my_bot,other','someone_else')),undefined);
    }
    assert.equal(trigger(`${name}，你好`,null),'name');
    assert.equal(trigger('你好',null),undefined);
  }
});
test('real account mentions work without the persona name; typed, quoted, ambiguous and foreign mentions do not',()=>{
  const trigger=(t,m)=>incomingRow(row(t,m),'slot',opts,now)?.groupTrigger;
  assert.equal(trigger('@小诗人 你怎么看',mention),'mention');
  assert.equal(trigger('温迪，这里',null),'name');
  for(const m of [null,mention.replace('my_bot','my_bot2'),mention.replace('my_bot,other','notify@all'),
    '<msgsource><note>'+mention+'</note></msgsource>',mention+mention,mention.slice(0,-2),
    '<msgsource><!--<atuserlist>my_bot</atuserlist>--></msgsource>',mention.replace('my_bot,other','my_<b>bot</b>')]){
    assert.equal(trigger('@温迪 你怎么看',m),undefined);
  }
  assert.equal(trigger(mention,null),undefined);
  const r=row('说得对');r.card={kind:'quote',text:'说得对',quoted_text:'温迪 '+mention};
  assert.equal(incomingRow(r,'slot',opts,now),null);
});
test('recent directory recovery discovers a group without replaying, granting or retaining its content',async t=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'wendi-discovery-'));t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  const load=account=>new ChatAccess({directory,account,tester:'friend'});
  const access=load('self'),transport=new WercTransport('unused');transport.accountId='slot';transport.options=opts;transport.cursor=4;
  const r=row('此段不应被保存');r.payload.observed_at='2020-01-01T00:00:00.000Z';
  const foreign=row();foreign.payload.account_id='other';
  const future=row();future.position=5;future.payload.route.conversation=future.payload.target_id='future@chatroom';
  for(const bad of [foreign,{...r,payload:{...r.payload,route:{...r.payload.route,receiver:'other'}}}])assert.equal(observedGroup(bad,'slot',opts),null);
  assert.equal(observedGroup(r,'slot',{...opts,scope:'tester'}),null);
  assert.equal(observedGroup(r,'slot',{...opts,groups:false}),null);
  transport.on('incoming',()=>assert.fail('replayed'));
  const found=[];transport.on('chat-seen',g=>{found.push(g);access.observe(g);});
  transport.api={readMessages:async()=>({data:[r,r,foreign,future]}),getGroupName:async()=>{throw Error('unavailable')}};
  const result=await transport.request('chat-names',{ids:[]});
  assert.deepEqual(found,[{chatId:id,kind:'group'}]);assert.equal(result.nameDiagnostics.directoryUnavailable,true);
  assert.equal(transport.permits.size,0);assert.equal(transport.cursor,4);
  assert.equal(load('self').snapshot().recent[0].id,id);assert.equal(load('other').snapshot().recent.length,0);
  assert.equal(access.allowed(id,'group'),false);assert(!fs.readFileSync(access.groupFile,'utf8').includes('此段'));
  access.change('grant',{id,kind:'group',name:'我的群'});assert.equal(load('self').snapshot().chats.find(r=>r.id===id).name,'我的群');
  access.change('revoke',{id,kind:'group'});access.observe({chatId:id,kind:'group'});assert.equal(load('self').allowed(id,'group'),false);
  await transport.stop();
});
test('only exact, account-scoped snapshot group names are returned',async()=>{
  const sample={data:[{id,display_name:'新群',identity_status:'local_identifier'}],context:{account_id:'slot',mode:'imported_snapshot'}};
  let page=sample;
  const api=createWercClient({accountId:'slot',token:'fixture',fetchImpl:async(url,req)=>{
    assert.equal(url.pathname,'/api/v1/browse/conversations');
    assert.deepEqual(JSON.parse(req.body).request.query,{conversation_id:id,limit:1});
    return {ok:true,json:async()=>page};
  }});
  assert.equal(await api.getGroupName(id),'新群');
  for(const delta of [{context:{...sample.context,account_id:'other'}},{data:[{...sample.data[0],id:'other@chatroom'}]},
    {data:[{...sample.data[0],display_name:id}]},{data:[{...sample.data[0],identity_status:'unresolved'}]}]){
    page={...sample,...delta};assert.equal(await api.getGroupName(id),'');
  }
});
test('queue evidence survives restart without promoting an unknown send or allowing replay',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'wendi-receipts-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const j=new SendJournal(dir,'account'),item={chatId:id,messageId:'1',kind:'text',payload:'test'};
  await j.send(item,async()=>({queuedUnconfirmed:true,nativeConfirmed:false}));
  await j.send({...item,messageId:'2'},async()=>({nativeConfirmed:false}));
  const restarted=new SendJournal(dir,'account');
  assert.deepEqual(restarted.snapshot().map(r=>r.status),['unknown','queued_unconfirmed']);
  await assert.rejects(restarted.send(item,()=>assert.fail()),{code:'send_already_recorded'});
});

test('WeRC reads names only for requested rooms from the authenticated group-name cache',async()=>{
 let slot='slot';
 const api=createWercClient({accountId:'slot',token:'fake',fetchImpl:async(u,opts)=>{
  assert.equal(opts.method,'GET');assert.equal(u.pathname,'/api/v1/contacts/group-names');assert.equal(u.searchParams.get('account_id'),'slot');
  return {ok:true,json:async()=>({account_id:slot,data:{'one@chatroom':'一群','two@chatroom':'wxid_invalid','other@chatroom':'其他'}})};
 }});
 assert.deepEqual([...await api.getCachedGroupNames(['one@chatroom','two@chatroom'])],[['one@chatroom','一群']]);
 slot='other';await assert.rejects(api.getCachedGroupNames(['one@chatroom']),/mismatch/);
});
test('WeRC bulk cache keeps successful names and falls back for missing names; a 403 leaves the listener alone',async t=>{
 const w=new WercTransport('unused');t.after(()=>w.stop());w.accountId='slot';w.options=opts;w.cursor=4;
 const queried=[];w.api={readMessages:async()=>({data:[]}),getCachedGroupNames:async()=>new Map([[id,'群名']]),getGroupName:async room=>{queried.push(room);throw Object.assign(Error('not ready'),{status:501});}};
 const res=await w.groupNames([id,'other@chatroom']);assert.equal(res.names[0].name,'群名');assert.deepEqual(queried,['other@chatroom']);
 w.api.getCachedGroupNames=async()=>{throw Object.assign(Error('forbidden'),{status:403})};
 const denied=await w.groupNames([id]);assert.equal(denied.nameDiagnostics.cacheDenied,true);assert.equal(denied.names.length,0);assert.equal(w.abort.signal.aborted,false);
});

test('the Mac WeAL connection uses its real group directory and leaves unknown names unresolved',async t=>{
 const w=new WercTransport('unused');t.after(()=>w.stop());
 Object.assign(w,{accountId:'slot',options:opts,cursor:4,macWealSession:true});
 w.api={readMessages:async()=>({data:[]}),getCachedGroupNames:async()=>new Map([[id,'本机群名']]),
  getGroupName:async()=>assert.fail('A Mac directory read must not call imported snapshots')};
 const result=await w.groupNames([id,'missing@chatroom']);
 assert.deepEqual(result.names,[{chatId:id,kind:'group',name:'本机群名',fromCache:true}]);
 assert.equal(result.nameDiagnostics.directoryUnavailable,false);
 w.api.getCachedGroupNames=async()=>{throw Object.assign(Error('forbidden'),{status:403});};
 const denied=await w.groupNames([id]);
 assert.equal(denied.nameDiagnostics.cacheDenied,true);
 assert.deepEqual(denied.names,[]);
});
