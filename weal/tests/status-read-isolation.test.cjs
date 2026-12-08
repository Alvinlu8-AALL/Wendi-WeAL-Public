'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { NativeRuntime } = require('../app/native-runtime.cjs');

test('independent list reads cannot turn a healthy service into an unavailable workspace', async () => {
  let broken;
  const queries = [], verifiedCapabilities = [{id:'messages.read', status:'available'}];
  const core = { async call(method, input, timeout) {
    if (method === 'app_lock_status') return {locked:false};
    if (method === 'bootstrap') return {
      current_connection:{account_id:'test-bound-account'},
      status:{api_enabled:true}, api_address:'http://127.0.0.1:5042',
      accounts:[],tokens:[],capabilities:verifiedCapabilities
    };
    if (method === 'native_status') return {connected:true};
    assert.equal(input.accountId,'test-bound-account');
    assert.equal(timeout,5000);
    queries.push(method);
    if (method===broken) throw Error('optional query unavailable');
    if (method==='native_messages') return {data:[{position:1,payload:{target_id:'example',message:{text:'Hello'}}}]};
    if (method==='list_send_history') return {data:[{metadata:{id:'example-task'},state:'unknown',updated_at:1}]};
    assert.fail('Unexpected operation '+method);
  }};
  const runtime = new NativeRuntime('',{core});
  runtime.lastDetection=Date.now();
  broken='list_send_history';
  let state=await runtime.state();
  assert.equal(state.online,true);
  assert.equal(state.native.connected,true);
  assert.deepEqual(state.capabilities,verifiedCapabilities);
  assert.equal(state.receiptsUnavailable,true);
  assert.equal(state.messagesUnavailable,false);
  assert.equal(state.rows[0].body,'Hello');
  broken='native_messages';
  state=await runtime.state();
  assert.equal(state.online,true);
  assert.equal(state.messagesUnavailable,true);
  assert.equal(state.receiptsUnavailable,false);
  assert.equal(state.outbox[0].state,'unknown');
  assert.deepEqual(queries,['native_messages','list_send_history','native_messages','list_send_history']);
});
