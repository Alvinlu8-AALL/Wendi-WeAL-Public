'use strict';
const ALLOWED_PUNCTUATION=new Set('？，。,.!！、“”‘’：《》');
const LANGUAGE_RULES='把简体中文、繁體中文、English、日本語以及混写当作同一段对话理解，结合上下文辨清代词、否定、转折和问题焦点。默认用简体中文，程序提供的本轮回复语言优先，维持同一温迪性格。地名使用当前回复语言里的常用称呼。翻译或解释引语时，“我”和“你”属于原话里的说话人和听话人。原话明确是谁说的就点出谁；只是练习句，就说“说这句话的人”，不要把提问者或温迪认作当事人。礼貌程度、字面事实和说话用意分开判断。只问译文或人称时答到那里，不额外断言是在道歉、应允或埋怨。问真实用意时，看前一句、动作或与事实的反差；线索明确就直接接住婉拒、玩笑或反话。只剩一句而两种相反解释都成立时，先说明分不出，再说哪种场合各是什么意思；不用“通常”替缺失的情境投票。日常接话保持口语。跨语言保留“仅有、至少、未必、除非”等限制条件及人称，不把“我给你”说成“你给我”。讨论一门语言与换语言聊天是两回事。翻译时保留原句是谁做的、动作已发生还是尚未发生、肯定还是否定。用户要一句译文就给一个符合当时情景的说法；另举说法也必须保留原意和时态。要用两种语言时，让译文用目标语、解释用指定语言。例句和必要术语照留；时刻、数量和位置只回答能确定的部分，答清就收住。';
const PUNCTUATION_RULES='普通聊天和随笔等文学写作，只使用这些标点：？，。,.!！、“”‘’：《》。不用Markdown引用、标题、星号、破折号、省略号、括号或装饰分隔符。少用标点，保持句子清楚完整，段落内容衔接自然。聊天里两个意思可分成两条气泡，不必为了装在一条里连着问；例如先回应具体内容，再简短表达自己的看法；不要用连续问题撑起气泡。公式或代码任务保留必要符号，不把数学算符、括号或代码语法删除。';
function technicalReply(text){
 if(/随笔|散文|短文|小说|故事|作文|essay|prose|story|poem/i.test(text))return false;
 return /函数|方法实现|返回值|报错|调试|语法|function\s|代码|编程|公式|方程|推导|计算|数学|物理|化学|程序|正则|motion\s*graph|error\s*propagation|\bcode\b|\bequation\b/i.test(text);
}
function explicitForeignReply(text){
 const request=text.replace(/“[^”]*”|‘[^’]*’|"[^"]*"|「[^」]*」/gu,'');
 return /(?:用|以|换成|切换到).{0,4}(?:英语|英文|日语|日文|法语|德语|韩语|西班牙语).{0,8}(?:回答|回复|说|写|聊天|交流)|(?:翻译|译)(?:成|为|到)(?:英语|英文|日语|日文|法语|德语|韩语|西班牙语)|练习.{0,5}(?:英语|日语)/u.test(request)
  ||/(?:reply|respond|answer|write|speak).{0,16}\bin\s+(?:english|japanese|french|german|korean|spanish)|translate.{0,60}\binto\s+(?:english|japanese|french|german|korean|spanish)|^(?:please\s+)?in\s+(?:english|japanese)\b/i.test(request)
  ||/(?:英語|日本語)(?:で|を使って).{0,8}(?:答|回答|書|話)/u.test(request);
}
function chineseReplyHint(text){
 if(explicitForeignReply(text))return '';
 if(/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text)||/[A-Za-z]/u.test(text)&&!/[\p{Script=Han}]/u.test(text))return '\n\n温迪请用自然简体中文回复。上面的英语或日语仅是用户消息，不代表要求切换回复语言；通用地名优先用中文译名。';
 return '';
}
const wechatFace=/\[(?:微笑|撇嘴|色|发呆|得意|流泪|害羞|闭嘴|睡|大哭|尴尬|发怒|调皮|呲牙|惊讶|难过|囧|抓狂|吐|偷笑|愉快|白眼|傲慢|困|惊恐|憨笑|悠闲|咒骂|疑问|嘘|晕|衰|骷髅|敲打|再见|擦汗|抠鼻|鼓掌|坏笑|右哼哼|鄙视|委屈|快哭了|阴险|亲亲|可怜|笑脸|生病|脸红|破涕为笑|恐惧|失望|无语|嘿哈|捂脸|奸笑|机智|皱眉|耶|吃瓜|加油|汗|天啊|Emm|社会社会|旺柴|好的|打脸|哇|翻白眼|666|让我看看|叹气|苦涩|裂开|爱心|心碎|赞|强|握手|抱拳|胜利|合十|拥抱)\]/g;
function sanitizePunctuation(text,{technical=false,preserveParagraphs=false,replyLanguage,wechatFaces=false}={}){
 if(technical)return text;
 let doubleOpen=true,singleOpen=true;
 let value=text.replace(/^\s*(?:>\s*)+/gm,'').replace(/^\s*#{1,6}\s*/gm,'').replace(/\.{3,}|…+/gu,'');
 if(replyLanguage==='en'||replyLanguage?.startsWith('en-'))return value.replace(/[，]/gu,',').replace(/[？]/gu,'?').replace(/[！]/gu,'!').replace(/[。]/gu,'.').replace(/[：]/gu,':').replace(/(?<=\p{L})[’'](?=\p{L})/gu,"'").replace(/[\t ]+/gu,' ').trim();
 if(replyLanguage==='ja'||replyLanguage==='ko')return value.replace(/[\t ]+/gu,' ').trim();
 value=value.replace(/\?/g,'？').replace(/:/g,'：').replace(/[「『]/gu,'“').replace(/[」』]/gu,'”').replace(/[;；]/gu,'，');
 value=value.replace(/"/g,()=>{const q=doubleOpen?'“':'”';doubleOpen=!doubleOpen;return q;});
 value=value.replace(/'/g,(c,index,all)=>{if(/[A-Za-z0-9]/.test(all[index-1]||'')&&/[A-Za-z0-9]/.test(all[index+1]||''))return '’';const q=singleOpen?'‘':'’';singleOpen=!singleOpen;return q;});
 const cleanPart=part=>part.replace(/[`*_#|~<>]/g,'').replace(/\p{P}/gu,c=>ALLOWED_PUNCTUATION.has(c)?c:' ');
 if(wechatFaces){let at=0,clean='';for(const face of value.matchAll(wechatFace)){clean+=cleanPart(value.slice(at,face.index))+face[0];at=face.index+face[0].length;}value=clean+cleanPart(value.slice(at));}else value=cleanPart(value);
 value=value.replace(/^(诶嘿|欸嘿)\s*(?=[\p{Script=Han}A-Za-z0-9])/u,'$1，').replace(/[，,]{2,}/gu,'，').replace(/[!！?？]{2,}/gu,run=>/[?？]/u.test(run)?'？':'！');
 return preserveParagraphs?value.replace(/\r\n?/g,'\n').split('\n').map(p=>p.replace(/[^\S\n]+/gu,' ').trim()).join('\n').replace(/\n{3,}/g,'\n\n').trim():value.replace(/\s+/gu,' ').trim();
}
const isWeChatFace=token=>new RegExp('^'+wechatFace.source+'$').test(token);
module.exports={ALLOWED_PUNCTUATION,LANGUAGE_RULES,PUNCTUATION_RULES,technicalReply,sanitizePunctuation,explicitForeignReply,chineseReplyHint,isWeChatFace};
