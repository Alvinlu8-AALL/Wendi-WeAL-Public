'use strict';
const {sendableKind}=require('./media-library.cjs');
const simplified={'發':'发','個':'个','溫':'温','頭':'头','圖':'图','張':'张','給':'给','請':'请','幫':'帮','傳':'传','貼':'贴','來':'来','嗎':'吗','這':'这','裡':'里','貓':'猫'};
const normalize=v=>v.normalize('NFKC').replace(/[發個溫頭圖張給請幫傳貼來嗎這裡貓]/gu,c=>simplified[c]);
function pictureQuery(text,name){if(/动图|动画表情|gif/iu.test(text))return text.trim();let q=text.trim().replace(/(?:的)?(?:图片|照片|图)$/u,'').trim();if(/^(?:你|你的|自己|自己的|温蒂|温迪)(?:(?:的)?头像)?$/u.test(q))q=name+'头像';return q;}
function pictureRequest(text,name='温迪'){
 if(typeof text!=='string')return null;
 let input=normalize(text).trim();if(input.startsWith('@'+name))input=input.slice(name.length+1).trim();else if(input.startsWith(name))input=input.slice(name.length).replace(/^[\s,，:：]+/,'');
 if(/[\r\n]/.test(input))return null;
 const m=input.match(/^(?:发图|给我发(?:一)?张图|发(?:一)?张图片|发(?:一)?张图)(?:[ \t]*[:,，：][ \t]*|[ \t]+)([^\r\n]{1,80})$/u);
 if(m)return pictureQuery(m[1],name)||null;
 // Whole-message imperatives only. Never execute a command quoted in ordinary prose.
 const natural=input.match(/^(?:(?:请|麻烦你?|可以|能不能|你能|你|帮我|给我)[ \t]*){0,3}(?:发|传|贴)(?:给我)?(一?[张个幅]|一下)?[ \t]*(.{1,80}?)(?:[ \t]*(?:给我)?(?:吧|呀|呗|好吗|可以吗|行吗|吗))?[。.!！?？]*$/u);
 if(!natural||/^(?:过|了|得|现|生)/u.test(natural[2])||(!/[张幅]/u.test(natural[1]||'')&&!/(?:图|图片|照片|头像|表情包?|gif)$/iu.test(natural[2])))return null;
 return pictureQuery(natural[2],name)||null;
}
function choosePicture(rows,query,allowGif=false){
 if(typeof query!=='string'||!query||query.length>80)return null;
 const q=normalize(query).toLowerCase(),animated=/动图|动画表情|gif/iu.test(q);
 const choices=rows.filter(r=>r.enabled&&sendableKind(r.kind,allowGif)&&(!animated||r.kind==='gif'));
 const term=q.replace(/(?:的)?(?:动画表情包?|动画表情|动图|gif|表情包)$/iu,'').trim();
 return choices.find(r=>normalize(r.label).toLowerCase()===q)||choices.find(r=>normalize(r.tags).toLowerCase().split(/[\s,，、;；]+/u).includes(q))||(term&&choices.find(r=>normalize(r.label).toLowerCase()===term||normalize(r.tags).toLowerCase().split(/[\s,，、;；]+/u).includes(term)))||null;
}
const isPictureRecord=text=>typeof text==='string'&&/^\[温迪发送图片，素材名：[^\r\n]{1,100}；这是发送记录，不是画面描述\](?:\n\[图片配文\][^\r\n]{1,80})?$/u.test(text);
function safePictureReply(content,input,{unconfirmedPictureRequest=false}={}){
 const internal=/温迪发送图片[，,]?\s*素材名[:：]/u.test(content);
 const command=/^(?:发图|發圖)[ \t]*[，,:：][ \t]*[^\r\n]{1,80}[。.!！?？]*$/u.test(content.trim());
 if(internal||command&&!/(?:格式|口令|指令|命令|怎么|如何|示例|举例)/u.test(input))return '这次没有发出图片，你想要哪张？';
 if(unconfirmedPictureRequest&&/(?:来[了啦]|已经发|发给你|给你发|发过去|发出|请查收|希望.{0,12}喜欢)/u.test(content)&&/(?:这张|那张|一张|图片|照片|头像|相片)/u.test(content))return '这次还没发出图片，你想要哪张？';
 return content;
}
module.exports={pictureRequest,choosePicture,isPictureRecord,safePictureReply};
