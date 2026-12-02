'use strict';
const path=require('node:path');
const fs=require('node:fs/promises');
const {execFile}=require('node:child_process');
const {promisify}=require('node:util');
const run=promisify(execFile);
async function architecture(file){
 const handle=await fs.open(file,'r');
 try{
   const head=Buffer.alloc(64),pe=Buffer.alloc(6);
   if((await handle.read(head,0,64,0)).bytesRead!==64||head.toString('ascii',0,2)!=='MZ')return 'unknown';
   const offset=head.readUInt32LE(60);
   if(offset<64||offset>16*1024*1024||(await handle.read(pe,0,6,offset)).bytesRead!==6||pe.readUInt32LE(0)!==0x4550)return 'unknown';
   return ({0x8664:'x64',0x014c:'x86',0xaa64:'arm64'})[pe.readUInt16LE(4)]||'unknown';
 }finally{await handle.close();}
}
async function detect(){
 const shell=path.join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe');
 const script="[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false);$sid=(Get-Process -Id $PID).SessionId;"+
   "$rows=@(Get-Process -Name Weixin,WeChat -ErrorAction SilentlyContinue | Where-Object {$_.SessionId -eq $sid} | ForEach-Object {"+
   "[pscustomobject]@{file=$_.Path;version=$_.FileVersion}});ConvertTo-Json -InputObject $rows -Compress";
 const {stdout}=await run(shell,['-NoProfile','-NonInteractive','-Command',script],{windowsHide:true,timeout:10000,maxBuffer:256*1024});
 const list=JSON.parse(stdout),files=new Set(),clients=[];
 for(const item of list){
   if(typeof item.file!=='string'||!/^(weixin|wechat)\.exe$/i.test(path.basename(item.file)))continue;
   const key=item.file.toLowerCase();if(files.has(key))continue;files.add(key);
   const v=typeof item.version==='string'?item.version.match(/\b\d+\.\d+\.\d+(?:\.\d+)?\b/):null;
   clients.push({version:v?.[0]||'unknown',arch:await architecture(item.file).catch(()=>'unknown')});
 }
 return {running:list.length>0,clients};
}
module.exports={detect,architecture};
