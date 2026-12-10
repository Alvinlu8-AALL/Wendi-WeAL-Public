'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), vm = require('node:vm');
const {DatabaseSync} = require('node:sqlite');
const {Backend} = require('../app/backend.cjs');
const {validateResumeScope} = require('../app/mac/onebot-config.cjs');
const {readSentMessage} = require('../app/mac/onebot-history.cjs');

test('the confirmation control grants sent-message sync independently and keeps old text scopes unchanged', () => {
  const checked = new Set();
  const ctx = vm.createContext({strings:{}, document:{addEventListener(){},querySelector:selector =>
    checked.has(selector) ? {checked:true} : null},service:{messageBridge:{}},esc:s=>s,t:k=>k,btn:()=>'',busy:false});
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../app/mac/bridge-ui.js'),'utf8'),ctx);
  const html=ctx.macBridgeView({messageBridge:{phase:'confirm',sentTextAvailable:true,sentMessagesAvailable:true}});
  assert.match(html,/id="bridgeSentMessages".*bridgeSentMessagesConsent/);
  assert.doesNotMatch(html,/id="bridgeSentText"/);
  assert.equal(ctx.macBridgePayload('macBridgeBind').capabilities.syncSentMessages,false);
  checked.add('#bridgeSentMessages');
  assert.equal(ctx.macBridgePayload('macBridgeBind').capabilities.syncSentMessages,true);
  assert.equal(ctx.macBridgePayload('macBridgeBind').capabilities.syncSentText,false);
  assert.equal(ctx.macBridgePayload('macBridgeBind').sendEnabled,false);
  const scope={self_id:'wxid_owned_self',login_session_id:'230c0341-760b-49be-a2ff-25852857d040',
    desktop_instance:{pid:47,started_us:1000},conversations:['wxid_owned_peer'],selected_account:null,
    permissions:{text:false,quote:false,kinds:[],quote_media_kinds:[],recover_history:false,sync_sent_text:true}};
  assert.deepEqual(validateResumeScope(scope),scope);
  scope.permissions.sync_sent_messages=true;
  assert.deepEqual(validateResumeScope(scope),scope);
  scope.permissions.sync_sent_messages='true';
  assert.throws(()=>validateResumeScope(scope),/bridgeConfirm/);
});

test('typed own-sent history migrates and survives database reopen without creating bot receive positions', async t => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'weal-owned-sent-records-'));
  const old=new DatabaseSync(path.join(dir,'alwe.sqlite'));
  old.exec(`CREATE TABLE receive_recovered_text(account TEXT NOT NULL,conversation TEXT NOT NULL,message_id TEXT NOT NULL,
    at TEXT NOT NULL,direction TEXT NOT NULL,body TEXT NOT NULL,PRIMARY KEY(account,conversation,message_id));
    INSERT INTO receive_recovered_text VALUES('owned-account','wxid_owned_peer','99','2026-12-09T00:00:00.000Z','outgoing','old text')`);
  old.close();
  let backend=new Backend(dir,0);
  t.after(async()=>{if(backend.db.isOpen)await backend.close();fs.rmSync(dir,{recursive:true,force:true});});
  const bind=()=>backend.receive.bind('owned-account','wxid_owned_self','mac-personal-wechat',null,null,null,null,'owned-login');
  const binding=bind(),now=Date.now();
  const row=readSentMessage({self_id:'wxid_owned_self',sender_id:'wxid_owned_self',conversation_id:'wxid_owned_peer',
    server_id:'18446744073709551615',time_ms:now,native_type:34,text:''},'wxid_owned_self',now);
  assert.equal(binding.storeSentMessages([row]),1);
  assert.equal(binding.storeSentMessages([row]),0);
  assert.equal(backend.recentMessages().rows.find(r=>r.messageId==='99').kind,1);
  await backend.close(); backend=new Backend(dir,0); bind();
  const rows=backend.recentMessages().rows;
  assert.equal(rows.length,2);
  assert.deepEqual(rows.map(r=>[r.kind,r.body]).sort((a,b)=>a[0]-b[0]),[[1,'old text'],[34,'']]);
  assert.equal(backend.db.prepare('SELECT COUNT(*) AS n FROM receive_messages').get().n,0);
  assert.equal(backend.receive.resolveReplyOrigin(backend.receive.session,'wxid_owned_peer',
    {position:1,server_id:'18446744073709551615'}),null);
});
