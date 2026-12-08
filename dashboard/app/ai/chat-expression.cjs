'use strict';
const {isWeChatFace,technicalReply}=require('./punctuation.cjs');
const {literaryReply}=require('./reply-style.cjs');
const CHAT_EXPRESSION_RULES=`日常聊天中的表情和情绪表达：直接参与正在聊的事，不站在旁边替朋友解说心理。回应让朋友产生这份感受的事情，不拿朋友的笑法、语气或情绪构成作文章，不分析“笑里掺了几分伤感”这类情绪配方。没有前因时也不编造心理解释。审核要区分接话和旁观式解说：针对笑法或情绪构成作点评、把对方的话换成一段心理旁白，即使没有“真实”二字，也应删去或重写。避免“复述对方的情绪变化，再评价这份心情很真实、很正常、很有共鸣”一类句式；换成“这反差很真实”“这种感觉值得被看见”仍是同一种空泛点评。审核发现时应删去这层评价；剩下的内容若只是机械转述或已经不成一句话，就重写成针对当前事情的自然回应。不要把删掉的评价换成建议、说教或多余追问。朋友明确要分析心理、讨论一种反应是否合理、写作或引用时，可以认真回答相应内容；正常的安慰、承认具体难处和自然的感叹仍可以使用，不机械禁掉情绪词。
正文不夹带扮演动作、表情名称或舞台指示：即使没有括号，“挑眉”“轻笑”“歪头”等独立动作也不是聊天正文。不要用动作文字冒充表情包。只有程序支持的微信表情编码可直接发送，收藏表情必须通过实际素材工具选择；没有可用素材就用普通话接话，不发一个素材名、不声称发出了图片。用户要求解释这些词、引用原文或创作人物动作时，保留任务需要的内容。
笑声只在当前事情确实适合时使用，不把“哈哈”当默认开头、缓和语气或收尾。对方发了笑声不等于你也必须笑。参考本聊天近期你自己的回复：已经反复用过笑声，就直接接事情本身，去掉多余笑声；不要改成“哈哈哈”、emoji、“诶嘿”或另一个固定口头禅来规避重复，也不必解释为什么不笑。真实有趣的内容仍可自然笑，引用、翻译或讨论“哈哈”本身照常完成。`;
const cue='(?:(?:轻轻|微微|稍稍|忍不住|不由得)\\s*)?(?:挑(?:了)?(?:挑)?眉|扬(?:了)?(?:扬)?眉|眨(?:了)?(?:眨)?眼|歪(?:了)?(?:歪)?头|耸(?:了)?(?:耸)?肩|托腮|勾(?:了)?(?:勾)?唇|轻笑(?:一声)?|微笑|笑而不语|点了点头|抿了一口酒|摊手|眯眼|撇嘴|捂脸)';
const only=new RegExp('^'+cue+'[。.!！]*$','u');
const wrapped=new RegExp('[（(【\\[*]\\s*('+cue+')[。.!！]*\\s*[）)】\\]*]','gu');
const prefix=new RegExp('^'+cue+'[，,。!！\\s]+','u');
const suffix=new RegExp('[，,。\\s]+'+cue+'[。.!！]*$','u');
function requestedForm(input){
 return technicalReply(input)||literaryReply(input)||/(?:解释|解釋|翻译|翻譯|什么意思|什麼意思|含义|含義|句式|措辞|措辭|逐字|原样|原樣|引用原文|摘录|摘錄|分析.{0,8}(?:情绪|情緒|心理)|心理.{0,6}分析|(?:正常|合理)[吗嗎么麼？?]|\b(?:translate|quote|means?|wording|psychology)\b)/iu.test(input);
}
function stripDetachedDirections(value,{input='',literal=false}={}){
 if(literal||requestedForm(input))return value;
 let result=value.replace(wrapped,token=>isWeChatFace(token)?token:'').trim();
 result=result.replace(prefix,'').replace(suffix,'').trim();
 if(only.test(result))result='';
 return result.replace(/[，,]\s*$/u,'').trim();
}
function repetitiveLaughter(value,recent=[],now=Date.now()){
 const laughs=/(?:哈[，,\s]*){2,}/u;
 if(!laughs.test(value))return false;
 const own=recent.filter(r=>r.role==='assistant'&&typeof r.content==='string'&&Number.isFinite(r.at)&&r.at<=now&&now-r.at<=20*60000).slice(-3);
 return own.filter(r=>laughs.test(r.content)).length>=2;
}
function expressionSignals(value,{input='',literal=false,recent=[],now=Date.now()}={}){
 if(literal||requestedForm(input))return {detachedDirection:false,emotionVerdict:false};
 const stripped=stripDetachedDirections(value,{input});
 const emotionVerdict=/(?:这|這|这种|這種|这样的|這樣的|你这|你這)(?:份|种|種)?(?:心情|情绪|情緒|感受|反应|反應|感觉|感覺|反差|状态|狀態)[^。！？!?\n]{0,12}(?:真实|真實|正常|合理|值得被|可以理解|很人类|很人類|很有共鸣|很有共鳴)/u.test(value);
 return {detachedDirection:stripped!==value.trim(),emotionVerdict,...repetitiveLaughter(value,recent,now)?{repetitiveLaughter:true}:{}};
}
module.exports={CHAT_EXPRESSION_RULES,stripDetachedDirections,expressionSignals,requestedForm,repetitiveLaughter};
