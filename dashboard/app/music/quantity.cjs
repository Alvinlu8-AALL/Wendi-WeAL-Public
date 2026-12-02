'use strict';
// Quantity is a delivery constraint, independent of catalog-search intent.
function explicitCount(text){
 const input=String(text||'').normalize('NFKC').replace(/《[^》]*》|“[^”]*”|「[^」]*」/gu,' ');
 const nums={一:1,二:2,两:2,兩:2,三:3,one:1,two:2,three:3,a:1,single:1,한:1,두:2,세:3};
 const pattern=/(\d+|一|二|两|兩|三)\s*(?:首|曲)|\b(one|two|three|a|single|\d+)\s+(?:songs?|tracks?|pieces?)\b|(한|두|세)\s*곡/giu;
 let result=null;for(const match of input.matchAll(pattern)){
  const before=input.slice(0,match.index).split(/[，,。!！?？;；\n]/u).at(-1);
  // A count mentioned as a rejected option or a previous delivery is not a
  // new delivery constraint. Resolve clauses before taking the latest count.
  if(/(?:不要|别|別|不是|not|don't|do not)(?:\s|再|又|给我|給我|发|發|推荐|推薦|来|來|给|給|send|recommend|give|me|again)*$/iu.test(before))continue;
  const past=[...before.matchAll(/上次|之前|以前|昨天|昨日|曾经|曾經|刚才|剛才|last\s+time|previously|yesterday/giu)].at(-1)?.index??-1;
  const present=[...before.matchAll(/这次|這次|现在|現在|今天|今日|只要|改成|换成|換成|this\s+time|now|instead|today/giu)].at(-1)?.index??-1;
  if(past>=0&&past>present)continue;
  const raw=(match[1]||match[2]||match[3]).toLowerCase(),n=nums[raw]||Number(raw);if(n>0)result=n;
 }if(result===null&&/(?:推荐|推薦|来|來|推|选|選|挑)(?:给我|給我|一下)?一个|(?:推荐|推薦|来|來|推|选|選|挑)(?:给我|給我|一下)?一個/u.test(input))result=1;return result;
}
function outputCount(text,plan={},fallback=3){
 const direct=explicitCount(text);
 const supported=Number.isInteger(plan.count)&&plan.count>0&&plan.count<=3&&typeof plan.countQuote==='string'&&plan.countQuote.trim()&&String(text).includes(plan.countQuote)?plan.count:null;
 return Math.min(3,Math.max(1,direct??supported??fallback));
}
module.exports={explicitCount,outputCount};
