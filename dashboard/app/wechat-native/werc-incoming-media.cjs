'use strict';
const fs=require('node:fs'),path=require('node:path'),{randomUUID}=require('node:crypto');
const sax=require('./vendor/sax-1.6.1/lib/sax.js');
const {stickerResource}=require('./werc-media-reader.cjs');
const source=Symbol('authenticated media observation');
const photoAsk=/(?:看|瞧|看看|识别|读|分析|辨认|描述|解读).{0,12}(?:图|照|表情|动图)|(?:图|照|表情|动图).{0,8}(?:看|认|什么|啥)/u;
const officeKinds=['docx','xlsx','pptx','pdf'];
const attachmentKinds=[...officeKinds,'mp4'];
const negative=/(?:别|不必|不用|不要|无需|先不|暂不).{0,8}(?:看|分析|处理|检查|读|识别|总结|翻译|核对|整理|提取)|^\s*(?:算了|取消|等会再说)|\b(?:do not|don't|never)\s+(?:review|analy[sz]e|summari[sz]e|translate|extract)\b/iu;
const officeWords=/文档|材料|资料|\bdocument\b/iu;
const fileWords=/文件|附件|\b(?:file|attachment)\b/iu;
const videoWords=/视频|短片|录像|影片|录屏|\b(?:mp4|video)\b/iu;
const imageWords=/图片|照片|相片|截图|这张图|那张图|看图|表情|动图|\b(?:photo|image|sticker|gif)\b/iu;
const formatWords=[
 ['pdf',/\bpdf\b/iu],
 ['docx',/文字稿|文字文稿|\b(?:word|docx?)\b/iu],
 ['xlsx',/表格|工作表|电子表|工作簿|\b(?:excel|xlsx?)\b/iu],
 ['pptx',/课件|幻灯片|演示文稿|\b(?:powerpoint|pptx?)\b/iu],
];
const contentWords=/第.{1,4}(?:段|页|章)|论证|逻辑漏洞/u;
const actionWord=/分析|检查|总结|概括|概述|提炼|提取|翻译|整理|校对|核对|纠错|找.{0,4}(?:错误|问题|重点)|审阅|润色|解答|改写|比较|评估|看看|看一下|看下|读一下|(?:summari[sz]e|translate|review|extract|analy[sz]e)\b/iu;
const taskQuestion=/有(?:没有|哪些)|是什么|写了什么|说了什么|讲了什么|讲的什么|怎么(?:改|算|理解)|是否|哪里.{0,4}(?:错|问题)|重点(?:看|查|在|是|检查)/u;
const shortFollowup=/^(?:那就|那|好[的啊]?|请|麻烦你?|帮我|你给我|你|再|先|就|\s)*(?:分析|检查|总结|概括|提炼|提取|翻译|整理|校对|核对|纠错|润色|审阅|看看|看一下|看下)(?:一下|下|它|这个|这份|内容|重点|大意|全文|要点|吧|呗|嘛|呀|啊|哈|就行|可以吗|[，。！？，,.!?\s])*$/u;
const recallOrFeedback=/(?:刚才|刚刚|上次|之前|先前).{0,12}(?:让|说|叫|要求)|还记得|记不记得|(?:分析|总结|检查|翻译)(?:得很好|得不错|完了|好了)/u;

// Match the requested attachment, independently of whether WeChat delivered it as a video or a file.
function requestedAttachments(text,waiting=false){
 if(!text||negative.test(text)||recallOrFeedback.test(text))return [];
 const [outer]=text.split(/里面的?|里的|内的|中的/u,1);
 const subject=outer&&(officeWords.test(outer)||fileWords.test(outer)||videoWords.test(outer)||imageWords.test(outer)||formatWords.some(([,pattern])=>pattern.test(outer)))?outer:text;
 if(imageWords.test(subject)||photoAsk.test(subject)&&!/(?:图表|图形)/u.test(subject))return [];
 const motionTask=/(?:发生|做|演|拍|出现)了(?:什么|啥)|(?:画面|动作|颜色|场景).{0,12}(?:变化|顺序|先后|怎么变)|(?:先|最后).{0,6}(?:出现|变成)|what (?:happens|happened)|how (?:does|did).{0,28}change/iu.test(text);
 if(motionTask&&(videoWords.test(subject)||waiting&&!officeWords.test(subject)&&!formatWords.some(([,re])=>re.test(subject))))return ['mp4'];
 const action=actionWord.test(text)||taskQuestion.test(text);
 if(!action)return [];
 const kinds=formatWords.filter(([,pattern])=>pattern.test(subject)).map(([ext])=>ext);
 if(videoWords.test(subject))kinds.push('mp4');
 if(officeWords.test(subject)&&!kinds.some(ext=>officeKinds.includes(ext)))kinds.push(...officeKinds);
 if(kinds.length)return kinds;
 if(fileWords.test(subject))return attachmentKinds;
 if(contentWords.test(text))return waiting?attachmentKinds:officeKinds;
 if(waiting&&(shortFollowup.test(text)||/^(?:帮我|请)?(?:看看)?有没有(?:什么)?(?:问题|错误|漏洞)[？?。！!\s]*$/u.test(text)))return attachmentKinds;
 return [];
}
function visualRequest(text){
 if(!text||negative.test(text)||recallOrFeedback.test(text)||!photoAsk.test(text))return null;
 if(requestedAttachments(text).length)return null;
 return /表情|动图/u.test(text)?'emoticon':'image';
}
// An incoming photo can complete the speaker's request. Discussing images in
// general, referring back, or asking the bot to produce one is already a full turn.
const photoNoun=/(?:截[图圖]|[图圖]片|照片|相片|[张張幅][^，。！？\n]{0,6}[图圖]|[图圖][中里裡上]|看[图圖]|\b(?:photos?|pictures?|images?|screenshots?)\b)/iu;
const announcesPhoto=/(?:我.{0,8}(?:[发發传傳]|[贴貼])(?:[给給]你|你|[过過来來]|一|[张張幅]|个|個|下|的)|(?:接下[来來]|一[会會][儿兒]?|等[下会會]|稍[后後]|下面|下一[张張条條]).{0,12}(?:[发發传傳贴貼]|[图圖照])|(?:i.ll|i will|i.m (?:about to send|sending)|about to (?:send|upload))).{0,28}/iu;
const cancelsPhoto=/^(?:(?:那|先|我|图片|圖片|照片|图|圖|这次|這次|你)[，, ]*)*(?:算了|取消|不[发發传傳]了|(?:不用|别|別|不要|不必)(?:再)?看(?:[图圖]片?)?(?:了)?|never mind|cancel)[啦吧啊。.!！\s]*$/iu;
function expectsPhoto(text){
 const clauses=text?.split(/[，,；;。\n]+/u).map(c=>c.trim()).filter(Boolean);
 if(clauses?.length>1){
  if(negative.test(clauses.at(-1)))return false;
  text=clauses.filter(c=>!negative.test(c)).join('\n');
 }
 if(!text||negative.test(text)||recallOrFeedback.test(text)||/(?:[刚剛]才|上次|上一|之前|先前|[发發][过過]的).{0,12}(?:[图圖照]|那[张張])|\b(?:previous|earlier) (?:photo|image|screenshot)\b/iu.test(text))return false;
 if(/(?:什[么麼]是|什[么麼]叫|[图圖]片[识識]別|[图圖]片[识識]别).{0,12}(?:[图圖]片[识識][别別]|原理|技[术術])|(?:图片|圖片|照片).{0,8}(?:有什么区别|有什麼區別)/u.test(text))return false;
 if(/(?:[发發传傳画畫找搜][^，。！？\n]{0,14}[给給]我|[给給帮幫]我(?:[发發传傳画畫找搜]|生成)|(?:^|你|[请請])[发發传傳]一?[张張]|[你您][发發传傳][给給]我的|我[发發](?:的|了的))|\b(?:send|show|draw|generate) me\b|\b(?:generate|draw) (?:a|an)\b/iu.test(text))return false;
 if(/(?:能不能|[会會能]不[会會能]|支[持援]|能|可以)(?:直接)?(?:[看读讀識识辨]|接收)[^，。！？\n]{0,5}(?:[图圖]片?|照(?:片)?)[吗嗎么麼？?。!！ ]*$|(?:怎么|怎麼|如何).{0,9}(?:截图|截圖|拍照|[发發][图圖])|\b(?:how (?:do|can) i|can you (?:see|process|receive) (?:images|photos)\b)/iu.test(text))return false;
 if(/(?:文件|文[档檔]|视频|視頻|表情包|动图|動圖|\b(?:pdf|docx?|pptx?|xlsx?|gif|video|sticker)\b)/iu.test(text)&&!photoNoun.test(text.split(/里|裡|中|内|內/u)[0]))return false;
 if(photoNoun.test(text)){
  if(announcesPhoto.test(text))return true;
  const task=/(?:看[图圖一看下]|看看|看一下|瞧瞧|帮我|幫我|请|請|麻烦|麻煩|识别|識別|辨[认認]|[读讀]|分析|翻[译譯]|提取|[检檢]查|[解講讲]一下|求解|指出|找出|\b(?:read|translate|analy[sz]e|check|explain|identify|extract|describe|look at)\b)/iu;
  return task.test(text)||/(?:看|瞧)(?:[这這那下张張幅一]){1,4}(?:照片|[图圖])|(?:(?:[图圖]片?|照片|相片)[中里裡上]|[这這那][张張幅].{0,5}[图圖照]).{0,24}(?:什么|什麼|啥|怎[么麼]|哪|几|幾|多少|对不对|對不對)|\bwhat.{0,36}(?:this|the) (?:photo|image|screenshot)\b/iu.test(text);
 }
 // A deictic exercise with no supplied problem is often followed by a screenshot.
 return /^(?:(?:[请請]|麻[烦煩](?:你)?|[帮幫]我|你|看看|看一下|解一下|做一下|[，, ])*)(?:下面|接下[来來]|[这這]|第[一二三四五六七八九十0-9]+)(?:一|[个個道]){0,2}[题題](?:目)?(?:[该該]?[怎咋][么麼]?(?:做|解|算|写|寫)|求解|[帮幫]我看看)?[呀啊呢呗唄吧?？!！。\s]*$/u.test(text.trim());
}
function attachment(raw){
 if(typeof raw!=='string'||raw.length>65536||/<!DOCTYPE|<!ENTITY/i.test(raw))return null;
 const parser=sax.parser(true,{strictEntities:true}),tags=[],fields={};let roots=0,apps=0;
 parser.onopentag=t=>{
  tags.push(t.name);if(tags.length>32||tags.length===1&&++roots>1)throw Error();
  const p=tags.join('/');if(p==='msg/appmsg'||p==='appmsg'){if(++apps>1)throw Error();}
  if(/^(?:msg\/)?appmsg\/(?:title|type)$/.test(p)){if(Object.hasOwn(fields,t.name))throw Error();fields[t.name]='';}
 };
 parser.ontext=parser.oncdata=t=>{const p=tags.join('/');if(/^(?:msg\/)?appmsg\/(?:title|type)$/.test(p))fields[tags.at(-1)]+=t;};
 parser.onclosetag=()=>tags.pop();parser.onerror=e=>{throw e;};
 try{parser.write(raw).close();}catch{return null;}
 if(apps!==1||fields.type?.trim()!=='6')return null;
 const name=fields.title?.split(/[/\\]/u).at(-1)?.trim();
 if(!name||name.length>150||/[\p{C}]/u.test(name))return null;
 const ext=/\.(docx|xlsx|pptx|pdf|mp4|gif)$/iu.exec(name)?.[1].toLowerCase();
 return ext?{name,ext}:null;
}
function withSource(item,ref){
 Object.defineProperty(item,source,{value:ref,enumerable:false});return item;
}
class IncomingMedia{
 constructor(root){this.root=root;this.offers=new Map();this.privatePhotos=new Map();this.files=new Map();}
 key(item){return JSON.stringify([item.chatId,item.senderId]);}
 remember(item,grant){
  if(!grant||item.quote||item.groupTrigger==='probability')return;
  const key=this.key(item),ref=item[source],privateChat=item.kind==='private';
  if(ref){
   if(privateChat&&ref.kind==='image'){
    this.put(key,{recentPhoto:true,grant,until:item.receivedAtMs+90000},this.privatePhotos);return;
   }
   if(ref.waiting)this.put(key,{pending:ref,grant,until:item.receivedAtMs+300000});
   else if(ref.kind==='image')this.put(key,{recentPhoto:true,grant,until:item.receivedAtMs+90000});
   else this.offers.delete(key);
   return;
  }
  const text=item.text;
  if(privateChat){
   if(item.imagePurposeCandidate){
    this.put(key,{allowed:['image'],text,grant,until:item.receivedAtMs+90000},this.privatePhotos);return;
   }
   if(this.privatePhotos.get(key)?.allowed)this.privatePhotos.delete(key);
   if(item.cancelPendingPhoto)return;
  }
  if(item.cancelPendingPhoto||!item.imagePurposeCandidate&&(negative.test(text)||/(?:别|不必|不用|不要|无需|先不|暂不).{0,8}(?:听|转写|转文字)|(?:don't|do not).{0,8}(?:listen|transcrib)/iu.test(text))){this.offers.delete(key);return;}
  let allowed=requestedAttachments(text);
  if(item.kind==='group'){
   if(!['name','mention'].includes(item.groupTrigger))return;
   const visual=visualRequest(text);
   const voice=!negative.test(text)&&/语音|voice|audio/iu.test(text)&&/听|转写|转文字|识别|listen|transcrib/iu.test(text);
   allowed=voice?['voice']:visual?[visual]:item.groupTrigger==='mention'?allowed:[];
  }
  if(item.imagePurposeCandidate)allowed=['image'];
  if(allowed.length)this.put(key,{allowed,grant,text,trigger:item.groupTrigger,until:item.receivedAtMs+90000});
  else if(this.offers.get(key)?.allowed?.includes('image'))this.offers.delete(key);
 }
 put(key,value,map=this.offers){
  map.delete(key);
  if(map.size>=128)map.delete(map.keys().next().value);
  map.set(key,value);
 }
 project(item,type,raw,position,grant){
  if(!grant)return null;
  const key=this.key(item);
  const current=offer=>offer?.grant===grant&&offer.until>=item.receivedAtMs&&offer.until>=Date.now()?offer:null;
  const active=current(this.offers.get(key));
  const photoOffer=item.kind==='private'?current(this.privatePhotos.get(key)):active;
  if(type===1){
   if(photoOffer?.allowed?.includes('image')&&!item.quote&&cancelsPhoto.test(item.text.trim()))item.cancelPendingPhoto=true;
   if(item.kind==='private'&&!item.quote&&active?.pending&&requestedAttachments(item.text,true).includes(active.pending.ext)){
    const ref={...active.pending,waiting:false};
    return withSource({...item,...ref.fields,documentTaskKnown:true},ref);
   }
   if(!item.quote&&(item.kind==='private'||['name','mention'].includes(item.groupTrigger))&&expectsPhoto(item.text)&&
      (!photoOffer?.recentPhoto||announcesPhoto.test(item.text)))item.imagePurposeCandidate=true;
   if(item.kind==='private'&&!item.imagePurposeCandidate&&requestedAttachments(item.text).length)item.documentPurposeCandidate=true;
   return item;
  }
  let kind,name,ext,viaFile=false;
  switch(type){
   case 3: kind='image';break;
   case 34: kind='voice';break;
   case 47: kind='emoticon';break;
   case 43: kind='video';ext='mp4';name='微信视频.mp4';break;
   case 49:{
    const info=attachment(raw);if(!info)return null;
    if(info.ext==='gif'){kind='emoticon';viaFile=true;}else{kind='file';name=info.name;ext=info.ext;}break;
   }
   default:return null;
  }
  const taskOffer=kind==='image'?photoOffer:active;
  const armed=taskOffer?.allowed?.includes(ext||kind);
  if(item.kind==='group'&&!armed)return null;
  const fields=ext?{mediaType:ext==='mp4'?'video':'document',documentName:name,documentKind:ext}:{mediaType:kind};
  const waiting=Boolean(ext&&!armed);
  const text=kind==='voice'?'[对方发来一条语音，尚未转写]':armed?taskOffer.text:ext?'收到一份文档，尚未说明用途':kind==='image'?'[对方发来一张图片]':'对方发来一个表情，结合这段聊天自然接话';
  const result={...item,...fields,text,...kind==='emoticon'?{mediaPurposeKnown:!!armed}:{}};
  if(ext)result.documentTaskKnown=!waiting;
  if(item.kind==='group')result.groupTrigger=active.trigger;
  return withSource(result,{position,kind,viaFile,ext:ext||(kind==='image'?'png':'gif'),grant,fields,waiting,...kind==='emoticon'?{original:stickerResource(raw)}:{}});
 }
 resolve(item,request){
  const key=this.key(item),offer=this.offers.get(key);
  if(item.kind!=='private'||item.chatId!==request.chatId||item.senderId!==request.senderId||
    !offer?.pending||offer.until<Date.now()||offer.pending!==item[source]||request.currentAt!==item.receivedAtMs||
    !Array.isArray(request.candidates)||request.candidates.length>24)return {};
  for(const r of [...request.candidates].reverse()){
   if(r.role!=='user'||r.sender!==item.senderId||typeof r.content!=='string'||r.content.length>2000)continue;
   if(r.documentBoundary||negative.test(r.content))break;
   if(!Number.isSafeInteger(r.at)||r.at>request.currentAt||request.currentAt-r.at>300000)continue;
   const targets=requestedAttachments(r.content);
   if(targets.includes(offer.pending.ext)){offer.pending.waiting=false;this.offers.delete(key);return {task:r.content};}
   if(targets.length||visualRequest(r.content))break;
  }
  return {};
 }
 save(id,ref,bytes){
  if(ref.viaFile){if(bytes.length>2*1024**2||!/^GIF8[79]a$/u.test(bytes.toString('ascii',0,6)))throw Error('invalid_attachment');
   bytes=require('./emoticon-frames.cjs').gifPayload(bytes);require('../agent/media-library.cjs').identify(bytes);}
  const dir=path.join(this.root,['image','emoticon'].includes(ref.kind)?'images':'documents');
  fs.mkdirSync(dir,{recursive:true});
  if(fs.realpathSync.native(dir).toLowerCase()!==path.resolve(dir).toLowerCase())throw Error('unsafe_media_directory');
  if(ref.kind==='file'||ref.kind==='video'){
   const ok=ref.ext==='mp4'?bytes.length>=12&&bytes.toString('ascii',4,8)==='ftyp':ref.ext==='pdf'?bytes.toString('ascii',0,5)==='%PDF-':bytes.length>=4&&bytes.readUInt32LE(0)===0x04034b50;
   if(!ok)throw Error('invalid_attachment');
  }
  const file=path.join(dir,'werc-'+randomUUID()+'.'+ref.ext);
  const fd=fs.openSync(file,'wx',0o600);
  this.files.set(id,{file,ext:ref.ext});
  try{fs.writeFileSync(fd,bytes);}finally{fs.closeSync(fd);}
  return ['image','emoticon'].includes(ref.kind)?{imagePath:file}:{documentPath:file};
 }
 release(id){
  const entry=this.files.get(id);if(!entry)return;
  // These are individual files we created, never directory trees. On x64
  // Node 24 under Windows emulation, rmSync(force) can silently leave files
  // behind after a parent junction has been resolved. unlink is unambiguous.
  const remove=file=>{try{fs.unlinkSync(file);}catch(e){if(e.code!=='ENOENT')throw e;}};
  if(entry.ext==='gif')remove(entry.file+'.png');
  remove(entry.file);this.files.delete(id);
 }
 clear(){this.offers.clear();this.privatePhotos.clear();for(const id of this.files.keys())this.release(id);}
}
module.exports={IncomingMedia,source};
