'use strict';
const fs=require('node:fs'),path=require('node:path'),{randomUUID}=require('node:crypto');
const {createStorage}=require('./storage.cjs');
const originalLayouts=require('./prompt-original-layouts.json');
function withLayout(config){
 if(!Array.isArray(config.promptLayout)&&typeof config.role==='string'){
  const key=require('node:crypto').createHash('sha256').update(config.role).digest('hex');
  if(originalLayouts[key])config.promptLayout=originalLayouts[key];
 }
 return config;
}
const {fields}=require('./prompt-fields.js');
class Personas{
 constructor(root,seed){this.root=root;this.seed=seed;this.file=path.join(root,'personas.json');this.active='wendi';this.assignments={};this.chatLanguages={};
  if(fs.existsSync(this.file)){const v=JSON.parse(fs.readFileSync(this.file,'utf8'));this.validate(v.active);this.active=v.active;this.assignments=v.assignments||{};this.chatLanguages=v.chatLanguages||{};}
  if(this.active!=='wendi'&&!fs.existsSync(path.join(this.directory(),'state.json')))throw Error('当前人格文件缺失，原数据保留');
  this.store().load();
 }
 validate(id){if(id!=='wendi'&&!/^p-[a-f0-9-]{36}$/.test(id||''))throw Error('人格标识无效');}
 directory(id=this.active){this.validate(id);return id==='wendi'?this.root:path.join(this.root,'人格空间',id);}
 store(id=this.active){return createStorage(this.directory(id),this.seed);}
 load(){const v=JSON.parse(this.store().load());v.config.personaId=this.active;withLayout(v.config);return JSON.stringify(v);}
 sharedRules(){
  const file=path.join(this.root,'shared-reply-rules.json');
  if(!fs.existsSync(file)){
   const config=withLayout(JSON.parse(this.store('wendi').load()).config);
   this.writeSharedRules(fields(config).rules+'\n\n'+require('./ai/turn-taking.cjs').TURN_TAKING_RULES);
  }
  const data=JSON.parse(fs.readFileSync(file,'utf8'));
  if(data.version!==1||typeof data.text!=='string'||data.text.length>200000)throw Error('通用回复规则文件格式错误');
  return data.text;
 }
 writeSharedRules(text){
  if(typeof text!=='string'||text.length>200000)throw Error('通用回复规则最多200,000字符');
  const file=path.join(this.root,'shared-reply-rules.json');
  fs.writeFileSync(file+'.writing',JSON.stringify({version:1,text}),{encoding:'utf8',mode:0o600});
  fs.renameSync(file+'.writing',file);
 }
 runtimeConfig(id=this.active){
  const config=withLayout(this.config(id));
  return {...config,role:fields(config).persona,sharedReplyRules:this.sharedRules(),replyTurnReview:true};
 }
 originalPrompt(){
  const file=path.join(this.directory(),'prompt-original.json');
  if(fs.existsSync(file))return JSON.parse(fs.readFileSync(file,'utf8'));
  const {role,promptLayout}=withLayout(JSON.parse(this.store().load()).config);
  return {role,promptLayout};
 }
 save(raw){const v=JSON.parse(raw);if(v.config?.personaId&&v.config.personaId!==this.active)throw Error('页面的人格已过期，请刷新');v.config.personaId=this.active;
  const originalFile=path.join(this.directory(),'prompt-original.json');
  if(!fs.existsSync(originalFile)&&this.originalPrompt().role!==v.config.role){
   fs.writeFileSync(originalFile+'.writing',JSON.stringify(this.originalPrompt()),'utf8');
   fs.renameSync(originalFile+'.writing',originalFile);
  }
  return this.store().save(JSON.stringify(v));}
 list(){const base=path.join(this.root,'人格空间'),ids=['wendi'];if(fs.existsSync(base))for(const d of fs.readdirSync(base,{withFileTypes:true}))if(d.isDirectory()&&/^p-[a-f0-9-]{36}$/.test(d.name))ids.push(d.name);
  return ids.map(id=>{const f=path.join(this.directory(id),'state.json');if(!fs.existsSync(f))return null;const v=JSON.parse(fs.readFileSync(f,'utf8'));return {id,name:String(v.config.name||'未命名人格').slice(0,20),active:id===this.active,original:id==='wendi'};}).filter(Boolean);
 }
 create({name,role,promptLayout,greeting='',style='friendly'}){
  if(typeof name!=='string'||!name.trim()||name.trim().length>20||typeof role!=='string'||!role.trim()||role.length>200000||typeof greeting!=='string'||greeting.length>2000)throw Error('请填写20字内名称和200,000字符内人设');
  if(this.list().length>=30)throw Error('最多保留30个人格');
  const id='p-'+randomUUID(),dir=this.directory(id);fs.mkdirSync(dir,{recursive:true});
  const config={personaId:id,name:name.trim(),role,promptLayout,greeting,style:['friendly','concise','playful'].includes(style)?style:'friendly',privateReply:true,groupReply:true,mentionOnly:true,quoteReply:true,paused:false,nativeScope:'all',groups:'',maxLength:300,smallBubbles:false,webSearchEnabled:true,personaSaved:true,naturalDialogue:false};
  this.store(id).save(JSON.stringify({config,history:[]}));return id;
 }
 activate(id){this.validate(id);if(!fs.existsSync(path.join(this.directory(id),'state.json')))throw Error('人格不存在');JSON.parse(this.store(id).load());
  this.commit(id,this.assignments);
 }
 commit(active,assignments,chatLanguages=this.chatLanguages){fs.mkdirSync(this.root,{recursive:true});fs.writeFileSync(this.file+'.writing',JSON.stringify({version:1,active,assignments,chatLanguages}));fs.renameSync(this.file+'.writing',this.file);this.active=active;this.assignments=assignments;this.chatLanguages=chatLanguages;}
 languageFor(account,chat){return this.chatLanguages[JSON.stringify([account,chat])]||{locale:'zh-Hans',since:0};}
 setLanguage(account,chat,locale){
  if(!account||typeof chat!=='string'||!chat||chat.length>150||!['zh-Hans','zh-Hant','ja','ko','en-GB','en-US'].includes(locale))throw Error('聊天或语言无效');
  const key=JSON.stringify([account,chat]);
  this.commit(this.active,this.assignments,{...this.chatLanguages,[key]:{locale,since:Date.now()}});
 }
 forChat(account,chat){return this.assignments[JSON.stringify([account,chat])]||'wendi';}
 assign(account,chat,id){if(typeof account!=='string'||!account||typeof chat!=='string'||!chat||chat.length>150||!this.list().some(p=>p.id===id))throw Error('聊天或人格无效');const map={...this.assignments},key=JSON.stringify([account,chat]);if(id==='wendi')delete map[key];else map[key]=id;this.commit(this.active,map);}
 config(id){if(id!=='wendi'&&!fs.existsSync(path.join(this.directory(id),'state.json')))throw Error('人格数据缺失');const v=JSON.parse(this.store(id).load());v.config.personaId=id;return v.config;}
}
module.exports={Personas};
