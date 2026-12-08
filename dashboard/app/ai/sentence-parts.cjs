'use strict';
const WIRE_BYTES=900;
function sentences(text){
 const units=[];let start=0,depth=0;const chars=Array.from(text);
 for(let i=0;i<chars.length;i++){
  if(/[“‘《]/u.test(chars[i]))depth++;
  else if(/[”’》]/u.test(chars[i])&&!(/[A-Za-z]/u.test(chars[i-1]||'')&&/[A-Za-z]/u.test(chars[i+1]||'')))depth=Math.max(0,depth-1);
  const period=chars[i]==='.'&&(!chars[i+1]||/\s/u.test(chars[i+1]))&&!/\b(?:e\.g|i\.e|mr|mrs|dr|prof|vs|etc|fig|no)\.$/iu.test(chars.slice(start,i+1).join(''));
  if(depth===0&&(/[。！？!?]/u.test(chars[i])||period)){units.push(chars.slice(start,i+1).join(''));start=i+1;}
 }
 if(start<chars.length)units.push(chars.slice(start).join(''));
 return units.filter(x=>x.trim());
}
function byteChunks(text){
 if(Buffer.byteLength(text)<=WIRE_BYTES)return [text];
 const chars=Array.from(text),parts=[];let at=0;
 const ends=[];let count=0;for(const sentence of sentences(text)){count+=Array.from(sentence).length;ends.push(count);}
 while(at<chars.length){
  let end=at,bytes=0;
  while(end<chars.length&&bytes+Buffer.byteLength(chars[end])<=WIRE_BYTES){bytes+=Buffer.byteLength(chars[end]);end++;}
  if(end<chars.length){
   const complete=ends.filter(pos=>pos>at&&pos<=end).at(-1);
   if(complete)end=complete;
   else{let clause=-1;for(let i=at+Math.floor((end-at)*0.5);i<end;i++)if(/[，,；;：:\s]/u.test(chars[i]))clause=i+1;if(clause>at)end=clause;}
  }
  parts.push(chars.slice(at,end).join(''));at=end;
 }
 return parts;
}
function sentenceParts(text,target,{literary=false,paragraphFirst=false}={},format=x=>x){
 let units;
 if(literary){
  units=text.split(/\n\s*\n/u).flatMap((paragraph,index)=>{
   const prefix=index?'\n\n':'';
   return Buffer.byteLength(paragraph)<=WIRE_BYTES?[prefix+paragraph]:sentences(paragraph).map((s,i)=>(i===0?prefix:'')+s);
  });
 }else if(paragraphFirst){
  const paragraphs=text.split(/\n\s*\n/u).filter(p=>p.trim());
  units=paragraphs.length===1?sentences(paragraphs[0]):paragraphs.flatMap((p,index)=>{
   const pieces=Buffer.byteLength(p)<=WIRE_BYTES?[p]:sentences(p);
   return pieces.map((s,i)=>(index&&i===0?'\n\n':'')+s);
  });
 }
 else units=sentences(text);
 units=units.flatMap(byteChunks);
 // Prefer two balanced, complete thoughts when both fit the native wire limit.
 // A reference length never justifies cutting a sentence into fixed characters.
 if(!literary&&units.length>1&&(Array.from(text).length>target||paragraphFirst)&&!/[？?]\s*(?:比如|例如|譬如|像是)/u.test(text)){
  let best=null;
  for(let i=1;i<units.length;i++){
   const left=units.slice(0,i).join(''),right=units.slice(i).join('');
   if(Buffer.byteLength(left)>WIRE_BYTES||Buffer.byteLength(right)>WIRE_BYTES)continue;
   const score=Math.abs(Array.from(left).length-Array.from(right).length);
   if(!best||score<best.score)best={score,left,right};
  }
  if(best)return [format(best.left.trim()),format(best.right.trim())].filter(Boolean);
 }
 const result=[];let current='';
 const flush=()=>{if(current.trim())result.push(...byteChunks(format(current.trim())));current='';};
 for(let i=0;i<units.length;i++){
  let unit=units[i];
  const examples=/^(?:比如|例如|譬如|像是)/u.test((units[i+1]||'').trimStart());
  const separateQuestion=!literary&&/[？?]$/u.test(unit)&&examples;
  if(separateQuestion)unit=unit.replace(/[？?]$/u,'');
  const candidate=current+unit;
  if(current&&(Buffer.byteLength(candidate)>WIRE_BYTES||!literary&&Array.from(candidate).length>target))flush();
  current+=unit;
  if(separateQuestion)flush();
 }
 flush();return result.filter(x=>x.trim());
}
// Keep typeset formulas together, including newlines inside display math.
const typesetMath=/^[ \t]*\x60{3}(?:math|latex|tex)[ \t]*\r?\n[\s\S]*?^[ \t]*\x60{3}[ \t]*(?=\r?$)|\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]|\\\([\s\S]+?\\\)|\$[^\s$](?:[^$\n]*?[^\s$])?\$|\\begin\{(?:align\*?|equation\*?|gather\*?)\}[\s\S]+?\\end\{(?:align\*?|equation\*?|gather\*?)\}/gmu;
const typesetPattern=new RegExp(typesetMath.source,'mu');
const factorial=/(?<![\p{Script=Latin}\d])(?:\d+|[nkmx])!(?![!a-z])/iu;
function hasFormula(text){
 const plain=text.replace(/https?:\/\/\S+|\b\d{4}[-/]\d{1,2}[-/]\d{1,2}\b|\b\d{1,2}[-/]\d{1,2}[-/]\d{2,4}\b/giu,' ')
  .replace(/\b\d+(?:\.\d+)?\s*[-–]\s*\d+(?:\.\d+)?(?=\s*(?:个?工作日|個?工作日|天|小时|小時|分钟|分鐘|周|週|个月|個月|岁|歲|人|元|days?\b|weeks?\b|hours?\b|minutes?\b|years?\b))/giu,' ')
  .replace(/(?:(?:比分|比數|比数)(?:是|为|為)?|战胜|戰勝|战平|戰平|score(?:d)?(?:\s+(?:was|is|of))?)\s*[:：]?\s*\d+\s*[-–]\s*\d+/giu,' ')
  .replace(/(?:套餐|选项|選項|方案)\s*A\s*\/\s*B|\bA\s*\/\s*B\s*(?:测试|測試|选项|選項|tests?\b|testing\b)/gu,' ');
 const comparison=/(?:[\p{Script=Greek}\da-z)\]²³₀-₉])\s*(?:[<>＝=]|<=|>=)\s*[−+\-({\\\da-z\p{Script=Greek}]/iu;
 const greekArithmetic=/\p{Script=Greek}\s*[+*/^−-]\s*[\p{Script=Greek}a-z\d(]/iu;
 if(comparison.test(plain)||greekArithmetic.test(plain)||factorial.test(plain))return true;
 return /[≠≤≥±×÷√∑∫≈∞]|(?:[a-z\d)\]²³₀-₉]|[\p{Script=Han}]\s*)\s*[=＝]\s*(?:[−+\-({\\a-z\d]|[\p{Script=Han}]+[*/×÷])|\\(?:frac|sqrt|sum|int|lim|times|cdot|leq|geq)\b|[a-z\d)][²³⁰¹⁴-⁹₀-₉]|(?:^|[^\p{Script=Latin}\p{N}])(?:[a-z]|sin|cos|tan|log|ln)\s*\(\s*[−-]?[a-z\d]+(?:[+\-*/]\d+)?\s*\)|(?:\b\d+(?:\.\d+)?|\b[a-z]\b|[)])\s*(?:[+*^−]|[-/](?=\s*[a-z\d(]))\s*[(a-z\d]/iu.test(plain)||typesetPattern.test(plain);
}
// A complete fenced block or recognizable source can carry its own layout on follow-ups.
function isCodeReply(text){
 const block=/^[ \t]*\x60{3}([^\x60\r\n]*)\r?\n([\s\S]*?)^[ \t]*\x60{3}[ \t]*\r?$/gmu;
 const sourceLine=/^[ \t]*(?:def\s+\w+\s*\(|class\s+\w+\s*[:({]|(?:async\s+)?function\s+\w+\s*\(|(?:const|let|var)\s+\w+\s*=|#include\s*[<"]|(?:async\s+def)\s+\w+\s*\()/mu;
 for(const [,info,body] of text.matchAll(block)){
  if(/^(?:math|latex|tex)$/iu.test(info.trim()))continue;
  if(info.trim()||sourceLine.test(body)||!hasFormula(body))return true;
 }
 return sourceLine.test(text);
}
// Preserve indentation, blank lines and syntax. Split an individual line only at the wire limit.
function codeParts(text){
 const parts=[];let current='';
 for(const line of text.match(/[^\n]*\n|[^\n]+$/gu)||[]){
  if(current&&Buffer.byteLength(current+line)>WIRE_BYTES){parts.push(current);current='';}
  const pieces=byteChunks(line);
  parts.push(...pieces.slice(0,-1));current+=pieces.at(-1);
 }
 if(current)parts.push(current);return parts;
}
function formulaWireParts(text){
 if(Buffer.byteLength(text)<=WIRE_BYTES)return [text];
 const chunks=[];let pos=0,current='';
 function append(segment){
  for(const part of byteChunks(segment)){
   if(current&&Buffer.byteLength(current+part)>WIRE_BYTES){chunks.push(current);current='';}
   current+=part;
  }
 }
 for(const match of text.matchAll(typesetMath)){
  append(text.slice(pos,match.index));append(match[0]);pos=match.index+match[0].length;
 }
 append(text.slice(pos));if(current)chunks.push(current);return chunks;
}
function formulaParts(text){
 const target=150;
 if(Array.from(text).length<=target&&Buffer.byteLength(text)<=WIRE_BYTES)return [text];
 const protectedSpans=[];const prefix='\uE000'.repeat((text.match(/\uE000+/gu)||[]).reduce((n,s)=>Math.max(n,s.length),0)+1);
 const token=span=>{protectedSpans.push(span);return prefix+protectedSpans.length+'\uE001';};
 const masked=text.replace(typesetMath,token).replace(new RegExp(factorial.source,'giu'),token);
 const pattern=new RegExp(prefix+'(\\d+)\\uE001','gu');
 const result=[];let current='';
 function flush(){if(current.trim())result.push(...formulaWireParts(current.trim()));current='';}
 const lines=masked.split('\n');
 for(const [index,line] of lines.entries()){
  if(index)current+='\n';
  for(const unit of sentences(line)){
   const original=unit.replace(pattern,(_,n)=>protectedSpans[Number(n)-1]);
   if(current.trim()&&Array.from(current+original).length>target)flush();
   current+=original;
  }
 }
 flush();return result;
}
module.exports={WIRE_BYTES,sentences,byteChunks,sentenceParts,hasFormula,formulaParts,isCodeReply,codeParts};
