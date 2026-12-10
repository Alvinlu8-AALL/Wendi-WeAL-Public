'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const {createHash,createCipheriv,createDecipheriv,randomBytes} = require('node:crypto');
const {Backend} = require('../app/backend.cjs');
const {OneBotChannel} = require('../app/mac/onebot-channel.cjs');
const {normalize} = require('../app/mac/onebot-message.cjs');
const {configuration} = require('../app/mac/personal-driver.cjs');

const root=path.join(__dirname,'../../weal-core/tests/fixtures');
const own=name=>fs.readFileSync(path.join(root,name));
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const self='wxid_fixture_assets',chat='wxid_fixture_source';
const id='45050001-ef10-40aa-861d-841211630e3c';
const desktop={pid:123,started_us:1760000000000000};
const media=[
 {kind:'emoticon',type:47,mime:'image/gif',bytes:own('owned-send-emoticon.gif')},
 {kind:'image',type:3,mime:'image/png',bytes:own('owned-image.png')},
 {kind:'file',type:49,mime:'application/octet-stream',name:'自有附件.pdf',bytes:Buffer.from('%PDF-1.4\n% owned attachment fixture\n%%EOF\n')},
 {kind:'video',type:43,mime:'video/mp4',bytes:own('owned-video.mp4')}
].map((row,index)=>({...row,id:String(18446744073709551612n+BigInt(index))}));

function fixtureStorage(){
 const key=randomBytes(32);
 return {available:true,isEncryptionAvailable(){return this.available;},
  encryptString(value){
   const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,iv);
   const body=Buffer.concat([cipher.update(value,'utf8'),cipher.final()]);
   return Buffer.concat([iv,cipher.getAuthTag(),body]);
  },
  decryptString(bytes){
   const decipher=createDecipheriv('aes-256-gcm',key,bytes.subarray(0,12));
   decipher.setAuthTag(bytes.subarray(12,28));
   return Buffer.concat([decipher.update(bytes.subarray(28)),decipher.final()]).toString('utf8');
  }};
}

test('saving received media preserves assets and never submits a message',async t=>{
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'weal-owned-saved-assets-'));
 const storage=fixtureStorage();
 let backend=new Backend(directory,0,null,{voiceStorage:storage}),reads=0;
 t.after(async()=>{if(backend.db.isOpen)await backend.close();fs.rmSync(directory,{recursive:true,force:true});});
 const kinds=media.map(row=>row.kind);
 const runtime={configuration:{conversations:[chat]},verifyDesktop:stamp=>stamp===desktop};
 const channel=new OneBotChannel(backend.receive,{personal:true,personalRuntime:runtime});
 Object.assign(channel,{config:configuration,expected:self,approvedKinds:kinds,approvedQuoteMedia:[],loginSession:id,desktopInstance:desktop,
  inbox:{pending:[]},allowText:true,socket:{
   async request(op,body){assert.equal(op,'subscribe');return {self_id:self,login_session_id:body.login_session_id,desktop_instance:desktop};},
   async readNativeMedia({server_id,conversation_id,sender_wxid,kind}){
    reads++;
    const asset=media.find(row=>row.id===server_id);
    assert.equal(asset.kind,kind);assert.equal(conversation_id,chat);assert.equal(sender_wxid,chat);
    return asset;
   }
  }});
 channel.verifyLogin=async()=>true;
 await channel.bindReceiver(channel.generation,{scopedText:true});
 const account=backend.receive.session.account;
 for(const asset of media){
  const data={kind:asset.kind,...(asset.name?{name:asset.name}:{})};
  const row=normalize({post_type:'message',message_type:'private',self_id:self,user_id:chat,
   from_wxid:chat,to_wxid:self,sender_wxid:chat,message_id:asset.id,time:Date.now(),native_type:asset.type,
   ...(asset.name?{native_subtype:6,file_name:asset.name}:{}),message:[{type:'weal_native_media',data}]},
  {self,account,source:channel.source,readAttachments:true,kinds});
  assert(channel.binding.accept(row));
 }
 await backend.start();
 let writer=backend.grant('Authorized reply',{receive:true,send:true});
 let reader=backend.grant('Authorized read',{receive:true});
 const request=(grant,route,method='GET',body,accountId=account)=>fetch(grant.api_url+route+'?account_id='+accountId,{
  method,headers:{...grant.headers,...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined
 });
 const route=(asset,index)=>'/messages/native/'+(index+1)+'/'+asset.kind;
 const stickerBody={account_id:account,request_id:id};
 const denied=await request(reader,route(media[0],0),'POST',stickerBody);
 assert.equal(denied.status,403);await denied.body.cancel();assert.equal(reads,0);
 const bad=await request(writer,route(media[0],0),'POST',{...stickerBody,account_id:'wrong'});
 assert.equal(bad.status,400);await bad.body.cancel();assert.equal(reads,0);
 storage.available=false;
 const unavailable=await request(writer,route(media[0],0),'POST',stickerBody);
 assert.equal(unavailable.status,503);await unavailable.body.cancel();assert.equal(reads,0);
 storage.available=true;
 assert(writer.scope.includes('media:write'));
 const saved=[];
 for(const [index,asset] of media.entries()){
  const target=route(asset,index);
  const response=await request(writer,target,'POST',index===0?stickerBody:undefined);
  assert.equal(response.status,200);
  const value=await response.json();
  const item=index===0?value:value.data;
  if(index!==0)assert.equal(value.sent,false);
  assert.equal(item.account_id,account);assert.equal(item.sha256,hash(asset.bytes));assert.equal(item.size,asset.bytes.length);
  assert.equal(Date.parse(item.expires_at)-Date.parse(item.created_at),86400000);
  if(asset.kind==='video')assert.deepEqual(item.video,{width:32,height:32,duration_ms:200,audio:true});
  const repeat=await request(writer,target,'POST',index===0?stickerBody:undefined);
  assert.deepEqual(await repeat.json(),value);
  const cached=await request(reader,target);
  assert.deepEqual(Buffer.from(await cached.arrayBuffer()),asset.bytes);
  const record=backend.db.prepare('SELECT ciphertext FROM received_media_assets WHERE id=?').get(item.id);
  assert.equal(Buffer.from(record.ciphertext).includes(asset.bytes),false);
  saved.push(item);
 }
 assert.equal(reads,4);
 runtime.configuration.conversations=[];
 const forbiddenPosition=await request(writer,route(media[0],0),'POST',stickerBody);
 assert.equal(forbiddenPosition.status,403);await forbiddenPosition.body.cancel();
 runtime.configuration.conversations=[chat];
 const removed=await request(writer,route(media[3],3),'DELETE');
 assert.deepEqual(await removed.json(),{deleted:true,sent:false});

 await backend.close();
 backend=new Backend(directory,0,null,{voiceStorage:storage});
 await backend.start();
 const base='http://127.0.0.1:'+backend.server.address().port+'/api/v1';
 writer={...writer,api_url:base};reader={...reader,api_url:base};
 const files=await (await request(reader,'/media/files')).json();
 assert.deepEqual(new Set(files.data.map(item=>item.id)),new Set(saved.slice(0,3).map(item=>item.id)));
 const file=await request(reader,'/media/files/'+saved[2].id);
 assert.match(file.headers.get('content-disposition'),/filename\*=UTF-8''%E8/u);
 assert.deepEqual(Buffer.from(await file.arrayBuffer()),media[2].bytes);
 const sticker=await request(reader,'/media/emoticons/'+saved[0].id);
 assert.equal(sticker.headers.get('content-type'),'image/gif');
 assert.deepEqual(Buffer.from(await sticker.arrayBuffer()),media[0].bytes);
 const protectedDelete=await request(reader,'/media/emoticons/'+saved[0].id,'DELETE');
 assert.equal(protectedDelete.status,403);await protectedDelete.body.cancel();
 assert.equal((await request(writer,'/media/emoticons/'+saved[0].id,'DELETE')).status,204);
 assert.equal((await request(reader,'/media/emoticons/'+saved[0].id)).status,404);
 assert.equal((await request(reader,'/media/videos/'+saved[3].id)).status,404);
 assert.equal(backend.db.prepare('SELECT COUNT(*) AS n FROM send_tasks').get().n,0);
});
