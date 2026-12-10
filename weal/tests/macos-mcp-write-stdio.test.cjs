'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const {spawn} = require('node:child_process');
const {once} = require('node:events');
const {randomUUID} = require('node:crypto');
const {Backend} = require('../app/backend.cjs');
const {MacManagementTokens} = require('../app/mac/management-tokens.cjs');

const account = 'owned_mcp_account';
const self = 'wxid_mcp_self';
const peer = 'wxid_mcp_peer';
const headers = {Accept:'application/json, text/event-stream','Content-Type':'application/json'};
const relay = path.join(__dirname,'../app/mac/mcp-stdio.cjs');
const safeStorage = {isEncryptionAvailable:()=>true,encryptString:text=>Buffer.from(text),decryptString:bytes=>bytes.toString()};
const scopes = ['accounts:read','messages:read','operations:read','operations:create','openapi:read',
  'messages:send','messages:execute','media:write','media:read'];
const rpc = (id, method, params) => ({jsonrpc:'2.0',id,method,...params === undefined ? {} : {params}});
const tool = (name, args) => ({name,arguments:args});

async function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'weal-mcp-write-'));
  const backend = new Backend(dir,0,null,{voiceStorage:safeStorage});
  const tokens = new MacManagementTokens(backend), submitted = [];
  backend.receive.bind(account,self,'mac-personal-wechat',{text(message){
    submitted.push({chat:message.username,text:message.text});
    // A lost receipt leaves the actual WeAL task in unknown state.
    return undefined;
  }},null,async()=>true,null,'owned MCP login');
  await backend.start();
  t.after(async()=>{await backend.close();fs.rmSync(dir,{recursive:true,force:true});});
  const endpoint = 'http://127.0.0.1:'+backend.server.address().port+'/mcp';
  const issue = scopes => tokens.issue({label:'Owned MCP token',accountIds:[account],scopes,validity:{kind:'permanent'}});
  const request = async (credentials, method, params, readOnly = false) => {
    const response = await fetch(endpoint+(readOnly?'/read':''),{method:'POST',
      headers:{...headers,Authorization:'Bearer '+credentials.secret},body:JSON.stringify(rpc('call',method,params))});
    assert.equal(response.status,200);
    return response.json();
  };
  const call = (credentials, toolName, args, readOnly = false) => request(credentials,'tools/call',tool(toolName,args),readOnly);
  return {backend,endpoint,submitted,issue,request,call};
}

test('managed MCP sends and reads through the actual account-scoped HTTP API without promoting unknown evidence', async t => {
  const f = await fixture(t), bot = f.issue(scopes);
  const read = f.issue(['accounts:read','messages:read','operations:create','messages:send']);
  const tools = (await f.request(bot,'tools/list')).result.tools;
  assert.deepEqual(tools.find(x=>x.name==='api_call').inputSchema.properties.method.enum,['GET','POST','DELETE']);
  assert.deepEqual(tools.find(x=>x.name==='api_read').inputSchema.properties.method.enum,['GET','POST']);
  const args = {method:'POST',path:'/api/v1/messages/send-text',idempotency_key:'owned-mcp-idempotency-'+randomUUID(),
    body:{account_id:account,username:peer,text:'owned MCP send'} };
  assert.equal((await f.call(bot,'api_read',args)).error.code,-32602);
  assert.equal((await f.call(bot,'api_call',args,true)).error.code,-32602);
  assert.equal((await f.request(bot,'tools/list',undefined,true)).result.tools.some(x=>x.name==='api_call'),false);
  const noExecute = (await f.call(read,'api_call',args)).result;
  assert.equal(noExecute.isError,true);
  assert.equal(noExecute.structuredContent.status,403);
  assert.equal(noExecute.structuredContent.body.error,'scope_required');
  const foreign = await f.call(bot,'api_call',{...args,body:{...args.body,account_id:'foreign'}});
  assert.equal(foreign.result.structuredContent.status,403);
  assert.deepEqual(f.submitted,[]);
  const accepted = (await f.call(bot,'api_call',args)).result.structuredContent;
  assert.equal(accepted.status,200);
  assert.equal(accepted.body.data.state,'unknown');
  assert.equal(accepted.body.data.evidence,undefined);
  assert.deepEqual((await f.call(bot,'api_call',args)).result.structuredContent,accepted);
  const receipt = await f.call(bot,'api_read',{method:'GET',path:'/api/v1/outbox/'+accepted.body.data.metadata.id+'?account_id='+account});
  assert.equal(receipt.result.structuredContent.body.data.state,'unknown');
  assert.deepEqual(f.submitted,[{chat:peer,text:args.body.text}]);
});

test('managed MCP preserves raw media bytes, HTTP query permissions and method restrictions', async t => {
  const f = await fixture(t), bot = f.issue(scopes), reader = f.issue(['media:read']);
  const bytes = Buffer.from('owned MCP media\n');
  const form = new FormData();
  form.set('file',new Blob([bytes]),'owned.txt');
  const request = new Request('http://127.0.0.1/',{method:'POST',body:form});
  const create = {method:'POST',path:'/api/v1/media/files?account_id='+account,
    content_type:request.headers.get('content-type'),body_hex:Buffer.from(await request.arrayBuffer()).toString('hex')};
  assert.equal((await f.call(reader,'api_call',create)).result.structuredContent.status,403);
  for (const invalid of [{...create,body:{}},{...create,body_hex:'f'}, {...create,content_type:'text/plain\r\nX: y'},
    {...create,path:'http://127.0.0.1:80/api/v1/media/files'}, {...create,path:'/api/v1/../health'},
    {...create,path:'/api/v1/events/stream'}, {...create,path:'/api/v1/media/files#fragment'}]) {
    assert.equal((await f.call(bot,'api_call',invalid)).error.code,-32602);
  }
  const upload = (await f.call(bot,'api_call',create)).result.structuredContent;
  assert.equal(upload.status,201);
  assert.equal(upload.body.sent,false);
  const route = '/api/v1/media/files/'+upload.body.data.id+'?account_id='+account;
  const retrieved = (await f.call(reader,'api_read',{method:'GET',path:route},true)).result.structuredContent;
  assert.equal(retrieved.status,200);
  assert.deepEqual(Buffer.from(retrieved.body_hex,'hex'),bytes);
  assert.equal((await f.call(bot,'api_read',{method:'DELETE',path:route})).error.code,-32602);
  assert.equal((await f.call(reader,'api_call',{method:'DELETE',path:route})).result.structuredContent.status,403);
  assert.equal((await f.call(bot,'api_call',{method:'DELETE',path:route})).result.structuredContent.status,204);
  assert.equal((await f.call(reader,'api_read',{method:'GET',path:route})).result.structuredContent.status,404);
  const cancel = await f.call(bot,'api_read',{method:'POST',path:'/api/v1/browse/cancel',
    body:{account_id:account,request_id:randomUUID()}},true);
  assert.equal(cancel.result.structuredContent.status,200);
  assert.deepEqual(f.submitted,[]);
});

async function stdio(endpoint, token, input) {
  const child = spawn(process.execPath,[relay],{env:{...process.env,WERC_MCP_URL:endpoint,WERC_API_TOKEN:token},
    stdio:['pipe','pipe','pipe']});
  const out = [], err = [];
  child.stdout.on('data',bytes=>out.push(bytes));
  child.stderr.on('data',bytes=>err.push(bytes));
  child.stdin.on('error',()=>{});
  const done = once(child,'close');
  child.stdin.end(input);
  const timeout = setTimeout(()=>child.kill(),10000);
  try {
    const [code] = await done;
    const stdout = Buffer.concat(out).toString();
    return {code,stdout,stderr:Buffer.concat(err).toString(),messages:stdout.split('\n').filter(Boolean).map(line=>JSON.parse(line))};
  } finally { clearTimeout(timeout); }
}

test('STDIO exchanges line-framed real HTTP requests, omits notification replies and reports authorization errors', async t => {
  const f = await fixture(t), bot = f.issue(scopes);
  const init = {protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'owned',version:'1'}};
  const read = tool('api_read',{method:'GET',path:'/api/v1/accounts'});
  const requests = ['  ', JSON.stringify(rpc('hello','initialize',init)),
    JSON.stringify(rpc(undefined,'notifications/initialized')), '{bad', JSON.stringify(rpc(2,'tools/call',read))];
  const cli = await stdio(f.endpoint+'/read',bot.secret,requests.join('\r\n'));
  assert.equal(cli.code,0);
  assert.equal(cli.stderr,'');
  assert.deepEqual(cli.messages.map(x=>x.id),['hello',null,2]);
  assert.equal(cli.messages[0].result.protocolVersion,'2025-06-18');
  assert.equal(cli.messages[1].error.code,-32700);
  assert.equal(cli.messages[2].result.structuredContent.body.data[0].id,account);
  assert.equal(cli.stdout.includes(bot.secret),false);
  const denied = await stdio(f.endpoint,'0'.repeat(64),JSON.stringify(rpc('invalid-token','ping'))+'\n');
  assert.equal(denied.code,0);
  assert.equal(denied.messages[0].id,'invalid-token');
  assert.deepEqual(denied.messages[0].error.data,{http_status:401,error:'unauthorized',request_id:null});
  const remote = await stdio('https://example.invalid/mcp',bot.secret,'');
  assert.equal(remote.code,1);
  assert.equal(remote.stdout,'');
  assert.match(remote.stderr,/WERC_MCP_URL/);
  assert.equal(remote.stderr.includes(bot.secret),false);
});

test('STDIO does not follow redirects or resubmit a failed write', async t => {
  let received = 0;
  const server = http.createServer((req,res)=>{
    received++;
    req.resume();
    req.on('end',()=>{
      if (req.url === '/mcp') res.writeHead(302,{Location:'/other'}).end();
      else res.writeHead(200).end('{}');
    });
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const endpoint = 'http://127.0.0.1:'+server.address().port+'/mcp';
  const payload = JSON.stringify(rpc('unknown','tools/call',tool('api_call',{method:'POST',path:'/api/v1/messages/send-text'})))+'\n';
  const response = await stdio(endpoint,'1'.repeat(64),payload);
  assert.equal(response.code,0);
  assert.equal(response.messages[0].error.data.http_status,302);
  assert.equal(received,1);
});
