'use strict';
const version=require('./package.json').version;
const protocol='2025-06-18';
const statusTool={name:'weal_status',description:'Read local service and WeChat channel status.',inputSchema:{type:'object',properties:{},additionalProperties:false}};
const speechTool={...statusTool,name:'weal_asr_status',description:'Check the installed offline speech engine and model.'};

async function handleMcp(req,res,reply,authorize){
 if(req.method!=='POST'){res.setHeader('Allow','POST');return reply(405,{error:'method'});}
 const accept=String(req.headers.accept||'');
 if(!accept.includes('application/json')||!accept.includes('text/event-stream'))return reply(406,{error:'accept'});
 if(String(req.headers['content-type']||'').split(';')[0].trim()!=='application/json')return reply(415,{error:'content_type'});
 const requested=req.headers['mcp-protocol-version'];
 if(requested&&requested!==protocol)return reply(400,{error:'protocol_version'});
 let raw=[],size=0;
 for await(const chunk of req){
   size+=chunk.length;if(size>32768)return reply(413,{error:'body_limit'});raw.push(chunk);
 }
 let msg;
 try{msg=JSON.parse(Buffer.concat(raw).toString('utf8'));}catch{return reply(400,{jsonrpc:'2.0',id:null,error:{code:-32700,message:'Parse error'}});}
 if(!msg||msg.jsonrpc!=='2.0'||typeof msg.method!=='string'||(msg.id!==undefined&&typeof msg.id!=='string'&&!Number.isSafeInteger(msg.id)))return reply(400,{jsonrpc:'2.0',id:null,error:{code:-32600,message:'Invalid Request'}});
 const grant=authorize();if(!grant)return reply(401,{error:'unauthorized'});
 if(msg.id===undefined){res.writeHead(202);return res.end();}
 const result=value=>reply(200,{jsonrpc:'2.0',id:msg.id,result:value});
 const error=(code,message)=>reply(200,{jsonrpc:'2.0',id:msg.id,error:{code,message}});
 switch(msg.method){
  case 'initialize':
   if(typeof msg.params?.protocolVersion!=='string')return error(-32602,'Invalid params');
   return result({protocolVersion:protocol,capabilities:{tools:{}},serverInfo:{name:'WeAL',version}});
  case 'ping':return result({});
  case 'tools/list':return result({tools:grant.discovery?[statusTool,speechTool]:[statusTool]});
  case 'tools/call':{
   const args=msg.params?.arguments;
   if(args!==undefined&&(!args||typeof args!=='object'||Array.isArray(args)||Object.keys(args).length))return error(-32602,'No arguments expected');
   let value;
   if(msg.params?.name===statusTool.name)value={backend:'WeAL',version,wechat_connected:false};
   else if(msg.params?.name===speechTool.name&&grant.discovery)value=require('./asr.cjs').status();
   else return error(-32602,'Unknown tool');
   return result({content:[{type:'text',text:JSON.stringify(value)}]});
  }
  default:return error(-32601,'Method not found');
 }
}
module.exports={handleMcp};
