'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {DatabaseSync} = require('node:sqlite');
const {ReceiveChannel} = require('../app/receive-channel.cjs');
const {normalize} = require('../app/mac/onebot-message.cjs');
const {projectMacReceivedRow} = require('../app/mac/received-row.cjs');
const {matchesReceivedRow} = require('../app/received-row.cjs');

const account = 'owned_mac_account';
const self = 'wxid_owned_self';
const peer = 'wxid_owned_peer';
const member = 'wxid_owned_member';
const group = 'owned_group@chatroom';
const inner = '18446744073709551615';
const now = Date.now();
const source = 'mac-personal-wechat';

function fixture(t) {
  const db = new DatabaseSync(':memory:');
  const channel = new ReceiveChannel(db);
  const binding = channel.bind(account, self, source, null, null, null, null, 'owned scope');
  t.after(() => db.close());
  let id = 100;
  const create = ({chat = peer, author = chat, parts, ...extra}) => normalize({
    post_type:'message', message_type:chat === group ? 'group' : 'private',
    ...(chat === group ? {group_id:group} : {}), self_id:self, user_id:author, sender:{user_id:author},
    from_wxid:chat, to_wxid:self, sender_wxid:author, time:now, message_id:String(++id), message:parts, ...extra
  }, {self, account, source, readAttachments:true, kinds:['file','image','emoticon']}, now);
  const persist = payload => {
    assert(payload);
    assert.equal(binding.accept(payload), true);
    return db.prepare('SELECT position,payload FROM receive_messages WHERE account=? AND message_id=?')
      .get(account, payload.message.native_message_id);
  };
  return {create, persist};
}

const text = value => [{type:'text',data:{text:value}}];
const quoteText = ({text, quotedText, ...fields}) => [{type:'weal_text_quote',
  data:{text, quoted_text:quotedText, server_id:inner, ...fields}}];

function row(projected, position, chat, kind, body, author, quote = null, fileName = '') {
  assert.deepEqual(projected, {id:position, at:new Date(now).toISOString(), chat, kind, body, author, quote, fileName});
}

test('private and group incoming text keep exact bodies and the actual author after database storage', t => {
  const f = fixture(t);
  const privateText = 'wxid_literal:\n  私聊正文  ';
  row(projectMacReceivedRow(f.persist(f.create({parts:text(privateText)})), account),
    1, peer, 1, privateText, peer);
  const groupText = 'wxid_literal:\n   ' + '长消息😀 '.repeat(1200) + '\r\n最后一行  ';
  const saved = f.persist(f.create({chat:group, author:member, parts:text(member + ':\n' + groupText)}));
  row(projectMacReceivedRow(saved, account), 2, group, 1, groupText, member);
  assert.equal(projectMacReceivedRow(saved, 'another_account'), null);
  assert.equal(matchesReceivedRow(projectMacReceivedRow(saved, account), '最后一行'), true);
});

test('private quote and group nested card display their own outer author and the visible quoted excerpt', t => {
  const f = fixture(t);
  const body = '  请引用这条 <原文> & 再回复  ';
  const excerpt = '源文本 <片段> & 逐字显示\r\n';
  const stored = f.persist(f.create({native_type:49, native_subtype:57,
    parts:quoteText({text:body, quotedText:excerpt, author:'显示名', author_id:self})}));
  const privateCard = projectMacReceivedRow(stored, account);
  row(privateCard, 1, peer, 49, body, peer, {text:excerpt, author:self});
  assert.equal(matchesReceivedRow(privateCard, '逐字显示'), true);
  assert.equal(matchesReceivedRow(privateCard, self), true);

  const nested = [{type:'weal_card_quote',data:{text:'群成员回复', server_id:inner, quoted_type:'49', author:'原作者',
    quoted_card:{type:'57', title:'被引用卡片的标题', reference:{type:'1',text:'再内层内容',author:'原内层'}}}}];
  const groupCard = projectMacReceivedRow(f.persist(f.create({chat:group, author:member, parts:nested})), account);
  row(groupCard, 2, group, 49, '群成员回复', member, {text:'被引用卡片的标题', author:'原作者'});
  assert.equal(JSON.stringify(groupCard).includes('再内层内容'), false);
  const opaque = [{type:'weal_card_quote', data:{text:'原消息是语音', server_id:inner, quoted_type:'34'}}];
  row(projectMacReceivedRow(f.persist(f.create({parts:opaque})), account), 3, peer, 49, '原消息是语音', peer);
});

test('file names come from type 49 subtype 6 with or without downloadable bytes', t => {
  const f = fixture(t);
  const fileName = '收到的 & <资料>.pdf';
  const fileCard = f.create({chat:group, author:member, parts:[{type:'weal_file_card',data:{title:fileName}}]});
  row(projectMacReceivedRow(f.persist(fileCard), account), 1, group, 49, fileName, member, null, fileName);
  const attachment = f.create({chat:group, author:member, native_type:49,native_subtype:6,file_name:fileName,
    message_id:fileCard.message.native_message_id, parts:[{type:'weal_native_media',data:{kind:'file',name:fileName}}]});
  const hydratedRow = f.persist(attachment);
  assert(hydratedRow.position > 1);
  const hydrated = projectMacReceivedRow(hydratedRow, account);
  row(hydrated, hydratedRow.position, group, 49, fileName, member, null, fileName);
  assert.equal(matchesReceivedRow(hydrated, '资料'), true);

  const link = f.create({parts:[{type:'weal_link_card', data:{title:'自有链接 <标题>',description:'链接简介'}}]});
  row(projectMacReceivedRow(f.persist(link), account), hydratedRow.position + 1, peer, 49, '自有链接 <标题>', peer);
  const image = f.create({native_type:3, parts:[{type:'weal_native_media',data:{kind:'image'}}]});
  row(projectMacReceivedRow(f.persist(image), account), hydratedRow.position + 2, peer, 3, '', peer);
});

test('mismatched accounts, routes and quote origins cannot supply receive-list details', t => {
  const f = fixture(t);
  const input = f.create({chat:group, author:member, parts:quoteText({text:'外层消息', quotedText:'作为正常引用', author_id:peer})});
  const stored = f.persist(input);
  assert(projectMacReceivedRow(stored, account).quote);
  const changed = () => JSON.parse(stored.payload);
  const project = payload => projectMacReceivedRow({position:stored.position,payload}, account);
  let payload = changed();
  payload.route.sender = 'other_group@chatroom';
  assert.equal(project(payload), null);
  payload = changed();
  payload.route.conversation = 'other_group@chatroom';
  assert.equal(project(payload), null);
  payload = changed();
  payload.account_id = 'other_account';
  assert.equal(project(payload), null);
  payload = changed();
  payload.message.metadata = payload.message.metadata.replace(member + ':\n', peer + ':\n');
  row(project(payload), 1, group, 49, '外层消息', member);
  payload = changed();
  payload.message.metadata = payload.message.metadata.replace('<refermsg>', '<refermsg><fromusr>other_group@chatroom</fromusr>');
  row(project(payload), 1, group, 49, '外层消息', member);
  payload = changed();
  payload.message.metadata = payload.message.metadata.replace('<refermsg>', '<refermsg><content>伪造条目</content>');
  row(project(payload), 1, group, 49, '外层消息', member);
  payload = changed();
  payload.message.text = '无法确认群作者时保留正文';
  row(project(payload), 1, group, 49, payload.message.text, '');
  assert.equal(projectMacReceivedRow(null, account), null);
  assert.equal(projectMacReceivedRow({position:1,payload:'{invalid'}, account), null);
});
