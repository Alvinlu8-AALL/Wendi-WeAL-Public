'use strict';
const {sanitizePunctuation}=require('./punctuation.cjs');
const {sentenceParts,byteChunks}=require('./sentence-parts.cjs');
function literaryReply(text){return /随笔|散文|作文|小说|故事|诗歌|文学|写作|\bessay\b|\bpoem\b|\bstory\b|\bprose\b/i.test(text);}
function replyLimit(text){
 return /解释|为什么|为啥|原理|推导|计算|解题|分析|比较|对比|区别|复习|计划|方案|步骤|教程|详细|复杂|证明|代码|编程|总结|随笔|散文|作文|小说|写作|\bessay\b|\bpoem\b|\bstory\b|how\b|why\b|explain\b|plan\b|motion\s*graph|error\s*propagation/i.test(text)?150:23;
}
function styleRules(limit){return `完整、通顺的句子和内容优先于字数。${limit===23?'本轮日常一次回复的全部内容总量参考23字，通常一个气泡、一两句说完。不是每条消息23字；不能把长回复拆成一串短消息来绕过总量要求。':'本轮是复杂回答，参考150字组织内容，但不是硬性上限，按实际任务需要完整回答。'}不为数字删谓语、写残句、拆断一句话或省略后文。自我介绍通常一句名字和招呼，不列爱好身世；普通闲聊不用文艺腔、不频繁比喻，不自恋、不以神明身份抬高自己，不强行追问。文学按用户题材、篇幅和结构展开，保留自然段，不受日常长度限制。过长仅按900字节传输预算沿完整句子或停顿拆条。整段不用省略号串句或截尾。正常说我和你，必要逗号照常，诶嘿偶尔合适才用，不增设其他固定口癖；普通句尾少装饰标点，疑问感叹可用？或！，也可单独发。公式、代码、文学保留必要结构，在生成预算内自然收尾。`; }

function compactReply(text,limit,options={}){
 const cleaned=sanitizePunctuation(text,options).trim();
 const raw=options.literary||options.preserveParagraphs?cleaned:cleaned.replace(/\s+/gu,' ');
 const plain=limit<=30?raw.replace(/[!！]{2,}/gu,'！').replace(/[?？]{2,}/gu,'？').replace(/[~～]+/gu,'').trim():raw;
 return options.literary?plain.trim():plain.replace(/[。，、；：,.;:~～…]+$/gu,'').trim();
}
function splitReply(text,limit,options={}){
 if(![23,30,150].includes(limit))throw new TypeError('invalid message limit');
 if(options.sentenceFirst&&limit===23&&!options.literary&&!/[？?]\s*(?:比如|例如|譬如|像是)/u.test(text))return byteChunks(text).map(p=>compactReply(p,limit,options)).filter(Boolean);
 if(options.sentenceFirst)return sentenceParts(text,limit,options,p=>compactReply(p,limit,options));
 const chars=Array.from(text),parts=[];let at=0;
 while(at<chars.length){
  let end=Math.min(chars.length,at+limit),softQuestion=false,softBreak=false;
  if(!options.technical&&(limit===30||chars.length<=60)){
   // Prefer a natural second thought even when both would fit in one bubble.
   let quotes=0;
   for(let i=at;i<end&&i<chars.length-6;i++){
    if(/[“‘《]/u.test(chars[i]))quotes++;
    else if(/[”’》]/u.test(chars[i])&&!(/[A-Za-z]/u.test(chars[i-1]||'')&&/[A-Za-z]/u.test(chars[i+1]||'')))quotes=Math.max(0,quotes-1);
    if(i<at+5||quotes!==0||!/[。！？!?]/u.test(chars[i]))continue;
    const tail=chars.slice(i+1).join('').trimStart();
    end=i+1;softBreak=true;softQuestion=/[？?]/u.test(chars[i])&&/^(?:比如|例如|譬如|像是)/u.test(tail);break;
   }
  }
  if(end<chars.length&&!softBreak){
   const start=at+Math.floor(limit*0.45);let sentence=-1,clause=-1,space=-1;
   for(let i=start;i<end;i++){if(/[。！？!?]/u.test(chars[i]))sentence=i+1;else if(/[；;，,]/u.test(chars[i]))clause=i+1;else if(/\s/u.test(chars[i]))space=i+1;}
   const boundary=sentence>at?sentence:clause>at?clause:space;
   if(boundary>at)end=boundary;
  }
  let piece=compactReply(chars.slice(at,end).join(''),limit,options);if(softQuestion)piece=piece.replace(/[？?]$/u,'');if(piece)parts.push(piece);at=end;
 }
 return parts;
}
module.exports={replyLimit,styleRules,compactReply,splitReply,literaryReply};
