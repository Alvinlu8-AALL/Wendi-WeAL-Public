'use strict';

const http = require('node:http');
const {paths} = require('./service-contract.cjs');
const version = require('./package.json').version;
const protocol = '2025-06-18';
const maxRequest = 64 * 1024 * 1024;
const maxResponse = 128 * 1024 * 1024;
const inlineLimit = 1024 * 1024;
const structuredHint = 'See structuredContent for the complete response.';
const statusTool = {name:'weal_status', description:'Read local service and WeChat channel status.',
  inputSchema:{type:'object',properties:{},additionalProperties:false}};
const speechTool = {...statusTool,name:'weal_asr_status',description:'Check the installed offline speech engine and model.'};
const apiRoutes = Object.entries(paths).filter(([route]) => route.startsWith('/api/v1/') && !route.endsWith('/stream'))
  .map(([route, methods]) => ({segments:route.split('/'), methods}));
const readPost = new Set(['/api/v1/browse/cancel','/api/v1/browse/conversations','/api/v1/browse/messages']);
const argumentNames = new Set(['method', 'path', 'body', 'body_hex', 'content_type', 'idempotency_key']);

function apiTool(name, methods) {
  return {name, description:name === 'api_read' ? 'Read an implemented WeAL HTTP endpoint with this token.' :
    'Call an implemented WeAL HTTP endpoint with this token. Consult OpenAPI for scopes and send or media parameters.',
  inputSchema:{type:'object',properties:{method:{type:'string',enum:methods},
    path:{type:'string',description:'Local /api/v1 path, with optional query parameters. Streaming endpoints are excluded.'},
    body:{type:'object'},body_hex:{type:'string'},content_type:{type:'string'},
    idempotency_key:{type:'string',minLength:16,maxLength:128}},required:['method','path'],additionalProperties:false}};
}
const readTool = apiTool('api_read', ['GET','POST']);
const writeTool = apiTool('api_call', ['GET','POST','DELETE']);
const legacyCallTool = {...apiTool('api_call', ['GET']), description:'Call an implemented read-only WeAL HTTP endpoint with this token.'};
const object = value => !!value && typeof value === 'object' && !Array.isArray(value);

function apiRequest(args, methods, readOnly) {
  if (!object(args) || Object.keys(args).some(name => !argumentNames.has(name)) ||
      !methods.includes(args.method) || typeof args.path !== 'string' || args.path.length > 8192 ||
      !/^[\x21-\x7e]+$/.test(args.path) || args.path.includes('#')) return null;
  const route = args.path.split('?')[0];
  const parts = route.split('/');
  if (!apiRoutes.some(({segments, methods}) => methods[args.method.toLowerCase()] && segments.length === parts.length &&
      segments.every((segment,index) => segment.startsWith('{') ? /^[A-Za-z0-9_-]+$/.test(parts[index]) : segment === parts[index])))
    return null;
  if (readOnly && args.method !== 'GET' && !readPost.has(route)) return null;
  if ((args.body !== undefined && !object(args.body)) ||
      (args.body_hex !== undefined && (typeof args.body_hex !== 'string' || args.body_hex.length % 2 ||
        /[^a-fA-F0-9]/.test(args.body_hex) || args.body !== undefined)) ||
      (args.content_type !== undefined && (typeof args.content_type !== 'string' || !/^[\x20-\x7e]{1,512}$/.test(args.content_type))) ||
      (args.idempotency_key !== undefined && (typeof args.idempotency_key !== 'string' || !/^[!-~]{16,128}$/.test(args.idempotency_key))))
    return null;
  const body = args.body_hex !== undefined ? Buffer.from(args.body_hex, 'hex') :
    args.body !== undefined ? Buffer.from(JSON.stringify(args.body)) : undefined;
  const headers = {'Content-Type':args.content_type ?? (args.body_hex === undefined ? 'application/json' : 'application/octet-stream')};
  if (body) headers['Content-Length'] = body.length;
  if (args.idempotency_key !== undefined) headers['Idempotency-Key'] = args.idempotency_key;
  return {path:args.path, method:args.method, headers, body};
}

async function callApi(port, request, authorization, signal) {
  const response = await new Promise((resolve,reject) => {
    const {path, method, headers, body} = request;
    const upstream = http.request({hostname:'127.0.0.1', port, path, method, agent:false, signal,
      headers:{...headers, Authorization:authorization}}, resolve);
    upstream.once('error', reject);
    upstream.end(body);
  });
  const chunks = [];
  let size = 0;
  for await (const chunk of response) {
    size += chunk.length;
    if (size >= maxRequest) throw Object.assign(Error('HTTP response too large'), {code:'QUOTA_EXCEEDED'});
    chunks.push(chunk);
  }
  const content_type = response.headers['content-type'] ?? 'application/octet-stream';
  const result = {status:response.statusCode, content_type};
  const body = Buffer.concat(chunks, size);
  if (content_type.split(';')[0] === 'application/json' && body.length) result.body = JSON.parse(body);
  else result.body_hex = body.toString('hex');
  return result;
}

function toolResult(id, value, isError) {
  const text = JSON.stringify(value);
  const bytes = Buffer.byteLength(text);
  if (bytes + Buffer.byteLength(JSON.stringify(id)) + 512 >= maxResponse) {
    const error = {error:{code:'QUOTA_EXCEEDED',message:'Use a smaller query or download the media over HTTP.',retryable:false}};
    return {content:[{type:'text',text:JSON.stringify(error)}],structuredContent:error,isError:true};
  }
  return {content:[{type:'text',text:bytes <= inlineLimit ? text : structuredHint}],structuredContent:value,isError};
}

async function handleMcp(req, res, reply, authorize, port, {managementTokens} = {}) {
  if (req.method !== 'POST') { res.setHeader('Allow','POST'); return reply(405,{error:'method'}); }
  const accept = String(req.headers.accept || '');
  if (!accept.includes('application/json') || !accept.includes('text/event-stream')) return reply(406,{error:'accept'});
  if (String(req.headers['content-type'] || '').split(';')[0].trim() !== 'application/json') return reply(415,{error:'content_type'});
  const requested = req.headers['mcp-protocol-version'];
  if (requested && ![protocol,'2025-03-26'].includes(requested)) return reply(400,{error:'protocol_version'});
  const raw = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxRequest) return reply(413,{error:'body_limit'});
    raw.push(chunk);
  }
  let msg;
  try { msg = JSON.parse(Buffer.concat(raw,size).toString('utf8')); }
  catch { return reply(400,{jsonrpc:'2.0',id:null,error:{code:-32700,message:'Parse error'}}); }
  if (!object(msg) || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string' ||
      (msg.id !== undefined && typeof msg.id !== 'string' && !Number.isSafeInteger(msg.id)))
    return reply(400,{jsonrpc:'2.0',id:null,error:{code:-32600,message:'Invalid Request'}});
  const endpoint = req.url.split('?')[0];
  const currentGrant = () => {
    const grant = authorize();
    if (!grant || managementTokens?.authorize(grant.id,endpoint,'POST') === 401) return null;
    return grant;
  };
  const grant = currentGrant();
  if (!grant) return reply(401,{error:'unauthorized'});
  if (msg.id === undefined) {
    if (msg.method.startsWith('notifications/')) { res.writeHead(202); return res.end(); }
    return reply(400,{jsonrpc:'2.0',id:null,error:{code:-32600,message:'Request id required'}});
  }
  const managed = !!managementTokens?.info(grant.id);
  const readOnly = endpoint === '/mcp/read';
  const result = value => reply(200,{jsonrpc:'2.0',id:msg.id,result:value});
  const error = (code,message) => reply(200,{jsonrpc:'2.0',id:msg.id,error:{code,message}});
  switch (msg.method) {
    case 'initialize':
      if (typeof msg.params?.protocolVersion !== 'string') return error(-32602,'Invalid params');
      return result({protocolVersion:protocol,capabilities:{tools:{listChanged:false}},serverInfo:{name:'WeAL',version}});
    case 'ping': return result({});
    case 'tools/list': {
      const tools = [statusTool];
      if (grant.discovery) {
        tools.push(speechTool,readTool);
        if (!readOnly) tools.push(managed ? writeTool : legacyCallTool);
      }
      return result({tools});
    }
    case 'tools/call': {
      const args = msg.params?.arguments, name = msg.params?.name;
      let request;
      if (name === 'api_read' || name === 'api_call') {
        if (!grant.discovery || (name === 'api_call' && readOnly)) return error(-32602,'Unknown tool');
        const tool = name === 'api_read' ? readTool : managed ? writeTool : legacyCallTool;
        request = apiRequest(args,tool.inputSchema.properties.method.enum,name === 'api_read');
        if (!request) return error(-32602,'Invalid API request');
      } else {
        const status = name === statusTool.name;
        if (!status && !(name === speechTool.name && grant.discovery)) return error(-32602,'Unknown tool');
        if (args !== undefined && (!object(args) || Object.keys(args).length)) return error(-32602,'No arguments expected');
        request = {method:'GET',path:status ? '/api/v1/status' : '/api/v1/audio/asr-status'};
      }
      const abort = new AbortController(), close = () => abort.abort();
      res.once('close',close);
      try {
        const output = await callApi(port,request,req.headers.authorization,AbortSignal.any([abort.signal,AbortSignal.timeout(60000)]));
        if (res.destroyed) return;
        if (!currentGrant()) return reply(401,{error:'unauthorized'});
        if (name === statusTool.name || name === speechTool.name)
          return result({content:[{type:'text',text:JSON.stringify(output.body)}],...(output.status >= 400 ? {isError:true} : {})});
        return result(toolResult(msg.id,output,output.status >= 400));
      } catch (failure) {
        if (res.destroyed) return;
        if (!currentGrant()) return reply(401,{error:'unauthorized'});
        if (failure.code === 'QUOTA_EXCEEDED') {
          const value = {error:{code:'QUOTA_EXCEEDED',message:'Use a smaller query or download the media over HTTP.',retryable:false}};
          return result(toolResult(msg.id,value,true));
        }
        return error(-32000,'Local API result unavailable. The request was not retried.');
      } finally { res.removeListener('close',close); }
    }
    default: return error(-32601,'Method not found');
  }
}

module.exports = {handleMcp};
