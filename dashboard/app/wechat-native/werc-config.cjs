'use strict';
const fs=require('node:fs/promises');
const path=require('node:path');
const {createHash}=require('node:crypto');
const unavailable=()=>Object.assign(new Error('werc_credentials_unavailable'),{code:'werc_credentials_unavailable'});

// Only cache in this process. Each read checks the encrypted file again, so a
// changed/deleted connection cannot reuse credentials from an earlier account.
function createConfigReader(decrypt,{ttlMs=15*60000,maxEntries=4,now=Date.now}={}){
 const entries=new Map();
 async function fingerprint(file){
  const stat=await fs.stat(file);if(!stat.isFile()||stat.size>1024*1024)throw unavailable();
  return createHash('sha256').update(await fs.readFile(file)).digest('hex');
 }
 return async function readConfig(file){
  const resolved=path.resolve(file),key=process.platform==='win32'?resolved.toLowerCase():resolved;
  let canonical,digest;
  try{canonical=await fs.realpath(file);digest=await fingerprint(canonical);}
  catch{entries.delete(key);throw unavailable();}
  const old=entries.get(key);
  if(old&&old.canonical===canonical&&old.digest===digest&&(old.pending||now()<old.expires))return structuredClone(await old.promise);
  entries.delete(key);
  while(entries.size>=maxEntries)entries.delete(entries.keys().next().value);
  const entry={canonical,digest,pending:true,expires:0};
  entry.promise=(async()=>{
   try{
    const value=await decrypt(canonical);
    // Do not associate a rotated file with the result of an earlier decrypt.
    if(await fingerprint(canonical)!==digest)throw unavailable();
    entry.expires=now()+ttlMs;entry.pending=false;return value;
   }catch(e){if(entries.get(key)===entry)entries.delete(key);throw e;}
  })();
  entries.set(key,entry);
  return structuredClone(await entry.promise);
 };
}
module.exports={createConfigReader};
