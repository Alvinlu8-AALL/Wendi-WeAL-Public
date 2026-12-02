'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const MAX_BYTES=1000000;
function issue(code){return Object.assign(Error(code),{code});}
function bytesFrom(file){
 const fd=fs.openSync(file,'r');
 try{
  const st=fs.fstatSync(fd);
  if(!st.isFile()||st.size>MAX_BYTES)throw issue('source_file_size');
  const buffer=Buffer.alloc(st.size+1);let used=0;
  while(used<buffer.length){const n=fs.readSync(fd,buffer,used,buffer.length-used,null);if(!n)break;used+=n;}
  if(used!==st.size)throw issue('source_file_changed');
  return buffer.subarray(0,used);
 }finally{fs.closeSync(fd);}
}
function currentBytes(file){try{return bytesFrom(file);}catch(e){if(e.code==='ENOENT')return null;throw e;}}
function checksum(bytes){return bytes===null?null:crypto.createHash('sha256').update(bytes).digest('hex');}
function atomicWrite(file,bytes){
 const temp=path.join(path.dirname(file),'.wendi-sources-'+crypto.randomUUID()+'.tmp');
 let fd=fs.openSync(temp,'wx',0o600);
 try{fs.writeFileSync(fd,bytes);fs.fsyncSync(fd);fs.closeSync(fd);fd=undefined;fs.renameSync(temp,file);}
 finally{if(fd!==undefined)fs.closeSync(fd);fs.rmSync(temp,{force:true});}
}
function parseData(bytes){
 try{return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}catch{throw issue('source_invalid_json');}
}
module.exports={issue,bytesFrom,currentBytes,checksum,atomicWrite,parseData};
