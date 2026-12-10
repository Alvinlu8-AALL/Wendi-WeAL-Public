// Compare public Wendi's actual Windows-side JS to the Mac path using only synthetic input.
'use strict';
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const root = path.resolve(__dirname,'..');
const revision = 'ef33c5c46649251f6213ddfeb759caccf4db8b75'; // v0.1.1-preview.20261203
const {normalize} = require('../weal/app/mac/onebot-message.cjs');
const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'wendi-windows-parity-'));
const now = Math.floor(Date.now()/1000)*1000, slot = 'test_slot', account = 'wxid_fixture_self', peer = 'wxid_fixture_peer';
const room = 'fixture@chatroom', server = '9100000000000001234', quoted = '9100000000000001233';
const mediaTypes = {image:3,voice:34,video:43,emoticon:47,file:49};
const results = [];
function project(base) {
  const api = require(path.join(base, 'wechat-native/werc-transport.cjs'));
  const {IncomingMedia} = require(path.join(base, 'wechat-native/werc-incoming-media.cjs'));
  const {GroupScene} = require(path.join(base, 'wechat-native/group-scene.cjs'));
  return {api, GroupScene, interpret(row, options, prelude, preludeSender, clock=now, observeGroup) {
    if (!row) return null;
    const media = new IncomingMedia(stage);
    if (prelude) media.remember({kind:'group',chatId:room,senderId:preludeSender||peer,
      groupTrigger:'mention',receivedAtMs:now,text:prelude}, 'synthetic grant');
    const item = api.incomingRow(row, slot, options, clock, () => 0,
      (event, type, meta, pos) => media.project(event, type, meta, pos, 'synthetic grant'), observeGroup);
    return item ? JSON.parse(JSON.stringify(item)) : null;
  }};
}
function compare(win, mac, name, sample, expected) {
  const {text='合成私聊', group=false, sender=peer, self=account, age=0, kind, isQuote, at} = sample;
  const chat = group ? room : sender, prefix = group ? sender + ':\n' : '';
  const ts = now/1000 - age;
  const options = {account, peer, scope:'all', name:'温迪',private:true,groups:true,...sample.options};
  const atXml = at ? '<msgsource><atuserlist>'+at+'</atuserlist></msgsource>' : '';
  const filename = sample.filename || '合成.pdf';
  const file = '<msg><appmsg><type>6</type><title>'+filename+'</title></appmsg></msg>';
  const xml = '<msg><appmsg><type>57</type><title>'+text+'</title><refermsg><type>1</type><svrid>'+quoted+
    '</svrid><chatusr>'+account+'</chatusr><content>旧句</content></refermsg></appmsg></msg>';
  // Windows receives the schema-3 native inbox shape used in the published release.
  const windowsMessage = {native_message_id:server,message_type:kind?mediaTypes[kind]:isQuote?49:1,
    text: prefix + (kind?'':text),metadata:isQuote?prefix+xml:kind==='file'?prefix+file:kind?prefix:atXml};
  const winRow = {position:1,payload:{schema_version:3,account_id:slot,sender_id:self,target_id:chat,
    observed_at:new Date(ts*1000).toISOString(),route:{sender:chat,receiver:self,conversation:chat},message:windowsMessage}};
  // The independent Mac input starts before OneBot normalization and has no native inbox XML.
  const segment = kind ? {type:'weal_attachment',data:{kind,name:filename,size:32,sha256:'a'.repeat(64),
    ...(kind==='emoticon'?{mime:'image/gif'}:{})}} : isQuote ?
    {type:'weal_text_quote',data:{text,quoted_text:'旧句',server_id:quoted,author_id:account}} : {type:'text',data:{text}};
  const route = sample.structured ? {post_type:'message'} :
    {target_id:chat,from_wxid:chat,to_wxid:self,sender_wxid:sender};
  const message = sample.structured && at ? [{type:'at',data:{qq:at}},segment] : [segment];
  const raw = {...route,self_id:self,message_type:group?'group':'private',user_id:sender,sender:{user_id:sender},
    ...(group?{group_id:chat}:{}),time:ts,message_id:server,message,msgsource:sample.structured?'':atXml};
  const payload=normalize(raw,{self:account,account:slot,readAttachments:true,kinds:Object.keys(mediaTypes)},now);
  const args=[options,sample.prelude,sample.preludeSender];
  const gotWin=win.interpret(winRow,...args), gotMac=mac.interpret(payload&&{position:1,payload},...args);
  assert.deepEqual(gotMac,gotWin,name);
  if (expected === null) assert.equal(gotWin, null, name);
  else for (const [k,v] of Object.entries(expected)) assert.deepEqual(gotWin?.[k],v,name+' / '+k);
  results.push(name);
}
// Compare the released parser's original XML to the Mac provider's visible fields.
function compareQuotedContent(win, mac) {
  const escape = s => s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
  const card = (type,title,extra='') => '<msg><appmsg><type>'+type+'</type><title>'+escape(title)+'</title>'+extra+'</appmsg></msg>';
  const reference = (type,content) => '<refermsg><type>'+type+'</type><displayname>乙</displayname><content>'+escape(content)+'</content></refermsg>';
  const title = '题目 & 附件', old = '旧文字 <看这里>';
  const sources = ['3','34','43','47','42','48','50','62','10002','0','4294967295'].map(type => ({
    label:'opaque_'+type, type, original:'<opaque>fixture-private-locator</opaque>', excerpt:''
  }));
  for (const type of ['3','4','19','33','36','2000','2001'])
    sources.push({label:'card_without_preview_'+type,type:'49',original:card(type,'fixture-private-locator'),
      projection:{type},excerpt:''});
  for (const type of ['5','6','57']) sources.push({label:'card_title_'+type,type:'49',
    original:card(type,title,'<url>fixture-private-locator</url>'),projection:{type,title},excerpt:title});
  for (const type of ['1','49']) {
    const child = type==='1'?{type,text:old,author:'乙'}:{type,card_type:'6',title:old,author:'乙'};
    const content = type==='1'?old:card('6',old,'<cdn>fixture-private-locator</cdn>');
    sources.push({label:'nested_'+type,type:'49',original:card('57',title,reference(type,content)),
      projection:{type:'57',title,reference:child},excerpt:title,nested:{kind:type,name:'乙',text:old}});
  }
  const opts={account,peer,scope:'all',groups:true,private:true,name:'温迪'};
  for(const sc of sources) for(const group of [false,true]) {
    const chat=group?room:peer, prefix=group?peer+':\n':'', text=group?'温迪看一下':'看一下';
    const rawCard=card('57',text,'<refermsg><type>'+sc.type+'</type><svrid>'+quoted+'</svrid><chatusr>'+account+
      '</chatusr><content>'+escape(sc.original)+'</content></refermsg>');
    const winRow={position:1,payload:{schema_version:3,account_id:slot,sender_id:account,target_id:chat,
      observed_at:new Date(now).toISOString(),route:{sender:chat,receiver:account,conversation:chat},
      message:{native_message_id:server,message_type:49,text:prefix+text,metadata:prefix+rawCard}}};
    const data={text,server_id:quoted,author_id:account,quoted_type:sc.type,...(sc.projection?{quoted_card:sc.projection}:{})};
    const payload=normalize({self_id:account,user_id:peer,sender:{user_id:peer},target_id:chat,from_wxid:chat,to_wxid:account,
      sender_wxid:peer,message_type:group?'group':'private',...(group?{group_id:room}:{}),message_id:server,time:now,
      message:[{type:'weal_card_quote',data}]},{self:account,account:slot},now);
    const label='quote_'+sc.label+(group?'_group':'_private');
    const baseline=win.interpret(winRow,opts);
    assert.deepEqual(baseline.quote,{text:sc.excerpt,name:'',kind:sc.type.slice(0,4),authorRole:'assistant',...(sc.nested?{nested:sc.nested}:{})},label);
    assert.deepEqual(mac.interpret(payload&&{position:1,payload},opts),baseline,label);
    results.push(label);
  }
}
// Python supplies an actual compiled decoder event and the independent original
// card from the same synthetic input. Compare Wendi after a WeAL inbox round trip.
function compareDecodedMessages(win, mac, samples) {
  const {DatabaseSync} = require('node:sqlite');
  const {ReceiveChannel} = require('../weal/app/receive-channel.cjs');
  const options={account,peer,scope:'all',groups:true,private:true,name:'温迪'};
  for (const {chat,sender,kind,wire,text,event} of samples) {
    const timestamp=Number(event.time)*1000;
    const expected={schema_version:3,account_id:slot,sender_id:account,target_id:chat,
      observed_at:new Date(timestamp).toISOString(),route:{sender:chat,receiver:account,conversation:chat},
      message:{native_message_id:'18446744073709551615',message_type:kind,text:kind === 1 ? wire : '',
        metadata:kind === 49 ? wire : ''}};
    const db = new DatabaseSync(':memory:');
    try {
      const inbox = new ReceiveChannel(db).bind(slot,account,'fixture');
      const payload = normalize(event,{self:account,account:slot},timestamp);
      assert.equal(inbox.accept(payload),true);
      assert.equal(inbox.accept(payload),false);
      const row = db.prepare('SELECT position,payload FROM receive_messages').get();
      const baseline = win.interpret({position:row.position,payload:expected},options,undefined,undefined,timestamp);
      assert.equal(baseline?.senderId, sender);
      assert.equal(baseline.chatId, chat);
      if (kind === 49) assert.ok(baseline.quote);
      if (text !== undefined) assert.equal(baseline.text, text);
      assert.deepEqual(mac.interpret({position:row.position,payload:JSON.parse(row.payload)},options,undefined,undefined,timestamp),baseline);
    } finally { db.close(); }
  }
}
function compareCardContext(win, mac, sample, expectedLines) {
  const {chat=room, sender=peer, xml, event, authorized=true, askIn=room} = sample;
  const timestamp = event.time < 1e11 ? event.time * 1000 : event.time;
  const options = {account,peer,scope:'all',groups:true,private:true,name:'温迪'};
  const prefix = chat.endsWith('@chatroom') ? sender + ':\n' : '';
  const common = {schema_version:3,account_id:slot,sender_id:account,target_id:chat,
    observed_at:new Date(timestamp).toISOString(),route:{sender:chat,receiver:account,conversation:chat}};
  const windowsCard = {...common,message:{native_message_id:String(event.message_id),message_type:49,
    text:prefix,metadata:prefix+xml}};
  const question = {...common,target_id:askIn,route:{sender:askIn,receiver:account,conversation:askIn},
    message:{native_message_id:'8000000000000000001',message_type:1,text:peer+':\n请解读上一条',
      metadata:'<msgsource><atuserlist>'+account+'</atuserlist></msgsource>'}};
  function ask(app, card) {
    const scene = new app.GroupScene();
    const observe = (row, selected) => scene.observe(row, authorized ? 'fixture-grant' : null, selected, timestamp);
    const read = (position, payload) => app.interpret({position, payload}, options, null, null, timestamp, observe);
    try {
      if (card) assert.equal(read(1, card), null, 'this card alone should not start a reply');
      return read(2, question).groupScene.map(row => JSON.parse(row.content).原话);
    } finally { scene.clear(); }
  }
  const baseline = ask(win, windowsCard);
  assert.deepEqual(baseline, expectedLines);
  const {DatabaseSync} = require('node:sqlite');
  const {ReceiveChannel} = require('../weal/app/receive-channel.cjs');
  const db = new DatabaseSync(':memory:');
  try {
    const payload = normalize(event, {self:account,account:slot}, timestamp);
    const inbox = new ReceiveChannel(db).bind(slot, account, 'fixture');
    assert.ok(payload, sample.name);
    assert.equal(inbox.accept(payload), true);
    assert.equal(inbox.accept(payload), false);
    const stored = db.prepare('SELECT payload FROM receive_messages').get().payload;
    assert.ok(!stored.includes('omitted-link-target') && !stored.includes('fixture-private-locator'));
    assert.deepEqual(ask(mac, JSON.parse(stored)), baseline, sample.name);
  } finally { db.close(); }
}
function compareSharedLink(win, mac, sample) {
  const preview=sample.expectedPreview;
  compareCardContext(win,mac,sample,preview===null?[]:['[分享链接卡片，未读网页正文] '+JSON.stringify(preview)]);
}

function compareFileCard(win, mac, sample) {
  compareCardContext(win,mac,sample,sample.expectedName===null?[]:['[发送了文件，正文尚未读取] '+sample.expectedName]);
}

function compareFileCards(win, mac) {
  for (const [name,title,chat,authorized,askIn] of [
    ['pdf','温迪 & 草案.pdf',room,true,room], ['zip','材料.zip',room,true,room],
    ['unicode','👩‍🔬 记录 <终稿>.txt',room,true,room], ['no_extension','README',room,true,room],
    ['other_room','甲组预算.xlsx',room,true,'another@chatroom'], ['grant_disabled','汇总.docx',room,false,room],
    ['private_zip','私聊资料.zip',peer,true,room]
  ]) {
    const group=chat.endsWith('@chatroom');
    const xml='<msg><appmsg><type>6</type><title><![CDATA['+title+']]></title><appattach><attachid>fixture-private-locator</attachid></appattach></appmsg></msg>';
    const event={self_id:account,user_id:peer,sender:{user_id:peer},target_id:chat,from_wxid:chat,to_wxid:account,
      sender_wxid:peer,message_type:group?'group':'private',...(group?{group_id:chat}:{}),message_id:server,time:now,
      message:[{type:'weal_file_card',data:{title,path:'fixture-private-locator'}}]};
    compareFileCard(win,mac,{name,chat,xml,event,authorized,askIn,expectedName:authorized&&group&&chat===askIn?title:null});
    results.push('file_preview_'+name);
  }
}

function compareSharedLinks(win, mac) {
  const title = '温迪说 <今天> & 明天';
  for (const [name, description, chat, authorized, askIn] of [
    ['group_visible_fields','  一段简介 & 后续  ',room,true,room], ['no_description','',room,true,room],
    ['long_description','长'.repeat(599)+'🌊结束',room,true,room], ['private','简介',peer,true,room],
    ['separate_group','简介',room,true,'another@chatroom'], ['grant_disabled','简介',room,false,room],
  ]) {
    const group=chat.endsWith('@chatroom');
    const xml='<msg><appmsg><type>5</type><title><![CDATA['+title+']]></title>'+
      (description?'<des><![CDATA['+description+']]></des>':'')+'<url>https://omitted-link-target.invalid/hidden</url></appmsg></msg>';
    const event={self_id:account,user_id:peer,sender:{user_id:peer},target_id:chat,from_wxid:chat,to_wxid:account,
      sender_wxid:peer,message_type:group?'group':'private',...(group?{group_id:chat}:{}),message_id:server,time:now,
      message:[{type:'weal_link_card',data:{title,description,url:'omitted-link-target'}}]};
    const expectedPreview = authorized && group && askIn===chat ? {标题:title,简介:description.trim().slice(0,600)} : null;
    compareSharedLink(win, mac, {name,chat,xml,event,authorized,askIn,expectedPreview});
    results.push('shared_link_'+name);
  }
}

async function compareReceiveIntervals(win, mac, interrupted) {
  const {Backend} = require('../weal/app/backend.cjs');
  const {createWercClient} = require('../dashboard/app/wechat-native/werc-client.cjs');
  const {parseConnection} = require('../dashboard/app/public-setup.cjs');
  const label = interrupted ? 'group_context_after_receive_gap' : 'group_context_without_receive_gap';
  const backend = new Backend(path.join(stage,label),0);
  const ts = Date.now(), texts = ['约在图书馆。','约在公园。','温迪，刚才约在哪里？'];
  const rows = texts.map((text,i) => ({position:i+1,payload:{schema_version:3,account_id:slot,sender_id:account,
    target_id:room,observed_at:new Date(ts).toISOString(),route:{sender:room,receiver:account,conversation:room},
    message:{native_message_id:String(i+1),message_type:1,text:peer+':\n'+text,metadata:''}}}));
  const first = {gaps:1,dropped:0}, second = {gaps:2,dropped:4};
  const winPage = after => interrupted && after===0 ? {data:rows.slice(0,1),next_cursor:1,cursor:first} :
    {data:rows.slice(after),next_cursor:3,cursor:interrupted?second:first};
  async function observe(Transport, read, isMac) {
    const w = new Transport(path.join(stage,'unused'));
    w.accountId=slot; w.cursor=0; w.macWealSession=isMac;
    w.options={account,scope:'all',name:'温迪',groups:true};
    w.groupSceneGrant = id => id===room ? 'fixture-grant' : null;
    const context=[], counters=[], failures=[];
    w.on('incoming', item=>context.push(item.groupScene.map(row=>JSON.parse(row.content).原话)));
    w.on('receive-gaps', cursor=>counters.push(cursor));
    w.on('failure', error=>failures.push(error));
    w.api={waitForIncoming:async()=>{throw Error('unexpected idle read');},async readMessages(after,...args) {
      if(after===rows.length) { w.abort.abort(); return {data:[],next_cursor:after}; }
      const page=await read(after,...args);
      assert.ok(page.next_cursor>after);
      return page;
    }};
    try { await w.poll(); assert.deepEqual(failures,[]); return {context,counters}; }
    finally { await w.stop(); }
  }
  // Both transports observe the same synthetic instant. Rosetta startup or a slow request
  // must not age the second observer's copy out of the product's ten-second live window.
  const clock = require('node:test').mock.method(Date, 'now', () => ts);
  try {
    let binding=backend.receive.bind(slot,account,'mac-onebot-development');
    for(const [i,text] of texts.entries()) {
      if(i===1 && interrupted) {
        binding.close(4);
        binding=backend.receive.bind(slot,account,'mac-onebot-development');
      }
      binding.accept(normalize({self_id:account,message_type:'group',group_id:room,user_id:peer,sender:{user_id:peer},
        time:ts,message_id:String(i+1),message:[{type:'text',data:{text}}]}, {account:slot,self:account},ts));
    }
    await backend.start();
    const api=createWercClient(parseConnection(JSON.stringify(backend.grant('fixture',{receive:true}))));
    const expected=await observe(win.api.WercTransport,winPage,false);
    assert.deepEqual(expected,{context:[interrupted?[texts[1]]:texts.slice(0,2)],counters:interrupted?[first,second]:[first]});
    assert.deepEqual(await observe(mac.api.WercTransport, api.readMessages, true),expected,label);
    results.push(label);
  } finally { clock.mock.restore(); await backend.close(); }
}

async function sendOutcome(Transport, behavior) {
  const w = new Transport(path.join(stage,'unused'));
  w.accountId=slot;
  const calls=[];
  const accepted={state:'unknown',evidence:'local_accepted',metadata:{account_id:slot,id:'00000000-0000-4000-8000-000000000001'}};
  w.api={sendQuote:async(dst,text,key,original)=>{
    calls.push([dst,text,original.serverId,original.username]); return {data:accepted};
  }, getSendStatus:async()=>({data:accepted}), sendText:async(dst,text) => {
    calls.push([dst,text]);
    if (behavior==='timeout') throw new DOMException('timeout','TimeoutError');
    return {data:{state:'queued'}};
  }};
  w.permits.set('1',{chatId:peer,sourceKey:'event',at:Date.now(),next:0,origin:{chatId:peer,position:1,serverId:server}});
  const action=behavior==='quote'?'send-quote':'send';
  if (behavior==='quote') { w.positionQuotes=true; assert.equal(await w.prepareNativeQuote('1'),true); }
  async function send() {
    try { const r=await w.request(action,{messageId:'1',text:'合成回复'}); return {nativeConfirmed:r.nativeConfirmed}; }
    catch(e){ return {error:e.code || e.message}; }
  }
  try { return {first:await send(),again:await send(),calls}; } finally { await w.stop(); }
}
async function main() {
  const archive = path.join(stage,'windows-dashboard.tar');
  execFileSync('git',['archive','--output',archive,revision,'dashboard/app'],{cwd:root});
  execFileSync('tar',['-xf',archive,'-C',stage]);
  const win=project(path.join(stage,'dashboard/app')), mac=project(path.join(root,'dashboard/app'));
  if (process.argv[2] === '--native-files') {
    const samples = JSON.parse(fs.readFileSync(0,'utf8'));
    assert.ok(samples.length > 0);
    for (const sample of samples) compareFileCard(win,mac,sample);
    console.log('Compiled file cards through WeAL and Wendi vs released Windows Wendi:', samples.length, 'matched');
    return;
  }
  if (process.argv[2] === '--native-links') {
    const samples = JSON.parse(fs.readFileSync(0,'utf8'));
    assert.ok(samples.length > 0);
    for (const sample of samples) compareSharedLink(win, mac, sample);
    console.log('Compiled shared links through WeAL and Wendi vs released Windows Wendi:', samples.length, 'matched');
    return;
  }
  if (process.argv[2]==='--native-quotes') {
    const samples=JSON.parse(fs.readFileSync(0,'utf8'));
    assert.equal(samples.length,46);
    compareDecodedMessages(win,mac,samples.map(({chat,sender,xml,event}) => ({
      chat,sender,kind:49,wire:(chat.endsWith('@chatroom') ? sender + ':\n' : '') + xml,event
    })));
    console.log('Compiled Mac decoder to WeAL inbox and Wendi vs released Windows Wendi:',samples.length,'matched');
    return;
  }
  if (process.argv[2] === '--native-line-endings') {
    const samples = JSON.parse(fs.readFileSync(0,'utf8'));
    assert.ok(samples.length > 0);
    compareDecodedMessages(win,mac,samples);
    console.log('Compiled message headers through WeAL and Wendi vs released Windows Wendi:',samples.length,'matched');
    return;
  }
  const otherMembers = Array.from({length:499}, (_,i) => 'member_' + i);
  const cases=[
    ['group_mention_position_256',{group:true,text:'收到吗',at:[...otherMembers.slice(0,255),account].join(',')},{groupTrigger:'mention'}],
    ['group_mention_position_500',{group:true,text:'收到吗',at:[...otherMembers,account].join(',')},{groupTrigger:'mention'}],
    ['large_group_only_other_members',{group:true,text:'@温迪 收到吗',at:otherMembers.join(',')},null],
    ['private_text',{}, {kind:'private',text:'合成私聊',senderId:peer}],
    ['keep_multiline',{text:'第一行\n第二行'},{text:'第一行\n第二行'}],
    ['private_disabled',{options:{private:false}},null],['own_message',{sender:account},null],
    ['wrong_login',{self:'wxid_fixture_other'},null],['stale_event',{age:11},null],
    ['group_native_mention',{group:true,text:'请回答',at:account},{groupTrigger:'mention',senderId:peer}],
    ['visible_mention_only_selects_current_account',{group:true,text:'@温迪\u2005',at:account},{groupTrigger:'mention',senderId:peer}],
    ['visible_mention_only_selects_homonym',{group:true,text:'@温迪\u2005',at:'someone_else'},null],
    ['visible_mention_only_is_typed',{group:true,text:'@温迪\u2005'},null],
    ...[['other','wxid_other:\n原话'],['self',peer+':\r\n原话'],['label','note:\n原话']].map(([label,text]) =>
      ['structured_group_pasted_'+label,{group:true,structured:true,at:account,text},{groupTrigger:'mention',senderId:peer,text}]),
    ['typed_at_only',{group:true,text:'@温迪 请看'},null],
    ['other_mention',{group:true,text:'请看',at:'someone_else'},null],
    ['visible_name',{group:true,text:'温迪帮忙'},{groupTrigger:'name'}],
    ['group_disabled',{group:true,at:account,options:{groups:false}},null],
    ['private_text_quote',{isQuote:true,text:'收到'},{text:'收到',quote:{text:'旧句',name:'',authorRole:'assistant',kind:'1'}}],
    ['group_text_quote',{group:true,isQuote:true,text:'温迪帮忙'},{groupTrigger:'name'}],
    ...Object.keys(mediaTypes).map(kind=>['private_'+kind,{kind},{mediaType:kind==='file'?'document':kind}]),
    ['sticker_as_file',{kind:'file',filename:'附件.gif'},{mediaType:'emoticon'}],
    ['video_as_file',{kind:'file',filename:'附件.mp4'},{mediaType:'video'}],
    ...Object.keys(mediaTypes).map(kind=>['unrequested_group_'+kind,{kind,group:true},null]),
    ...Object.entries({voice:'请转写这段语音',video:'请分析这个视频',emoticon:'看看这个表情',
      image:'看看这张图片',file:'请总结这份 PDF'}).map(([kind,prelude])=>
      ['requested_group_'+kind,{kind,group:true,prelude},{mediaType:kind==='file'?'document':kind,groupTrigger:'mention'}]),
    ['different_group_member_cannot_reuse_request',{kind:'video',group:true,prelude:'请分析这个视频',preludeSender:'another'},null]
  ];
  for(const args of cases)compare(win,mac,...args);
  compareQuotedContent(win,mac);
  compareSharedLinks(win,mac);
  compareFileCards(win,mac);
  for(const interrupted of [false,true])await compareReceiveIntervals(win,mac,interrupted);
  for(const behavior of ['queued','timeout','quote']) {
    const a=await sendOutcome(win.api.WercTransport,behavior),b=await sendOutcome(mac.api.WercTransport,behavior);
    assert.deepEqual(b,a,behavior);
    assert.deepEqual(a.calls,[behavior==='quote'?[peer,'合成回复',server,peer]:[peer,'合成回复']]);
    if(behavior!=='timeout')assert.equal(a.first.nativeConfirmed,false);
    else assert.equal(a.first.error,'werc_send_unconfirmed');
    assert.ok(a.again.error);
    results.push('send_'+behavior+'_and_single_use');
  }
  console.log(JSON.stringify({windows_public_revision:revision,scope:'released Wendi JS vs Mac normalization and Wendi JS; controlled transport',
    compared:results.length,cases:results,windows_native_process:false,official_mac_wechat:false,real_chats:0},null,2));
}
main().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>fs.rmSync(stage,{recursive:true,force:true}));
