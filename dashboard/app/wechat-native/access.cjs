'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const valid=(id,kind)=>typeof id==='string'&&(kind==='group'?/^[-A-Za-z0-9_.]{1,118}@chatroom$/.test(id):kind==='private'&&/^[-A-Za-z0-9_.]{1,127}$/.test(id)&&!id.startsWith('gh_')&&!['weixin','fmessage','filehelper','newsapp','floatbottle'].includes(id));
function validChance(value){return Number.isInteger(value)&&value>=0&&value<=100;}
class ChatAccess{
 constructor({directory,account,tester,defaultMode='selected'}){
  this.file=path.join(directory,'access-'+crypto.createHash('sha256').update(account).digest('hex').slice(0,16)+'.json');this.rows=new Map();this.recent=new Map();this.mode=defaultMode;this.serial=0;this.generation=0;this.styleAll=false;this.styleBots=new Set();
  try{const v=JSON.parse(fs.readFileSync(this.file,'utf8'));if(!['all','selected'].includes(v.mode)||!Array.isArray(v.chats))throw 0;this.mode=v.mode;this.styleAll=v.styleAll===true;for(const id of (Array.isArray(v.styleBots)?v.styleBots:[]).slice(0,64))if(valid(id,'private'))this.styleBots.add(id);for(const row of v.chats.slice(0,500)){if(valid(row.id,row.kind))this.rows.set(row.id,{id:row.id,kind:row.kind,name:String(row.name||row.id).slice(0,100),enabled:row.enabled===true,styleSource:typeof row.styleSource==='boolean'?row.styleSource:null,...row.kind==='group'?{replyChance:validChance(row.replyChance)?row.replyChance:0,preferredChance:validChance(row.preferredChance)&&row.preferredChance>0?row.preferredChance:5}:{},rev:++this.serial});}}
  catch(e){if(fs.existsSync(this.file))this.mode='selected';}
  this.remarks=new Map();
  try{const v=JSON.parse(fs.readFileSync(this.file,'utf8'));for(const row of (Array.isArray(v.remarks)?v.remarks:[]).slice(0,560))if(valid(row?.id,'private')&&typeof row.remark==='string'&&row.remark.trim()&&row.remark.length<=100&&!/[\p{C}]/u.test(row.remark))this.remarks.set(row.id,row.remark.trim());}catch{}
  this.groupFile=path.join(directory,'discovered-groups-'+crypto.createHash('sha256').update(account).digest('hex').slice(0,16)+'.json');
  this.groups=new Map();
  try {
   if(fs.statSync(this.groupFile).size<=65536){
    const groups=JSON.parse(fs.readFileSync(this.groupFile,'utf8'));
    for(const r of groups.slice(-60))if(valid(r?.id,'group'))this.groups.set(r.id,{id:r.id,kind:'group',name:typeof r.name==='string'?r.name.slice(0,100):r.id});
   }
  }catch{/* Directory entries are optional and never grant permission. */}
 }
 snapshot(){
  const label=r=>{const remark=this.remarks.get(r.id)||'';return {...r,nativeName:r.name,remark,name:remark||r.name};};
  const named=[...this.remarks.keys()].filter(id=>!this.rows.has(id)).map(id=>[id,{id,kind:'private',name:id}]);
  return {mode:this.mode,styleAll:this.styleAll,chats:[...this.rows.values()].map(({rev,...r})=>label(r)),recent:[...new Map([...named,...this.groups,...this.recent]).values()].reverse().map(label)};
 }
 discoverGroup(chatId,name){
  if(!valid(chatId,'group')||this.rows.has(chatId))return;
  const prev=this.groups.get(chatId),label=String(name||prev?.name||chatId).slice(0,100);
  if(prev?.name===label)return;
  this.groups.set(chatId,{id:chatId,kind:'group',name:label});
  if(this.groups.size>60)this.groups.delete(this.groups.keys().next().value);
  try {
   fs.mkdirSync(path.dirname(this.groupFile),{recursive:true});
   fs.writeFileSync(this.groupFile+'.writing',JSON.stringify([...this.groups.values()]));
   fs.renameSync(this.groupFile+'.writing',this.groupFile);
  }catch{/* The in-memory entry remains available for authorization. */}
 }
 allowed(id,kind){return valid(id,kind)&&(this.rows.has(id)?this.rows.get(id).enabled:this.mode==='all');}
 learns(id,kind){if(!this.allowed(id,kind))return false;return this.rows.get(id)?.styleSource??this.styleAll;}
 groupChance(id){const row=this.rows.get(id);return row?.kind==='group'&&row.enabled&&validChance(row.replyChance)?row.replyChance:0;}
 ticket(id,kind){return this.allowed(id,kind)?this.generation+':'+(this.rows.get(id)?.rev||0):null;}
 observe({chatId:id,kind,name}){if(!valid(id,kind))return;if(kind==='group')this.discoverGroup(id,name);const old=this.recent.get(id);this.recent.delete(id);this.recent.set(id,{id,kind,name:String(name||this.rows.get(id)?.name||(old?.name!==id&&old?.name)||this.groups.get(id)?.name||id).slice(0,100)});if(this.recent.size>60)this.recent.delete(this.recent.keys().next().value);const label=this.recent.get(id).name,row=this.rows.get(id);if(row&&label&&label!==id&&label!==row.name){const previous=row.name;row.name=label;try{this.save();}catch{row.name=previous;}}}
 save(){fs.mkdirSync(path.dirname(this.file),{recursive:true});const tmp=this.file+'.writing';fs.writeFileSync(tmp,JSON.stringify({version:1,mode:this.mode,styleAll:this.styleAll,styleBots:[...this.styleBots],chats:[...this.rows.values()],remarks:[...this.remarks].map(([id,remark])=>({id,remark}))}));fs.renameSync(tmp,this.file);}
 change(action,payload){
  const before={rows:new Map(this.rows),remarks:new Map(this.remarks),mode:this.mode,generation:this.generation,styleAll:this.styleAll};
  try{
   if(action==='mode'){if(!['all','selected'].includes(payload.mode))throw Error('invalid_access');this.mode=payload.mode;this.generation++;}
   else if(action==='remark'){
    const {id,remark}=payload;
    if(!valid(id,'private')||typeof remark!=='string'||remark.length>100||/[\p{C}]/u.test(remark)||(!this.rows.has(id)&&!this.recent.has(id)&&!this.remarks.has(id)))throw Error('invalid_remark');
    const text=remark.trim();
    if(text){if(!this.remarks.has(id)&&this.remarks.size>=560)throw Error('access_full');this.remarks.set(id,text);}else this.remarks.delete(id);
   }
   else if(action==='style-all'){
    if(typeof payload.enabled!=='boolean')throw Error('invalid_access');this.styleAll=payload.enabled;
    for(const [id,row] of this.rows)this.rows.set(id,{...row,styleSource:null});
   }
   else if(action==='style-source'){
    const row=this.rows.get(payload.id);if(!row?.enabled||typeof payload.enabled!=='boolean')throw Error('invalid_access');
    this.rows.set(row.id,{...row,styleSource:payload.enabled});
   }
   else if(action==='chance'){
    const row=this.rows.get(payload.id);
    if(row?.kind!=='group'||!row.enabled||!validChance(payload.percent))throw Error('invalid_chance');
    this.rows.set(row.id,{...row,replyChance:payload.percent,preferredChance:payload.percent||row.preferredChance||5});
   }
   else{const {id,kind}=payload;if(!valid(id,kind))throw Error('invalid_access');if(!this.rows.has(id)&&this.rows.size>=500)throw Error('access_full');const name=String(payload.name||this.recent.get(id)?.name||this.rows.get(id)?.name||id).trim().slice(0,100);this.rows.set(id,{id,kind,name,enabled:action==='grant',styleSource:action==='grant'?(this.rows.get(id)?.styleSource??null):false,...kind==='group'?{replyChance:action==='grant'?this.groupChance(id):0,preferredChance:action==='grant'?(this.rows.get(id)?.preferredChance||5):5}:{},rev:++this.serial});}
   this.save();
  }catch(e){this.rows=before.rows;this.remarks=before.remarks;this.mode=before.mode;this.generation=before.generation;this.styleAll=before.styleAll;throw e;}
 }
}
module.exports={ChatAccess,valid};
