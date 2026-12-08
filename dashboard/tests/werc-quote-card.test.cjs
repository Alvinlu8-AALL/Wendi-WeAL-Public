'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createWercClient, validServerId } = require('../app/wechat-native/werc-client.cjs');
const { WercTransport } = require('../app/wechat-native/werc-transport.cjs');

const slot = 'test-slot';
const account = 'bot-account';
const peer = 'test-friend';
const task = 'af29028e-5f51-4480-8c41-927439e9b136';
const receivedServerId = '-9223372036854775808';
const innerServerId = '9007199254740999';

function clientFixture({ version = '1.2.15', readiness = 'ready', foreground = false } = {}) {
  const calls = [];
  const client = createWercClient({ accountId: slot, token: 'fixture', fetchImpl: async (url, init) => {
    calls.push({ path: url.pathname, method: init.method, body: init.body ? JSON.parse(init.body) : undefined });
    const spec = { info: { title: 'WeRC Native API', version }, paths: {
      '/api/v1/messages/send/quote': { post: { requestBody: { content: { 'application/json': {
        schema: { properties: { message: { properties: { position: { type: 'integer' }, server_id: { type: 'string' } } } } }
      } } } } }
    }};
    const capability = { data: [{ id: 'messages.send_quote', availability: readiness, requires_foreground: foreground }] };
    const output = url.pathname.endsWith('openapi.json') ? spec :
      url.pathname.endsWith('capabilities') ? capability : { data: { state: 'server_accepted', metadata: { id: task, account_id: slot } } };
    return {ok:true,json:async()=>output};
  }});
  return {client,calls};
}

test('the quote-card feature requires the published version and an available background quote capability', async () => {
  for (const [condition, expected] of [
    [{version:'1.2.6'}, {position:true,privateCard:false}],
    [{version:'1.2.13'}, {position:true,privateCard:false}],
    [{version:'1.2.14'}, {position:true,privateCard:true}],
    [{version:'1.2.15'}, {position:true,privateCard:true}],
    [{version:'1.2.15-dev'}, {position:true,privateCard:false}],
    [{readiness:'blocked'}, {position:false,privateCard:false}],
    [{foreground:true}, {position:false,privateCard:false}]
  ]) {
    const {client,calls} = clientFixture(condition);
    assert.deepEqual(await client.quoteSupport(), expected);
    assert.deepEqual(calls.map(x=>x.method),['GET','GET']);
  }
});

function eventFixture({chat=peer, text='请引用这条消息回复我', serverId=receivedServerId, subtype=57} = {}) {
  return {
    position: 42, app_subtype: subtype,
    payload:{ schema_version:3, account_id:slot, sender_id:account, target_id:chat,
      observed_at:new Date().toISOString(), route:{sender:peer,receiver:account,conversation:chat},
      message:{message_type:49,text:'',native_message_id:serverId} },
    quote:{reply_text:text,target:{conversation:chat,server_id:innerServerId,text:'旧句子',author_id:account,message_type:1}}
  };
}

async function boot(t, condition, event) {
  const {client,calls}=clientFixture(condition);
  const w = new WercTransport('unused');
  w.accountId=slot;
  const caps=await client.quoteSupport();
  w.positionQuotes=caps.position;
  w.privateQuoteCards=caps.privateCard;
  w.options={account,scope:'all',private:true,groups:true,name:'温迪'};
  w.cursor=41;
  client.readMessages=async after=>after===41?{data:[event],next_cursor:42}:{data:[],next_cursor:after};
  client.waitForIncoming=async (_after,signal)=>new Promise(resolve=>signal.addEventListener('abort',()=>resolve('check'),{once:true}));
  w.api=client;
  const item=new Promise(resolve=>w.once('incoming',resolve));
  w.loop=w.poll();
  t.after(()=>w.stop());
  return {w,calls,item:await item};
}

test('a requested native quote carries the current private card ID and never the inner message ID', {timeout:8000}, async t => {
  const {w,calls,item}=await boot(t, {}, eventFixture());
  assert.equal(item.quote.text,'旧句子');
  assert(w.wantsNativeQuote(item));
  assert.equal(await w.prepareNativeQuote(item.messageId),true);
  const reply={messageId:item.messageId,text:'明白啦'};
  const receipt=await w.request('send-quote',reply);
  assert.equal(receipt.nativeConfirmed,true);
  const sent=calls.filter(call=>call.method==='POST');
  assert.equal(sent.length,1);
  assert.equal(sent[0].path,'/api/v1/messages/send/quote');
  assert.equal(sent[0].body.account_id,slot);
  assert.equal(sent[0].body.message.username,peer);
  assert.equal(sent[0].body.message.position,42);
  assert.equal(sent[0].body.message.server_id,receivedServerId);
  assert(!JSON.stringify(sent[0].body).includes(innerServerId));
  await assert.rejects(w.request('send-quote',reply),/expired/);
});

test('older cores keep the reply text and cannot accidentally attempt a card quote', {timeout:8000}, async t => {
  const {w,calls,item}=await boot(t, {version:'1.2.6'}, eventFixture({serverId:'9007199254740988'}));
  assert.equal(w.wantsNativeQuote(item),false);
  assert.equal(await w.prepareNativeQuote(item.messageId),false);
  await assert.rejects(w.request('send-quote',{messageId:item.messageId,text:'回复'}),/quote_source_unavailable/);
  await w.request('send',{messageId:item.messageId,text:'普通文字回复'});
  assert.deepEqual(calls.filter(call=>call.method==='POST').map(x=>x.path),['/api/v1/messages/send-text']);
});

test('quote card requests are opt-in, revoked capabilities and foreign routes fail closed', {timeout:8000}, async t => {
  const privateFixture=await boot(t,{},eventFixture({text:'请不要引用这条回复我'}));
  assert.equal(privateFixture.w.wantsNativeQuote(privateFixture.item),false);
  const fixture=await boot(t,{},eventFixture());
  assert.equal(await fixture.w.prepareNativeQuote(fixture.item.messageId),true);
  fixture.w.privateQuoteCards=false;
  await assert.rejects(fixture.w.request('send-quote',{messageId:fixture.item.messageId,text:'明白了'}),/quote_source_unavailable/);
  assert.equal(fixture.calls.some(x=>x.method==='POST'),false);
  for (const id of [0,'0','-0','-9223372036854775809','9223372036854775808','01','1e10']) assert.equal(validServerId(id),false);
  assert.equal(validServerId(receivedServerId),true);
  assert.equal(validServerId('9223372036854775807'),true);
});
