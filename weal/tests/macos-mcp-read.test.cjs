'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {Backend}=require('../app/backend.cjs');

test('published MCP credentials read only existing Mac account, chat, recovery and asset routes',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'weal-public-mcp-'));
 const storage={isEncryptionAvailable:()=>true,encryptString:text=>Buffer.from(text),decryptString:bytes=>bytes.toString()};
 const backend=new Backend(dir,0,null,{voiceStorage:storage});
 t.after(async()=>{await backend.close();fs.rmSync(dir,{recursive:true,force:true});});
 const account='owned-mcp-account',self='wxid_fixture_mcp',chat='fixture_room@chatroom';
 const scope='?account_id='+account;
 const binding=backend.receive.bind(account,self,'mac-personal-wechat',{text:()=>assert.fail('MCP read must not send')},
  null,async()=>true,null,'owned-login');
 const contacts=[{username:chat,nickname:'合成群名',remark:null,category:'group'}];
 binding.setContactLabels(contacts,contacts);
 assert(binding.accept({schema_version:3,account_id:account,sender_id:self,target_id:chat,
  observed_at:new Date().toISOString(),source:'mac-personal-wechat',route:{sender:chat,receiver:self,conversation:chat},
  message:{native_message_id:'18446744073709551615',message_type:1,text:'wxid_fixture_group_member:\n合成收件'}}));
 await backend.start();
 const writer=backend.grant('Reply with directory',{receive:true,send:true,directory:true});
 const reader=backend.grant('Messages only',{receive:true});
 async function rpc(grant,method,params){
  const response=await fetch(grant.mcp.url,{method:'POST',headers:{...grant.headers,
   Accept:'application/json, text/event-stream','Content-Type':'application/json'},
  body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})});
  return response.json();
 }
 const call=(grant,name,route,method='GET')=>rpc(grant,'tools/call',{name,arguments:{method,path:route}});
 const visible=(await rpc(writer,'tools/list')).result.tools;
 assert(visible.some(tool=>tool.name==='api_read'));
 assert.deepEqual(visible.find(tool=>tool.name==='api_call').inputSchema.properties.method.enum,['GET']);
 const authenticated=await call(writer,'api_read','/api/v1/contacts/directory'+scope);
 assert.equal(authenticated.result.isError,false);
 assert.deepEqual(authenticated.result.structuredContent.body.data,contacts);
 assert.equal((await call(reader,'api_read','/api/v1/contacts/directory'+scope)).result.structuredContent.status,403);
 assert.equal((await call(writer,'api_call','/api/v1/contacts/group-names?account_id=elsewhere')).result.structuredContent.status,403);
 const inbox=(await call(reader,'api_call','/api/v1/messages/native'+scope)).result.structuredContent.body;
 assert.equal(inbox.data[0].payload.message.native_message_id,'18446744073709551615');
 const recovery=(await call(reader,'api_read','/api/v1/messages/recovered/status'+scope)).result.structuredContent;
 assert.equal(recovery.status,200);
 assert.equal(recovery.body.historical_complete,false);
 assert.deepEqual((await call(reader,'api_call','/api/v1/accounts')).result.structuredContent.body.data.map(row=>row.id),[account]);
 const status=(await rpc(reader,'tools/call',{name:'weal_status'})).result;
 assert.equal(JSON.parse(status.content[0].text).wechat_connected,true);

 const text='owned asset over actual upload API';
 const form=new FormData();form.set('file',new Blob([text]),'owned.txt');
 const upload=await fetch(writer.api_url+'/media/files'+scope,{method:'POST',headers:writer.headers,body:form});
 assert.equal(upload.status,201);
 const {data:asset}=await upload.json();
 const assetPath='/api/v1/media/files/'+asset.id+scope;
 const download=(await call(reader,'api_read',assetPath)).result.structuredContent;
 assert.equal(download.content_type,'application/octet-stream');
 assert.equal(Buffer.from(download.body_hex,'hex').toString(),text);
 for(const route of ['/api/v1/messages/recovered/stream'+scope,'/api/v1/browse/conversations'+scope,
   '/api/v1/../health','http://127.0.0.1:80/api/v1/accounts','/api/v1/accounts#fragment']){
  assert.equal((await call(writer,'api_read',route)).error.code,-32602);
 }
 assert.equal((await call(writer,'api_call',assetPath,'DELETE')).error.code,-32602);
 assert.equal((await call(writer,'api_call','/api/v1/messages/send-text','POST')).error.code,-32602);
 assert.equal((await call(reader,'api_read',assetPath)).result.structuredContent.status,200);
 assert.equal(backend.db.prepare('SELECT COUNT(*) AS n FROM send_tasks').get().n,0);
});
