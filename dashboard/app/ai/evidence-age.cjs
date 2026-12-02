'use strict';
const EVIDENCE_RULES='历史发言证明对方过去说过什么，不证明此刻仍在做同一件事。作业、工作、出行、吃饭、情绪、身体状态和待办进度都是会变化的状态；没有本轮或紧邻发言的明确承接，不把旧记录、长期记忆、摘要或你以前的猜测说成对方现在的情况。问候可以只回应问候，不能为了亲切把旧活动接回去，也不用额外追问核实。用户明确回顾过去或要求继续旧任务时才按历史回答。以下新旧标签仅用于内部判断，不要向用户复述时间标签。';
function evidenceAge(at,now=Date.now()){
 if(!Number.isFinite(at)||!Number.isFinite(now)||at>now)return '时间未知，不能认作当前状态';
 const age=now-at;
 return age<=20*60000?'紧邻发言，仍需看是否明确承接':age<=6*3600000?'较早发言，不代表当前状态':'旧会话，不代表当前状态';
}
module.exports={evidenceAge,EVIDENCE_RULES};
