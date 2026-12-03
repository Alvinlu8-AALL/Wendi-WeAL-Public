'use strict';
const fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto');
const providers={deepseek:'DeepSeek',openai:'OpenAI',custom:'',ofm:'OFM','ofm-desktop':'OFM Desktop'};
const folder='加密连接备份';
function profileId(c){
 return createHash('sha256').update(JSON.stringify([c.provider,c.baseUrl,c.model])).digest('hex');
}
function record(file){
 try{
  if(!fs.statSync(file).isFile()||fs.statSync(file).size>65536)return null;
  const data=JSON.parse(fs.readFileSync(file,'utf8'));
  if(typeof data.protected!=='string'||!data.protected||data.protected.length>20000)return null;
  const connection=require('./client.cjs').settings(data);
  return {id:profileId(connection),data,connection,file};
 }catch{return null;}
}
function records(directory){
 const dir=path.join(directory,folder);
 const files=[path.join(directory,'ai-connection.json')];
 if(fs.existsSync(dir))for(const entry of fs.readdirSync(dir,{withFileTypes:true})){
  if(entry.isFile()&&/^(?:[0-9a-f]{64}|deepseek|openai|custom|ofm|ofm-desktop)\.json$/.test(entry.name))files.push(path.join(dir,entry.name));
 }
 return files.map(record).filter(Boolean);
}
function label(c){return (providers[c.provider]||new URL(c.baseUrl).host)+' · '+c.model;}
function listSaved(directory,current){
 const unique=new Map();
 for(const {connection,id} of records(directory))if(!unique.has(id))unique.set(id,{
  id,label:label(connection),model:connection.model,saved:true,selected:!!current?.hasKey&&profileId(current)===id
 });
 return [...unique.values()];
}
function retainPrevious(file,next){
 const old=record(file);if(!old||old.id===profileId(next))return;
 const dir=path.join(path.dirname(file),folder);fs.mkdirSync(dir,{recursive:true});
 const to=path.join(dir,old.id+'.json');
 fs.copyFileSync(file,to+'.writing');fs.renameSync(to+'.writing',to);
}
function removeCopies(directory,c){
 const id=profileId(c);
 for(const row of records(directory))if(row.id===id&&path.basename(row.file)!=='ai-connection.json')fs.unlinkSync(row.file);
}
function prepareSaved({directory,id,safeStorage,client,onChange}){
 const {fail}=require('./client.cjs');
 const target=records(directory).find(r=>r.id===id);
 if(!target)throw fail('not_configured');
 const name=label(target.connection);
 if(client.secret&&profileId(client.connection)===id)return {unchanged:true,label:name};
 if(!safeStorage.isEncryptionAvailable())throw fail('secure_storage');
 let secret;try{secret=safeStorage.decryptString(Buffer.from(target.data.protected,'base64'));}catch{throw fail('secure_storage');}
 if(typeof secret!=='string'||!secret||secret.length>4096||/[^\x21-\x7e]/.test(secret))throw fail('invalid_key');
 const file=path.join(directory,'ai-connection.json');
 const snapshot=()=>fs.existsSync(file)?fs.readFileSync(file):null;
 const initial=snapshot(),old=client.connection,consent=client.consent,persisted=client.persisted;
 let oldSecret=client.secret,attempted=false;
 return {unchanged:false,label:name,activate(){
  const now=snapshot();
  if(initial?!now||!initial.equals(now):now!==null)throw fail('busy');
  attempted=true;onChange();
  return client.configure({...target.connection,key:secret,remember:true,consent:true});
 },rollback(){
  if(!attempted)return;
  if(initial){const tmp=file+'.rollback';fs.writeFileSync(tmp,initial,{mode:0o600});fs.renameSync(tmp,file);}
  else fs.rmSync(file,{force:true});
  onChange();client.clear();client.connection=old;client.secret=oldSecret;client.consent=consent;client.persisted=persisted;
 },release(){secret='';oldSecret='';}};
}
module.exports={listSaved,prepareSaved,retainPrevious,removeCopies};
