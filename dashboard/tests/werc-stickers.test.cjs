'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {createHash,randomUUID}=require('node:crypto'),{MediaLibrary}=require('../app/agent/media-library.cjs');
const {checkSticker}=require('../app/agent/sticker-file.cjs'),{createWercClient}=require('../app/wechat-native/werc-client.cjs');
const {WercTransport}=require('../app/wechat-native/werc-transport.cjs'),{choosePicture,pictureRequest}=require('../app/agent/picture-reply.cjs');
const {requestPictureChoices}=require('../app/agent/picture-intent.cjs');
const file=require.resolve('../app/media/noto-animated-pack.json'),pack=require('../app/media/noto-animated-pack.json');
const directory=t=>{const root=fs.mkdtempSync(path.join(os.tmpdir(),'wendi-stickers-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));return root;};
test('all three attributed animations obey the native limits; importing duplicate assets keeps prior choices',t=>{
 const lib=new MediaLibrary(directory(t));assert.equal(lib.importPack(file,true,true).imported,3);
 for(const row of lib.list()){
  const b=lib.enabledImage(row.id,true).bytes,meta=checkSticker(b);assert(meta.frames>1&&meta.frames<=120&&meta.durationMs>0&&meta.durationMs<=60000);
  assert.equal(row.source.modified,false);assert.match(row.source.license,/CC BY 4\.0/);
  assert.throws(()=>lib.enabledImage(row.id));assert.throws(()=>checkSticker(b.subarray(0,b.length-1)));
 }
 const row=lib.list()[0];lib.edit({...row,enabled:false});assert.equal(lib.importPack(file,true,true).duplicates,3);assert.throws(()=>lib.enabledImage(row.id,true));
});
test('requesting movement cannot choose a same-label still picture; old transports and disabled assets stay excluded',t=>{
 const lib=new MediaLibrary(directory(t));lib.importPack(file,true,true);const gif=lib.list()[0],still={...gif,kind:'png',id:'a'.repeat(64)};
 const rows=[still,{...gif,id:'b'.repeat(64),enabled:false},gif],query=pictureRequest('温迪，给我发一张挥手动图');
 assert.equal(choosePicture(rows,query,true).id,gif.id);assert.equal(choosePicture(rows,query,false),null);
 const choices=requestPictureChoices({text:'有挥手的动画表情吗'},rows,true);assert.deepEqual(choices.map(r=>r.id),[gif.id]);assert.match(choices[0].tags,/动画表情/);
});
test('native GIF uploads and submits as an emoticon bound to the original recipient; queue evidence cannot release a caption',async t=>{
 const root=directory(t),lib=new MediaLibrary(root);lib.importPack(file,true,true);const gif=lib.list()[0],w=new WercTransport('unused',root);
 t.after(()=>w.stop());w.accountId='slot';
 const paths=[],id=randomUUID(),task=randomUUID();
 w.api=createWercClient({accountId:'slot',token:'fixture',fetchImpl:async (url,args)=>{
  paths.push(url.pathname);
  if(url.pathname==='/api/v1/capabilities')return Response.json({data:[{id:'messages.send_emoticon',availability:'ready',requires_foreground:false}]});
  if(url.pathname==='/api/v1/media/emoticons'){
   const file=args.body.get('file');assert.equal(file.type,'image/gif');assert.equal(url.searchParams.get('account_id'),'slot');
   return Response.json({sent:false,data:{account_id:'slot',id,sha256:createHash('sha256').update(Buffer.from(await file.arrayBuffer())).digest('hex'),expires_at:new Date(Date.now()+600000).toISOString()}});
  }
  assert.equal(url.pathname,'/api/v1/messages/send-emoticon');assert.deepEqual(JSON.parse(args.body),{account_id:'slot',username:'fixture@chatroom',asset_id:id});
  return Response.json({data:{state:'unknown',evidence:'native_queued',metadata:{account_id:'slot',id:task}}});
 }});
 w.permits.set('1',{chatId:'fixture@chatroom',sourceKey:'sample',at:Date.now(),next:0});
 const result=await w.request('send-image',{messageId:'1',assetId:gif.id,partCount:2,caption:'嗨'});assert.equal(result.queuedUnconfirmed,true);
 await assert.rejects(w.request('send-picture-caption',{messageId:'1',partIndex:1,partCount:2,text:'嗨'}));assert.equal(paths.filter(p=>p.endsWith('send-emoticon')).length,1);
});
test('malformed and over-limit GIFs fail local inspection before upload',()=>{
 const good=fs.readFileSync(path.join(path.dirname(file),pack.rows[0].file));
 for(const b of [Buffer.alloc(1048577),Buffer.from('not a gif'),good.subarray(0,40)])assert.throws(()=>checkSticker(b));
 const large=Buffer.from(good);large.writeUInt16LE(1025,6);assert.throws(()=>checkSticker(large));
 const slow=Buffer.from(good),at=slow.indexOf(Buffer.from([0x21,0xf9,4]));assert(at>0);slow.writeUInt16LE(6001,at+4);assert.throws(()=>checkSticker(slow));
});
