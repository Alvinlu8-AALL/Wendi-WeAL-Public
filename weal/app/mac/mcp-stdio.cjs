'use strict';

const http = require('node:http');
const {once} = require('node:events');
const {TextDecoder} = require('node:util');

const maxLine = 64 * 1024 * 1024;
const maxResponse = 128 * 1024 * 1024;
const transportError = '本机 MCP 没有返回请求结果。没有自动重试，请核对原任务或幂等键的状态。';
const quotaError = {code:'QUOTA_EXCEEDED',message:'MCP 响应过大，请缩小查询或通过 HTTP 下载',retryable:false};
const utf8 = new TextDecoder('utf-8',{fatal:true});

function connection(env) {
  let url;
  try { url = new URL(env.WERC_MCP_URL || 'http://127.0.0.1:5042/mcp'); }
  catch { throw Error('WERC_MCP_URL 格式无效'); }
  if (url.protocol !== 'http:' || !['127.0.0.1','[::1]'].includes(url.hostname) || url.username || url.password ||
      url.search || url.hash || !['/mcp','/mcp/read'].includes(url.pathname)) {
    throw Error('WERC_MCP_URL 必须是本机回环 HTTP 的 /mcp 或 /mcp/read 地址');
  }
  const token = env.WERC_API_TOKEN;
  if (typeof token !== 'string' || !/^[\x21-\x7e]{32,256}$/.test(token)) throw Error('请设置有效的 WERC_API_TOKEN');
  return {url,token};
}

async function* lines(input) {
  let fragments = [], length = 0;
  for await (const chunk of input) {
    let start = 0;
    while (start < chunk.length) {
      const newline = chunk.indexOf(10,start);
      const end = newline === -1 ? chunk.length : newline + 1;
      length += end - start;
      if (length > maxLine) throw Error('MCP 请求超过 64 MiB');
      fragments.push(chunk.subarray(start,end));
      if (newline !== -1) {
        yield Buffer.concat(fragments,length);
        fragments = [];
        length = 0;
      }
      start = end;
    }
  }
  if (length) yield Buffer.concat(fragments,length);
}

function rpcError(id, code, message, data) {
  return {jsonrpc:'2.0',id,error:{code,message,...data === undefined ? {} : {data}}};
}

function httpError(id, status, body) {
  return rpcError(id,-32000,typeof body?.error?.message === 'string' ? body.error.message : '本机 MCP 服务拒绝请求',
    {http_status:status,error:body?.error ?? null,request_id:body?.request_id ?? null});
}

async function relay({url,token}, line, id) {
  const signal = AbortSignal.timeout(660000);
  const response = await new Promise((resolve,reject) => {
    const upstream = http.request(url,{method:'POST',agent:false,signal,
      headers:{Authorization:'Bearer '+token,'Content-Type':'application/json','Content-Length':line.length,
        Accept:'application/json, text/event-stream'}},resolve);
    upstream.once('error',reject);
    upstream.end(line);
  });
  if (id === undefined && response.statusCode === 202) { response.resume(); return null; }
  const chunks = [];
  let size = 0;
  for await (const chunk of response) {
    size += chunk.length;
    if (size >= maxResponse) return id === undefined ? null : httpError(id,response.statusCode,{error:quotaError});
    chunks.push(chunk);
  }
  let body;
  try { body = JSON.parse(utf8.decode(Buffer.concat(chunks,size))); }
  catch {
    if (response.statusCode >= 200 && response.statusCode < 300) throw Error('Invalid response');
  }
  if (response.statusCode < 200 || response.statusCode >= 300)
    return id === undefined ? null : httpError(id,response.statusCode,body);
  return body;
}

async function run(input, output, env) {
  const config = connection(env);
  for await (const line of lines(input)) {
    let request, reply;
    try {
      const text = utf8.decode(line);
      if (!text.trim()) continue;
      request = JSON.parse(text);
    } catch { reply = rpcError(null,-32700,'Parse error'); }
    if (!reply) {
      const id = request?.id;
      try { reply = await relay(config,line,id); }
      catch { if (id !== undefined) reply = rpcError(id,-32000,transportError); }
    }
    if (reply === null || reply === undefined) continue;
    let encoded = JSON.stringify(reply) + '\n';
    if (Buffer.byteLength(encoded) > maxResponse) {
      if (request?.id === undefined) continue;
      encoded = JSON.stringify(rpcError(request.id,-32000,quotaError.message,{error:quotaError})) + '\n';
    }
    if (!output.write(encoded)) await once(output,'drain');
  }
}

if (require.main === module) {
  run(process.stdin,process.stdout,process.env).catch(error => {
    const message = /^(?:WERC_MCP_URL|请设置有效的 WERC_API_TOKEN|MCP 请求超过)/u.test(error.message) ? error.message : 'MCP STDIO 无法完成读取或写入';
    process.stderr.write(message+'\n');
    process.exitCode = 1;
  });
}
