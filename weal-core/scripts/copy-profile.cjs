'use strict';
// Copy a stopped backend's encrypted profile. Never dump records or credentials.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {DatabaseSync,backup}=require('node:sqlite');
async function copyProfile(source,destination){
 source=path.resolve(source);destination=path.resolve(destination);
 if(source===destination||destination.startsWith(source+path.sep)||source.startsWith(destination+path.sep))throw Error('Profiles must be independent');
 if(fs.existsSync(destination))throw Error('Destination already exists; nothing overwritten');
 if(fs.existsSync(path.join(source,'storage-location.json')))throw Error('Relocated source requires explicit migration review');
 const database=path.join(source,'state.sqlite3');
 if(!fs.existsSync(database))throw Error('Source database missing');
 const staging=destination+'.pending-'+crypto.randomUUID();
 fs.mkdirSync(staging,{recursive:true});
 let db;
 try{
  db=new DatabaseSync(database,{readOnly:true});
  const check=db.prepare('PRAGMA quick_check').all();
  if(check.length!==1||Object.values(check[0])[0]!=='ok')throw Error('Source database integrity check failed');
  await backup(db,path.join(staging,'state.sqlite3'));db.close();db=null;
  for(const name of ['preferences.json','desktop-lock.bin','models']){
   const original=path.join(source,name);
   if(fs.existsSync(original))fs.cpSync(original,path.join(staging,name),{recursive:true,errorOnExist:true,force:false,dereference:false});
  }
  const verify=new DatabaseSync(path.join(staging,'state.sqlite3'),{readOnly:true});
  try{if(verify.prepare('PRAGMA quick_check').get().quick_check!=='ok')throw Error('Copied database integrity check failed');}finally{verify.close();}
  fs.writeFileSync(path.join(staging,'weal-migration.json'),JSON.stringify({format:1,from:'WeRC 1.2.6',created_at:new Date().toISOString(),source_preserved:true,webview_copied:false},null,2));
  fs.renameSync(staging,destination);
  return {copied:true,sourcePreserved:true};
 }finally{db?.close();}
}
module.exports={copyProfile};
