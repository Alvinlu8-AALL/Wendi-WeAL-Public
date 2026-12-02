'use strict';
const {safeUrl}=require('./current-web.cjs');
const RULES='分享查到的资料时仍然是在和朋友聊天。先直接回应问题，再根据话题、情绪和当前语言自然引出链接，像顺手把相关网页发给对方。不要播报来源清单、长网页标题、查询时间或“日期未注明”，也不要每次复读同一句引导语。轻松话题可以分享兴趣，灾害、伤亡或严肃困难要克制，不能机械地说有趣。事实准确性和必要的事件时间照常保留；用户明确要出处细节时才说明相关标题或日期。不宣称亲历，不把摘要说成通读了原文。普通问题通常分享最相关的一条，有多个独立依据或用户要求比较时才选择更多。仅选本轮来源编号，网址由程序填入，禁止自己拼链接或引用编号。';
function catalog(rows){
 const out=[];for(const s of Array.isArray(rows)?rows:[]){const url=safeUrl(s?.url);if(!url||out.some(r=>r.url===url))continue;out.push({id:'s'+(out.length+1),title:typeof s.title==='string'?s.title.slice(0,100):'',url});if(out.length===3)break;}return out;
}
function definition(rows){return {type:'function',function:{name:'reply_with_sources',description:'生成温迪这次的自然回复，并顺势分享本轮真实来源。这是回复内容的组织，不执行发送。',parameters:{type:'object',additionalProperties:false,properties:{reply:{type:'string',description:'完整回答正文，保留人设和当前语言，不含网址、来源清单或下面的引导语'},linkIntro:{type:'string',maxLength:100,description:'按本轮话题和情绪自然引出链接的一句短话。不是固定口头禅；严肃话题不用轻佻语气'},sourceIds:{type:'array',minItems:1,maxItems:3,items:{type:'string',enum:rows.map(s=>s.id)},description:'通常选最相关的一个；比较或多个独立依据才选更多'}},required:['reply','linkIntro','sourceIds']}}};}
function parse(call,rows){
 if(call?.type!=='function'||call.function?.name!=='reply_with_sources'||typeof call.function.arguments!=='string'||call.function.arguments.length>20000)throw Error('invalid_source_reply');
 let a;try{a=JSON.parse(call.function.arguments);}catch{throw Error('invalid_source_reply');}
 if(!a||Array.isArray(a)||Object.keys(a).some(k=>!['reply','linkIntro','sourceIds'].includes(k))||typeof a.reply!=='string'||!a.reply.trim()||a.reply.length>16000||typeof a.linkIntro!=='string'||!a.linkIntro.trim()||a.linkIntro.length>100||!Array.isArray(a.sourceIds)||!a.sourceIds.length||a.sourceIds.length>3||a.sourceIds.some(id=>!rows.some(s=>s.id===id))||/https?:\/\/|www\.|\[s\d+\]/iu.test(a.reply+' '+a.linkIntro))throw Error('invalid_source_reply');
 const urls=[...new Set(a.sourceIds)].map(id=>rows.find(s=>s.id===id).url);
 return {text:a.reply.trim(),sourceSharing:{intro:a.linkIntro.trim(),urls}};
}
module.exports={RULES,catalog,definition,parse};
