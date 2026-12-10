'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'),path = require('node:path'),os = require('node:os');
const {randomUUID,randomBytes,createCipheriv,createDecipheriv} = require('node:crypto');
const {setImmediate:yieldToIO} = require('node:timers/promises');
const {DatabaseSync} = require('node:sqlite');
const {ReceiveChannel} = require('../app/receive-channel.cjs');
const {Outbox} = require('../app/outbox.cjs');
const {MacManagementStore} = require('../app/mac/management-store.cjs');
const {MacManagementOutbox} = require('../app/mac/management-outbox.cjs');
const peer = 'wxid_owned_peer',self = 'wxid_owned_self';
const rejectsCode = (promise,code)=>assert.rejects(promise,error=>error.code === code);
function storage() {
  const key = randomBytes(32);
  return {isEncryptionAvailable:()=>true,encryptString(text) {
    const iv = randomBytes(12),cipher = createCipheriv('aes-256-gcm',key,iv);
    const bytes = Buffer.concat([cipher.update(text,'utf8'),cipher.final()]);return Buffer.concat([iv,cipher.getAuthTag(),bytes]);
  },decryptString(bytes) {
    const cipher = createDecipheriv('aes-256-gcm',key,bytes.subarray(0,12));cipher.setAuthTag(bytes.subarray(12,28));
    return Buffer.concat([cipher.update(bytes.subarray(28)),cipher.final()]).toString('utf8');
  }};
}
function fixture(t) {
  const s = {dir:fs.mkdtempSync(path.join(os.tmpdir(),'weal-owned-management-outbox-')),storage:storage(),
    time:Math.floor(Date.now()/1000),calls:[],lookups:0,verify:async()=>true};
  s.open = ()=>{
    const db = new DatabaseSync(path.join(s.dir,'alwe.sqlite')),receive = new ReceiveChannel(db),outbox = new Outbox(db,receive);
    s.backend = {db,receive,outbox};s.store = new MacManagementStore(s.dir,{backend:s.backend,safeStorage:s.storage});
    s.manager = new MacManagementOutbox({backend:s.backend,store:s.store,channel:()=>s.channel,now:()=>s.time});
  };
  s.open();
  s.backend.db.prepare('INSERT INTO management_accounts VALUES(?,?,?)').run('slot','Owned workspace',new Date().toISOString());
  s.backend.db.prepare('INSERT INTO management_accounts VALUES(?,?,?)').run('other','Other workspace',new Date().toISOString());
  s.connect = (handler=async()=> 'local_accepted')=>{
    const sender = {text:async message=>{
      assert(s.backend.outbox.lookup('slot',message.id),'attempt must be persisted before invoking sender');
      assert.equal(s.manager.row('slot',message.id).state,'submitting');
      s.calls.push(message);return handler(message);
    },quote:async message=>{s.calls.push(message);return handler(message);},lookup:async()=>{s.lookups++;return s.lookupResult ?? 'unknown';}};
    const binding = s.backend.receive.bind('slot',self,'mac-personal-wechat',sender,null,()=>s.verify(),null,'owned-login-hash');
    s.channel = {personal:true,phase:'connected',binding,expected:self,sender,allowText:true,allowQuote:true,generation:17,
      loginSession:'9c9c5bfe-bfc9-4a91-a3c9-7b916cf447ed',desktopInstance:{pid:54321,started_us:'123456789'},
      personalRuntime:{configuration:{conversations:[peer]}},allowsConversation:target=>s.channel.personalRuntime.configuration.conversations.includes(target)};
    return s.channel;
  };
  s.call = (command,args={})=>s.manager.call(command,{accountId:'slot',...args});
  s.draft = (text='Owned offline draft',key=randomUUID())=>s.call('create_text_draft',{targetId:peer,text,idempotencyKey:key});
  s.preview = draft=>s.call('preview_send',{outboxId:draft.metadata.id});
  s.approve = (preview,extra={})=>s.call('approve_send',{outboxId:preview.status.metadata.id,requestDigest:preview.status.metadata.request_digest,confirmed:true,...extra});
  s.settle = async()=>{for(let i=0;i<100&&s.manager.running;i++)await yieldToIO();assert.equal(s.manager.running,false);};
  s.reopen = async()=>{await s.manager.dispose();await s.store.dispose();s.channel=null;s.backend.db.close();s.open();};
  t.after(async()=>{await s.manager.dispose();await s.store.dispose();if(s.backend.db.isOpen)s.backend.db.close();fs.rmSync(s.dir,{recursive:true,force:true});});
  return s;
}

test('offline encrypted drafts, scoped idempotency and paged history persist without opening a native channel',async t=>{
  const s = fixture(t),key = randomUUID(),draft = await s.draft('Owned sensitive draft',key);
  assert.equal(draft.state,'awaiting_approval');assert.equal(draft.metadata.creator_id,'desktop');
  assert.equal(draft.metadata.expires_at-draft.metadata.created_at,3600);
  const preview = await s.preview(draft);assert.equal(preview.payload.text,'Owned sensitive draft');
  assert.equal(preview.payload.context.identity_verified,false);assert.equal(preview.payload.context.target_verified,false);
  assert.equal((await s.draft('Owned sensitive draft',key)).metadata.id,draft.metadata.id);
  await rejectsCode(s.draft('Changed',key),'IDEMPOTENCY_CONFLICT');
  assert(!Buffer.from(s.manager.row('slot',draft.metadata.id).sealed).includes(Buffer.from('Owned sensitive draft')));
  assert.equal(s.backend.db.prepare('SELECT COUNT(*) AS n FROM send_tasks').get().n,0);
  assert.equal(s.backend.db.prepare('SELECT COUNT(*) AS n FROM send_permissions').get().n,0);
  await rejectsCode(s.approve(preview),'NATIVE_CONNECTION_REQUIRED');
  await rejectsCode(s.call('preview_send',{accountId:'other',outboxId:draft.metadata.id}),'NOT_FOUND');
  await s.reopen();assert.equal((await s.preview(draft)).payload.text,'Owned sensitive draft');
  for(let i=0;i<101;i++)await s.draft('Page '+i);
  const first = await s.call('list_send_history',{before:null}),second = await s.call('list_send_history',{before:first.next_cursor});
  assert.equal(first.data.length,100);assert.equal(second.data.length,2);assert.equal(second.next_cursor,null);
  assert.equal(new Set([...first.data,...second.data].map(row=>row.metadata.id)).size,102);
  await rejectsCode(s.draft('文'.repeat(3334)),'INVALID_ARGUMENT');
  assert.equal((await s.call('cancel_send',{outboxId:draft.metadata.id})).state,'canceled');
});

test('explicit approval verifies the current native scope and uses existing send_tasks receipts exactly once',async t=>{
  const s = fixture(t),draft = await s.draft();s.connect();
  s.channel.binding.setContactLabels([{username:peer,nickname:'Owned nickname',remark:'Owned remark',category:'friend'}]);
  await rejectsCode(s.call('approve_send',{outboxId:draft.metadata.id,requestDigest:draft.metadata.request_digest,confirmed:true}),'CONNECTION_CHANGED');
  const preview = await s.preview(draft);
  assert.equal(preview.payload.context.sender_id,self);assert.equal(preview.payload.context.identity_verified,true);
  assert.equal(preview.payload.context.target_display_name,'Owned remark');
  assert.deepEqual(await s.call('native_prepared_recipients'),[{target_id:peer,display_name:'Owned remark',expires_at:null}]);
  await rejectsCode(s.approve(preview,{confirmed:false}),'APPROVAL_REQUIRED');
  await rejectsCode(s.approve(preview,{requestDigest:'wrong'}),'APPROVAL_MISMATCH');
  s.verify=async()=>false;await rejectsCode(s.approve(preview),'IDENTITY_NOT_VERIFIED');s.verify=async()=>true;
  s.channel.allowText=false;await rejectsCode(s.approve(preview),'SEND_SCOPE_REQUIRED');s.channel.allowText=true;
  s.channel.personalRuntime.configuration.conversations=[];await rejectsCode(s.approve(preview),'TARGET_NOT_AUTHORIZED');
  s.channel.personalRuntime.configuration.conversations=[peer];
  assert.equal(s.calls.length,0);assert.equal((await s.approve(preview)).state,'queued');
  await s.settle();assert.equal(s.calls.length,1);assert.equal(s.calls[0].username,peer);assert(!Object.hasOwn(s.calls[0],'replyOrigin'));
  let status=(await s.call('list_sends'))[0];assert.equal(status.state,'unknown');assert.equal(status.evidence,'local_accepted');
  await rejectsCode(s.approve(preview),'INVALID_TRANSITION');
  s.lookupResult='server_accepted';status=await s.call('reconcile_send',{outboxId:draft.metadata.id});assert.equal(status.state,'server_accepted');
  s.lookupResult='native_queued';status=await s.call('reconcile_send',{outboxId:draft.metadata.id});assert.equal(status.state,'server_accepted');
  s.lookupResult='recipient_confirmed';status=await s.call('reconcile_send',{outboxId:draft.metadata.id});assert.equal(status.state,'recipient_confirmed');
  assert.equal(s.calls.length,1);assert.equal(s.lookups,3);assert.equal(s.backend.db.prepare('SELECT COUNT(*) AS n FROM send_permissions').get().n,0);
  await s.reopen();await s.settle();assert.equal(s.calls.length,1);assert.equal((await s.call('list_sends'))[0].state,'recipient_confirmed');
});

test('one receipt query observes an asynchronous native acknowledgement without another submission',async t=>{
  const s=fixture(t);s.connect(async()=> 'native_queued');
  const draft=await s.draft(),preview=await s.preview(draft);await s.approve(preview);await s.settle();
  s.channel.sender.lookup=async()=>{
    s.lookups++;
    if(s.lookups===1){setImmediate(()=>{s.lookupResult='server_accepted';});return 'native_queued';}
    return s.lookupResult;
  };
  const result=await s.call('reconcile_send',{outboxId:draft.metadata.id});
  assert.equal(result.state,'server_accepted');assert.equal(s.calls.length,1);
  assert(s.lookups>1&&s.lookups<=3);
  assert.equal(s.backend.db.prepare('SELECT COUNT(*) AS n FROM send_tasks').get().n,1);
});

test('pending native receipt checks are bounded and stop on login loss without resending',async t=>{
  const s=fixture(t);s.connect(async()=> 'native_queued');
  const draft=await s.draft(),preview=await s.preview(draft);await s.approve(preview);await s.settle();
  s.lookupResult='native_queued';
  let result=await s.call('reconcile_send',{outboxId:draft.metadata.id});
  assert.equal(result.state,'unknown');assert.equal(result.evidence,'native_queued');assert.equal(s.lookups,3);
  s.channel.sender.lookup=async()=>{s.lookups++;queueMicrotask(()=>s.backend.receive.disconnect());return 'native_queued';};
  result=await s.call('reconcile_send',{outboxId:draft.metadata.id});
  assert.equal(result.state,'unknown');assert.equal(s.lookups,4);assert.equal(s.calls.length,1);
});

test('scheduled sends wait, cancel before submission, expire and reject revoked scope without invoking the sender',async t=>{
  const s=fixture(t);s.connect();
  const scheduled=await s.draft('Scheduled'),preview=await s.preview(scheduled);
  await s.approve(preview,{scheduledAt:s.time+30});await s.settle();assert.equal(s.calls.length,0);
  await s.call('cancel_send',{outboxId:scheduled.metadata.id});s.time+=40;s.manager.wake();await s.settle();assert.equal(s.calls.length,0);
  const revoked=await s.draft('Revoked'),view=await s.preview(revoked);
  await s.approve(view);s.channel.allowText=false;await s.settle();
  const rejected=(await s.call('list_sends')).find(row=>row.metadata.id===revoked.metadata.id);
  assert.equal(rejected.state,'rejected');assert.equal(rejected.evidence,'rejected_before_submission');assert.equal(rejected.error_code,'SEND_SCOPE_REQUIRED');
  assert.equal(s.backend.db.prepare('SELECT COUNT(*) AS n FROM send_tasks').get().n,0);
  s.channel.allowText=true;
  const ready=await s.draft('Actual future'),readyView=await s.preview(ready);await s.approve(readyView,{scheduledAt:s.time+15});
  await s.settle();s.time+=16;s.manager.wake();await s.settle();assert.equal(s.calls.length,1);
  const expired=await s.draft('Expire me');s.time+=3601;
  assert.equal((await s.call('list_sends')).find(row=>row.metadata.id===expired.metadata.id).state,'expired');
});

test('ambiguous handoff stays unknown through disconnect and restart and is never automatically retried',async t=>{
  const s=fixture(t);let entered;
  const enteredPromise=new Promise(resolve=>{entered=resolve;});
  s.connect(async()=>{entered();return new Promise(()=>{});});
  const draft=await s.draft(),preview=await s.preview(draft);await s.approve(preview);await enteredPromise;
  await rejectsCode(s.call('cancel_send',{outboxId:draft.metadata.id}),'INVALID_TRANSITION');
  s.backend.receive.disconnect();await s.settle();
  assert.equal((await s.call('list_sends'))[0].state,'unknown');assert.equal(s.calls.length,1);
  s.backend.db.prepare("UPDATE mac_management_sends SET state='submitting' WHERE id=?").run(draft.metadata.id);
  await s.reopen();s.connect();await s.settle();
  assert.equal((await s.call('list_sends'))[0].state,'unknown');assert.equal(s.calls.length,1);
  s.lookupResult='native_failed';const failed=await s.call('reconcile_send',{outboxId:draft.metadata.id});
  assert.equal(failed.state,'unknown');assert.equal(failed.error_code,'NATIVE_SEND_FAILED');assert.equal(s.calls.length,1);
});

test('quote drafts use a registered observed source and revalidate its content, login and original sender',async t=>{
  const s=fixture(t);s.connect(async()=> 'native_queued');
  const payload={source:'mac-personal-wechat',account_id:'slot',sender_id:self,target_id:peer,
    route:{receiver:self,sender:peer,conversation:peer},message:{message_type:1,native_message_id:'123456',text:'Owned original'}};
  const position=Number(s.backend.db.prepare('INSERT INTO receive_messages(account,conversation,message_id,payload,login_hash) VALUES(?,?,?,?,?)')
    .run('slot',peer,'123456',JSON.stringify(payload),'owned-login-hash').lastInsertRowid);
  const selection=await s.manager.registerQuoteSelection('slot',position);
  const args={selection,text:'Owned reply',idempotencyKey:randomUUID()};
  await rejectsCode(s.call('create_quote_draft',{...args,selection:{...selection,local_id:'999'}}),'QUOTE_SELECTION_REQUIRED');
  const draft=await s.call('create_quote_draft',args),preview=await s.preview(draft);
  assert.equal(preview.payload.quote.text,'Owned original');assert.equal(preview.payload.quote.server_id,'123456');
  const changed=structuredClone(payload);changed.message.text='Changed original';
  s.backend.db.prepare('UPDATE receive_messages SET payload=? WHERE position=?').run(JSON.stringify(changed),position);
  await rejectsCode(s.approve(preview),'QUOTE_SOURCE_CHANGED');
  s.backend.db.prepare('UPDATE receive_messages SET payload=? WHERE position=?').run(JSON.stringify(payload),position);
  await s.approve(preview);await s.settle();assert.equal(s.calls.length,1);
  assert.equal(s.calls[0].kind,'quote');assert.deepEqual(s.calls[0].replyOrigin,{position,server_id:'123456',sender_id:peer});
  assert.equal(s.calls[0].serverId,'123456');assert.equal(s.calls[0].text,'Owned reply');
  const newer=await s.manager.registerQuoteSelection('slot',position);s.channel.generation++;
  await rejectsCode(s.call('create_quote_draft',{...args,selection:newer,idempotencyKey:randomUUID()}),'CONNECTION_CHANGED');
  for(const kind of ['voice','image','file','video','emoticon','mention'])
    await rejectsCode(s.call('create_'+kind+'_draft',{targetId:peer,assetId:randomUUID(),idempotencyKey:randomUUID()}),'UNSUPPORTED_PLATFORM');
  assert.equal(s.calls.length,1);
});

test('dispose awaits handed-off work and persists unknown before the database closes',async t=>{
  const s=fixture(t);let entered;const started=new Promise(resolve=>{entered=resolve;});
  s.connect(async()=>{entered();return new Promise(()=>{});});
  const draft=await s.draft(),preview=await s.preview(draft);await s.approve(preview);await started;
  await s.manager.dispose();
  const row=s.backend.db.prepare('SELECT state,attempt_id FROM mac_management_sends WHERE id=?').get(draft.metadata.id);
  assert.equal(row.state,'unknown');assert.equal(row.attempt_id,draft.metadata.id);assert.equal(s.calls.length,1);
  assert.equal(s.manager.submitting.size,0);assert.equal(s.manager.running,false);
  await s.store.dispose();s.backend.db.close();await yieldToIO();
});

test('HTTP creators have persistent independent idempotency and cannot impersonate desktop drafts',async t=>{
  const s=fixture(t),key=randomUUID(),a='a'.repeat(24),b='b'.repeat(24);
  const args={accountId:'slot',targetId:peer,text:'Owned HTTP draft',idempotencyKey:key};
  const desktop=await s.draft(args.text,key),one=await s.manager.createOwnedTextDraft(args,a),two=await s.manager.createOwnedTextDraft(args,b);
  assert.equal(new Set([desktop.metadata.id,one.metadata.id,two.metadata.id]).size,3);
  assert.equal(one.metadata.creator_id,a);assert.equal(two.metadata.creator_id,b);
  assert.equal((await s.manager.createOwnedTextDraft(args,a)).metadata.id,one.metadata.id);
  await rejectsCode(s.manager.createOwnedTextDraft({...args,text:'Changed'},a),'IDEMPOTENCY_CONFLICT');
  assert.throws(()=>s.manager.createOwnedTextDraft(args,'desktop'),error=>error.code==='INVALID_CREATOR');
  await s.reopen();assert.equal(s.manager.getCreator('slot',one.metadata.id),a);
  assert.equal((await s.manager.createOwnedTextDraft(args,a)).metadata.id,one.metadata.id);
  assert.equal(s.calls.length,0);
});

test('HTTP execution uses explicit current authority and rechecks it after native identity verification',async t=>{
  const s=fixture(t),owner='c'.repeat(24),other='d'.repeat(24);s.connect();
  s.manager.preview=()=>{throw Error('HTTP must not simulate preview');};
  s.manager.approve=()=>{throw Error('HTTP must not simulate desktop approval');};
  const make=()=>s.manager.createOwnedTextDraft({accountId:'slot',targetId:peer,text:'HTTP execution',idempotencyKey:randomUUID()},owner);
  const draft=await make(),args={accountId:'slot',outboxId:draft.metadata.id,owner};
  await rejectsCode(s.manager.submitOwned(args),'AUTHORIZATION_REQUIRED');
  await rejectsCode(s.manager.submitOwned({...args,owner:other,requireExecution:()=>{}}),'NOT_FOUND');
  let checks=0;
  const queued=await s.manager.submitOwned({...args,requireExecution:scope=>{
    checks++;assert.deepEqual(scope,{...args,targetId:peer,kind:'text'});
  }});
  assert.equal(queued.state,'queued');await s.settle();assert(checks>=4);assert.equal(s.calls.length,1);
  assert.equal(s.manager.status(s.manager.row('slot',draft.metadata.id)).state,'unknown');
  const revoked=await make();let allowed=true,verifications=0;
  s.verify=async()=>{if(++verifications===2)allowed=false;return true;};
  await s.manager.submitOwned({accountId:'slot',outboxId:revoked.metadata.id,owner,requireExecution:()=>{
    if(!allowed)throw Object.assign(Error('revoked'),{code:'AUTH_REVOKED'});
  }});
  await s.settle();const status=s.manager.status(s.manager.row('slot',revoked.metadata.id));
  assert.equal(status.state,'rejected');assert.equal(status.error_code,'AUTH_REVOKED');assert.equal(s.calls.length,1);
  assert.equal(s.backend.db.prepare('SELECT COUNT(*) AS n FROM send_tasks').get().n,1);
});

test('queued HTTP execution cannot survive without its live authority after restart',async t=>{
  const s=fixture(t),owner='e'.repeat(24);s.connect();await s.settle();
  const draft=await s.manager.createOwnedTextDraft({accountId:'slot',targetId:peer,text:'No restart execution',idempotencyKey:randomUUID()},owner);
  s.manager.running=true;
  await s.manager.submitOwned({accountId:'slot',outboxId:draft.metadata.id,owner,requireExecution:()=>{}});
  assert.equal(s.manager.row('slot',draft.metadata.id).state,'queued');
  await s.reopen();s.connect();await s.settle();
  const status=s.manager.status(s.manager.row('slot',draft.metadata.id));
  assert.equal(status.state,'rejected');assert.equal(status.error_code,'AUTH_REVOKED');assert.equal(s.calls.length,0);
});

test('HTTP quote creation checks exact original scope and live read authority before persistence',async t=>{
  const s=fixture(t),owner='f'.repeat(24);s.connect();
  const payload={source:'mac-personal-wechat',account_id:'slot',sender_id:self,target_id:peer,
    route:{receiver:self,sender:peer,conversation:peer},message:{message_type:1,native_message_id:'78901',text:'Owned HTTP original'}};
  const position=Number(s.backend.db.prepare('INSERT INTO receive_messages(account,conversation,message_id,payload,login_hash) VALUES(?,?,?,?,?)')
    .run('slot',peer,'78901',JSON.stringify(payload),'owned-login-hash').lastInsertRowid);
  const selection=await s.manager.registerQuoteSelection('slot',position);
  const args={accountId:'slot',selection,text:'Owned HTTP quote',idempotencyKey:randomUUID(),expectedOriginal:{target:peer,position,serverId:'78901'},authorize:()=>{}};
  await rejectsCode(s.manager.createOwnedQuoteDraft({...args,expectedOriginal:{...args.expectedOriginal,serverId:'78902'}},owner),'QUOTE_SOURCE_CHANGED');
  await rejectsCode(s.manager.createOwnedQuoteDraft({...args,authorize:()=>{throw Object.assign(Error('revoked'),{code:'AUTH_REVOKED'});}},owner),'AUTH_REVOKED');
  assert.equal(s.backend.db.prepare('SELECT COUNT(*) AS n FROM mac_management_sends').get().n,0);
  const draft=await s.manager.createOwnedQuoteDraft(args,owner);assert.equal(draft.metadata.creator_id,owner);
  const preview=await s.preview(draft);await s.approve(preview);await s.settle();
  assert.equal(s.calls.length,1);assert.equal(s.calls[0].replyOrigin.server_id,'78901');
});

test('desktop approval waits through startup without a native connection then rechecks scope before handoff',async t=>{
  const s=fixture(t);s.connect();const draft=await s.draft('Wait for connection'),view=await s.preview(draft);
  await s.approve(view,{scheduledAt:s.time+10});await s.settle();await s.reopen();s.time+=11;
  s.manager.wake();await s.settle();assert.equal(s.manager.row('slot',draft.metadata.id).state,'queued');assert.equal(s.calls.length,0);
  s.connect();s.manager.wake();await s.settle();assert.equal(s.calls.length,1);
  assert.equal(s.manager.status(s.manager.row('slot',draft.metadata.id)).state,'unknown');
});
