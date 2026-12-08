'use strict';
// Only fixed labels and bounded numbers may cross into UI/logs. Never display
// provider error messages, response bodies, request URLs or exception text.
const NETWORK = Object.freeze({ECONNRESET:'连接被重置',ECONNREFUSED:'连接被拒绝',ENOTFOUND:'域名解析失败',EAI_AGAIN:'域名解析暂时失败',ETIMEDOUT:'网络连接超时',EPIPE:'连接已中断',ENETUNREACH:'网络不可达',EHOSTUNREACH:'服务地址不可达'});
const TYPES = Object.freeze({network:'网络连接失败',timeout:'请求超时',auth_failed:'密钥或授权被拒绝',balance:'余额或额度不足',rate_limited:'请求限流',unavailable:'服务暂不可用',response_invalid:'响应格式不兼容',response_large:'响应过大',redirect:'接口要求跳转',empty:'模型未返回正文',input_budget:'输入上下文超出预算',session_limit:'本次请求额度已用完',cancelled:'请求已取消',internal:'请求处理失败'});
const HTTP = Object.freeze({400:'请求参数被拒绝',401:'密钥无效或未授权',402:'余额或额度不足',403:'接口访问被拒绝',404:'接口或模型不存在',408:'服务端等待超时',413:'请求内容过大',422:'请求参数不兼容',429:'请求限流或额度不足',500:'上游内部错误',502:'上游网关错误',503:'上游服务不可用',504:'上游网关超时'});
const STOPS = Object.freeze({attempt_limit:'已达到重试次数上限',deadline:'已达到本条总等待时限',budget:'本条重试额度已用完',not_retryable:'此类错误不自动重试',cancelled:'已取消'});
const PHASES = Object.freeze({setup:'准备连接',dns:'域名解析',connect:'建立连接',tls:'安全连接握手',headers:'等待服务响应',body:'接收回复'});
const QUALITY = Object.freeze({invalid_text:'回复正文校验未通过',invalid_response:'回复审核结果无法读取',budget:'本条处理预算已用完',deadline:'回复审核超时',unsupported_current_state:'回复包含缺少依据的当前状态',unjustified_question:'回复包含不必要的追问',inconsistent_review:'回复审核结论不一致',not_approved:'回复草稿未通过质量复核'});
const integer=(v,max)=>Number.isSafeInteger(v)&&v>=0&&v<=max;
function failureDetails(v={}){
 if(v.result==='success')return {};
 // Retain the legacy internal error code at call sites, but do not blame the
 // HTTP/JSON protocol for a local content-review decision. Re-read old evidence
 // with the same allowlist, and preserve the category through log round trips.
 if((v.result==='response_invalid'||v.failureCode==='quality_review')&&Object.hasOwn(QUALITY,v.qualityFailure))return {failureCode:'quality_review',failureLabel:QUALITY[v.qualityFailure],qualityFailure:v.qualityFailure,...integer(v.relayRetriesUsed,5)?{retries:v.relayRetriesUsed}:integer(v.retries,5)?{retries:v.retries}:{}};
 const code=Object.hasOwn(TYPES,v.result)?v.result:Object.hasOwn(TYPES,v.failureCode)?v.failureCode:'internal';
 const networkCode=Object.hasOwn(NETWORK,v.networkCode)?v.networkCode:undefined;
 const http=Number.isInteger(v.httpStatus)&&v.httpStatus>=400&&v.httpStatus<=599?v.httpStatus:undefined;
 const label=code==='timeout'?'请求超时':networkCode?NETWORK[networkCode]:HTTP[http]||TYPES[code];
 const retries=integer(v.relayRetriesUsed,5)?v.relayRetriesUsed:integer(v.retries,5)?v.retries:undefined;
 // Earlier builds overwrote the inner retry result in an outer wrapper. Do
 // not present that known-contradictory legacy stop label as a current policy.
 const legacyStop=!v.failureCode&&v.retryStop==='not_retryable'&&v.relayRetriesUsed>0&&['network','timeout'].includes(code);
 return {failureCode:code,failureLabel:label+(networkCode?' ('+networkCode+')':''),
  ...networkCode?{networkCode}:{},...retries!==undefined?{retries}:{},
  ...!legacyStop&&Object.hasOwn(STOPS,v.retryStop)?{retryStop:v.retryStop,retryStopLabel:STOPS[v.retryStop]}:{},
  ...Object.hasOwn(PHASES,v.transportStage)?{transportStage:v.transportStage,transportLabel:PHASES[v.transportStage]}:{}};
}
module.exports={failureDetails};
