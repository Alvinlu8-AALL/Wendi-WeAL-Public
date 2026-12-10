'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const http=require('node:http');
const {inspect}=require('../app/mac/local.cjs');
const {parseConnection}=require('../../dashboard/app/public-setup.cjs');
const {createWercClient}=require('../../dashboard/app/wechat-native/werc-client.cjs');
const {readCredential,writeCredential}=require('../../dashboard/app/platform-services.cjs');

test('an online Mac service and active UI observation cannot authorize or claim original-chat messaging',
  {skip: process.platform !== 'darwin'}, async t => {
  const {Backend} = require('../app/backend.cjs');
  const {createSetup} = require('../../dashboard/app/public-setup.cjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'weal-no-driver-'));
  // Synthetic UI status only: no native module, WeChat process or account is accessed.
  const backend = new Backend(dir, 0, () => ({last_checked: new Date().toISOString(),
    version: '4.2.0.54', running_at_last_check: true, observation_active: true}));
  t.after(async () => { await backend.close(); fs.rmSync(dir, {recursive: true, force: true}); });
  await backend.start();
  const grant = backend.grant('Status fixture');
  assert.equal(backend.state().online, true);
  assert.equal(backend.state().receiveAccount, null);
  assert.equal(backend.state().canSend, false);
  for (const send of [false, true]) {
    assert.throws(() => backend.grant('Must refuse', {receive: true, send}), /wechat_channel_unavailable/);
  }
  const get = async endpoint => {
    const response = await fetch(grant.api_url + endpoint, {headers: grant.headers});
    assert.equal(response.status, 200);
    return response.json();
  };
  const status = await get('/status'), capabilities = await get('/capabilities');
  assert.equal(status.wechat_interface.observation_active, true);
  assert.equal(status.wechat_connected, false);
  for (const capability of ['wechat.receive', 'wechat.send', 'wechat.quote', 'wechat.image', 'wechat.emoticon']) {
    assert(!capabilities.ready.includes(capability));
    assert(capabilities.unavailable.includes(capability));
  }
  const setup = createSetup({dataDir: path.join(dir, 'wendi'),
    stop: async () => assert.fail('A status grant must not change the existing listener'),
    createClient: () => assert.fail('A status grant must not start an account connection')});
  const checked = await setup('check-service', JSON.stringify(grant));
  assert.equal(checked.ok, true);
  assert.match(checked.message, /已连接本机 WeAL/);
  assert.match(checked.message, /微信消息通道尚未连接/);
  const imported = await setup('import', JSON.stringify(grant));
  assert.equal(imported.ok, false);
  assert.match(imported.message, /只能查看 WeAL 服务状态/);
  assert.equal(fs.existsSync(path.join(dir, 'wendi')), false);
  const response = await fetch(grant.api_url + '/messages/send-text', {method: 'POST',
    headers: {...grant.headers, 'Content-Type': 'application/json', 'Idempotency-Key': 'no-driver-fixture-key'},
    body: JSON.stringify({account_id: 'fixture-account', username: 'fixture-peer', text: 'Synthetic test'})});
  assert.equal(response.status, 503);
  assert.equal((await response.json()).error, 'wechat_channel_unavailable');
  assert.equal(backend.db.prepare('SELECT count(*) AS n FROM send_tasks').get().n, 0);
  assert.equal(backend.db.prepare('SELECT count(*) AS n FROM receive_messages').get().n, 0);
});

test('local inspection can detect an installed or closed client without declaring messaging ready',async()=>{
  let calls=0;
  const result=await inspect({exec:async()=>{calls++;return {stdout:JSON.stringify({installed:true,version:'4.0.0',pid:0})};}});
  assert.equal(calls,1);assert.equal(result.installed,true);assert.equal(result.running,false);
  assert.equal(result.version,'4.0.0');assert.equal(result.channelReady,false);
});

test('inspection keeps only known UI roles and never forwards process, account or window data',async()=>{
  let calls=0;
  const exec=async()=>({stdout:JSON.stringify(calls++?{trusted:true,windows:1,visited:6,roles:{AXButton:2,unexpectedText:20},messages:['private fixture']}:{installed:true,version:'4.2.0',pid:42})});
  const result=await inspect({exec,python:'python3'});
  assert.deepEqual(result.roles,{AXButton:2});assert.equal(result.access,true);assert.equal(result.channelReady,false);
  assert.equal(JSON.stringify(result).includes('private fixture'),false);assert.equal('pid' in result,false);
});

test('missing accessibility permission does not masquerade as message access',async()=>{
  let calls=0;
  const exec=async()=>({stdout:JSON.stringify(calls++?{trusted:false}:{installed:true,version:'4.0.0',pid:3})});
  const result=await inspect({exec,python:'python3'});
  assert.equal(result.access,false);assert.equal(result.channelReady,false);
});

test('Mac credential store refuses an unavailable keychain',t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'wendi-credential-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));const file=path.join(dir,'test');
  assert.throws(()=>writeCredential(file,{value:'example'},{isEncryptionAvailable:()=>false}));
  assert.equal(fs.existsSync(file),false);
  const keychain={isEncryptionAvailable:()=>true,encryptString:s=>Buffer.from(s,'utf8'),decryptString:b=>b.toString('utf8')};
  writeCredential(file,{value:'example'},keychain);assert.deepEqual(readCredential(file,keychain),{value:'example'});
});

test('dashboard verifies receiver health separately from a live loopback service and sends through the API',async t=>{
  let connected=false,sent=null;const token='test-fixture-for-local-loopback';
  const server=http.createServer(async(req,res)=>{
    if(req.headers.authorization!=='Bearer '+token){res.writeHead(401).end();return;}
    const url=new URL(req.url,'http://localhost');
    if(url.pathname==='/api/v1/messages/native/stream'){
      res.writeHead(200,{'Content-Type':'text/event-stream'});res.end('event: receive.status\ndata: '+JSON.stringify({health:{connected}})+'\n\n');
    }else if(url.pathname==='/api/v1/messages/send-text'){
      const data=[];for await(const chunk of req)data.push(chunk);
      sent=JSON.parse(Buffer.concat(data));res.setHeader('Content-Type','application/json');res.end('{"data":{"state":"queued"}}');
    }else res.writeHead(404).end();
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections();}));
  const config={api_url:'http://127.0.0.1:'+server.address().port+'/api/v1',account_id:'test-account',headers:{Authorization:'Bearer '+token}};
  const api=createWercClient(parseConnection(JSON.stringify(config)));
  assert.equal((await api.getReceiverStatus(0)).connected,false);connected=true;
  assert.equal((await api.getReceiverStatus(0)).connected,true);
  assert.equal((await api.sendText('test-peer','hello','test-send-idempotency-key')).data.state,'queued');
  assert.deepEqual([sent.username,sent.text,sent.account_id],['test-peer','hello','test-account']);
});
