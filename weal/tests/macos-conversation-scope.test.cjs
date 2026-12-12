'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {permitsConversation}=require('../app/mac/conversation-scope.cjs');
const {validateResumeScope}=require('../app/mac/onebot-config.cjs');
const self='wxid_owned',peer='wxid_peer',group='owned@chatroom';
test('account transport admits new routes while finite and malformed scopes stay closed',()=>{
 const c={accountWide:true,conversations:[]};
 for(const chat of [peer,group])assert.equal(permitsConversation(c,chat,self),true);
 for(const chat of [self,'filehelper','weixin','gh_brand','*',undefined])assert.equal(permitsConversation(c,chat,self),false);
 assert.equal(permitsConversation({conversations:[peer]},group,self),false);
 assert.equal(permitsConversation({accountWide:1,conversations:[]},peer,self),false);
});
test('encrypted resume scope preserves explicit account mode and never infers it from an empty list',()=>{
 const base={self_id:self,login_session_id:'00000000-0000-4000-8000-000000000001',
  desktop_instance:{pid:30,started_us:1000},conversations:[],selected_account:null,
  permissions:{text:true,quote:true,recover_history:false,sync_sent_text:false,kinds:[],quote_media_kinds:[]}};
 assert.throws(()=>validateResumeScope(base));
 assert.equal(validateResumeScope({...base,account_wide:true}).account_wide,true);
 assert.throws(()=>validateResumeScope({...base,account_wide:1}));
 assert.throws(()=>validateResumeScope({...base,account_wide:true,conversations:[self]}));
 const old=validateResumeScope({...base,conversations:[peer]});
 assert.equal(old.account_wide,undefined);assert.deepEqual(old.conversations,[peer]);
});
test('automatic account connection reuses only explicitly paired account permissions',()=>{
 const {accountRestorePermissions}=require('../app/mac/conversation-scope.cjs');
 const permissions={text:true,quote:false,kinds:[]};
 const record={account_wide:true,self_id:self,permissions};
 assert.equal(accountRestorePermissions(record,self),permissions);
 assert.equal(accountRestorePermissions(record,peer),null);
 assert.equal(accountRestorePermissions({...record,account_wide:undefined},self),null);
 assert.equal(accountRestorePermissions(null,self),null);
});
test('temporary connection errors retain pairing while identity and permission changes invalidate it',()=>{
 const {retainAccountLinkOnError}=require('../app/mac/conversation-scope.cjs');
 for(const code of ['bridgeNativeGroupAccessDenied','bridgeNativeRecoveryUnavailable','bridgeDisconnected'])
  assert.equal(retainAccountLinkOnError(code),true);
 for(const code of ['bridgeAccountChanged','bridgeLoginSessionChanged','bridgeSendChanged','bridgeProtocol',undefined])
  assert.equal(retainAccountLinkOnError(code),false);
});
