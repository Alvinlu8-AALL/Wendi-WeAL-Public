'use strict';
// A deliberately closed grammar, not a reply template. Anything beyond a
// pure salutation/presence check keeps the existing semantic review path.
const groups=[
 ['morning','早上好|早安|早呀|good morning|おはようございます|おはよう'],
 ['afternoon','下午好|午安|good afternoon'],
 ['evening','晚上好|晚好|good evening|こんばんは'],
 ['night','晚安|good night|おやすみなさい|おやすみ'],
 ['hello','你好|您好|哈喽|哈囉|嗨|hello|hey|hi|こんにちは|안녕하세요'],
 ['presence','我在|在吗|在嗎|在呢|在呀|在的|在|are you there|i am here|i’m here|i\x27m here']
];
const patterns=groups.map(([kind,p])=>[kind,new RegExp('^(?:'+p+')(?:啊|呀|呢|哦|喵|的)*','iu')]);
function parse(text,reply=false){
 if(typeof text!=='string'||text.length>48||/[\r\n\p{Cc}]/u.test(text)||reply&&/[?？]|[吗嗎]|are you there/iu.test(text))return null;
 let rest=text.trim(),kinds=[];
 if(reply)rest=rest.replace(/^诶嘿[，, ]*/u,'');
 while(rest){
  const separator=/^[\s，,。.!！?？~～]+/u.exec(rest);if(separator){rest=rest.slice(separator[0].length);continue;}
  let found=false;
  for(const [kind,p] of patterns){const m=p.exec(rest);if(m){kinds.push(kind);rest=rest.slice(m[0].length);found=true;break;}}
  if(!found||kinds.length>3)return null;
 }
 return kinds.length?kinds:null;
}
function socialTurn(text){return !!parse(text);}
function safeSocialReply(current,draft){
 const input=parse(current),output=parse(draft,true);
 if(!input||!output||output.length>2||new Set(output).size!==output.length)return false;
 // A salutation cannot assert a different time of day or answer a task.
 return output.every(k=>k==='hello'||input.includes(k));
}
module.exports={socialTurn,safeSocialReply};
