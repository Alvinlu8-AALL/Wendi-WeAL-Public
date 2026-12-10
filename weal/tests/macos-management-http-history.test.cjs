'use strict';

const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {DatabaseSync}=require('node:sqlite');
const {createHash,randomUUID}=require('node:crypto');
const {Backend}=require('../app/backend.cjs');
const {MacManagementCore}=require('../app/mac/management-core.cjs');
const {MacManagementHistory}=require('../app/mac/management-history.cjs');
const {MacManagementStore}=require('../app/mac/management-store.cjs');
const {MacManagementSnapshots}=require('../app/mac/management-snapshots.cjs');

const browseScopes=['messages:read','contacts:read','sessions:read'];
const allScopes=['sources:read',...browseScopes];
const voiceScopes=['messages:read','media:read','operations:create'];
const peer='wxid_owned_contact';
const self='wxid_owned_self';
const otherChat='owned_room@chatroom';
const exact='18446744073709551615';
const time=1780660000;
const table='Msg_'+createHash('md5').update(peer).digest('hex');

async function fixture(t) {
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'owned-weal-http-history-'));
  const safeStorage={isEncryptionAvailable:()=>true,encryptString:text=>Buffer.from(text),decryptString:bytes=>bytes.toString()};
  const backend=new Backend(dir,0,null,{voiceStorage:safeStorage});
  const store=new MacManagementStore(dir,{backend,safeStorage});
  const selected=new Set();
  let core;
  const accountExists=id=>core.accounts().some(row=>row.id===id);
  const snapshots=new MacManagementSnapshots({backend:()=>backend,accountExists,safeStorage,
    consumeOpenTarget:({path,kind})=>kind==='history'&&selected.delete(path)?path:null});
  const history=new MacManagementHistory({backend:()=>backend,accountExists,snapshots:()=>snapshots});
  core=new MacManagementCore({dir,safeStorage,backend:()=>backend,store:()=>store,history:()=>history,snapshots:()=>snapshots});
  t.after(async()=>{await core.close();await store.dispose();await backend.close();await fs.rm(dir,{recursive:true,force:true});});
  const {id:account}=await core.call('register_account',{label:'Owned archive slot'});
  const {id:foreign}=await core.call('register_account',{label:'Other archive slot'});
  await backend.start();
  const binding=backend.receive.bind(account,self,'mac-personal-wechat',null,null,null,null,randomUUID());
  const payload={schema_version:3,source:'mac-personal-wechat',account_id:account,sender_id:self,target_id:peer,
    observed_at:new Date((time+50)*1000).toISOString(),route:{sender:peer,receiver:self,conversation:peer},
    message:{native_message_id:'1002',message_type:1,text:'Owned WeAL observation'}};
  assert.equal(binding.accept(payload),true);
  const oldGrant=backend.grant('Legacy setup grant',{receive:true});
  const legacy={secret:oldGrant.headers.Authorization.slice(7),
    id:backend.db.prepare("SELECT id FROM grants WHERE label='Legacy setup grant'").get().id};
  binding.close();

  async function importFixture(id,filename,title) {
    const file=path.join(dir,filename), sqlite=new DatabaseSync(file);
    try{
      sqlite.exec(`
        CREATE TABLE Name2Id(user_name TEXT);
        INSERT INTO Name2Id(rowid,user_name) VALUES(1,'${peer}');
        CREATE TABLE contact(username TEXT,nick_name TEXT,remark TEXT,alias TEXT);
        CREATE TABLE SessionTable(username TEXT,last_timestamp INTEGER,summary TEXT,unread_count INTEGER);
        CREATE TABLE ${table}(local_id INTEGER,create_time INTEGER,local_type INTEGER,message_content TEXT,
          server_id TEXT,sort_seq INTEGER,real_sender_id INTEGER);
      `);
      sqlite.prepare('INSERT INTO contact VALUES(?,?,?,?)').run(peer,'Nickname '+title,'Remark '+title,'alias');
      sqlite.prepare('INSERT INTO contact VALUES(?,?,?,?)').run(otherChat,'Room '+title,null,null);
      sqlite.prepare('INSERT INTO SessionTable VALUES(?,?,?,?)').run(peer,time,'Older session label',5);
      sqlite.prepare('INSERT INTO SessionTable VALUES(?,?,?,?)').run(otherChat,time+10,'Room has no message rows',2);
      const insert=sqlite.prepare(`INSERT INTO ${table} VALUES(?,?,?,?,?,?,1)`);
      insert.run(1,time+1,1,title+' older','123',1);
      insert.run(9223372036854775807n,time+2,1,title+' latest',exact,9223372036854775806n);
    } finally {sqlite.close();}
    selected.add(file);
    return snapshots.call('import_history',{accountId:id,path:file,allowPlaintext:true,confirmed:true});
  }
  const primarySource=await importFixture(account,'owned-primary.sqlite','First');
  const otherSource=await importFixture(foreign,'owned-other.sqlite','Foreign');
  const issue=(scopes,id=account)=>core.tokens.issue({label:'Owned history reader',accountIds:[id],scopes,validity:{kind:'permanent'}});
  const get=(token,route,params={})=>request(token,route+'?'+new URLSearchParams({account_id:account,...params}));
  const post=(token,route,body)=>request(token,route,{method:'POST',
    headers:{'Content-Type':'application/json',Accept:'application/json, text/event-stream'},body:JSON.stringify(body)});
  async function request(token,route,options={}) {
    const response=await fetch('http://127.0.0.1:'+backend.server.address().port+(route.startsWith('/mcp')?route:'/api/v1'+route),{
      ...options,signal:AbortSignal.timeout(6000),
      headers:{Authorization:'Bearer '+token.secret,...options.headers}});
    return {status:response.status,data:await response.json()};
  }
  const browse=(token,route,query={},options={},accountId=account)=>post(token,'/browse/'+route,{
    account_id:accountId,request:{request_id:randomUUID(),mode:'imported_snapshot',source_id:primarySource.id,direction:'latest',query,...options}});
  return {dir,backend,core,history,legacy,account,foreign,primarySource,otherSource,get,post,browse,issue};
}

const errorCode=result=>result.data.error?.code??result.data.error;
const ok=result=>{assert.equal(result.status,200,JSON.stringify(result.data));return result.data;};

test('history sources and directories have truthful provenance, account ownership and scoped keyset pages',async t=>{
  const f=await fixture(t);
  const sources=f.issue(['sources:read']), contacts=f.issue(['contacts:read']), sessions=f.issue(['sessions:read']);
  const first=ok(await f.get(sources,'/sources',{limit:1}));
  assert.equal(first.data_mode,'mixed_local_history');
  assert.equal(first.historical_complete,false);
  assert.ok(first.next_cursor);
  const second=ok(await f.get(sources,'/sources',{limit:1,cursor:first.next_cursor}));
  assert.deepEqual([...first.data,...second.data].map(row=>row.data_mode).sort(),['imported_snapshot','weal_local_archive']);
  assert.equal(second.next_cursor,null);
  const only=ok(await f.get(sources,'/sources',{mode:'imported_snapshot'}));
  assert.equal(only.data[0].schema,'wechat4_columns_v1');
  assert.equal(only.data[0].real_wechat_verified,false);
  assert.equal(only.data[0].id,f.primarySource.id);
  assert.match(only.data[0].source_sha256,/^[a-f0-9]{64}$/u);
  assert.doesNotMatch(JSON.stringify(only),/owned-primary.sqlite|Foreign/);
  assert.equal((await f.get(sources,'/sources',{account_id:f.foreign})).status,403);
  assert.equal((await f.get(f.legacy,'/sources')).status,404);
  assert.equal((await f.get(sources,'/contacts')).status,403);
  assert.equal((await f.get(contacts,'/contacts',{source_id:f.otherSource.id})).status,404);
  assert.equal((await f.get(contacts,'/contacts',{mode:'imported_snapshot',cursor:first.next_cursor})).status,400);

  const page=ok(await f.get(contacts,'/contacts',{source_id:f.primarySource.id,limit:1}));
  const next=ok(await f.get(contacts,'/contacts',{source_id:f.primarySource.id,limit:1,cursor:page.next_cursor}));
  assert.deepEqual([...page.data,...next.data].map(row=>row.username),[otherChat,peer]);
  assert.deepEqual(next.data[0],{username:peer,nickname:'Nickname First',remark:'Remark First',alias:'alias'});
  const matched=ok(await f.get(contacts,'/contacts',{source_id:f.primarySource.id,search_query:'remark'}));
  assert.equal(matched.data.length,1);
  assert.equal(matched.data[0].username,peer);
  const readSessions=ok(await f.get(sessions,'/sessions',{source_id:f.primarySource.id,limit:1}));
  assert.deepEqual(readSessions.data[0],{username:otherChat,summary:'Room has no message rows',timestamp:time+10,unread_count:2});
  const later=ok(await f.get(sessions,'/sessions',{source_id:f.primarySource.id,limit:1,cursor:readSessions.next_cursor}));
  assert.equal(later.data[0].summary,'First latest');
  assert.equal(later.data[0].unread_count,5);
  const local=ok(await f.get(sessions,'/sessions',{mode:'weal_local_archive'}));
  assert.equal(local.data_mode,'weal_local_archive');
  assert.deepEqual(local.data.map(row=>row.summary),['Owned WeAL observation']);
});

test('offline browse navigates exact IDs and applies source, date, sender, title and direction filters',async t=>{
  const f=await fixture(t);
  const browse=f.issue(browseScopes);
  const contacts=f.issue(['contacts:read','messages:read']);
  assert.equal((await f.browse(contacts,'conversations')).status,403);
  const groups=ok(await f.browse(browse,'conversations',{limit:1}));
  assert.equal(groups.data[0].id,otherChat);
  assert.equal(groups.data[0].display_name,'Room First');
  assert.equal(groups.data[0].historical_unread_count,'2');
  const next=ok(await f.browse(browse,'conversations',{limit:1,cursor:groups.next_cursor}));
  assert.equal(next.data[0].display_name,'Remark First');
  assert.equal(next.context.sources[0].id,f.primarySource.id);
  assert.equal(next.context.mode,'imported_snapshot');
  assert.equal(next.historical_complete,false);
  assert.equal(next.context.historical_complete,false);
  assert.equal(ok(await f.browse(browse,'conversations',{search:'remark'})).data.length,1);
  assert.equal(ok(await f.browse(browse,'conversations',{from:time+1,until:time+2})).data[0].id,peer);

  const latest=ok(await f.browse(browse,'messages',{conversation_id:peer,limit:1}));
  const [row]=latest.data;
  assert.equal(row.server_id,exact);
  assert.equal(row.local_id,'9223372036854775807');
  assert.equal(row.sequence,'9223372036854775806');
  assert.equal(row.sender_name,'Remark First');
  assert.equal(row.message_type,'1');
  assert.ok(latest.older_cursor);
  assert.equal(latest.newer_cursor,null);
  const older=ok(await f.browse(browse,'messages',{conversation_id:peer,limit:1,cursor:latest.older_cursor},{direction:'older'}));
  assert.deepEqual(older.data.map(value=>value.server_id),['123']);
  const around=ok(await f.browse(browse,'messages',{conversation_id:peer,sender_id:peer,limit:1},
    {direction:'around',anchor_id:row.id}));
  assert.equal(around.data[0].id,row.id);
  assert.equal((await f.browse(browse,'messages',{conversation_id:otherChat,limit:1,cursor:latest.older_cursor},{direction:'older'})).status,400);
  assert.equal((await f.browse(browse,'messages',{conversation_id:peer},{source_id:f.otherSource.id})).status,404);
  assert.equal((await f.browse(browse,'messages',{conversation_id:peer},{},f.foreign)).status,403);
  assert.equal(errorCode(await f.browse(browse,'messages',{conversation_id:peer},{mode:'realtime'})),'UNSUPPORTED_PLATFORM');
  assert.equal((await f.post(browse,'/contacts/live',{account_id:f.account})).status,501);
  assert.equal(f.history.views.size,0,'Bot pages do not consume desktop view slots');
});

test('owned cancellation does not leak across tokens and shares the existing voice grant boundary',async t=>{
  const f=await fixture(t);
  const token=f.issue(browseScopes), sameAccount=f.issue(browseScopes);
  const id=randomUUID();
  const cancel=(actor,request_id,account_id=f.account)=>f.post(actor,'/browse/cancel',{account_id,request_id});
  assert.equal(ok(await cancel(sameAccount,id)).cancel_requested,true);
  const query={conversation_id:peer,limit:1};
  assert.equal(ok(await f.browse(token,'messages',query,{request_id:id})).data.length,1);
  assert.equal((await cancel(token,id,f.foreign)).status,403);
  assert.equal(ok(await cancel(token,id)).cancel_requested,true);
  assert.equal(errorCode(await f.browse(token,'messages',query,{request_id:id})),'QUERY_CANCELED');
  assert.equal(ok(await f.browse(token,'messages',query,{request_id:id})).data.length,1);

  const read=f.history.readHttpBrowse.bind(f.history);
  let entered,continueRead;
  const admitted=new Promise(resolve=>{entered=resolve;});
  const paused=new Promise(resolve=>{continueRead=resolve;});
  f.history.readHttpBrowse=async (...args)=>{entered();await paused;return read(...args);};
  const active=f.browse(token,'messages',query,{request_id:id});
  try {
    await admitted;
    assert.equal(ok(await cancel(token,id)).cancel_requested,true);
  } finally {continueRead();}
  assert.equal(errorCode(await active),'QUERY_CANCELED');

  const voice=f.issue(voiceScopes), both=f.issue([...new Set([...voiceScopes,...browseScopes])]);
  for (const grant of [voice,both,f.legacy]) {
    const requestId=randomUUID(), abort=new AbortController();
    f.backend.receivedVoice.job={id:requestId,account:f.account,grant:grant.info?.id??grant.id,abort};
    assert.equal(ok(await cancel(grant,requestId)).ok,true);
    assert.equal(abort.signal.aborted,true);
  }
  f.backend.receivedVoice.job=null;
});

test('REST and MCP authorized history reads continue while the desktop window is locked',async t=>{
  const f=await fixture(t);
  const token=f.issue(allScopes);
  await f.core.call('configure_app_lock',{password:'Owned fixture password',currentPassword:'',hello:false,idleMinutes:0});
  await f.core.call('lock_desktop');
  await assert.rejects(f.core.call('bootstrap'),{code:'APP_LOCKED'});
  assert.equal(ok(await f.get(token,'/sources')).data.length,2);
  const mcp=await f.post(token,'/mcp/read',{jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'api_read',arguments:{
    method:'POST',path:'/api/v1/browse/messages',body:{account_id:f.account,request:{
      request_id:randomUUID(),mode:'imported_snapshot',source_id:f.primarySource.id,direction:'latest',
      query:{conversation_id:peer,limit:1}
    }}
  }}});
  assert.equal(mcp.status,200);
  assert.equal(mcp.data.result.structuredContent.status,200);
  assert.equal(mcp.data.result.structuredContent.body.data[0].server_id,exact);
  f.backend.revoke(token.info.id);
  assert.equal((await f.get(token,'/sources')).status,401);
});
