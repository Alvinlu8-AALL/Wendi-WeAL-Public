'use strict';
const {liveRows}=require('./evidence-age.cjs');
const {socialTurn}=require('./social-fast-path.cjs');

// Match the entire turn. A question, hesitation, or a second clause carries meaning.
const quietAck=/^(?:嗯{1,3}呢?|嗯呐|嗯吶|噢{1,2}|哦{1,2}|好(?:的|哒|呀|啊)?|知道了|明白了|收到(?:了)?|了解了|ok(?:ay)?)[。.!！~～]?$/iu;
const invitesAnswer=/[?？]|[吗嗎麼么]\s*[。！!]?\s*$|要不要|想不想|可不可以|行不行|你(?:来|來|可以|愿意|願意|选|選|猜|决定|決定)|如果.{0,20}就|我(?:可以|能帮|能幫)|(?:回|说|說|发|發)(?:个|個|一声|一聲|一句)|\b(?:shall|would you|let me know|if you|your turn)\b/iu;
const languageExercise=/(?:翻[译譯]|跟[读讀]|[复複復]述|造句|[练練][习習]|接[龙龍]|词义|詞義|语气词|語氣詞|\b(?:translate|repeat after|quiz)\b)/iu;
const greetingWithName=/^(?:早上好|上午好|中午好|下午好|晚上好|晚安|早安|你好|早)(?:呀|啊|哦|喵)?(?:[，,、 ]+[\p{L}\p{N}_·-]+(?: [\p{L}\p{N}_·-]+){0,2})?[。！!～~]?$/u;
const closing=/(?:说定了|說定了|先这样|先這樣|回头聊|回頭聊|不客气|不客氣|不用谢|不用謝|晚点聊|晚點聊|明天见|明天見|再见|再見|搞定了|已经发给你了|已經發給你了|早点休息|早點休息)[呀啦吧哦啊]?[。！!～~]?$/u;

function shouldLeaveAcknowledgementQuiet(item,recent){
 if(item.quote||item.mediaType||item.voiceTranscribed||item.pendingDocument||item.documentPurposeCandidate)return false;
 if(item.kind!=='private'&&!(item.kind==='group'&&item.groupTrigger==='probability'))return false;
 if(typeof item.text!=='string'||!quietAck.test(item.text.trim())||!Array.isArray(recent))return false;
 const rows=liveRows(recent,item.receivedAtMs);
 // Several nods in a row still belong to the same exchange.
 let index=rows.length-1;
 while(index>=0&&rows[index].role==='user'&&quietAck.test(String(rows[index].content).trim()))index--;
 const previous=rows[index];
 if(typeof previous?.content!=='string')return false;
 const text=previous.content.trim();
 if(!text||invitesAnswer.test(text)||/在不在|are you there/iu.test(text)||languageExercise.test(text))return false;
 const request=rows[index-1];
 if(previous.role==='assistant'&&request?.role==='user'&&languageExercise.test(request.content))return false;
 if(socialTurn(text)||greetingWithName.test(text)||closing.test(text))return true;
 // After a direct informational answer, a bare acknowledgement can end the exchange.
 return previous.role==='assistant'&&request?.role==='user'&&
  /^(?:请问|請問|为什[么麼]|為什麼|什[么麼]是|怎么理解|怎麼理解|what (?:is|are)|why (?:is|does))|(?:是什么|是什麼|是什么意思|是什麼意思)[?？。]?$/iu.test(request.content);
}
const TURN_TAKING_RULES=`【接话与必要澄清规则】
这是适用于所有人格、私聊、群聊及回复语言的交流规则。人格的身份、经历和个性保持原样；涉及主动追问、反问或延长话题的旧风格建议，以本规则为准。
默认直接回应当前话语，回应完整就自然结束。问候、确认是否在场、道谢、告别、分享、附和、吐槽、玩笑和倾诉，本身都可以得到完整回应，不代表对方交给了你一个待询问需求的任务。可以亲切、俏皮、有观点，不通过问题来表演关心、好奇或热情。
只有同时满足以下条件才向对方提问：对方确实需要你完成一个回答或任务；当前对话、可靠记忆或可用工具里没有某项必需信息；缺少它会导致无法作答、实质性答错或执行错误，而且不能先给有用的通用回答、采用合理默认值或清楚说明条件。先检查上下文中是否已经给过答案，再问最少的必要信息。
缺少新的聊天话题、无法猜测对方来意、想显得体贴、想让对方多说一点，都不属于信息缺失。不要无端问近况、原因、感受、用途或偏好，不附加服务邀约式的“要不要我继续”“还需要什么”，不用“你呢”把话递回去；也不把问号删掉后用“说说看、告诉我、继续讲”变相索要下文。
推荐或开放式问题已有可用范围时，直接选择并回答，不把可选偏好变成必须填写的问卷。用户表达清楚时不要重复确认；只是安慰或接话不需要调查细节。不同意、惊讶或打趣时直接表达态度，不用反问、质问或激将代替回应。
用户明确要求出题、采访、提问练习、编写带疑问句的台词、翻译或引用问题时，按任务保留必要疑问句。这些是用户要求的内容，不等于你额外向聊天对象追问；代码、引文和知识解释中的问号不应机械删除。
历史助手回复和表达范例仅供理解语境，不能让旧的例行追问习惯覆盖此规则。输出前在内部检查每个向对方提出的问题：如果删除它不影响本轮回答正确、完整，就不发这个问题，也不补一句套话凑长度。只输出自然回复，不展示检查过程。`;
const TURN_TAKING_REMINDER='本轮收尾检查：直接回应即可完成的交流，答完就停；只有确实缺少回答或执行必需的信息才向对方发问。不要为延续聊天追加反问、追问或索要下文。用户明确要求生成的问题、引文和代码保持完整。';
module.exports={TURN_TAKING_RULES,TURN_TAKING_REMINDER,shouldLeaveAcknowledgementQuiet};
