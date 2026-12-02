'use strict';
const {isOverrideRequest}=require('../ai/instruction-guard.cjs');
// Metadata only. The model cannot read files, create assets, or choose a recipient.
const {sendableKind}=require('./media-library.cjs');
function requestPictureChoices(item,rows,allowGif=false){
 if(!item||item.mediaType||item.pendingDocument||item.documentPurposeCandidate||typeof item.text!=='string'||!item.text.trim()||item.text.length>2000||isOverrideRequest(item.text))return [];
 const requestedNumbers=new Set(Array.from(item.text.matchAll(/收藏(?:栏目|欄目)\s*([1-9]\d*)/gu),m=>'收藏栏目'+m[1]));
 const ranked=requestedNumbers.size?[...rows.filter(r=>requestedNumbers.has(r.label)),...rows.filter(r=>!requestedNumbers.has(r.label))]:rows;
 return ranked.filter(p=>p.enabled&&sendableKind(p.kind,allowGif)&&(!/动图|动画表情|\bgif\b/iu.test(item.text)||p.kind==='gif')).slice(0,100).map(({id,label,tags,kind})=>({id,label,tags:kind==='gif'?('动画表情 '+tags).slice(0,120):tags}));
}
module.exports={requestPictureChoices};
