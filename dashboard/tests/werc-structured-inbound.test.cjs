'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { incomingRow } = require('../app/wechat-native/werc-transport.cjs');

const now = Date.now();
const group = 'experiment@chatroom';
const options = { account: 'wxid_bot', private: true, scope: 'all', groups: true, name: '温迪' };
function row({ chat = group, sender = chat, text = '这部分怎么理解？', type = 1, metadata } = {}) {
  return { position: 9, payload: {
    schema_version: 3, account_id: 'example-slot', sender_id: options.account,
    target_id: chat, observed_at: new Date(now).toISOString(),
    route: { sender, receiver: options.account, conversation: chat },
    message: { message_type: type, text, metadata, native_message_id: '9100000000000000001' }
  }};
}
const project = (source, ...args) => incomingRow(source, 'example-slot', options, now, ...args);

test('verified author and native member list apply to the group, even when sender route is the room itself', () => {
  const event = row();
  event.author = { id: 'wxid_member', source: 'wechat_message_database' };
  event.mentions = { source: 'wechat_message_database', all: false, member_ids: [options.account] };
  const result = project(event);
  assert.equal(result.senderId, 'wxid_member');
  assert.equal(result.groupTrigger, 'mention');
  assert.equal(result.text, '这部分怎么理解？');
  event.mentions.all = true;
  event.mentions.member_ids = ['wxid_other'];
  assert.equal(project(event), null);
  event.author.source = 'unknown';
  assert.equal(project(event), null);
});

test('unknown metadata falls back to legacy native mentions but a copied @ label never suffices', () => {
  const event = row({ sender: 'wxid_member', text: '@温迪\u2005 你听见了吗？' });
  event.mentions = { source: 'unknown', member_ids: [options.account] };
  assert.equal(project(event), null);
  event.payload.message.metadata = '<msgsource><atuserlist>wxid_bot</atuserlist></msgsource>';
  assert.equal(project(event).groupTrigger, 'mention');
  event.mentions = { source: 'wechat_message_database', member_ids: ['wxid_other'] };
  assert.equal(project(event), null);
});

test('inconsistent and self identities cannot use structured metadata to pass group authorization', () => {
  const event = row({ sender: 'wxid_member', text: '温迪，帮我看看' });
  event.author = { id: 'wxid_other', source: 'wechat_message_database' };
  assert.equal(project(event), null);
  event.payload.route.sender = group;
  event.author.id = options.account;
  assert.equal(project(event), null);
  event.author.id = 'wxid_member';
  event.payload.route.receiver = 'wrong';
  assert.equal(project(event), null);
});

test('native quote uses the outer text and exposes a scoped original only as context', () => {
  const sender = 'wxid_member';
  const event = row({ chat: sender, text: '<msg>raw payload</msg>', type: 49 });
  event.app_subtype = 57;
  event.quote = { reply_text: '这是我在回的那句', target: {
    conversation: sender, server_id: '123456789123456789', message_type: 1,
    text: '这是旧消息', preview: '参考标题', author_id: options.account
  }};
  event.card = { kind: 'quote', text: '旧版备选', quoted_text: '不应抢占结构化上下文' };
  let message = project(event);
  assert.equal(message.text, '这是我在回的那句');
  assert.deepEqual(message.quote, { text: '这是旧消息', name: '', authorRole: 'assistant', kind: '1' });
  assert.doesNotMatch(JSON.stringify(message.quote), /123456789|wxid_bot/);
  event.quote.target.conversation = 'wrong-room';
  message = project(event);
  assert.equal(message.text, '这是我在回的那句');
  assert.deepEqual(message.quote, { text: '', name: '', kind: '' });
});

test('a linked or nested quote cannot trigger by original text, legacy group media member prefixes still work', () => {
  const card = row({ text: '', type: 49 });
  card.author = { id: 'wxid_member', source: 'wechat_message_database' };
  card.quote = { reply_text: '确实', target: { conversation: group, preview: '温迪，看看这个' } };
  assert.equal(project(card, () => 100), null);
  card.mentions = { source: 'wechat_message_database', member_ids: [options.account] };
  assert.equal(project(card).quote.text, '温迪，看看这个');
  const old = row({ text: '', metadata: 'wxid_member:\nexisting sticker metadata', type: 47 });
  const sent = project(old, null, (event,type,raw) => ({ event,type,raw }));
  assert.equal(sent.event.senderId, 'wxid_member');
  assert.equal(sent.type, 47);
  assert.equal(sent.raw, 'existing sticker metadata');
});

test('a private quote of the bot outgoing text survives a null core binding, without trusting foreign references',()=>{
 const peer='wxid_friend',serverId='123456789123456789';
 const make=(from=options.account,chat='',id=serverId)=>{
  const event=row({chat:peer,sender:peer,text:'',type:49,metadata:`<msg><appmsg><type>57</type><title>指的是这一条吗</title><refermsg><type>1</type><fromusr>${from}</fromusr>${chat?`<chatusr>${chat}</chatusr>`:''}<svrid>${id}</svrid><content>示例：明天下午讨论方案</content></refermsg></appmsg></msg>`});
  event.app_subtype=57;event.quote={reply_text:'指的是这一条吗',target:{conversation:null,author_id:null,server_id:serverId,message_type:1,text:'示例：明天下午讨论方案'}};
  return event;
 };
 const message=project(make());
 assert.deepEqual(message.quote,{text:'示例：明天下午讨论方案',name:'',authorRole:'assistant',kind:'1'});
 assert.equal(message.chatId,peer);assert.equal(message.text,'指的是这一条吗');
 assert(!JSON.stringify(message.quote).includes(serverId));
 for(const event of [make('wxid_other'),make(options.account,'wxid_other'),make(options.account,'','777')])assert.equal(project(event).quote.text,'');
 const foreign=make();foreign.quote.target.conversation='other@chatroom';assert.equal(project(foreign).quote.text,'');
 const ambiguous=make();ambiguous.payload.message.metadata=ambiguous.payload.message.metadata.replace('</svrid>','</svrid><svrid>777</svrid>');assert.equal(project(ambiguous).quote.text,'');
 const roomEvent=make();roomEvent.payload.target_id=group;roomEvent.payload.route.conversation=group;roomEvent.mentions={source:'wechat_message_database',all:false,member_ids:[options.account]};assert.equal(project(roomEvent).quote.text,'');
});

