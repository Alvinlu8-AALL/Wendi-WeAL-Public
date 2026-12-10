'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const os=require('node:os');
const {createHash,createCipheriv,createDecipheriv,randomBytes}=require('node:crypto');
const {crc32,inflateRawSync}=require('node:zlib');
const {DatabaseSync}=require('node:sqlite');
const {Backend}=require('../app/backend.cjs');
const {MacManagementHistory}=require('../app/mac/management-history.cjs');
const {MacManagementSnapshots}=require('../app/mac/management-snapshots.cjs');
const {MacManagementCaptures}=require('../app/mac/management-captures.cjs');

const main='owned-capture-account',other='other-capture-account';
const self='wxid_capture_self',peer='wxid_capture_friend',room='owned_capture@chatroom';
const exact='18446744073709551615';
const epoch=1780000000;
const denied=(promise,code)=>assert.rejects(promise,{code});
async function fixture(t){
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'weal-local-capture-'));
  const profile=path.join(dir,'profile'),approved=new Set(),sourceTargets=new Set(),done=[];
  const key=randomBytes(32);
  const safeStorage={isEncryptionAvailable:()=>true,
    encryptString(value){const nonce=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,nonce);const data=Buffer.concat([cipher.update(value),cipher.final()]);return Buffer.concat([nonce,cipher.getAuthTag(),data]);},
    decryptString(value){const decipher=createDecipheriv('aes-256-gcm',key,value.subarray(0,12));decipher.setAuthTag(value.subarray(12,28));return Buffer.concat([decipher.update(value.subarray(28)),decipher.final()]).toString();}};
  const accountExists=id=>[main,other].includes(id),f={dir,profile,approved,done};
  function open(){
    f.backend=new Backend(profile,0);
    const backend=()=>f.backend;
    f.snapshots=new MacManagementSnapshots({backend,accountExists,safeStorage,
      consumeOpenTarget:({path})=>sourceTargets.delete(path)?path:null});
    f.history=new MacManagementHistory({backend,accountExists,snapshots:()=>f.snapshots});
    f.capture=new MacManagementCaptures({backend,history:()=>f.history,accountExists,safeStorage,
      consumeSaveTarget:({path})=>approved.delete(path)?path:null,onComplete:value=>done.push(value)});
    f.binding=null;
  }
  function close(){f.capture.close();return f.backend.close();}
  open();
  f.reopen=async()=>{await close();open();};
  t.after(async()=>{await close();await fs.rm(dir,{recursive:true,force:true});});
  f.call=(command,args={})=>f.capture.call(command,{accountId:main,...args});
  f.incoming=({account=main,chat=peer,offset=0,id=exact,text='owned original',type=1,metadata}={})=>{
    if(f.backend.receive.session?.account!==account) f.binding=f.backend.receive.bind(account,self,'mac-personal-wechat');
    return f.binding.accept({schema_version:3,account_id:account,sender_id:self,target_id:chat,source:'mac-personal-wechat',
      observed_at:new Date((epoch+offset)*1000).toISOString(),route:{sender:chat,receiver:self,conversation:chat},
      message:{native_message_id:id,message_type:type,text:chat===room?peer+':\n'+text:text,metadata}});
  };
  f.source=async(accountId=main)=>(await f.call('capture_sources',{accountId})).data[0];
  f.start=async(args={})=>f.call('capture_start',{sourceId:(await f.source()).id,from:epoch,until:epoch+100,requestId:'owned-start',...args});
  f.step=(id,requestId)=>f.call('capture_step',{id,requestId});
  f.pick=(filename)=>{const dest=path.join(dir,filename);approved.add(dest);return dest;};
  f.imported=async()=>{
    const filename=path.join(dir,'owned-source.db'),db=new DatabaseSync(filename);
    const table='Msg_'+createHash('md5').update(peer).digest('hex');
    db.exec(`CREATE TABLE Name2Id(user_name TEXT); INSERT INTO Name2Id VALUES('${peer}');
      CREATE TABLE ${table}(local_id INTEGER,create_time INTEGER,local_type INTEGER,message_content TEXT,server_id TEXT,real_sender_id INTEGER)`);
    db.prepare(`INSERT INTO ${table} VALUES(?,?,?,?,?,?)`).run(10,epoch,1,'directly imported original',exact,1);
    db.close();sourceTargets.add(filename);
    return f.snapshots.call('import_history',{accountId:main,path:filename,confirmed:true,allowPlaintext:true});
  };
  return f;
}

test('fixed range freezes encrypted data, commits real pages and resumes after reopening without reading the source again',async t=>{
  const f=await fixture(t);
  for(let i=-1;i<130;i++)f.incoming({offset:i,id:String(i+100),text:`owned capture text ${i}`});
  const source=await f.source();assert.equal(source.data_mode,'weal_local_archive');
  const start=await f.start({until:epoch+125});
  assert.equal(start.rows,0);assert.equal(start.pages,0);assert.equal(start.total_rows,125);assert.equal(start.total_pages,3);
  assert.equal(start.historical_complete,false);assert.equal(start.cross_page_snapshot,true);
  assert.match(start.source_digest,/^[a-f0-9]{64}$/);
  const opaque=f.backend.db.prepare('SELECT original FROM mac_capture_pages WHERE published=0 ORDER BY page LIMIT 1').get().original;
  assert(!Buffer.from(opaque).includes(Buffer.from('owned capture text 0')));
  await denied(f.call('capture_page',{id:start.id,index:0}),'CAPTURE_PAGE_NOT_FOUND');
  await denied(f.start({until:epoch+126}),'IDEMPOTENCY_CONFLICT');
  const first=await f.step(start.id,'owned-step-1');assert.deepEqual([first.rows,first.pages],[60,1]);
  assert.deepEqual(await f.step(start.id,'owned-step-1'),first);
  const page=await f.call('capture_page',{id:start.id,index:0});
  assert.equal(page.rows[0].message.text,'owned capture text 0');assert.equal(page.rows[0].message.server_id,'100');
  await denied(f.call('capture_page',{id:start.id,index:1}),'CAPTURE_PAGE_NOT_FOUND');
  f.backend.db.prepare('DELETE FROM receive_messages WHERE account=?').run(main);
  await f.reopen();
  assert.deepEqual(await f.call('capture_status',{id:start.id}),first);
  assert.equal((await f.call('capture_list')).data[0].id,start.id);
  assert.equal((await f.step(start.id,'owned-step-2')).rows,120);
  const last=await f.step(start.id,'owned-step-3');assert.equal(last.rows,125);assert.equal(last.can_resume,false);
  assert.equal(last.native_gaps_closed,false);assert.equal(last.complete_selected_sources,true);
  assert.equal((await f.call('capture_page',{id:start.id,index:2})).rows.at(-1).message.text,'owned capture text 124');
  assert.equal(f.done.length,1);await f.step(start.id,'owned-step-3');assert.equal(f.done.length,1);
});

test('source/account ownership and explicit ranges are required, and damaged staging never publishes progress',async t=>{
  const f=await fixture(t);f.incoming();f.incoming({account:other,id:'4',text:'foreign stored'});
  const own=await f.source(),foreign=await f.source(other);
  await denied(f.start({sourceId:foreign.id}),'SOURCE_NOT_FOUND');
  await denied(f.start({sourceId:null}),'SOURCE_NOT_FOUND');
  await denied(f.start({from:null}),'INVALID_ARGUMENT');
  await denied(f.start({from:epoch+30,until:epoch}),'INVALID_ARGUMENT');
  const view=f.history.openView(main,own.id);
  await denied(f.call('capture_start',{accountId:other,viewId:view.id,from:epoch,until:epoch+1,requestId:'cross-view'}),'SOURCE_NOT_FOUND');
  const created=await f.call('capture_start',{viewId:view.id,from:epoch,until:epoch+1,requestId:'correct-view'});
  const original=f.backend.db.prepare('SELECT original FROM mac_capture_pages WHERE capture=?').get(created.id).original;
  const corrupted=Buffer.from(original);corrupted[corrupted.length-1]^=1;
  f.backend.db.prepare('UPDATE mac_capture_pages SET original=? WHERE capture=?').run(corrupted,created.id);
  await denied(f.step(created.id,'bad-step'),'CAPTURE_CORRUPTED');
  assert.equal((await f.call('capture_status',{id:created.id})).rows,0);
  assert.deepEqual((await f.call('capture_list',{accountId:other})).data,[]);
  await denied(f.call('capture_status',{accountId:other,id:created.id}),'CAPTURE_NOT_FOUND');
});

test('local visible edits are revision checked, kept apart from the original and reversible after reopening',async t=>{
  const f=await fixture(t);f.incoming();
  const start=await f.start();await f.step(start.id,'edit-first');
  const page=await f.call('capture_page',{id:start.id,index:0});
  const edit={id:start.id,index:0,row:0,revision:page.revision,patch:{text:'local edited text',timestamp:epoch+10,message_type:'1'}};
  await denied(f.call('capture_edit_preview',{...edit,patch:{...edit.patch,extra:{username:peer,server_id:'9'}}}),'EDIT_FIELDS_READ_ONLY');
  const a=await f.call('capture_edit_preview',edit),stale=await f.call('capture_edit_preview',edit);
  assert.equal(a.before.text,'owned original');assert.equal(a.after.text,'local edited text');
  await f.call('capture_edit_apply',{id:a.id,action:'apply'});
  await denied(f.call('capture_edit_apply',{id:stale.id,action:'apply'}),'DOCUMENT_CONFLICT');
  let updated=await f.call('capture_page',{id:start.id,index:0});
  assert.equal(updated.rows[0].message.text,'local edited text');assert.equal(updated.rows[0].message.content_status,'edited_local');
  const capture=f.backend.db.prepare('SELECT original,overlay FROM mac_capture_pages WHERE capture=?').get(start.id);
  assert(!Buffer.from(capture.original).includes(Buffer.from('owned original')));
  assert(!Buffer.from(capture.overlay).includes(Buffer.from('local edited text')));
  await f.reopen();
  const preview=await f.call('capture_original_preview',{id:start.id,index:0,row:0,revision:updated.revision});
  assert.equal(preview.before.text,'local edited text');assert.equal(preview.after.text,'owned original');
  await f.call('capture_edit_apply',{id:preview.id,action:'apply'});
  updated=await f.call('capture_page',{id:start.id,index:0});
  assert.equal(updated.rows[0].message.text,'owned original');assert.equal(updated.rows[0].message.server_id,exact);
  assert.equal((await f.call('capture_edits'))[0].length,3);
  assert.equal((await f.history.call('native_messages',{accountId:main})).data[0].payload.message.text,'owned original');
});

test('an imported SQLite source remains separately archived after the independent imported snapshot is removed',async t=>{
  const f=await fixture(t);f.incoming();const source=await f.imported();
  assert.deepEqual((await f.call('capture_sources')).data.map(row=>row.data_mode),['weal_local_archive','imported_snapshot']);
  const start=await f.start({sourceId:source.id,until:epoch+1});
  assert.equal(start.source_data_mode,'imported_snapshot');
  await f.snapshots.call('remove_history',{accountId:main,id:source.id});
  await f.step(start.id,'fixture-import-complete');
  const page=await f.call('capture_page',{id:start.id,index:0});
  assert.deepEqual(page.rows.map(row=>row.message.text),['directly imported original']);
  assert.equal(page.rows[0].message.server_id,exact);
});

function unpack(zip){
  const result={};
  for(let offset=0;zip.readUInt32LE(offset)===0x04034b50;){
    const size=zip.readUInt32LE(offset+18),nameLength=zip.readUInt16LE(offset+26),extraLength=zip.readUInt16LE(offset+28);
    const name=zip.subarray(offset+30,offset+30+nameLength).toString(),start=offset+30+nameLength+extraLength;
    const bytes=inflateRawSync(zip.subarray(start,start+size));
    assert.equal(crc32(bytes),zip.readUInt32LE(offset+14));result[name]=bytes.toString();offset=start+size;
  }
  return result;
}

test('special records and reports follow saved pages; exports are picker scoped and ZIP exposes its text-only contents',async t=>{
  const f=await fixture(t);f.incoming({text:'=owned <script>ordinary</script>'});
  f.incoming({chat:room,offset:2,id:'2',type:49,text:'known reference',metadata:'<msg><appmsg><type>57</type><cdn>never-export</cdn></appmsg></msg>'});
  f.incoming({chat:room,offset:3,id:'3',type:3,text:''});
  f.incoming({offset:4,id:'4',type:10002,text:'撤回通知'});
  const created=await f.start();const id=created.id;await f.step(id,'records-step');
  const records=await f.call('capture_records',{id,requestId:'owned-records',query:{}});
  assert.deepEqual(records.data.map(item=>item.detail.kind),['quote','revoke']);
  assert.equal(records.data[0].detail.text,'known reference');assert.equal(records.data[0].server_id,'2');
  await denied(f.call('capture_records',{id,requestId:'owned-raw-status',query:{raw_status:'unknown'}}),'RECORD_FIELD_UNAVAILABLE');
  const located=await f.call('capture_message_location',{id,requestId:'owned-locate',username:peer,serverId:exact});
  assert.deepEqual(located.position,{page:0,row:0});
  const report=await f.call('capture_report',{id,requestId:'owned-report',filter:{}});
  assert.equal(report.counted_rows,4);assert.equal(report.active_days,1);assert.equal(report.received,4);
  assert.equal(report.by_conversation[room],2);assert.equal(report.historical_complete,false);
  const filename=path.join(f.dir,'capture.csv');
  const csvArgs={id,format:'csv',path:filename,requestId:'owned-csv'};
  await denied(f.call('capture_export',csvArgs),'SAVE_PATH_REQUIRED');
  f.approved.add(filename);await f.call('capture_export',csvArgs);
  const bytes=await fs.readFile(filename,'utf8');assert.match(bytes,/"'=owned/);assert.match(bytes,new RegExp(exact));assert.doesNotMatch(bytes,/never-export/);
  f.approved.add(filename);await denied(f.call('capture_export',csvArgs),'EXPORT_DESTINATION_EXISTS_OR_DENIED');
  assert.equal(await fs.readFile(filename,'utf8'),bytes);
  const zipPath=f.pick('text-bundle.zip');
  const zip=await f.call('capture_bundle_export',{id,path:zipPath,requestId:'owned-zip'});
  assert.equal(zip.rows,4);assert.equal(zip.media,0);assert.equal(zip.missing_media,1);
  const files=unpack(await fs.readFile(zipPath));assert.deepEqual(Object.keys(files),['index.html','messages.json','manifest.json']);
  assert.match(files['index.html'],/&lt;script&gt;ordinary/);assert.doesNotMatch(files['index.html'],/<script>/);
  assert.equal(JSON.parse(files['manifest.json']).media_packaged,false);
  assert.equal(JSON.parse(files['messages.json']).archive.source_digest,created.source_digest);
});

test('canceling before capture or file publication retains the frozen pages and no new file',async t=>{
  const f=await fixture(t);f.incoming();const source=await f.source();
  const start=f.call('capture_start',{sourceId:source.id,from:epoch,until:epoch+1,requestId:'owned-cancel-create'});
  f.capture.cancel('owned-cancel-create');await denied(start,'QUERY_CANCELED');
  const created=await f.start();await f.step(created.id,'owned-cancel-out-step');
  const dest=path.join(f.dir,'canceled.json');let release;
  const entered=new Promise(resolve=>{f.capture.consumeSaveTarget=()=>new Promise(done=>{release=()=>done(dest);resolve();});});
  const output=f.call('capture_export',{id:created.id,path:dest,format:'json',requestId:'owned-cancel-filename'});
  await entered;f.capture.cancel('owned-cancel-filename');release();await denied(output,'QUERY_CANCELED');
  await assert.rejects(fs.stat(dest),{code:'ENOENT'});
  assert.equal((await f.call('capture_page',{id:created.id,index:0})).rows.length,1);
});
