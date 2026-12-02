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
module.exports={WIRE_BYTES,sentences,byteChunks,sentenceParts};
