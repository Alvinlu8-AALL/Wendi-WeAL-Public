'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),vm=require('node:vm');
const {Backend}=require('../app/backend.cjs');
const {normalize}=require('../app/mac/onebot-message.cjs');
const {contactNameLookup,withContactNames,matchesReceivedRow}=require('../app/received-row.cjs');
const self='wxid_owned_bot',peer='wxid_owned_friend',member='wxid_owned_member',group='owned_group@chatroom';

function fixture(t){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'weal-contact-display-'));
 const backend=new Backend(dir,0),account='owned_display_slot';
 const binding=backend.receive.bind(account,self,'mac-personal-wechat',null);
 t.after(async()=>{await backend.close();fs.rmSync(dir,{recursive:true,force:true});});
 function incoming(chat,author,id='100'){
  const isGroup=chat===group;
  const payload=normalize({post_type:'message',message_type:isGroup?'group':'private',
   ...(isGroup?{group_id:group}:{}),self_id:self,user_id:author,sender:{user_id:author},
   from_wxid:chat,to_wxid:self,sender_wxid:author,time:Date.now(),message_id:id,
   message:[{type:'text',data:{text:(isGroup?author+':\n':'')+'Owned display test'}}]},
   {self,account,source:'mac-personal-wechat'},Date.now());
  assert(payload);assert.equal(binding.accept(payload),true);
 }
 return {backend,binding,account,incoming};
}

test('desktop archive resolves conversation and speaker names while preserving exact native IDs',async t=>{
 const f=fixture(t);
 f.binding.setContactLabels([], [{username:peer,nickname:'好友昵称',remark:'好友备注',category:'friend'},
  {username:group,nickname:'真实群名称',category:'group'},
  {username:member,nickname:'群成员昵称',remark:'本机私人备注',category:'other'}]);
 f.incoming(peer,peer);f.incoming(group,member,'101');
 const rows=(await f.backend.desktopMessages('messages')).rows;
 const privateRow=rows.find(row=>row.chat===peer),groupRow=rows.find(row=>row.chat===group);
 assert.equal(privateRow.chatName,'好友备注');assert.equal(privateRow.authorName,'好友昵称');
 assert.equal(groupRow.chatName,'真实群名称');assert.equal(groupRow.authorName,'群成员昵称');
 assert.equal(groupRow.author,member);assert.equal(privateRow.author,peer);
 assert.equal((await f.backend.desktopMessages('messages','群成员昵称')).rows.length,1);
 assert.equal((await f.backend.desktopMessages('messages',peer)).rows.length,1);
 assert.equal((await f.backend.desktopMessages('messages','好友备注')).rows.length,1);
});

test('a directory rename is reflected on the next read without rewriting stored messages',t=>{
 const f=fixture(t);f.incoming(peer,peer);
 const stored=f.backend.db.prepare('SELECT payload FROM receive_messages').get().payload;
 f.binding.setContactLabels([],[{username:peer,nickname:'旧昵称'}]);
 assert.equal(f.backend.recentMessages().rows[0].chatName,'旧昵称');
 f.binding.setContactLabels([],[{username:peer,nickname:'新昵称'}]);
 assert.equal(f.backend.recentMessages().rows[0].chatName,'新昵称');
 assert.equal(f.backend.db.prepare('SELECT payload FROM receive_messages').get().payload,stored);
});

test('missing labels and account changes never reuse another account name or invent a nickname',t=>{
 const f=fixture(t);f.incoming(peer,peer);
 f.binding.setContactLabels([],[{username:peer,nickname:'账号一的昵称'}]);
 assert.equal(f.backend.recentMessages().rows[0].chatName,'账号一的昵称');
 f.binding.setContactLabels([],[]);
 assert.equal(f.backend.recentMessages().rows[0].chatName,undefined);
 f.backend.receive.bind('other_slot','wxid_other_bot','mac-personal-wechat',null);
 assert.equal(f.backend.recentMessages().rows.length,0);
 assert.equal(withContactNames({chat:peer,author:peer},contactNameLookup([])).chatName,undefined);
});

test('same-name contacts stay separate and quote authors use nicknames without private remarks',()=>{
 const lookup=contactNameLookup([{username:peer,nickname:'同名好友',remark:'本机备注'},
  {username:member,nickname:'同名好友',remark:'另一个备注'},
  {username:'invalid',nickname:'line\nbreak'},{username:'raw',nickname:'raw'}]);
 const raw={chat:group,author:member,quote:{author:peer,text:'Owned quotation'}};
 const row=withContactNames(raw,lookup);
 assert.equal(row.author,member);assert.equal(row.authorName,'同名好友');
 assert.equal(row.quote.author,peer);assert.equal(row.quote.authorName,'同名好友');
 assert.equal(raw.quote.authorName,undefined);assert.equal(lookup('invalid'),'');assert.equal(lookup('raw'),'');
 assert.equal(matchesReceivedRow(row,'同名好友'),true);
});

test('display-only labels do not expand Bot directory permissions or change raw message API data',async t=>{
 const f=fixture(t);f.incoming(peer,peer);
 f.binding.setContactLabels([],[{username:peer,nickname:'仅界面显示的昵称'}]);
 await f.backend.start();
 const grant=f.backend.grant('Owned read-only fixture',{receive:true});
 const endpoint=new URL(grant.api_url);endpoint.pathname='/api/v1/messages/native';
 endpoint.search=new URLSearchParams({account_id:grant.account_id,after:'0'}).toString();
 const response=await fetch(endpoint,{headers:grant.headers});assert.equal(response.status,200);
 const data=await response.json();assert.equal(data.data.length,1);
 assert.equal(JSON.stringify(data).includes('仅界面显示的昵称'),false);
 endpoint.pathname='/api/v1/contacts/directory';endpoint.search=new URLSearchParams({account_id:grant.account_id}).toString();
 assert.equal((await fetch(endpoint,{headers:grant.headers})).status,403);
});

test('desktop HTML escapes nicknames, retains raw IDs and still renders legacy rows',()=>{
 const app=path.resolve(__dirname,'../app');
 const ctx=vm.createContext({window:{backend:{mac:true}}});
 vm.runInContext(fs.readFileSync(path.join(app,'locales.js'),'utf8'),ctx);
 vm.runInContext(fs.readFileSync(path.join(app,'ui.js'),'utf8').split('function choice(')[0]+';prefs={locale:"zh-CN"};',ctx);
 ctx.row={chat:peer,chatName:'<img src=x onerror="bad">',author:member,authorName:'甲 & 乙',body:'Owned message',
  quote:{author:peer,authorName:'引用昵称',text:'Owned quote'}};
 const html=vm.runInContext('renderReceived(row)',ctx);
 assert.match(html,/&lt;img/);assert.doesNotMatch(html,/<img/);assert.match(html,/甲 &amp; 乙/);
 assert(html.includes(peer));assert(html.includes(member));assert(html.includes('引用昵称'));
 ctx.row={chat:peer,author:member,body:'Legacy message'};
 assert.match(vm.runInContext('renderReceived(row)',ctx),/Legacy message/);
});
