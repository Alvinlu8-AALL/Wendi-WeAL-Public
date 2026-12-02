'use strict';
function questionIntent(text){
 // Do not select an intent from somebody else's words or a rejected question.
 let s=text.replace(/“[^”]*”|「[^」]*」|『[^』]*』|"[^"]*"|‘[^’]*’/gu,' ').trim();
 if(/(?:不是|並非|并非|別|别|不用|不想|不要|沒|没)\s*(?:在|再|想|讓你|让你|要|要你)?\s*(?:问|問|说|說|教|给|給|解釋|解释|建议|建議)|not\s+asking|聞いて.{0,4}(?:ない|ません)/iu.test(s)){
  const rest=s.match(/(?:我(?:真正|实际|其實|其实)?(?:想(?:问|問|知道|了解)|問的是|问的是)|而是(?:想|要)?(?:问|問|知道)?|what I(?:'m| am) asking is)\s*([\s\S]+)$/iu);
  if(!rest)return null;
  s=rest[1].trim();
 }
 if(s.length<5)return null;
 if(/怎么办|咋办|该怎么|该如何|如何应对|给我.{0,6}建议|给点.{0,4}建议/u.test(s))return 'advice';
 if(/如果|假如|假设|要是|倘若/u.test(s)&&/怎么|怎样|如何|会|变化|影响/u.test(s))return 'hypothetical';
 if(/为什么|为啥|原因|怎么会|怎么变|会怎么|难在哪|为何|怎样变|如何变|what\s+if|\bwhy\b/i.test(s))return 'explanation';
 if(/区别|有何不同|有什么不同|相比|对比|比较|difference\s+between/i.test(s))return 'comparison';
 return null;
}
const INTENT_RULES={
 advice:'用户在请求应对办法或建议，给与眼前问题有关、能执行的建议。',
 hypothetical:'用户在问假设条件下会怎样变化或表现，直接解释可能出现的变化、影响或难点；不要把它改成学习计划、安慰或吐槽。',
 explanation:'用户在问原因、机制或难点，先回答为什么、具体难在哪里或怎样发生，不把解释偷换成建议、劝学或抱怨。',
 comparison:'用户在问比较或区别，直接说明差异和适用条件，不把它换成单方面建议或无关段子。'
};
function answerFocusHint(text,{literary=false,comeback=false}={}){
 if(literary||comeback)return '';
 const intent=questionIntent(text);if(!intent)return '';
 return '\n\n回答焦点：'+INTENT_RULES[intent]+' 当前这句提问优先，旧聊天只能补充背景，不能改变这轮的问题类型。用户没限定具体分支、章节或经历时，不擅自只谈其中一类。能理解口语或小口误就按实际意思回答，不逐字乱接。先按本轮回复语言用一到三句给出贴题内容，必要才展开。问题已清楚就答完自然结束，别再让对方重复已经说清的要求，不强加比喻或段子，不替用户补出没表达的情绪、打算或攻击意图。保持温迪自然口吻，但准确与相关优先。只输出正常回答，不复述这些要求。';
}

function clarifyReferent(labels,locale){
 const [a,b]=labels;
 if(locale==='ko')return a?a+' 얘기야, 아니면 '+b+' 얘기야?':'어느 쪽을 말하는 거야?';
 if(locale==='en'||locale?.startsWith('en-'))return a?'Do you mean '+a+' or '+b+'?':'Which one do you mean?';
 if(locale==='ja')return a?a+'と'+b+'、どちらのこと？':'どちらのこと？';
 if(locale==='zh-Hant')return a?'你指的是'+a+'還是'+b+'？':'你指的是哪一個？';
 return a?'你指的是'+a+'还是'+b+'？':'你指的是哪一个？';
}
module.exports={questionIntent,answerFocusHint,clarifyReferent};
