'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {issueWendiGrant}=require('../app/mac/wendi-grant.cjs');
function fixture(){
 let copied='',calls=0,revoked=0,verified=true;
 const session={sender:{text(){}},contactDirectory:[{id:'peer'}]};
 const backend={receive:{session,verified:async()=>verified},server:{listening:true},
  grant(label,scope){calls++;assert.equal(label,'温迪');assert.deepEqual(scope,{receive:true,send:true,directory:true});
   return {api_url:'http://127.0.0.1:12345/api/v1',headers:{Authorization:'Bearer owned-fixture-token'},account_id:'owned'};},
  db:{prepare(){return {get(){return {id:'owned-grant'};}};}},revoke(){revoked++;}};
 const clipboard={writeText(text){copied=text;},readText:()=>copied};
 return {backend,clipboard,session,calls:()=>calls,revoked:()=>revoked,setVerified:v=>{verified=v;}};
}
test('one button grants current account receive/send/names and copies a complete config',async()=>{
 const f=fixture();await issueWendiGrant(f.backend,async()=>{},f.clipboard);
 assert.equal(f.calls(),1);assert.equal(JSON.parse(f.clipboard.readText()).account_id,'owned');
});
test('offline API starts once but a changed or unverified account cannot get a grant',async()=>{
 const f=fixture();f.backend.server.listening=false;
 await assert.rejects(issueWendiGrant(f.backend,async()=>{f.backend.receive.session={};},f.clipboard),/pairNeedsSend/);
 assert.equal(f.calls(),0);
 const g=fixture();g.setVerified(false);
 await assert.rejects(issueWendiGrant(g.backend,async()=>{},g.clipboard),/pairNeedsSend/);
 assert.equal(g.calls(),0);
});
test('clipboard failure revokes the newly generated grant',async()=>{
 const f=fixture();f.clipboard.writeText=()=>{throw Error('clipboard unavailable');};
 await assert.rejects(issueWendiGrant(f.backend,async()=>{},f.clipboard),/pairClipboardFailed/);
 assert.equal(f.calls(),1);assert.equal(f.revoked(),1);
});

test('copying does not require clipboard read permission in the producer app',async()=>{
 const f=fixture();f.clipboard.readText=()=>{throw Error('read permission not available');};
 await issueWendiGrant(f.backend,async()=>{},f.clipboard);
 assert.equal(f.calls(),1);assert.equal(f.revoked(),0);
});
