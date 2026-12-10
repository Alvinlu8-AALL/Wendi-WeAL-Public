'use strict';

const {createHash} = require('node:crypto');
const {setImmediate: yieldControl} = require('node:timers/promises');
const {jsonBody} = require('../outbox.cjs');

const prefix = '/api/v1';
const browseScopes = ['messages:read','contacts:read','sessions:read'];
const voiceScopes = ['messages:read','media:read','operations:create'];
const savedModes = ['imported_snapshot','weal_local_archive'];
const directions = ['latest','older','newer','around'];
const browseQueryKeys = ['conversation_id','sender_id','message_type','search','from','until','cursor','limit'];
const routes = new Map([
  ['/sources',        {method:'GET',scopes:['sources:read'],type:'sources'}],
  ['/contacts',       {method:'GET',scopes:['contacts:read'],type:'contact'}],
  ['/sessions',       {method:'GET',scopes:['sessions:read'],type:'session'}],
  ['/browse/conversations',{method:'POST',scopes:browseScopes,type:'conversations'}],
  ['/browse/messages',{method:'POST',scopes:browseScopes,type:'messages'}],
  ['/browse/cancel',  {method:'POST',scopes:browseScopes,type:'cancel'}],
  ['/contacts/live',  {method:'POST',scopes:['contacts:read'],type:'live'}],
  ['/contacts/live/cancel',{method:'POST',scopes:['contacts:read'],type:'live'}],
  ['/sessions/live',  {method:'POST',scopes:['sessions:read'],type:'live'}],
  ['/sessions/live/cancel',{method:'POST',scopes:['sessions:read'],type:'live'}]
]);
const errors = {
  INVALID_ARGUMENT:[400,'查询参数无效'],
  INVALID_BODY:[400,'请求必须包含有效的 JSON 对象'],
  INVALID_CURSOR:[400,'分页游标与账号、来源或查询条件不匹配'],
  UNAUTHORIZED:[401,'令牌已经失效'],
  FORBIDDEN:[403,'令牌没有该账号的历史读取权限'],
  ACCOUNT_NOT_FOUND:[404,'本机账号不存在'],
  SOURCE_NOT_FOUND:[404,'该账号没有选中的历史来源'],
  MESSAGE_NOT_FOUND:[404,'选中来源内找不到定位消息'],
  METHOD_NOT_ALLOWED:[405,'请求方法不可用'],
  QUERY_CANCELED:[409,'历史查询已取消'],
  BODY_TOO_LARGE:[413,'查询请求超出大小限制'],
  JSON_REQUIRED:[415,'查询需要 application/json'],
  BUSY:[429,'最多同时执行两个本机历史查询'],
  UNSUPPORTED_PLATFORM:[501,'本接口可读取本机保存记录与已导入快照，尚未提供微信在线查询'],
  INTERNAL:[500,'读取本机历史失败']
};
const fail = code => Object.assign(Error(code),{code});
const includes = (info,scopes) => scopes.every(scope=>info?.scopes?.includes(scope));
const knownKeys = (value,keys) => value && typeof value==='object' && !Array.isArray(value) &&
  Object.keys(value).every(key=>keys.includes(key));
const text = (value, max=512) => typeof value==='string' && value.length>0 &&
  value.length<=max && value.isWellFormed() && !/\p{Cc}/u.test(value);
const requestId = id => typeof id==='string' && /^[a-zA-Z0-9-]{16,80}$/.test(id);
const requestKey = (actor,account,id) => JSON.stringify([actor,account,id]);
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

function queryParams(req,allowed) {
  const params = new URL(req.url,'http://localhost').searchParams;
  const output = Object.create(null);
  for (const [key,value] of params) {
    if (!allowed.includes(key)||Object.hasOwn(output,key)||!text(value,key==='cursor'?1024:512))
      throw fail('INVALID_ARGUMENT');
    output[key]=value;
  }
  if (output.limit !== undefined) {
    if (!/^[1-9]\d{0,2}$/.test(output.limit) || Number(output.limit)>100) throw fail('INVALID_ARGUMENT');
    output.limit=Number(output.limit);
  }
  if (output.mode && !savedModes.includes(output.mode)) {
    if (['realtime','on_demand_history'].includes(output.mode)) throw fail('UNSUPPORTED_PLATFORM');
    throw fail('INVALID_ARGUMENT');
  }
  return output;
}

function browseRequest(body) {
  if (!knownKeys(body,['account_id','request']) ||
      !knownKeys(body.request,['request_id','mode','source_id','direction','anchor_id','anchor_timestamp','query']))
    throw fail('INVALID_ARGUMENT');
  const request = body.request;
  if (!requestId(request.request_id) || !directions.includes(request.direction) ||
      !knownKeys(request.query,browseQueryKeys) ||
      (request.source_id!=null && !text(request.source_id)) ||
      (request.anchor_id!=null && (!text(request.anchor_id,512) || request.anchor_timestamp!=null)) ||
      (request.anchor_timestamp!=null && (!Number.isSafeInteger(request.anchor_timestamp) || request.anchor_timestamp<0)))
    throw fail('INVALID_ARGUMENT');
  if (!savedModes.includes(request.mode)) {
    if (['realtime','on_demand_history'].includes(request.mode)) throw fail('UNSUPPORTED_PLATFORM');
    throw fail('INVALID_ARGUMENT');
  }
  return request;
}

function sourcePage(data,account,{mode,search_query,cursor,limit=100}) {
  const fingerprint = digest([account,mode??null,search_query??null]);
  let after;
  if (cursor) {
    try {
      if (!/^[A-Za-z0-9_-]+$/.test(cursor)) throw Error();
      const [scope,id] = JSON.parse(Buffer.from(cursor,'base64url').toString());
      if (scope!==fingerprint || !text(id)) throw Error();
      after=id;
    } catch { throw fail('INVALID_CURSOR'); }
  }
  const search = search_query?.toLowerCase();
  const selected = data.filter(row=>(!mode || row.data_mode===mode) &&
    (!search || [row.id,row.label,row.schema].some(value=>value?.toLowerCase().includes(search))));
  const modes = new Set(selected.map(row=>row.data_mode));
  const dataMode = mode ?? (modes.size===1 ? modes.values().next().value :
    modes.size===0 ? 'imported_snapshot' : 'mixed_local_history');
  const found = selected.filter(row=>!after || row.id>after)
    .sort((left,right)=>left.id<right.id?-1:left.id>right.id?1:0);
  const items = found.slice(0,limit), edge = items.at(-1);
  return {account_id:account,data:items,data_mode:dataMode,historical_complete:false,
    next_cursor:found.length>limit ? Buffer.from(JSON.stringify([fingerprint,edge.id])).toString('base64url') : null};
}

class MacManagementHttpHistory {
  constructor({backend,history}) {
    this.backend=backend;
    this.history=history;
    this.running=0;
    this.active=new Map();
    this.canceled=new Map();
  }

  authorize(grant, account, scopes) {
    const info = this.backend.managementTokens?.info(grant.id);
    const stored = this.backend.db.prepare('SELECT account_id FROM grants WHERE id=?').get(grant.id);
    if (!stored || (info && (info.revoked || Date.parse(info.expires_at)<=Date.now()))) throw fail('UNAUTHORIZED');
    if (!includes(info,scopes) || grant.account_id!==account || stored.account_id!==account ||
        !info?.account_ids?.includes(account)) throw fail('FORBIDDEN');
    return info;
  }

  cancel(grant, body, scopes) {
    const account = body.account_id, id = body.request_id;
    if (!knownKeys(body,['account_id','request_id']) || !requestId(id)) throw fail('INVALID_ARGUMENT');
    const info = this.authorize(grant,account,scopes);
    const key = requestKey(grant.id,account,id);
    const job = this.active.get(key);
    if (job) job.canceled=true;
    else {
      const now=Date.now();
      for (const [previous,expires] of this.canceled) if (expires<=now) this.canceled.delete(previous);
      this.canceled.set(key,now+45000);
      if (this.canceled.size>128) this.canceled.delete(this.canceled.keys().next().value);
    }
    const canCancelVoice = includes(info,voiceScopes) &&
      this.backend.db.prepare('SELECT account FROM receive_permissions WHERE grant_id=?').get(grant.id)?.account===account;
    if (canCancelVoice) this.backend.receivedVoice.cancelRequest({account,requestId:id,grant:grant.id});
    return {cancel_requested:true,...(canCancelVoice?{ok:true}:{})};
  }

  async work(res, grant, account, scopes, id, action) {
    const key = id ? requestKey(grant.id,account,id) : null;
    const tombstone = key ? this.canceled.get(key) : null;
    if (key) this.canceled.delete(key);
    if (tombstone > Date.now()) throw fail('QUERY_CANCELED');
    if (this.running>=2 || (key && this.active.has(key))) throw fail('BUSY');
    const job={canceled:false};
    if (key) this.active.set(key,job);
    this.running++;
    const close=()=>{job.canceled=true;};
    const check=()=>{
      if (res.destroyed || job.canceled) throw fail('QUERY_CANCELED');
      this.authorize(grant,account,scopes);
    };
    res.once('close',close);
    try {
      await yieldControl();
      check();
      const result = await action();
      // SQLite execution itself is synchronous. This check discards answers
      // canceled or revoked while they were waiting to be returned.
      await yieldControl();
      check();
      return result;
    } finally {
      res.removeListener('close',close);
      this.running--;
      if (key) this.active.delete(key);
    }
  }

  get(type,params) {
    const history=this.history(), account=params.account_id;
    if (type==='sources') return sourcePage(history.sources(account),account,params);
    const scope=history.scope(account,params.source_id??null,params.mode==='weal_local_archive');
    if (params.mode && params.mode!==scope.mode) {
      if (params.mode==='imported_snapshot' && !params.source_id && !params.cursor)
        return {data:[],next_cursor:null,account_id:account,data_mode:'imported_snapshot',historical_complete:false};
      throw fail('SOURCE_NOT_FOUND');
    }
    return {account_id:account,data_mode:scope.mode,historical_complete:false,
      ...history.directoryPage(scope,type,params)};
  }

  async handle(endpoint,req,res,reply,grant) {
    const selected = endpoint.startsWith(prefix+'/') ? routes.get(endpoint.slice(prefix.length)) : null;
    if (!selected) return false;
    const {type,method,scopes}=selected;
    const info=this.backend.managementTokens?.info(grant.id);
    if (!info) return false;
    // Existing ASR cancellation uses the same path and is still handled by
    // ReceivedVoice for old and voice-only grants.
    if (type==='cancel' && !includes(info,scopes)) return false;
    try {
      if (req.method!==method) throw fail('METHOD_NOT_ALLOWED');
      if (method==='GET') {
        const allowed=['account_id','mode','search_query','limit','cursor'];
        if (type!=='sources') allowed.push('source_id');
        const params=queryParams(req,allowed);
        if (!text(params.account_id)) throw fail('INVALID_ARGUMENT');
        this.authorize(grant,params.account_id,scopes);
        const result=await this.work(res,grant,params.account_id,scopes,null,()=>this.get(type,params));
        if (!res.destroyed) reply(200,result);
      } else {
        const body=await jsonBody(req);
        if (!text(body.account_id)) throw fail('INVALID_ARGUMENT');
        this.authorize(grant,body.account_id,scopes);
        if (type==='cancel') reply(200,this.cancel(grant,body,scopes));
        else if (type==='live') throw fail('UNSUPPORTED_PLATFORM');
        else {
          const request=browseRequest(body);
          const result=await this.work(res,grant,body.account_id,scopes,request.request_id,
            ()=>this.history().readHttpBrowse(body.account_id,type,request));
          if (!res.destroyed) reply(200,{...result,historical_complete:false});
        }
      }
    } catch (error) {
      const code=Object.hasOwn(errors,error.code) ? error.code :
        ({400:'INVALID_BODY',413:'BODY_TOO_LARGE',415:'JSON_REQUIRED'})[error.status]??'INTERNAL';
      const [status,message]=errors[code];
      if (!res.destroyed) reply(status,{error:{code,message,retryable:status===429}});
    }
    return true;
  }
}

module.exports={MacManagementHttpHistory};
