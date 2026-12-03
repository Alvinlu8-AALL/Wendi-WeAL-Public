'use strict';
const PRIVATE_WINDOW_MS=20*60000;
function liveRows(rows,asOf,windowMs=PRIVATE_WINDOW_MS){
 return rows.filter(row=>Number.isFinite(row?.at)&&row.at<=asOf&&asOf-row.at<windowMs);
}

// Match the request within one clause so that an anecdote cannot borrow
// the question or the speaker from a different clause.
function requestsArchive(clause){
 if(/(?:别|別|不用|不要|不必|不想|无需|無需).{0,6}(?:查|搜|找|翻|提|接|[继繼][续續]|回[顾顧忆憶想看]|沿用)|\b(?:do not|don't|don’t|no need to) (?:look back|search|recall|continue|resume|revisit)/iu.test(clause))return false;
 const action=/(?:接着|接著|继续|繼續|沿用|回到|回顾|回顧|回忆|回憶|回想|回看|接上).{0,9}(?:上次|上一次|上回|之前|以前|昨天|前天|先前)|按(?:照)?.{0,4}(?:上次|上回|之前|昨天).{0,6}(?:方案|计划|計劃|约定|約定)|(?:查|找|搜|翻|回顾|回顧).{0,7}(?:聊天记录|聊天紀錄|聊天記錄|历史消息|歷史消息|之前.{0,3}(?:说|說))|翻翻(?:我们|我們|聊天|记录|紀錄)/u;
 if(action.test(clause)||previousTopicRequest(clause))return true;
 const asksRemember=/(?:你(?:还|還)?[记記]得|[记記]不[记記]得|^(?:还|還)?[记記]得)\s*(.+)/u.exec(clause);
 if(asksRemember){
  const object=asksRemember[1];
  if(/^(?:我们|我們|我|你|咱|他|她|它|之前|以前|上[次回周週]|昨天|前天|那|这|這)/u.test(object))return true;
  if(/(?:还|還)[记記]得|[记記]不[记記]得/u.test(asksRemember[0])&&/[?？吗嗎呢]/u.test(object)&&!/^(?:要|去|得|按时|按時|帮|幫|给|給|带|帶|吃|喝|早点|早點)/u.test(object))return true;
 }
 if(/\b(?:do you remember (?!to\b)|what did (?:we|I|you) (?:say|discuss|decide)\b|(?:continue|resume|revisit).{0,30}(?:last|previous)\b)|覚えて(?:る|います|いる)|前回の.{0,12}(?:続き|話)|기억(?:해|하니|나)|지난번.{0,12}(?:이야기|계속)/iu.test(clause))return true;
 const when=/(?:昨天|昨日|前天|上次|上回|上周|上週|之前|以前|先前|那天)/u.exec(clause);
 if(!when)return false;
 const asksContent=/(?:聊|讨论|討論|提过|提過|说|說|讲|講|谈|談|决定|決定).{0,8}(?:什么|什麼|哪|怎么|怎麼|多少|啥)|(?:我|我们|我們|咱们|咱們|你).{0,6}(?:说过|說過|聊过|聊過|讨论过|討論過).{0,12}(?:吗|嗎|[?？])$/u;
 if(asksContent.test(clause))return true;
 const before=clause.slice(0,when.index).trimEnd();
 const after=clause.slice(when.index+when[0].length).trimStart();
 const subject=/^(?:我[们們]?|咱[们們])/u;
 if(!/(?:我[们們]?|咱[们們])$/u.test(before)&&!subject.test(after))return false;
 return /^(?:在|做|干|幹|去了?|选了?|選了?|买了?|買了?|用了?)\s*(?:干|幹|做)?(?:什么|什麼|哪|啥)/u.test(after.replace(subject,'').trimStart());
}
function memoryScope(input=''){
 const s=input.normalize('NFKC').replace(/```[\s\S]*?(?:```|$)|“[^”]*”|「[^」]*」|『[^』]*』|"[^"]*"/gu,' ').trim();
 if(!s)return 'live';
 if(/刚才|刚刚|剛才|剛剛|方才|just now|just said|さっき|방금/iu.test(s)&&!/昨天|前天|上周|上次|以前|last (?:week|time)|yesterday/iu.test(s))return 'live';
 const clauses=s.match(/[^,，、。.!！?？;；\n]+[?？]?/gu)||[];
 if(clauses.some(clause=>requestsArchive(clause.trim())))return 'history';
 const personalFacts=/(?:我的|我平[时時]|按我|照我).{0,8}(?:偏好|喜好|口味|习惯|習慣|喜[欢歡]的)|我(?:是[谁誰]|叫什么|叫什麼|喜[欢歡](?:什么|什麼|哪))|[谁誰]是.{0,6}(?:开发者|開發者)|(?:开发者|開發者)是[谁誰]|\b(?:my preferences|my usual|my name|what do I like)\b|私の好み|내 취향/iu;
 if(personalFacts.test(s))return 'facts';
 return 'live';
}
function permitsMemoryTool(scope,name){
 return name==='current_time'||name==='read_memory'&&(scope==='facts'||scope==='history')||name==='search_history'&&scope==='history';
}
function previousTopicRequest(text){
 return /(?:上次|上回|上一回|前一次).{0,9}(?:聊|聊的|说|說|讨论|討論|谈|談).{0,5}(?:什么|什麼|啥|哪)|(?:what (?:did we|were we) (?:discuss|talking about|talk about)).{0,12}last time/iu.test(text);
}
const EVIDENCE_RULES='历史发言证明对方过去说过什么，不证明此刻仍在做同一件事。作业、工作、出行、吃饭、情绪、身体状态和待办进度都是会变化的状态；没有本轮或紧邻发言的明确承接，不把旧记录、长期记忆、摘要或你以前的猜测说成对方现在的情况。问候可以只回应问候，不能为了亲切把旧活动接回去，也不用额外追问核实。用户明确回顾过去或要求继续旧任务时才按历史回答。以下新旧标签仅用于内部判断，不要向用户复述时间标签。';
function evidenceAge(at,now=Date.now()){
 if(!Number.isFinite(at)||!Number.isFinite(now)||at>now)return '时间未知，不能认作当前状态';
 const age=now-at;
 return age<=20*60000?'紧邻发言，仍需看是否明确承接':age<=6*3600000?'较早发言，不代表当前状态':'旧会话，不代表当前状态';
}
module.exports={evidenceAge,EVIDENCE_RULES,PRIVATE_WINDOW_MS,liveRows,memoryScope,permitsMemoryTool,previousTopicRequest};
