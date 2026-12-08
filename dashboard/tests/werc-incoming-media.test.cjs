'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const {createWercClient}=require('../app/wechat-native/werc-client.cjs');
const {WercTransport,incomingRow}=require('../app/wechat-native/werc-transport.cjs');
const {IncomingMedia,source}=require('../app/wechat-native/werc-incoming-media.cjs');
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a6kAAAAAASUVORK5CYII=','base64');
const gif=Buffer.from('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==','base64');
const self='tester',slot='slot',group='sample@chatroom';
const options={account:self,scope:'all',groups:true,private:true,name:'温迪'};
function row(position,type,text='',metadata='',chat='peer',sender=chat){
 return {position,payload:{schema_version:3,account_id:slot,target_id:chat,sender_id:self,route:{sender,receiver:self,conversation:chat},observed_at:new Date().toISOString(),message:{message_type:type,native_message_id:String(100+position),text,metadata}}};
}
function rig(){
 const media=new IncomingMedia('unused');let grant='initial';
 const project=r=>incomingRow(r,slot,options,Date.now(),()=>100,(e,type,raw,pos)=>media.project(e,type,raw,pos,grant));
 const accept=r=>{const e=project(r);if(e)media.remember(e,grant);return e;};
 return {media,project,accept,revoke(){grant='regranted';}};
}
const xml='<msg><appmsg><title>物理.docx</title><type>6</type></appmsg></msg>';
const mention='<msgsource><atuserlist>tester</atuserlist></msgsource>';
test('photo tasks wait only for incoming visual evidence, preserve the actual request and respect scope',()=>{
 const {accept,project,revoke}=rig();
 for(const text of ['截图里写了什么','照片上写了什么','请帮我把图片里的英文翻成中文','帮我看看这道题怎么做','请解一下这道题','帮我看看第二题','等下我发你一张照片','Translate the text in this screenshot','我等下发截图，不用解释，只看第二题']){
  assert.equal(accept(row(1,1,text)).imagePurposeCandidate,true,text);
 }
 for(const text of ['聊聊相机','你能看图片吗','请解释一下什么是图片识别','怎么截图','给我发张照片','请发一张图片','这张照片挺好看','上次那张图里写了什么','帮我看看这道题怎么做：2x=4','请总结文档里的图片','请识别动图','不要分析这张图片']){
  assert(!project(row(2,1,text)).imagePurposeCandidate,text);
 }
 const task='请看看截图里哪一步错了';
 accept(row(3,1,task));assert.notEqual(accept(row(4,3,'','','other')).text,task);
 assert.equal(accept(row(5,3)).text,task);
 assert(!project(row(6,1,'图片里写了什么')).imagePurposeCandidate);
 assert.equal(accept(row(7,1,'我再发你一张照片，看看哪步错了')).imagePurposeCandidate,true);
 accept(row(8,1,'咱们换个话题'));assert.notEqual(accept(row(9,3)).text,task);
 accept(row(10,1,task,mention,group,'alice'));assert.equal(project(row(11,3,'','',group,'bob')),null);
 assert.equal(accept(row(12,3,'','',group,'alice')).text,task);
 accept(row(13,1,'接下来我发一张照片',mention,group,'alice'));revoke();
 assert.equal(project(row(14,3,'','',group,'alice')),null);
 assert(!project(row(15,1,task,'',group,'alice')).imagePurposeCandidate);
 accept(row(16,1,task));assert.equal(accept(row(17,1,'先不发了')).cancelPendingPhoto,true);
 assert.notEqual(accept(row(18,3)).text,task);
});
test('portable install alias accepts private pictures but a redirected media directory is rejected',t=>{
 const {createWechatTransport}=require('../app/wechat-native/werc-transport.cjs');
 const {readImage}=require('../app/wechat-native/image-file.cjs');
 const root=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'wendi-photo-alias-')));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const physical=path.join(root,'private'),alias=path.join(root,'shortcut'),data='portable-data';
 fs.mkdirSync(path.join(physical,data,'WeAL 本机连接'),{recursive:true});
 fs.writeFileSync(path.join(physical,data,'WeAL 本机连接','bot-config.dpapi'),'fixture');
 fs.symlinkSync(physical,alias,process.platform==='win32'?'junction':'dir');
 const worker=createWechatTransport({dataDir:path.join(alias,data),backend:'weal'});
 const projected=rig().accept(row(1,3));
 assert.equal(projected.text,'[对方发来一张图片]');
 const ref=projected[source],result=worker.media.save('fixture',ref,png);
 const images=path.join(alias,data,'微信原生连接','images');
 assert.deepEqual(readImage(images,result.imagePath),png);
 worker.media.release('fixture');
 assert.equal(fs.existsSync(result.imagePath),false);
 fs.rmdirSync(images);
 const other=path.join(root,'other');fs.mkdirSync(other);
 // Create the fixture at its physical path: Node 24 cannot reliably create a junction through another junction.
 fs.symlinkSync(other,path.join(physical,data,'微信原生连接','images'),process.platform==='win32'?'junction':'dir');
 assert.throws(()=>worker.media.save('fixture',ref,png),/unsafe_media_directory/);
 assert.deepEqual(fs.readdirSync(other),[]);
});
test('media metadata need an authenticated incoming route and a current grant; XML and URLs never become user text',()=>{
 const {project}=rig();for(const [type,kind] of [[3,'image'],[47,'emoticon'],[43,'video'],[49,'document']]){
  const input=row(1,type,'',type===49?xml:'<ignore>http://example.invalid</ignore>');
  const e=project(input);assert.equal(e.mediaType,kind);assert.equal(e.text.includes('<'),false);assert.equal(e[source].position,1);
  input.payload.route.receiver='other';assert.equal(project(input),null);
 }
 assert.equal(project(row(2,49,'','<!DOCTYPE msg>'+xml)),null);
 assert.equal(project(row(3,49,'',xml.replace('<type>6','<type>5'))),null);
 assert.equal(project(row(4,3,'','',group,group)),null);
 const denied=incomingRow(row(5,3),slot,options,Date.now(),()=>100,()=>null);assert.equal(denied,null);
});
test('group permissions are same-member, same-kind, one-use and revision-bound; probability and quotes never arm',()=>{
 const {accept,project,revoke}=rig();const pic=(i,who='author',type=3)=>row(i,type,'','<msg/>',group,who);
 assert.equal(project(pic(1)),null);
 accept(row(2,1,'请看看图片','',group,'author'));assert.equal(project(pic(3)),null);
 accept(row(4,1,'温迪不用看图','',group,'author'));assert.equal(project(pic(5)),null);
 accept(row(6,1,'温迪看图','',group,'author'));assert.equal(project(pic(7,'other')),null);assert.equal(project(pic(8,'author',47)),null);
 assert.equal(accept(pic(9)).groupTrigger,'name');assert.equal(project(pic(10)),null);
 accept(row(11,1,'请看看这张表情',mention,group,'author'));revoke();assert.equal(project(pic(12,'author',47)),null);
 const quote=row(13,49,'','','sample@chatroom','author');quote.card={kind:'quote',text:'温迪看表情',quoted_text:'以前的话'};
 accept(quote);assert.equal(project(pic(14,'author',47)),null);
 accept(row(15,1,'温迪看图','',group,'author'));assert.equal(project(row(16,3,'','other:\n<msg/>',group)),null);
 const stale=row(17,3,'','',group,'author');stale.payload.observed_at=new Date(Date.now()-20000).toISOString();assert.equal(project(stale),null);
});
test('private file requests before or after bind to original position; unrelated conversations do not join',()=>{
 const {accept}=rig();const waiting=accept(row(1,49,'',xml));assert.equal(waiting.documentTaskKnown,false);
 assert.equal(accept(row(2,1,'今天几号')).mediaType,undefined);
 assert.equal(accept(row(3,1,'总结一下','','other')).mediaType,undefined);
 const reply=accept(row(4,1,'重点检查第二段'));assert.equal(reply.documentTaskKnown,true);assert.equal(reply[source].position,1);
 assert.equal(accept(row(5,1,'总结一下')).mediaType,undefined);
 accept(row(6,1,'帮我检查这份文件里面的论证'));const next=accept(row(7,49,'',xml));assert.equal(next.documentTaskKnown,true);assert.match(next.text,/论证/);
 const video=accept(row(8,43));assert.equal(video.documentTaskKnown,false);assert.equal(accept(row(9,1,'分析一下视频内容')).mediaType,'video');
});
test('group file needs real mention and matching member; a group at no time collects arbitrary files',()=>{
 const {accept,project}=rig();const file=i=>row(i,49,'',xml,group,'author');
 accept(row(1,1,'温迪总结文档','',group,'author'));assert.equal(project(file(2)),null);
 accept(row(3,1,'帮我总结文档',mention,group,'author'));assert.equal(project(row(4,49,'',xml,group,'other')),null);
 const doc=accept(file(5));assert.equal(doc.groupTrigger,'mention');assert.equal(doc.documentTaskKnown,true);assert.equal(project(file(6)),null);
});
test('recent task recovery respects private source, agreement and file boundaries',()=>{
 const {accept,media}=rig();const e=accept(row(1,49,'',xml));
 const req={messageId:'1',chatId:'peer',senderId:'peer',currentAt:e.receivedAtMs,candidates:[{role:'user',sender:'peer',at:e.receivedAtMs-500,content:'请分析文档里面的数据'}]};
 assert.deepEqual(media.resolve(e,{...req,senderId:'other'}),{});
 assert.deepEqual(media.resolve(e,{...req,candidates:[...req.candidates,{role:'user',sender:'peer',documentBoundary:true,content:'收到文件'}]}),{});
 assert.deepEqual(media.resolve(e,req),{task:req.candidates[0].content});assert.equal(e[source].waiting,false);
});
function createClient(run){return createWercClient({accountId:slot,token:'fixture',fetchImpl:run});}
const bytes=(data,mime)=>new Response(data,{headers:{'Content-Type':mime}});
for(const [kind,mime,data] of [['image','image/png',png],['emoticon','image/gif',gif],['file','application/octet-stream',Buffer.from('PK\x03\x04test')],['video','video/mp4',Buffer.from('\x00\x00\x00\x18ftypisom')]]){
 test('documented '+kind+' cache miss is materialized once and verified',async()=>{
  const calls=[];const c=createClient(async (url,options)=>{
   assert.equal(url.href,'http://127.0.0.1:5031/api/v1/messages/native/32/'+kind+'?account_id=slot');
   assert.equal(options.redirect,'error');calls.push(options.method);
   if(calls.length===1)return new Response(null,{status:404});
   if(calls.length===2){
    if(kind==='emoticon')assert.equal(JSON.parse(options.body).account_id,slot);else assert.equal(options.body,undefined);
    return Response.json({sent:false,data:{account_id:slot,size:data.length,sha256:crypto.createHash('sha256').update(data).digest('hex')}});
   }
   return bytes(data,mime);
  });
  assert.deepEqual(await c.readNativeMedia(32,kind,new AbortController().signal,()=>{}),data);assert.deepEqual(calls,['GET','POST','GET']);
 });
}
test('denial, revocation, foreign metadata, oversized or substituted replies fail closed',async()=>{
 for(const scenario of ['forbidden','revoked','wrongAccount','size','sha','mime','wrongBytes']){
  let calls=0,allowed=true;
  const c=createClient(async()=>{
   calls++;
   if(scenario==='forbidden')return new Response(null,{status:403});
   if(scenario==='revoked'){allowed=false;return new Response(null,{status:404});}
   if(scenario==='size')return new Response(png,{headers:{'Content-Type':'image/png','Content-Length':String(9*1024**2)}});
   if(scenario==='mime')return bytes(png,'text/html');
   if(scenario==='wrongBytes')return bytes(gif,'image/png');
   if(calls===1)return new Response(null,{status:404});
   if(calls===2)return Response.json({sent:false,data:{account_id:scenario==='wrongAccount'?'other':slot,size:png.length,sha256:'0'.repeat(64)}});
   return bytes(png,'image/png');
  });
  await assert.rejects(c.readNativeMedia(9,'image',new AbortController().signal,()=>{if(!allowed)throw Error('revoked');}));
  if(['forbidden','revoked'].includes(scenario))assert.equal(calls,1);
 }
});
test('transport consumes only its verified observation, writes temporary bytes and releases on discard or stop',async t=>{
 const root=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'wendi-werc-test-')));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const w=new WercTransport('unused','unused',root);w.accountId=slot;w.options=options;w.cursor=0;
 let grant='grant',seen=0;w.mediaTicket=()=>grant;
 w.api={readMessages:async()=>{if(!seen++)return {data:[row(1,3)],next_cursor:1};await new Promise(resolve=>w.abort.signal.addEventListener('abort',resolve,{once:true}));return {data:[],next_cursor:1};},
 waitForIncoming:async()=>{},readNativeMedia:async(pos,kind,signal,check)=>{check();assert.equal(pos,1);return png;}};
 let event;const incoming=new Promise(resolve=>w.once('incoming',e=>{event=e;w.rememberMediaRequest(e,grant);resolve();}));
 const loop=w.poll();await incoming;assert.equal(event.mediaType,'image');
 await assert.rejects(w.request('fetch-document',{messageId:'1'}));await assert.rejects(w.request('fetch-image',{messageId:'99'}));
 const result=await w.request('fetch-image',{messageId:'1',position:99});assert.deepEqual(fs.readFileSync(result.imagePath),png);
 await assert.rejects(w.request('fetch-image',{messageId:'1'}));
 await w.request('release-image',{messageId:'1'});assert.equal(fs.existsSync(result.imagePath),false);
 await w.stop();await loop;
});

test('native video bubble waits for its task and downloads the original position and reports the optional decoder status',async t=>{
 const {once}=require('node:events');
 const {videoFrames}=require('../app/video/frames.cjs');
 const sample=fs.readFileSync(path.join(__dirname,'fixtures','werc-native-video.mp4'));
 const root=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'wendi-video-bubble-')));
 const w=new WercTransport('unused','unused',root);
 w.accountId=slot;w.options=options;w.cursor=0;w.mediaTicket=()=> 'current-grant';
 let resume;
 const next=new Promise(resolve=>{resume=resolve;});
 let page=0,downloads=0;
 const api=createClient(async (url,init)=>{
   assert.equal(url.pathname,'/api/v1/messages/native/1/video');assert.equal(init.method,'GET');
   downloads++;return bytes(sample,'video/mp4');
 });
 w.api={
   waitForIncoming:async()=>{},
   async readMessages(){
     if(page++===0)return {data:[row(1,43)],next_cursor:1};
     if(page===2){await next;return {data:[row(2,1,'请分析这段视频')],next_cursor:2};}
     await new Promise(resolve=>w.abort.signal.addEventListener('abort',resolve,{once:true}));
     return {data:[],next_cursor:2};
   },
   readNativeMedia:api.readNativeMedia
 };
 w.on('incoming',e=>w.rememberMediaRequest(e,'current-grant'));
 const first=once(w,'incoming'),loop=w.poll();
 t.after(async()=>{resume();await w.stop();await loop;fs.rmSync(root,{recursive:true,force:true});});
 const [waiting]=await first;
 assert.equal(waiting.mediaType,'video');assert.equal(waiting.documentTaskKnown,false);
 await assert.rejects(w.request('fetch-document',{messageId:waiting.messageId}));
 assert.equal(downloads,0);
 const second=once(w,'incoming');resume();const [task]=await second;
 assert.equal(task.mediaType,'video');assert.equal(task.documentTaskKnown,true);
 const {documentPath}=await w.request('fetch-document',{messageId:task.messageId});
 assert.equal(downloads,1);
 const result=await videoFrames(path.dirname(documentPath),documentPath);
 if(result.ok){
  assert.equal(result.duration,3);assert.equal(result.frames,6);assert.equal(result.timestamps.length,6);assert.equal(result.audioRead,false);
  assert.deepEqual(result.bytes.subarray(0,8),Buffer.from('89504e470d0a1a0a','hex'));
 }else{assert.ok(['video_runtime_missing','video_unavailable'].includes(result.error),result.error);}
 await w.request('release-document',{messageId:task.messageId});
 assert.deepEqual(fs.readdirSync(path.dirname(documentPath)),[]);
});


test('a group request arms the requested attachment, with no cross-media analysis',()=>{
 const ask=(a,text)=>a(row(10,1,text,mention,group,'author'));
 const file=(ext)=>row(11,49,'',xml.replace('物理.docx','样本.'+ext),group,'author');
 const video=()=>row(11,43,'','',group,'author');
 for(const [text,expected] of [
  ['请看看这张图片',['image']],['帮我看看这个表情',['emoticon']],['我有一份表格',[]],['你看看今晚吃什么',[]],
  ['帮我核对这张表格里的数据',['xlsx']],['总结一下这份文档',['docx','xlsx','pptx']],['请概括这段视频',['video','mp4']],
  ['请检查附件里有没有错',['docx','xlsx','pptx','video','mp4']],['别分析这份表格',[]],
 ]){
  const {accept,project}=rig();ask(accept,text);
  const media={image:row(11,3,'','',group,'author'),emoticon:row(11,47,'','',group,'author'),video:video(),mp4:file('mp4'),docx:file('docx'),xlsx:file('xlsx'),pptx:file('pptx')};
  for(const [kind,event] of Object.entries(media))assert.equal(Boolean(project(event)),expected.includes(kind),text+' / '+kind);
 }
});
test('a newer group request replaces a previous grant even when the new request is for another target',()=>{
 const {accept,project}=rig();accept(row(1,1,'帮我核对这份文档',mention,group,'author'));
 accept(row(2,1,'请看看这张图片',mention,group,'author'));
 assert.equal(project(row(3,49,'',xml,group,'author')),null);
 assert.equal(accept(row(4,3,'','',group,'author')).mediaType,'image');
});
test('private attachments bind to a matching purpose in either order',()=>{
 const {accept}=rig();
 accept(row(1,1,'请总结这份文档'));assert.equal(accept(row(2,43)).documentTaskKnown,false);
 assert.equal(accept(row(3,1,'帮我看看这个表格')).mediaType,undefined);
 const doc=accept(row(4,49,'',xml));assert.equal(doc.documentTaskKnown,false);
 assert.equal(accept(row(5,1,'帮我看看这张照片')).mediaType,undefined);
 assert.equal(accept(row(6,1,'我看看今晚吃什么')).mediaType,undefined);
 const reply=accept(row(7,1,'请重点检查第二段'));assert.equal(reply[source].position,4);assert.equal(reply.documentTaskKnown,true);
});
test('private lookback honours a newer incompatible purpose and cancellation',()=>{
 const {accept,media}=rig(),e=accept(row(1,49,'',xml));
 const candidate=(content,offset)=>({role:'user',sender:'peer',at:e.receivedAtMs-offset,content});
 const req={chatId:'peer',senderId:'peer',currentAt:e.receivedAtMs};
 for(const text of ['请总结这个视频','看看这张图片','不用看了']){
  assert.deepEqual(media.resolve(e,{...req,candidates:[candidate('请检查这个文档的论证',800),candidate(text,200)]}),{});
  assert.equal(e[source].waiting,true);
 }
 assert.deepEqual(media.resolve(e,{...req,candidates:[candidate('请检查这个文档的论证',800)]}),{task:'请检查这个文档的论证'});
});


test('a real Word file is read only after the matching request and its temporary copy is released',{skip:!fs.existsSync(path.join(__dirname,'../app/wechat-native/runtime/python.exe'))&&'Requires the portable Windows media runtime'}, async t=>{
 const {fixture}=require('./office-fixture.cjs'),{readDocument}=require('../app/documents/reader.cjs');
 const root=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'wendi-office-binding-')));
 t.after(()=>fs.rmSync(root,{force:true,recursive:true}));
 const media=new IncomingMedia(root),grant='test';
 const route=(r)=>incomingRow(r,slot,options,Date.now(),()=>0,(e,type,raw,pos)=>media.project(e,type,raw,pos,grant));
 const waiting=route(row(1,49,'',xml));media.remember(waiting,grant);assert.equal(waiting[source].waiting,true);
 const wrong=route(row(2,1,'请看看这张图片'));assert.equal(wrong[source],undefined);media.remember(wrong,grant);
 const task=route(row(3,1,'请检查文档里的论证'));assert.equal(task[source].position,1);
 const word=path.join(root,'fixture.docx');fixture(word);
 const c=createClient(async(url,init)=>{assert.equal(init.method,'GET');assert.equal(url.pathname,'/api/v1/messages/native/1/file');return bytes(fs.readFileSync(word),'application/octet-stream');});
 const data=await c.readNativeMedia(task[source].position,task[source].kind,new AbortController().signal,()=>{});
 const {documentPath}=media.save('task',task[source],data);const parsed=await readDocument(path.dirname(documentPath),documentPath,'docx');
 assert.equal(parsed.ok,true,parsed.error);assert.match(parsed.text,/水平匀速/);media.release('task');assert.equal(fs.existsSync(documentPath),false);
});


test('a GIF sent as a document requests only its own native file position and becomes a chronological sticker sheet',{skip:!fs.existsSync(path.join(__dirname,'../app/wechat-native/runtime/python.exe'))&&'Requires the portable Windows media runtime'}, async t=>{
 const {emoticonFrames}=require('../app/wechat-native/emoticon-frames.cjs');
 const root=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'wendi-gif-file-')));const w=new WercTransport('unused','unused',root);t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const ask=xml.replace('物理.docx','心情.GIF');const raw=rig(),event=raw.accept(row(22,49,'',ask));assert.equal(event.mediaType,'emoticon');assert.equal(event[source].viaFile,true);
 assert.equal(raw.project(row(24,49,'',ask,group,'alice')),null);raw.accept(row(25,1,'温迪看动图','',group,'alice'));assert.equal(raw.project(row(26,49,'',ask,group,'bob')),null);assert.equal(raw.project(row(27,49,'',ask,group,'alice')).mediaType,'emoticon');
 const frame=Buffer.from('21f904000a0000002c0000000001000100000202440100','hex');const movie=Buffer.concat([gif.subarray(0,19),...Array(12).fill(frame),Buffer.from([59])]);w.mediaTicket=()=>'initial';
 w.permits.set(event.messageId,{chatId:'peer',at:Date.now(),mediaItem:event});
 w.api={readNativeMedia:async(pos,kind,signal,check)=>{check();assert.equal(pos,22);assert.equal(kind,'file');return movie;}};
 const got=await w.request('fetch-emoticon',{messageId:event.messageId});const sheet=await emoticonFrames(path.dirname(got.imagePath),got.imagePath);assert.equal(sheet.totalFrames,12);assert.equal(sheet.frames,6);
 await w.request('release-emoticon',{messageId:event.messageId});assert(!fs.existsSync(got.imagePath));assert(!fs.existsSync(got.imagePath+'.png'));
 assert.throws(()=>w.media.save('z',event[source],png),/invalid_attachment/);
});
test('ordinary language about movement can accompany a scoped video either before or after upload',()=>{
 const {accept}=rig();accept(row(1,1,'这个视频发生了什么？'));assert.equal(accept(row(2,43)).documentTaskKnown,true);
 const waiting=accept(row(3,43));assert.equal(waiting.documentTaskKnown,false);assert.equal(accept(row(4,1,'画面是怎么变化的？'))[source].position,3);
});

test('PDF uses the same purpose gate in both orders, same-member group mention and cleanup',{skip:!fs.existsSync(path.join(__dirname,'../app/wechat-native/runtime/python.exe'))&&'Requires the portable Windows media runtime'}, async t=>{
 const {pdf}=require('./pdf-fixture.cjs');const {readDocument}=require('../app/documents/reader.cjs');
 const {accept,project,media}=rig();const doc=xml.replace('物理.docx','review.PDF');
 const waiting=accept(row(90,49,'',doc));assert.equal(waiting.documentTaskKnown,false);
 const task=accept(row(91,1,'总结这份PDF'));assert.equal(task[source].position,90);assert.equal(task.documentKind,'pdf');
 accept(row(92,1,'总结这份PDF'));assert.equal(accept(row(93,49,'',doc)).documentTaskKnown,true);
 assert.equal(project(row(94,49,'',doc,group,'author')),null);accept(row(95,1,'请总结PDF',mention,group,'author'));
 assert.equal(project(row(96,49,'',doc,group,'other')),null);assert.equal(project(row(97,49,'',doc,group,'author')).documentKind,'pdf');
 const root=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'wendi-pdf-route-')));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));media.root=root;
 const {documentPath}=media.save('pdf',task[source],pdf('Test document'));assert.equal((await readDocument(path.dirname(documentPath),documentPath,'pdf')).ok,true);media.release('pdf');assert(!fs.existsSync(documentPath));
});

test('native stickers accept verified PNG and binary GIF but never HTML disguised as an image',async()=>{
 for(const [payload,mime] of [[png,'image/png'],[gif,'application/octet-stream']]){
 const api=createClient(async()=>bytes(payload,mime));assert.deepEqual(await api.readNativeMedia(1,'emoticon',new AbortController().signal,()=>{}),payload);
 }
 const api=createClient(async()=>bytes(Buffer.from('<html>not an image</html>'),'image/png'));
 await assert.rejects(api.readNativeMedia(1,'emoticon',new AbortController().signal,()=>{}));
});
