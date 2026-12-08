'use strict';
const {sentences,byteChunks}=require('./sentence-parts.cjs');
function advisory(input,reply,studyProse=false){
 return /建议|推荐|怎么办|怎么做|如何做|该怎么|该如何|计划|方案|步骤|教程|攻略|应对|改进方法|代码|编程|程序|脚本|正则|命令行|给我.{0,8}意见|\b(?:advice|recommend|plan|tutorial)\b/iu.test(input)
  ||(!studyProse&&/复习|推导|公式|计算|方程/u.test(input))
  ||/建议你|建议先|不妨|最好先|你可以(?:先|试试|尝试|考虑)|第一步|第二步|首先.{0,100}(?:其次|然后)/u.test(reply)
  ||/```|^\s*(?:[-*]\s|\d+[.)、]\s)/mu.test(reply);
}
function clauses(sentence,literary){
 if(literary||Array.from(sentence).length<=28)return [sentence];
 const chars=Array.from(sentence),parts=[];let start=0,depth=0;
 for(let i=0;i<chars.length;i++){
  if(/[“‘《（(\[]/u.test(chars[i]))depth++;
  else if(/[”’》）)\]]/u.test(chars[i]))depth=Math.max(0,depth-1);
  if(depth===0&&/[，,]/u.test(chars[i])&&i-start>=8&&chars.length-i-1>=8){
   // Numeric separators and punctuation inside URLs must stay intact.
   const prefix=chars.slice(start,i+1).join('');
   if(/\d/u.test(chars[i-1]||'')&&/\d/u.test(chars[i+1]||'')||/https?:\/\/\S*$/iu.test(prefix))continue;
   parts.push(prefix);start=i+1;
  }
 }
 if(start<chars.length)parts.push(chars.slice(start).join(''));return parts;
}
function smallBubbles(text,{input='',literary=false,studyProse=false,format=s=>s.trim()}={}){
 if(advisory(input,text,studyProse))return null;
 // Keep source links intact; existing transport splitting remains the fallback.
 if(/https?:\/\//iu.test(text))return null;
 return text.split(/\n+/u).filter(s=>s.trim()).flatMap(sentences).flatMap(s=>clauses(s,literary)).flatMap(byteChunks).map(format).filter(s=>s.trim());
}
module.exports={smallBubbles,advisory};
