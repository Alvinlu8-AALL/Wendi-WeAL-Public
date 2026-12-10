'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {incomingRow,WercTransport}=require('../app/wechat-native/werc-transport.cjs');
const now=Date.now(), opts={account:'self',peer:'alice',scope:'tester',private:true,groups:true,name:'温迪'};

test('send response timeouts do not fail the receiver or allow reuse of the consumed permit',async()=>{
 for(const err of [new DOMException('timeout','TimeoutError'),Object.assign(Error('network'),{cause:{code:'ECONNRESET'}}),Object.assign(Error('backend busy'),{status:503})]){
  const w=new WercTransport('unused');w.accountId='slot';let sends=0,failed=0;
  w.on('failure',()=>failed++);
  w.api={sendText:async()=>{sends++;throw err;}};
  w.permits.set('1',{chatId:'peer',sourceKey:'event',at:Date.now(),next:0});
  await assert.rejects(w.request('send-part',{messageId:'1',text:'first',partIndex:0,partCount:2}),{code:'werc_send_unconfirmed'});
  await assert.rejects(w.request('send-part',{messageId:'1',text:'first',partIndex:0,partCount:2}),/reply_capability_expired/);
  assert.equal(sends,1);assert.equal(failed,0);assert.equal(w.abort.signal.aborted,false);await w.stop();
 }
});

test('receipt timeout preserves the exact task binding; authentication failure is not a transient send',async()=>{
 for(const status of [null,403]){
  const w=new WercTransport('unused');w.accountId='slot';const id='af29028e-5f51-4480-8c41-927439e9b136';let bound;
  w.permits.set('1',{chatId:'peer',sourceKey:'event',at:Date.now(),next:0});
  w.api={sendText:async()=>{if(status)throw Object.assign(Error('forbidden'),{status});return {data:{state:'queued',metadata:{id,account_id:'slot'}}};},getSendStatus:async()=>{throw new DOMException('timeout','TimeoutError');}};
  await assert.rejects(w.request('send',{messageId:'1',text:'hello'},0,{bindReceipt:v=>bound=v}),status?{status:403}:{code:'werc_send_unconfirmed'});
  assert.equal(bound,status?undefined:id);await w.stop();
 }
});
test('valid API binding with disconnected receiver fails startup and signals listening teardown',async()=>{
  const t=new WercTransport('unused');t.accountId='slot';t.cursor=7;
  t.profile=async()=>({account:'self',cursor:7});
  t.api={getConnection:async()=>({current_connection:{account_id:'slot',selection_required:false}}),
    getReceiverStatus:async()=>({connected:false})};
  await assert.rejects(t.request('connect',opts),/werc_receiver_offline/);
  let code;t.on('failure',v=>{code=v;});
  assert.deepEqual(await t.request('health'),{connected:false});assert.equal(code,'werc_receiver_offline');
  await t.stop();
});
function row(sender='alice',chat=sender,text='晚上好') {
  return {position:1,payload:{schema_version:3,account_id:'slot',sender_id:'self',target_id:chat,
    observed_at:new Date(now).toISOString(),route:{sender,receiver:'self',conversation:chat},
    message:{native_message_id:'9100000000000000001',text}}};
}
test('private messages require the bound receiver, peer and slot',()=>{
  assert.equal(incomingRow(row(),'slot',opts,now).senderId,'alice');
  for(const x of [row('bob'),row('self'),row('alice','bob')]) assert.equal(incomingRow(x,'slot',opts,now),null);
  assert.equal(incomingRow(row(),'other',opts,now),null);
  assert.equal(incomingRow(row(),'slot',opts,now+12000),null);
});
test('groups require a real member, configured trigger and enabled scope',()=>{
  const group='room@chatroom', options={...opts,scope:'all'};
  assert.equal(incomingRow(row(group,group,'alice:\n温迪好'),'slot',options,now).senderId,'alice');
  for(const text of ['你好','alice:\n你好','self:\n温迪好']) assert.equal(incomingRow(row(group,group,text),'slot',options,now),null);
  assert.equal(incomingRow(row(group,group,'alice:\n温迪好'),'slot',opts,now),null);
});
test('quoted text is carried separately and cannot itself trigger a group reply',()=>{
  const r=row();r.card={kind:'quote',text:'确实诶',author:'wxid_example',quoted_text:'四本教材',quoted_type:'1'};
  const e=incomingRow(r,'slot',opts,now);assert.equal(e.text,'确实诶');assert.equal(e.quote.text,'四本教材');assert.equal(e.quote.name,'');
  const g=row('room@chatroom','room@chatroom','alice:\n确实诶');g.card={...r.card,quoted_text:'温迪'};
  assert.equal(incomingRow(g,'slot',{...opts,scope:'all'},now),null);
});
test('queue acceptance does not confirm delivery and a permit cannot be reused',async()=>{
  const t=new WercTransport('unused');t.accountId='slot';t.api={sendText:async()=>({data:{state:'queued'}})};
  t.permits.set('1',{chatId:'alice',sourceKey:'origin',at:now,next:0});
  assert.equal((await t.request('send',{messageId:'1',text:'hello'})).nativeConfirmed,false);
  await assert.rejects(t.request('send',{messageId:'1',text:'hello'}),/reply_capability_expired/);
  await t.stop();
});

test('notification wake accepts only a later native position, works across UTF8 chunks, and cancels its reader',async()=>{
 const {createWercClient}=require('../app/wechat-native/werc-client.cjs');let cancelled=false;
 const client=createWercClient({token:'test',accountId:'slot',fetchImpl:async(url,args)=>{
  assert.equal(url.pathname,'/api/v1/messages/native/stream');assert.equal(url.searchParams.get('after'),'17');
  assert.equal(args.redirect,'error');return new Response(new ReadableStream({start(c){
   for(const s of [': ok\n\nevent: receive.status\ndata: {}\n\n','id: 17\nevent: message.received\ndata: {}\n\n','id: 20\r\nevent: mess','age.received\r\ndata: {}\r\n\r\n'])c.enqueue(Buffer.from(s));
  },cancel(){cancelled=true;}}));}});
 const ac=new AbortController();assert.equal(await client.waitForIncoming(17,ac.signal),'incoming');assert(cancelled);
});
test('idle WeRC notifications wake the original authorized reader once without issuing background polls',async t=>{
 const w=new WercTransport('unused');w.accountId='slot';w.cursor=0;w.options={...opts,account:'self',peer:'alice'};
 const inbound=row();inbound.payload.observed_at=new Date().toISOString();
 let reads=0,wakes=0,release,secondWait;const incoming=[];
 w.api={async readMessages(after){reads++;return reads===2?{data:[inbound],next_cursor:1}:{data:[],next_cursor:after};},
 async waitForIncoming(after,signal){wakes++;return new Promise((resolve,reject)=>{signal.addEventListener('abort',()=>reject(Error('stopped')),{once:true});if(wakes===1)release=resolve;else secondWait=true;});}};
 w.on('incoming',v=>incoming.push(v));w.loop=w.poll();t.after(()=>w.stop());
 for(let i=0;i<12&&!release;i++)await new Promise(r=>setImmediate(r));assert.equal(reads,1);assert.equal(wakes,1);release('incoming');
 for(let i=0;i<12&&!secondWait;i++)await new Promise(r=>setImmediate(r));assert.equal(incoming.length,1);assert.equal(w.cursor,1);assert.equal(reads,3);
});
test('subscription forbidden stops the receiver without trying a second read or sending',async()=>{
 const w=new WercTransport('unused');w.cursor=0;let reads=0,code;w.on('failure',e=>code=e);
 w.api={readMessages:async()=>{reads++;return {data:[],next_cursor:0}},waitForIncoming:async()=>{throw Object.assign(Error('denied'),{status:403})}};
 await w.poll();assert.equal(reads,1);assert.equal(code,'werc_credentials_unavailable');await w.stop();
});

test('only an exact native-queued multipart text task with a saved receipt can advance',async()=>{
 const {randomUUID}=require('node:crypto');
 for(const scenario of ['matching','single','local_accepted','unbound','wrong-account','no-id','ambiguous']){
  const w=new WercTransport('unused');w.accountId='slot';w.permits.set('1',{chatId:'peer',sourceKey:'event',at:Date.now(),next:0});
  const id=scenario==='no-id'?null:randomUUID();
  w.api={sendText:async()=>({data:{state:'unknown',evidence:scenario==='ambiguous'?null:scenario==='local_accepted'?'local_accepted':'native_queued',metadata:{id,account_id:scenario==='wrong-account'?'wrong':'slot'}}})};
  const single=scenario==='single',work=w.request(single?'send':'send-part',{messageId:'1',text:'first',partIndex:0,partCount:single?1:3},0,scenario==='unbound'?{}:{bindReceipt:()=>{}});
  if(scenario==='wrong-account')await assert.rejects(work,/send_unconfirmed/);
  else {const result=await work;assert.equal(result.textPartQueued===true,scenario==='matching');assert.equal(result.nativeConfirmed,false);}
  await w.stop();
 }
});

test('a scoped Mac terminal receipt clears Wendi queue evidence without allowing replay',async t=>{
 const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
 const {randomUUID}=require('node:crypto');
 const {SendJournal}=require('../app/wechat-native/send-journal.cjs');
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'wendi-terminal-receipt-'));
 const w=new WercTransport('unused');w.accountId='slot';
 t.after(async()=>{await w.stop();fs.rmSync(dir,{recursive:true,force:true});});
 const item={chatId:'peer',messageId:'1',kind:'text',payload:'first'},id=randomUUID(),otherId=randomUUID();
 const queued={state:'unknown',evidence:'native_queued',metadata:{id,account_id:'slot'}};
 const failed={...queued,evidence:'native_failed',evidence_source:'mac-personal-wechat'};
 let receipt=queued,sends=0;
 w.api={sendText:async()=>{sends++;return {data:queued};},reconcile:async()=>({data:receipt})};
 w.permits.set(item.messageId,{chatId:item.chatId,sourceKey:'event',at:Date.now(),next:0});
 const journal=new SendJournal(dir,'account');
 await journal.send(item,bindReceipt=>w.request('send',{messageId:item.messageId,text:item.payload},undefined,{bindReceipt}));
 const [pending]=journal.pendingReceipts();
 assert.equal(pending.id,id);
 assert.equal(journal.snapshot()[0].status,'queued_unconfirmed');
 assert.equal(journal.submittedText(item.chatId,item.messageId,item.payload).status,'submitted');

 for(const metadata of [{id:otherId,account_id:'slot'},{id,account_id:'other'}]){
  receipt={...failed,metadata};
  await assert.rejects(w.reconcileReceipt(id),{code:'receipt_mismatch'});
 }
 for(const invalid of [{evidence_source:undefined},{evidence_source:'mac-onebot-development'},
  {metadata:{...failed.metadata,outbox_id:otherId}},{state:'queued'}]){
  receipt={...failed,...invalid};
  assert.equal((await w.reconcileReceipt(id)).nativeFailed,undefined);
 }
 receipt=failed;
 const outcome=await w.reconcileReceipt(id);
 assert.deepEqual(outcome,{nativeConfirmed:false,queuedUnconfirmed:false,nativeFailed:true});
 journal.applyReceipt(pending.key,otherId,outcome);
 assert.equal(journal.snapshot()[0].status,'queued_unconfirmed');
 journal.applyReceipt(pending.key,id,outcome);
 journal.applyReceipt(pending.key,id,{queuedUnconfirmed:true});
 const reopened=new SendJournal(dir,'account');
 assert.equal(reopened.snapshot()[0].status,'unknown');
 assert.equal(reopened.snapshot()[0].evidence,'native_failed');
 assert.equal(reopened.submittedText(item.chatId,item.messageId,item.payload),null);
 assert.deepEqual(reopened.pendingReceipts(),[]);
 await assert.rejects(reopened.send(item,()=>assert.fail('must not resubmit')),{code:'send_already_recorded'});
 assert.equal(sends,1);
});

test('a Mac failure in the original quote response must bind the exact Wendi task',async()=>{
 const {randomUUID}=require('node:crypto');
 const w=new WercTransport('unused');w.accountId='slot';w.positionQuotes=true;
 const id=randomUUID(),origin={position:1,serverId:'18446744073709551614'};
 const permit={chatId:'peer',sourceKey:'event',at:Date.now(),next:0,origin,
  quote:{original:{...origin,username:'peer',accountId:'slot'}}};
 w.api={sendQuote:async()=>({data:{state:'unknown',evidence:'native_failed',evidence_source:'mac-personal-wechat',
  metadata:{id,account_id:'slot'}}})};
 w.permits.set('1',{...permit});
 await assert.rejects(w.request('send-quote',{messageId:'1',text:'first'}),{code:'quote_result_unknown'});
 w.permits.set('2',{...permit});
 let bound;
 const result=await w.request('send-quote',{messageId:'2',text:'first'},undefined,{bindReceipt:task=>{bound=task;}});
 assert.equal(bound,id);
 assert.deepEqual(result,{nativeConfirmed:false,queuedUnconfirmed:false,nativeFailed:true});
 await w.stop();
});

test('quote author identity is scoped to the bound WeChat account and current sender without exposing ids',()=>{
 const opts2={...opts,scope:'all',account:'wxid_self',peer:'wxid_person'};
 for(const [id,role] of [['wxid_self','assistant'],['wxid_person','sender'],['wxid_another','other']]){
  const r=row('wxid_person','wxid_person','我说的是谁');r.payload.route.receiver='wxid_self';r.payload.sender_id='wxid_self';
  r.card={kind:'quote',text:'嗯',author:id,quoted_text:'同一句',quoted_type:'1'};
  const event=incomingRow(r,'slot',opts2,now);
  assert.equal(event.quote.authorRole,role);assert.equal(event.quote.name,'');assert(!JSON.stringify(event.quote).includes(id));
 }
});

test('a Mac WeAL read retries a brief 503 at the same cursor and stops on sustained failure or a revoked grant',async()=>{
  for (const statuses of [[503,200],[503,503],[403]]) {
    const w=new WercTransport('unused');
    w.cursor=7;w.macWealSession=true;
    const reads=[],failures=[];
    w.on('failure',code=>failures.push(code));
    w.api={async readMessages(after){
      assert.equal(after,7);
      const status=statuses[reads.length];reads.push(status);
      if(status!==200)throw Object.assign(Error('fixture response'),{status});
      w.abort.abort();return {data:[],next_cursor:7};
    },async waitForIncoming(){throw Error('unexpected wait');}};
    await w.poll();await w.stop();
    assert.deepEqual(reads,statuses);
    assert.deepEqual(failures,statuses.at(-1)===200?[]:[statuses.at(-1)===403?'werc_credentials_unavailable':'werc_status_unavailable']);
  }
});
