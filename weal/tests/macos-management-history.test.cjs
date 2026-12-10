'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {DatabaseSync} = require('node:sqlite');
const {crc32, inflateRawSync} = require('node:zlib');
const {Backend} = require('../app/backend.cjs');
const {intervalReply} = require('../app/mac/native-backfill.cjs');
const {MacManagementHistory, importAccount} = require('../app/mac/management-history.cjs');

const primary = 'owned-primary';
const foreign = 'owned-foreign';
const empty = 'owned-empty';
const self = 'wxid_owned_self';
const peer = 'wxid_owned_peer';
const member = 'wxid_group_peer';
const room = 'owned_room@chatroom';
const exactId = '18446744073709551615';
const login = '4dd10504-7a08-41ff-9438-a7d13f363582';
const time = 1780000000;
const at = offset => new Date((time+offset)*1000).toISOString();
const deny = (promise,code) => assert.rejects(promise, {code});

async function fixture(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(),'weal-management-history-'));
  const backend = new Backend(directory,0);
  const approved = new Set();
  const history = new MacManagementHistory({backend:()=>backend,accountExists:id=>[primary,foreign,empty].includes(id),
    consumeSaveTarget:({path})=>approved.delete(path) ? path : null});
  t.after(async()=>{await backend.close();await fs.rm(directory,{recursive:true,force:true});});
  function bind(account = primary, user = self) {
    return backend.receive.bind(account,user,'mac-personal-wechat',null,null,null,null,login);
  }
  function incoming(binding,{chat=peer,author=peer,offset=1,server='101',text='owned alpha',kind=1,metadata,secret}={}) {
    const session=backend.receive.session;
    return binding.accept({schema_version:3,source:'mac-personal-wechat',account_id:session.account,
      sender_id:session.self,target_id:chat,observed_at:at(offset),
      route:{sender:chat.endsWith('@chatroom')?chat:author,receiver:session.self,conversation:chat},
      message:{native_message_id:server,message_type:kind,text:chat.endsWith('@chatroom')?author+':\n'+text:text,
        metadata,attachment:secret ? {kind:'image',credential:secret} : undefined}});
  }
  function backfill(binding,chat,items) {
    const session = backend.receive.session;
    const request = {self_id:session.self,login_session_id:login,desktop_instance:{pid:14,started_us:12345},
      conversation_id:chat,from_s:time,to_s:time+1000,limit:10,cursor:null};
    const result = intervalReply({...request,complete:false,next:null,native_count:items.length,items:items.map(row=>({
      conversation:chat,chat_user:chat.endsWith('@chatroom')?member:chat,created_at:time+10,
      local_id:1,native_type:1,native_subtype:0,direction:'incoming',content:'owned captured archive',...row
    }))},request);
    const store = backend.receive.backfill;
    return store.append(session,binding,request,result.rows,store.state(session.account,session.loginHash,chat));
  }
  function browse(command,query,request={}) {
    return history.call(command,{accountId:primary,request:{request_id:'owned-browse',mode:'imported_snapshot',
      source_id:null,direction:'latest',anchor_id:null,anchor_timestamp:null,query,...request}});
  }
  return {backend,history,bind,incoming,backfill,browse,directory,approved};
}

test('desktop input uses the same accounts and received positions, with no attachment secrets or recovery replay', async t=>{
  const {history,bind,incoming,backfill} = await fixture(t);
  const binding=bind();
  incoming(binding,{server:exactId});
  incoming(binding,{chat:room,author:member,offset:2,server:'42',kind:49,text:'owned sticker',
    metadata:'<msg><appmsg><type>8</type><cdn>private-token</cdn></appmsg></msg>',secret:'attachment-secret'});
  backfill(binding,peer,[{server_id:'123'}]);
  binding.close();
  incoming(bind(foreign,'other_self'),{server:'43',text:'other-account-body'});
  const first=await history.call('native_messages',{accountId:primary,after:-1,limit:100});
  assert.equal(first.historical_complete,false);
  assert.equal(first.cursor.gaps,1);
  assert.deepEqual(first.data.map(row=>row.payload.message.native_message_id),[exactId,'42']);
  assert.equal(first.data[1].payload.route.sender,member);
  assert.equal(first.data[1].payload.message.text,'owned sticker');
  assert.match(first.data[1].payload.message.metadata,/<type>8<\/type>/);
  assert.doesNotMatch(JSON.stringify(first),/private-token|attachment-secret|other-account-body|owned captured archive/);
  assert.deepEqual((await history.call('native_messages',{accountId:primary,after:first.data[0].position,limit:1})).data,[first.data[1]]);
  await deny(history.call('native_messages',{accountId:'unlisted'}),'ACCOUNT_NOT_FOUND');
});

test('history combines latest scoped backfill, earlier recovered observations and receipts without rounding IDs', async t=>{
  const {history,bind,incoming,backfill} = await fixture(t);
  const binding=bind();
  incoming(binding,{server:exactId});
  binding.storeSentMessages([{chat:peer,serverId:'83',at:at(3),direction:'outgoing',text:'owned sent',kind:1}]);
  backfill(binding,peer,[{server_id:exactId,content:'same server has independent cached copy'},
    {server_id:'671',local_id:2,content:'first version'},
    {server_id:null,local_id:3,native_type:49,native_subtype:0xffffffff,content:'visible test card'}]);
  backfill(binding,peer,[{server_id:'671',local_id:2,content:'corrected version'}]);
  backfill(binding,room,[{server_id:'42',local_id:2,native_type:43,content:null,content_omitted:true}]);
  const result=await history.call('history_messages',{accountId:primary,query:{}});
  assert.equal(result.data_mode,'weal_local_archive');
  assert.equal(result.historical_complete,false);
  assert.equal(result.data.length,5);
  assert.equal(result.data.find(r=>r.server_id===exactId).text,'owned alpha');
  assert.equal(result.data.find(r=>r.server_id==='671').text,'corrected version');
  assert.equal(result.data.find(r=>r.local_id===3).app_subtype,0xffffffff);
  assert.equal(result.data.find(r=>r.local_id===3).server_id,'');
  assert.equal(result.data.find(r=>r.server_id==='42').content_status,'metadata_only');
  assert.equal(result.data.find(r=>r.server_id==='83').sender_id,self);
  assert.equal(result.data.find(r=>r.server_id==='83').direction,'self');
  const contacts=await history.call('history_contacts',{accountId:primary});
  assert.deepEqual(contacts.map(r=>r.username),[member,peer]);
  const sessions=await history.call('history_sessions',{accountId:primary});
  assert.deepEqual(sessions.map(r=>r.username).sort(),[room,peer].sort());
  assert.equal(history.sources(primary)[0].message_count,5);
  assert.equal(history.sources(primary)[0].real_wechat_verified,false);
  assert.deepEqual(history.sources(empty),[]);
});

test('legacy imports have a separate named source and cannot enter an account history or native stream',async t=>{
  const {backend,history,bind,incoming} = await fixture(t);
  assert.equal(history.archiveAccount(),null);
  incoming(bind());
  backend.importArchive({format:'alwe-messages-v1',rows:[{chat:peer,at:at(3),kind:1,body:'explicitly imported old file'}]});
  assert.equal(history.archiveAccount().id,importAccount);
  const source=history.sources(importAccount)[0];
  assert.equal(source.schema,'weal_local_import');
  assert.equal(source.label,'旧版 WeAL 手工导入');
  const privateSlot=await history.call('history_messages',{accountId:primary,query:{}});
  assert.deepEqual(privateSlot.data.map(row=>row.text),['owned alpha']);
  const imported=await history.call('history_messages',{accountId:importAccount,query:{}});
  assert.deepEqual(imported.data.map(row=>row.text),['explicitly imported old file']);
  assert.deepEqual((await history.call('native_messages',{accountId:importAccount})).data,[]);
  assert.throws(()=>history.openView(primary,source.id),{code:'SOURCE_NOT_FOUND'});
});

test('paging preserves time order and scope across search, date, server IDs and conversation anchors', async t=>{
  const {history,bind,incoming,browse}=await fixture(t);
  const binding=bind();
  for (let i=1;i<=7;i++) incoming(binding,{server:String(i),offset:i===4 ? 3 : i,text:'fixture '+i});
  incoming(binding,{chat:room,author:member,server:'9',offset:8,text:'unrelated'});
  const listed=await browse('browse_conversations',{search:'FIXTURE',limit:1});
  assert.equal(listed.data[0].id,peer);
  assert.equal(listed.next_cursor,null);
  const query={conversation_id:peer,search:'fixture',limit:2,from:time+2,until:time+7};
  const latest=await browse('browse_messages',query);
  assert.deepEqual(latest.data.map(row=>row.server_id),['5','6']);
  assert.equal(latest.context.mode,'weal_local_archive');
  const older=await browse('browse_messages',{...query,cursor:latest.older_cursor},{direction:'older'});
  assert.deepEqual(older.data.map(row=>row.server_id),['3','4']);
  const newer=await browse('browse_messages',{...query,cursor:older.newer_cursor},{direction:'newer'});
  assert.deepEqual(newer.data.map(row=>row.server_id),['5','6']);
  const around=await browse('browse_messages',query,{direction:'around',anchor_id:older.data[1].id});
  assert.deepEqual(around.data.map(row=>row.server_id),['3','4']);
  await deny(browse('browse_messages',{...query,cursor:older.newer_cursor,search:'unrelated'},{direction:'newer'}),'INVALID_CURSOR');
  await deny(browse('browse_messages',query,{direction:'around',anchor_id:'not-real'}),'MESSAGE_NOT_FOUND');
  const page=await history.call('history_messages',{accountId:primary,query});
  assert.deepEqual(page.data.map(row=>row.server_id),['6','5']);
  const next=await history.call('history_messages',{accountId:primary,query:{...query,cursor:page.next_cursor}});
  assert.deepEqual(next.data.map(row=>row.server_id),['4','3']);
});

function sheetFrom(archive) {
  for(let offset=0;archive.readUInt32LE(offset)===0x04034b50;) {
    const size=archive.readUInt32LE(offset+18),nameLength=archive.readUInt16LE(offset+26);
    const name=archive.subarray(offset+30,offset+30+nameLength).toString();
    const start=offset+30+nameLength+archive.readUInt16LE(offset+28);
    if(name==='xl/worksheets/sheet1.xml') {
      const data=inflateRawSync(archive.subarray(start,start+size));
      assert.equal(crc32(data),archive.readUInt32LE(offset+14));
      return data.toString();
    }
    offset=start+size;
  }
  throw Error('sheet missing');
}

test('exports consume one authorized target, preserve textual IDs, escape documents and cannot overwrite',async t=>{
  const {history,bind,incoming,browse,directory,approved}=await fixture(t);
  const binding=bind();
  incoming(binding,{server:exactId,text:'=1+1 <script>alert(0)</script>'});
  incoming(binding,{server:'43',text:'not in filtered export'});
  const query={search:'<script>'};
  const filename=path.join(directory,'owned.csv');
  const args={accountId:primary,query,format:'csv',path:filename};
  await deny(history.call('save_history_export',args),'SAVE_PATH_REQUIRED');
  approved.add(filename);
  const bytes=await history.call('save_history_export',args);
  const csv=await fs.readFile(filename,'utf8');
  assert.equal(bytes,Buffer.byteLength(csv));
  assert.match(csv,new RegExp(exactId));
  assert.match(csv,/"'=1\+1/);
  assert.doesNotMatch(csv,/not in filtered export/);
  approved.add(filename);
  await deny(history.call('save_history_export',args),'EXPORT_DESTINATION_EXISTS_OR_DENIED');
  assert.equal(csv,await fs.readFile(filename,'utf8'));
  const page=await browse('browse_messages',{conversation_id:peer});
  const xlsx=path.join(directory,'owned.xlsx');
  const select={accountId:primary,selection:{username:peer,query:{server_id:exactId}},
    viewId:page.context.generation,path:xlsx,format:'xlsx',requestId:'owned-export'};
  approved.add(xlsx);
  const summary=await history.call('save_live_message_export',select);
  assert.equal(summary.rows,1);
  assert.equal(summary.historical_complete,false);
  const sheet=sheetFrom(await fs.readFile(xlsx));
  assert.match(sheet,new RegExp(`<t xml:space="preserve">${exactId}</t>`));
  assert.match(sheet,/&lt;script&gt;/);
  assert.doesNotMatch(sheet,/<f[ >]|not in filtered export/);
  await deny(history.call('save_live_message_export',{...select,accountId:foreign}),'SOURCE_NOT_FOUND');
  assert.equal(await history.call('clear_browse_cache',{accountId:primary}),1);
  await deny(history.call('save_live_message_export',select),'SOURCE_NOT_FOUND');
  assert.equal((await history.call('history_messages',{accountId:primary,query:{}})).data.length,2);
});

test('a canceled query or export does not publish or delete saved messages',async t=>{
  const {history,bind,incoming,browse,directory,approved}=await fixture(t);
  incoming(bind());
  const request=browse('browse_messages',{conversation_id:peer},{request_id:'owned-cancel-query'});
  await history.call('cancel_browse',{requestId:'owned-cancel-query'});
  await deny(request,'QUERY_CANCELED');
  const filename=path.join(directory,'canceled.json');
  approved.add(filename);
  let release;
  const entered = new Promise(resolve=>{
    history.consumeSaveTarget = ()=>new Promise(done=>{release=()=>done(filename);resolve();});
  });
  const exportRequest=history.call('save_history_export',{accountId:primary,query:{},
    path:filename,format:'json',requestId:'owned-cancel-export'});
  await entered;
  await history.call('cancel_browse',{requestId:'owned-cancel-export'});
  release();
  await deny(exportRequest,'QUERY_CANCELED');
  await assert.rejects(fs.stat(filename),{code:'ENOENT'});
  assert.equal((await history.call('history_messages',{accountId:primary,query:{}})).data.length,1);
});

test('JSON, JSONL and independent SQL retain the exact ID, local provenance and safe text',async t=>{
  const {history,bind,incoming,directory,approved}=await fixture(t);
  const payload="owned 'text' <a href='https://example.invalid/'>link</a>";
  incoming(bind(),{server:exactId,text:payload});
  const outputs = {};
  for (const format of ['json','jsonl','sql','html','md','txt']) {
    const filename=path.join(directory,'standalone.'+format);
    approved.add(filename);
    assert(await history.call('save_history_export',{accountId:primary,query:{},format,path:filename}));
    outputs[format]=await fs.readFile(filename,'utf8');
  }
  const json=JSON.parse(outputs.json),jsonl=JSON.parse(outputs.jsonl);
  assert.equal(json.historical_complete,false);
  assert.equal(json.data_mode,'weal_local_archive');
  assert.equal(json.messages[0].server_id,exactId);
  assert.equal(jsonl.message.text,payload);
  const db = new DatabaseSync(':memory:');
  try {
    db.exec(outputs.sql);
    const row=db.prepare('SELECT server_id,text FROM weal_local_messages').get();
    assert.equal(row.server_id,exactId);
    assert.equal(row.text,payload);
  }finally{db.close();}
  assert.match(outputs.html,/&lt;a href=/);
  assert.doesNotMatch(outputs.html,/<a href=/);
  assert.match(outputs.md,/&lt;a href=/);
  assert.match(outputs.txt,new RegExp(exactId));
});
