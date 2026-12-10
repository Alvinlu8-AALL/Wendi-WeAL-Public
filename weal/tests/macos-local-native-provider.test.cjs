'use strict';

const assert = require('node:assert/strict');
const {EventEmitter, once} = require('node:events');
const test = require('node:test');
const {LocalNativeProvider} = require('../app/mac/local-native-provider.cjs');
const {WebSocket} = require('../app/mac/vendor/ws-8.23.1');

const self = 'wxid_fixture_self';
const peer = 'wxid_fixture_peer';
const group = 'fixture@chatroom';
const other = 'unselected@chatroom';
const taskId = '00000000-0000-4000-8000-000000000001';

class FixtureDriver extends EventEmitter {
  constructor(launch) {
    super();
    this.launch = launch;
    this.requests = [];
    this.terminations = 0;
    queueMicrotask(() => { this.ready = true; this.emit('open'); });
  }
  async request(op, args) {
    this.requests.push({op,args});
    if (op === 'get_status') return {online:true};
    if (op === 'get_login_info') return {user_id:self, weal:{version:1,
      scoped_text:true,native_quote:true,send_receipts:true,login_session_id:'fixture-do-not-advertise',
      desktop_instance:{pid:123,started_us:456}}};
    if (op === 'subscribe') return {self_id:self};
    if (op === 'receipt') return {receipt:null};
    if (op === 'quote' && args.text === 'simulate lost outcome') throw Error('lost');
    if (op === 'text' || op === 'quote') return {receipt:{task_id:args.task_id,state:'fixture'}};
    throw Error('unexpected driver request');
  }
  terminate() {
    this.closed = true;
    this.terminations++;
    this.emit('close');
  }
}

async function fixture(t) {
  const provider = new LocalNativeProvider({conversations:[peer,group],text:true,quote:true}, {Driver:FixtureDriver});
  t.after(() => provider.stop());
  const config = await provider.start();
  const authorization = 'Bearer ' + config.token;
  const connect = (headers = {}) => new WebSocket(config.url.replace('http:', 'ws:') + '/ws', {headers});
  const client = connect({Authorization:authorization});
  t.after(() => client.terminate());
  await once(client, 'open');
  const frames = [];
  client.on('message', (bytes,binary) => {
    assert.equal(binary, false);
    frames.push(JSON.parse(bytes.toString('utf8')));
  });
  let serial = 0;
  const rpc = async action => {
    const echo = 'fixture-' + ++serial;
    const result = new Promise(resolve => {
      const listen = bytes => {
        const event = JSON.parse(bytes.toString('utf8'));
        if (event.echo !== echo) return;
        client.off('message', listen);
        resolve(event);
      };
      client.on('message', listen);
    });
    client.send(JSON.stringify({action,echo}));
    return result;
  };
  const post = async (path,body,headers = {}) => fetch(config.url + path,{method:'POST',
    headers:{Authorization:authorization,'Content-Type':'application/json',...headers}, body:JSON.stringify(body)});
  return {provider,driver:provider.driver,client,frames,rpc,post,connect,authorization};
}

const event = (messageId, chatId = group) => Buffer.from(JSON.stringify({post_type:'message',message_type:'group',
  self_id:self,group_id:chatId,user_id:peer,sender:{user_id:peer},message_id:messageId,
  message:[{type:'text',data:{text:'fixture'}}]}));

test('provider gates live frames on explicit subscription and the selected chats', {timeout:5000}, async t => {
  const {provider,driver,client,frames,rpc,connect,authorization} = await fixture(t);
  assert.equal(provider.snapshot().phase, 'ready');
  assert.deepEqual(driver.launch.conversations,[peer,group]);
  driver.emit('message',event('1'));
  assert.equal((await rpc('get_status')).data.online,true);
  assert.deepEqual((await rpc('get_login_info')).data,{user_id:self,weal:{version:1,scoped_text:true,
    native_quote:true,send_receipts:true}});
  driver.emit('message',event('2'));
  assert.equal((await rpc('get_status')).data.online,true);
  assert.equal(frames.some(frame=>frame.message_id),false);

  await assert.rejects(provider.subscribe(peer),/bridgeConfirm/);
  await provider.subscribe(self,{text:true});
  driver.emit('message',event('3',other));
  driver.emit('message',event('18446744073709551615'));
  await rpc('get_status');
  assert.deepEqual(frames.flatMap(frame=>frame.message_id?[frame.message_id]:[]),['18446744073709551615']);
  const second = connect({Authorization:authorization});
  second.on('error',()=>{});
  const [,denied] = await once(second,'unexpected-response');
  assert.equal(denied.statusCode,409);
  denied.destroy(); second.terminate();
  const stopped = once(provider,'close');
  client.terminate();
  await stopped;
  assert.equal(driver.terminations,1);
  await assert.rejects(provider.start(),/bridgeProtocol/);
});

test('provider submits scoped text and exact quotes once and keeps a lost result unknown', {timeout:5000}, async t => {
  const {provider,driver,rpc,post} = await fixture(t);
  const textPath = '/weal/v1/text/send';
  const quotePath = '/weal/v1/quotes/send';
  const receiptPath = '/weal/v1/outbox/receipt';
  const text = {self_id:self,conversation_id:peer,text:'fixture message',task_id:taskId};
  assert.equal((await post(textPath,text)).status,403);
  await rpc('get_login_info');
  await provider.subscribe(self,{text:true,quote:true});
  assert.equal((await post(textPath,text,{Origin:'https://fixture.invalid'})).status,401);
  assert.equal((await post(textPath,{...text,conversation_id:other})).status,400);
  assert.equal((await post(textPath,{...text,self_id:peer})).status,400);
  assert.equal((await post(textPath,text)).status,200);
  const quote = {...text,conversation_id:group,server_id:'18446744073709551615',text:'simulate lost outcome'};
  const lost = await post(quotePath,quote);
  assert.equal(lost.status,503);
  assert.deepEqual(await lost.json(),{status:'failed'});
  const lookup = await post(receiptPath,{self_id:self,task_id:taskId});
  assert.deepEqual(await lookup.json(),{status:'ok',data:{receipt:null}});
  assert.deepEqual(driver.requests.filter(({op})=>['text','quote','receipt'].includes(op)),[
    {op:'text',args:text},{op:'quote',args:quote},{op:'receipt',args:{self_id:self,task_id:taskId}}
  ]);
});
