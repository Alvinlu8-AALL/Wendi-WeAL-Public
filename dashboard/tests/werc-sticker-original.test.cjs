'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {stickerResource}=require('../app/wechat-native/werc-media-reader.cjs');
const {createWercClient}=require('../app/wechat-native/werc-client.cjs');
const {IncomingMedia,source}=require('../app/wechat-native/werc-incoming-media.cjs');
const {incomingRow}=require('../app/wechat-native/werc-transport.cjs');
const gif=Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7','base64');
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a6kAAAAAASUVORK5CYII=','base64');
const original='https://example.qpic.cn/sticker?key=fixture&amp;v=1';
const md5=b=>createHash('md5').update(b).digest('hex');
const xml=(b=gif,u=original)=>'<msg><emoji md5="'+md5(b)+'" cdnurl="'+u+'"/></msg>';
function rig(statuses,external){
 const calls=[];const fetchImpl=async(u,o)=>{calls.push(o.method);assert.equal(u.hostname,'127.0.0.1');const status=statuses.shift();if(status===200)return new Response(gif,{headers:{'Content-Type':'image/gif'}});return new Response(null,{status});};
 const client=createWercClient({accountId:'account',token:'fixture',fetchImpl,fetchSticker:external});
 return {calls,read:(b=gif,check=()=>{},signal=new AbortController().signal)=>client.readNativeMedia(5,'emoticon',signal,check,stickerResource(xml(b)))};
}
test('use a verified original only on a native cache/format miss; no local credential or referral leaves the machine',async()=>{
 for(const miss of [404,415])for(const b of [gif,png,Buffer.concat([gif,Buffer.from('trailer')])]){
  let count=0;const r=rig([404,miss],async(url,opts)=>{count++;assert.equal(url,'https://example.qpic.cn/sticker?key=fixture&v=1');assert.equal(opts.headers,undefined);assert.equal(opts.credentials,'omit');assert.equal(opts.redirect,'error');assert.equal(opts.referrerPolicy,'no-referrer');return new Response(b);});
  assert.deepEqual(await r.read(b),b===png?png:gif);assert.equal(count,1);assert.deepEqual(r.calls,['GET','POST']);
 }
});
test('native cache hit uses no external address and native service or access failures do not fall through',async()=>{
 let contacted=0;const ext=()=>{contacted++;throw Error('unexpected external');};
 assert.deepEqual(await rig([200],ext).read(),gif);
 for(const e of [401,403,409,429,500,503])for(const flow of [[e],[404,e]])await assert.rejects(rig(flow,ext).read(),x=>x.status===e);
 assert.equal(contacted,0);
});

test('original checksum can name the complete GIF before transport trailer, but changed pixels are rejected',async()=>{
 const response=Buffer.concat([gif,Buffer.from('transport trailer')]);
 assert.deepEqual(await rig([415],async()=>new Response(response)).read(gif),gif);
 const changed=Buffer.from(gif);changed[16]^=1;
 await assert.rejects(rig([415],async()=>new Response(Buffer.concat([changed,Buffer.from('trailer')]))).read(gif),/hash_mismatch/);
});
test('original integrity, supported image bytes, maximum size and live permission are checked',async()=>{
 await assert.rejects(rig([415],()=>new Response(png)).read(),/hash_mismatch/);
 const invalid=Buffer.from('plain text');await assert.rejects(rig([415],()=>new Response(invalid)).read(invalid),/invalid_media/);
 await assert.rejects(rig([415],()=>new Response(gif,{headers:{'content-length':'2097153'}})).read(),/too_large/);
 await assert.rejects(rig([415],()=>new Response(null,{status:302})).read(),x=>x.status===302);
 let revoked=false;await assert.rejects(rig([415],()=>{revoked=true;return new Response(gif);}).read(gif,()=>{if(revoked)throw Error('revoked');}),/revoked/);
 const ctl=new AbortController();ctl.abort();let calls=0;await assert.rejects(rig([415],()=>{calls++;}).read(gif,()=>{},ctl.signal));assert.equal(calls,0);
});
test('only the sticker original from the declared type-47 resource qualifies',()=>{
 for(const u of ['file:///C:/file','http://127.0.0.1/a','https://a.qpic.cn.invalid/x','https://foo@a.qpic.cn/p','https://a.qpic.cn:998/p','https://a.qpic.cn/p#x'])assert.equal(stickerResource(xml(gif,u)),null);
 const s=xml();for(const v of ['<quote>'+s+'</quote>',s+s,s.replace('cdnurl','thumburl'),s.replace('md5','nomd5'),'<!DOCTYPE msg>'+s,s.replace('/></msg>','/><emoji/></msg>')])assert.equal(stickerResource(v),null);
 assert.equal(stickerResource(xml(gif,'http://example.qpic.cn/a')).url,'https://example.qpic.cn/a');
});
test('descriptor stays out of public events and is scoped to the real group sender and its active request',()=>{
 const now=Date.now(),group='group@chatroom',m=new IncomingMedia('unused');
 const project=(type,text,metadata,sender='peer')=>incomingRow({position:1,payload:{account_id:'account',schema_version:3,sender_id:'tester',target_id:group,route:{sender,receiver:'tester',conversation:group},observed_at:new Date(now).toISOString(),message:{native_message_id:'123',message_type:type,text,metadata}}},'account',{account:'tester',scope:'all',groups:true,private:true,name:'温迪'},now,()=>0,(ev,t,raw,pos)=>m.project(ev,t,raw,pos,'permit'));
 assert.equal(project(47,'',xml()),null);const arm=project(1,'温迪看表情','');m.remember(arm,'permit');
 assert.equal(project(47,'','others:\n'+xml()),null);
 const input=project(47,'','peer:\n'+xml());assert.equal(input[source].original.md5,md5(gif));assert(!JSON.stringify(input).includes('qpic'));
 assert.equal(project(47,xml(),'')[source].original,null);
});
