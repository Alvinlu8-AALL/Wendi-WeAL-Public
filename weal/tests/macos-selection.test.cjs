'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {createSelectionCheck, validText} = require('../app/mac/selection-check.cjs');

function fixture(options = {}) {
  let time = 100, callback, expiry, installs = 0, removals = 0;
  const reads = [];
  const shortcut = {
    register(key, fn) { assert.equal(key, 'Command+Option+Shift+K'); installs++; callback = fn; return !options.busy; },
    unregister() { removals++; }
  };
  const timers = {setTimeout(fn, ms) { assert.equal(ms, 120000); expiry = fn; return 1; }, clearTimeout() {}};
  const tool = createSelectionCheck({shortcut, timers, trusted: () => !options.denied, now: () => time,
    read: (text, signal) => { reads.push({text, signal}); return options.read?.() ?? {state: 'no_owned_focus'}; }});
  return {tool, reads, press: () => callback(), expire: () => expiry(), advance: () => { time += 120000; },
    saved: () => callback, installs: () => installs, removals: () => removals};
}

test('an existing short message is checked once only after the explicit shortcut', async () => {
  const f = fixture(), phrase = '明天吃面';
  f.tool.arm(phrase);
  assert.deepEqual(f.tool.snapshot(), {state:'armed'});
  assert.deepEqual(f.reads, []);
  await f.press();
  await f.press();
  assert.equal(f.reads.length, 1);
  assert.equal(f.reads[0].text, phrase);
  assert.equal(f.removals(), 1);
  assert.deepEqual(f.tool.snapshot(), {state:'no_owned_focus'});
});

test('expiry, cancellation and replaced shortcuts cannot check any selection', async () => {
  const f = fixture();
  f.tool.arm('一次核对');
  const first = f.saved();
  f.tool.arm('另外一次');
  await first();
  f.advance();
  await f.press();
  assert.deepEqual(f.tool.snapshot(), {state:'expired'});
  f.tool.arm('重新准备');
  f.expire();
  await f.press();
  f.tool.arm('取消准备');
  f.tool.cancel();
  await f.press();
  assert.deepEqual(f.reads, []);
  assert.deepEqual(f.tool.snapshot(), {state:'idle'});
});

test('a denied permission, invalid text or occupied shortcut does not read or unregister other shortcuts', () => {
  for (const sample of ['', '  ', 'a\nb', 'x'.repeat(81), '\u0000', '\ud800', null]) assert.equal(validText(sample), false);
  assert.equal(validText('天气🌤️'), true);
  const denied = fixture({denied:true});
  denied.tool.arm('普通短句');
  assert.equal(denied.tool.snapshot().state, 'access_not_granted');
  assert.equal(denied.installs(), 0);
  const busy = fixture({busy:true});
  busy.tool.arm('普通短句');
  assert.equal(busy.tool.snapshot().state, 'shortcut_unavailable');
  assert.equal(busy.removals(), 0);
  busy.tool.arm(' ');
  assert.equal(busy.tool.snapshot().state, 'invalid_text');
  assert.equal(busy.installs(), 1);
});

test('a suspended or closed check discards late native results', async () => {
  let finish;
  const f = fixture({read: () => new Promise(resolve => { finish = resolve; })});
  f.tool.arm('普通短句');
  const pending = f.press();
  assert.equal(f.tool.snapshot().state, 'checking');
  f.tool.cancel();
  assert.equal(f.reads[0].signal.aborted, true);
  finish({state:'selected_marker_checked'});
  await pending;
  assert.deepEqual(f.tool.snapshot(), {state:'idle'});
});
