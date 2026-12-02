'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {sendableKind}=require('./media-library.cjs');
function readSettings(root){
 try{const file=path.join(root,'context-settings.json');if(!fs.existsSync(file))return {enabled:true};const b=fs.readFileSync(file);if(b.length>1000)throw 0;const d=JSON.parse(b);if(d.version!==1||typeof d.enabled!=='boolean')throw 0;return {enabled:d.enabled};}catch{return {enabled:false};}
}
function saveSettings(root,enabled){if(typeof enabled!=='boolean')throw Error('invalid_picture_settings');fs.mkdirSync(root,{recursive:true});const file=path.join(root,'context-settings.json');fs.writeFileSync(file+'.writing',JSON.stringify({version:1,enabled}));fs.renameSync(file+'.writing',file);return {enabled};}
function casualPictureTurn(item){
 if(!item||item.mediaType||item.pendingDocument||item.documentPurposeCandidate||typeof item.text!=='string'||item.text.length>80)return false;
 const t=item.text;
 if(/[\r\n?？]|https?:|```/i.test(t)||/(?:为什么|怎么|如何|什么|解释|分析|帮我|帮忙|写|代码|复习|计算|作业|考试|文档|计划|介绍|查询|几点|时间|日期|难过|伤心|生病|疼|痛|绝望|自杀|想死|不想活|去世|葬礼|救命)/u.test(t))return false;
 return /(?:哈哈|嘻嘻|笑死|太好笑|谢谢|谢啦|收到|明白了|晚安|睡了|早安|早上好|晚上好|你好|嗨|开心|好耶|太棒|成功了|搞定了|可以呀|好哒|\bok\b)/iu.test(t);
}
class ContextPictures{
 constructor(root,account,{now=Date.now}={}){this.root=root;this.now=now;this.broken=false;this.file=path.join(root,'context-cooldown-'+crypto.createHash('sha256').update(account).digest('hex').slice(0,16)+'.json');}
 key(chat){return crypto.createHash('sha256').update(chat).digest('hex');}
 load(){
  if(this.broken)throw Error('picture_cooldown_unavailable');
  if(!fs.existsSync(this.file))return {version:1,chats:{},globalAt:0};
  const b=fs.readFileSync(this.file);if(b.length>100000)throw Error('picture_cooldown_unavailable');const d=JSON.parse(b);
  if(d.version!==1||!d.chats||typeof d.chats!=='object'||Array.isArray(d.chats)||Object.keys(d.chats).length>256||!Number.isSafeInteger(d.globalAt)||d.globalAt<0)throw Error('picture_cooldown_unavailable');
  for(const [id,c] of Object.entries(d.chats))if(!/^[a-f0-9]{64}$/.test(id)||!c||!Number.isSafeInteger(c.at)||c.at<0||!Number.isInteger(c.texts)||c.texts<0||c.texts>4)throw Error('picture_cooldown_unavailable');
  return d;
 }
 allowed(chat){try{if(this.inFlight||!readSettings(this.root).enabled)return false;const d=this.load(),at=this.now(),c=d.chats[this.key(chat)];return (!d.globalAt||at-d.globalAt>=60000)&&(!c||at-c.at>=600000&&c.texts>=4);}catch{return false;}}
 claim(chat){if(!this.allowed(chat))return false;this.inFlight=true;return true;}
 release(){this.inFlight=false;}
 offer(chat,item,rows,recent=[],allowGif=false){if(!casualPictureTurn(item)||!this.allowed(chat)||recent.slice(-6).some(r=>r.role==='user'&&/(?:难过|伤心|生病|疼|痛|绝望|自杀|想死|不想活|去世|葬礼|救命)/u.test(r.content||'')))return [];return rows.filter(r=>r.enabled&&sendableKind(r.kind,allowGif)&&r.tags&&!/头像/.test(r.tags)).slice(0,24).map(({id,label,tags})=>({id,label,tags}));}
 write(d){try{fs.mkdirSync(this.root,{recursive:true});fs.writeFileSync(this.file+'.writing',JSON.stringify(d));fs.renameSync(this.file+'.writing',this.file);}catch{this.broken=true;}}
 pictureSent(chat){try{const d=this.load(),key=this.key(chat);if(!d.chats[key]&&Object.keys(d.chats).length>=256)delete d.chats[Object.keys(d.chats).sort((a,b)=>d.chats[a].at-d.chats[b].at)[0]];d.globalAt=this.now();d.chats[key]={at:this.now(),texts:0};this.write(d);}catch{this.broken=true;}}
 textSent(chat){try{const d=this.load(),c=d.chats[this.key(chat)];if(c&&c.texts<4){c.texts++;this.write(d);}}catch{this.broken=true;}}
}
module.exports={ContextPictures,readSettings,saveSettings,casualPictureTurn};
