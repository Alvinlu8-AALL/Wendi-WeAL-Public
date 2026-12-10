'use strict';
const path=require('node:path');
const {execFile}=require('node:child_process');
const {isOverrideRequest}=require('../ai/instruction-guard.cjs');
function stylePolicy(access,account){
 const state=access.snapshot(),rows=new Map((state.recent||[]).map(r=>[r.id,r]));
 for(const r of state.chats)rows.set(r.id,r);
 const rooms=[],excluded=new Set(access.styleBots||[]);
 for(const row of rows.values()){
  if(row.kind==='private'&&/^(?:阿洛娜|アロナ|arona)$/iu.test(row.name?.trim()||''))excluded.add(row.id);
  if(access.learns(row.id,row.kind))rooms.push([row.kind,row.id]);
 }
 return {account,rooms:rooms.sort((a,b)=>a[1].localeCompare(b[1])),excluded:[...excluded].sort()};
}
function expressionGuidance(counts){
 const [n,short,questions,punct,lines,react]=counts;if(n<12)return [];
 const hints=[];
 if(short/n>=0.6)hints.push('日常接话可以用一个短而完整的句子');
 if(questions/n<0.25)hints.push('能直接接住对方的话时，不必再追问');
 if(punct/n<0.42)hints.push('平常句末可以自然收住，句内停顿照常用逗号');
 if(lines/n<0.2)hints.push('同一个意思尽量连着说');
 if(react/n>=0.15)hints.push('朋友说近况时，先接住那件事，再决定要不要往下聊，不套固定开场');
 return hints;
}
function buildHint(counts){
 const hints=expressionGuidance(counts);
 return hints.length?'\n日常表达参考：'+hints.join('。')+'。只在当下合适时参考。不学习或增加追问、反问的频率；是否提问只由回答必需信息是否缺失决定。事实、称呼和关系以当前聊天为准。复杂问题和创作优先完整，保留当前人格的身份和性格。':'';
}
function readHistory(dataDir,policy){
 return new Promise(resolve=>{
  const proc=execFile(require('../platform-services.cjs').pythonPath(),['-I','-B','-X','utf8',path.join(__dirname,'../memory/style_metrics.py'),path.join(dataDir,'聊天记忆','memory.sqlite3')],{windowsHide:true,timeout:30000,maxBuffer:65536,encoding:'utf8'},(e,out)=>{
   try{resolve(e?null:JSON.parse(out));}catch{resolve(null);}
  });proc.stdin.on('error',()=>{});proc.stdin.end(JSON.stringify(policy));
 });
}
class LearnedStyle{
 constructor(dataDir,read=readHistory){this.read=p=>read(dataDir,p);this.reset();}
 reset(){this.key='';this.pending=null;this.next=0;this.counts=null;this.blocked=null;this.live=new Map();this.seen=new Set();this.policy=null;}
 refresh(policy,now=Date.now(),force=false){
  const key=JSON.stringify(policy);
  if(this.key!==key){this.reset();this.key=key;this.policy=policy;}
  if(!policy.rooms.length||this.pending||(!force&&now<this.next))return this.pending;
  this.next=now+60000;
  const run=this.read(policy).then(v=>{
   if(this.pending!==run)return;
   if(!v?.ready||!Array.isArray(v.counts)||v.counts.length!==6||!v.counts.every(n=>Number.isSafeInteger(n)&&n>=0)||!Array.isArray(v.excluded)||!v.excluded.length){
    this.blocked=null;this.counts=null;return;
   }
   this.blocked=new Set([...v.excluded,policy.account]);this.counts=v.counts;
  }).catch(()=>{if(this.pending===run){this.blocked=null;this.counts=null;}}).finally(()=>{if(this.pending===run)this.pending=null;});
  this.pending=run;return run;
 }
 observeUnanswered(chat,sender,text,key){
  if(!this.blocked||this.blocked.has(sender)||!this.policy.rooms.some(r=>r[0]==='group'&&r[1]===chat))return;
  if(typeof text!=='string'||!text.trim()||text.length>180||/https?:\/\/|wxid_|@chatroom|<msg|^\s*[/!#]|[\r\n]{2}|\x60{3}/iu.test(text)||isOverrideRequest(text))return;
  const event=JSON.stringify([chat,key]);if(this.seen.has(event))return;this.seen.add(event);
  if(this.seen.size>1024)this.seen.delete(this.seen.values().next().value);
  const bucket=JSON.stringify([chat,sender]);if(!this.live.has(bucket)&&this.live.size>=1024)return;
  const v=this.live.get(bucket)||[0,0,0,0,0,0],s=text.trim();
  v[0]++;v[1]+=Array.from(s).length<=18;v[2]+=/[?？]$/u.test(s);v[3]+=/[。.！!？?…]$/u.test(s);v[4]+=s.includes('\n');v[5]+=/^(?:嗯|哦|噢|诶|欸|啊|原来|确实|也是|对呀|对啊|哈哈)/u.test(s);
  this.live.set(bucket,v);
 }
 totals(){if(!this.counts||!this.blocked)return null;const sum=[...this.counts];
  for(const [key,v] of this.live){if(this.blocked.has(JSON.parse(key)[1]))continue;for(let i=0;i<sum.length;i++)sum[i]+=v[i];}
  return sum;
 }
 hint(){const sum=this.totals();return sum?buildHint(sum):'';}
 status(){const sum=this.totals();return {sources:this.policy?.rooms.length||0,ready:sum!==null,samples:sum?.[0]||0,historySamples:this.counts?.[0]||0,sessionSamples:sum?sum[0]-this.counts[0]:0,guidance:sum?expressionGuidance(sum):[]};}
}
module.exports={LearnedStyle,stylePolicy,buildHint};
