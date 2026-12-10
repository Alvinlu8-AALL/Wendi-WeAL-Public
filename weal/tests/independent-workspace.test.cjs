'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const app = path.resolve(__dirname, '../app');
const { NativeRuntime } = require('../app/native-runtime.cjs');
const { projectReceivedRow, matchesReceivedRow } = require('../app/received-row.cjs');

function row(message, fields = {}, route = 'test-chat', account = 'test-account') {
  return { position: 1, payload: {
    account_id: account,
    target_id: 'fallback',
    observed_at: '2026-01-01T10:00:00Z',
    route: { conversation: route },
    message: { text: message }
  }, ...fields };
}

test('legacy quote shows the reply and carried quote without raw XML', () => {
  const source = row('<?xml version="1.0"?><msg>raw carrier</msg>', {
    card: { kind: 'quote', text: 'I agree', author: 'Sample person', quoted_text: 'Earlier topic' }
  });
  const projected = projectReceivedRow(source, 'test-account');
  assert.equal(projected.body, 'I agree');
  assert.deepEqual(projected.quote, { text: 'Earlier topic', author: 'Sample person' });
  assert.equal(matchesReceivedRow(projected, 'earlier TOPIC'), true);
});

test('structured author is shown only when verified and quoted data must be from the same chat', () => {
  const base = {
    author: { id: 'member-7', source: 'wechat_message_database' },
    quote: { reply_text: 'Current reply', target: { conversation: 'test-chat', author_id: 'member-2', preview: 'Shared link' } }
  };
  const projected = projectReceivedRow(row('<appmsg>transport detail</appmsg>',base),'test-account');
  assert.equal(projected.author, 'member-7');
  assert.deepEqual(projected.quote, { text: 'Shared link', author: 'member-2' });
  base.author.source = 'unknown';
  base.quote.target.conversation = 'different-chat';
  const hidden = projectReceivedRow(row('Current reply',base),'test-account');
  assert.equal(hidden.author, '');
  assert.equal(hidden.quote, null);
  assert.equal(matchesReceivedRow(hidden,'shared link'), false);
});

test('plain messages preserve intentionally typed XML as text', () => {
  const entry = projectReceivedRow(row('<msg>an ordinary code example</msg>'), 'test-account');
  assert.equal(entry.body, '<msg>an ordinary code example</msg>');
});

test('receive list filters by current account and finds available attachment metadata', async () => {
  const core = { async call(method) {
    if (method === 'app_lock_status') return { locked: false };
    if (method === 'bootstrap') return { current_connection: { account_id: 'test-account' }, status: {}, accounts: [], tokens: [] };
    if (method === 'native_status') return { connected: false };
    if (method === 'native_messages') return { data: [
      row('<msg><appmsg/></msg>', { message_type:49, file: { name: 'Outline.PDF', url: 'https://example.invalid/private' } }),
      row('Another account', {}, 'test-chat', 'other-account'),
      row('ordinary message')
    ] };
    if (method === 'list_send_history') return { data: [] };
    assert.fail('Unexpected operation ' + method);
  }};
  const runtime = new NativeRuntime('', { core });
  runtime.lastDetection = Date.now();
  const result = await runtime.state('outline.pdf');
  assert.equal(result.total, 2);
  assert.equal(result.rows.length, 1);
  assert.equal(result.rows[0].body, '');
  assert.equal(result.rows[0].fileName, 'Outline.PDF');
  assert.doesNotMatch(JSON.stringify(result.rows[0]), /private/);
});

test('parsed message text, identity and quote are escaped in desktop HTML', () => {
  const script = fs.readFileSync(path.join(app, 'ui.js'), 'utf8').split('function choice(')[0];
  const source = projectReceivedRow(row('<image onerror=breakout>', {
    author: { id: 'A < B', source: 'wechat_private_conversation' },
    card: { kind: 'quote', text: 'A & B', quoted_text: '<script>breakout</script>' }
  }), 'test-account');
  const context = vm.createContext({ source, window:{backend:{mac:true}} });
  vm.runInContext(fs.readFileSync(path.join(app, 'locales.js'), 'utf8'), context);
  const html = vm.runInContext(script + '\nprefs={locale:"zh-CN"};renderReceived(source);', context);
  assert.match(html,/A &lt; B/);
  assert.match(html,/A &amp; B/);
  assert.match(html,/<blockquote class="received-quote">&lt;script&gt;breakout&lt;\/script&gt;<\/blockquote>/);
  assert.doesNotMatch(html,/<script>|onerror=/);
});

for(const platform of ['win32','darwin'])test('clean '+platform+' desktop bootstrap creates the independent WeAL profile and tray actions', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'weal-first-run-'));
  t.after(() => fs.rmSync(root,{recursive:true,force:true}));
  const invoke = createRequire(path.join(app, 'main.cjs'));
  let profile;
  const events = new Map(), menus = [];
  const windows = [];
  const fake = {
    app: { commandLine: { hasSwitch: () => false }, setName() {}, setAppUserModelId() {},getVersion:()=> '0.4.7-public-preview',dock:{setIcon(){}},
      getPath: key => key === 'appData' ? root : profile,
      setPath: (key,value) => { assert.equal(key,'userData'); profile = value; },
      requestSingleInstanceLock: () => true, on() {}, whenReady: () => Promise.resolve()
    },
    BrowserWindow: class {
      constructor() { this.webContents = { setWindowOpenHandler(){}, on(){} }; this.focusCount = 0; windows.push(this); }
      loadFile() {} on() {} isDestroyed(){return false;} isMinimized(){return false;}
      show() {} focus(){this.focusCount++;}
    },
    Tray: class { setToolTip(){} setContextMenu(m){menus.push(m);} on(event,fn){events.set(event,fn);} },
    Menu: { setApplicationMenu(){},buildFromTemplate: template => template },
    ipcMain: { handle(){} }
  };
  fake.nativeImage={createFromPath:()=>({resize:()=>({ownedFixture:true})})};
  let workspace;
  let serviceModule;
  let finishStartup;
  const started = new Promise(resolve=>{finishStartup=resolve;});
  const context = vm.createContext({ __dirname: app, process:{platform},AbortController,require(request) {
    if (request === 'electron') return fake;
    if (request === './service-ipc.cjs'||request==='./mac/service.cjs') return { install(dir,_window,options) {
      workspace = dir;serviceModule=request;assert.equal(typeof options.onPreferences,'function');
      if(platform==='darwin')assert.equal(options.storageControl.supports('plan_storage_migration'),true);
      finishStartup();
      return ()=>{};
    } };
    return invoke(request);
  }});
  vm.runInContext(fs.readFileSync(path.join(app,'main.cjs'),'utf8'),context);
  await started;
  assert.equal(profile,fs.realpathSync(path.join(root,'WeALPublic')));
  assert.equal(workspace,path.join(profile,'workspace'));
  assert.equal(serviceModule,platform==='darwin'?'./mac/service.cjs':'./service-ipc.cjs');
  assert.equal(events.has('double-click'),false);
  events.get('click')();
  assert.equal(windows.length,1);
  assert.equal(windows[0].focusCount,1);
  assert.equal(menus[0][2].label,'Exit WeAL');
});
