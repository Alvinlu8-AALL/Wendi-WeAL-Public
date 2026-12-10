'use strict';
const {execFile}=require('node:child_process');
const {promisify}=require('node:util');
const path=require('node:path');
const run=promisify(execFile);
const discovery=`ObjC.import('AppKit');
const id='com.tencent.xinWeChat';
const apps=$.NSRunningApplication.runningApplicationsWithBundleIdentifier(id);
const u=apps.count?apps.objectAtIndex(0).bundleURL:$.NSWorkspace.sharedWorkspace.URLForApplicationWithBundleIdentifier(id);
const installed=!!ObjC.unwrap(u);
let version='';
if(installed){const v=$.NSBundle.bundleWithURL(u).objectForInfoDictionaryKey('CFBundleShortVersionString');version=ObjC.unwrap(v)||'';}
JSON.stringify({installed:installed,pid:apps.count?Number(apps.objectAtIndex(0).processIdentifier):0,version:String(version)});`;
const roles=new Set(['AXWindow','AXList','AXTable','AXOutline','AXRow','AXCell','AXTextArea','AXTextField','AXStaticText','AXButton','AXGroup','AXScrollArea','AXMenu']);
function empty(){return {installed:null,running:false,version:'',access:null,windows:0,visited:0,roles:{},limited:false,channelReady:false};}
async function inspect({exec=run,python}={}){
 const info=JSON.parse((await exec('/usr/bin/osascript',['-l','JavaScript','-e',discovery],{timeout:8000,maxBuffer:4096})).stdout);
 const result=empty();
 result.installed=info.installed===true;
 result.version=/^[0-9]+(?:\.[0-9]+){0,4}$/.test(info.version)?info.version:'';
 result.running=Number.isInteger(info.pid)&&info.pid>0;
 if(!result.running)return result;
 const local=path.resolve(__dirname,'../../python/bin/python3');
 const runtime=python||local;

 const args=['-I','-B',path.join(__dirname,'inspect_wechat.py'),String(info.pid)];
 const access=JSON.parse((await exec(runtime,args,{timeout:8000,maxBuffer:4096})).stdout);
 result.access=access.trusted===true;result.limited=access.limited===true;
 for(const field of ['windows','visited'])if(Number.isSafeInteger(access[field])&&access[field]>=0)result[field]=Math.min(access[field],10000);
 for(const [name,count] of Object.entries(access.roles||{}))if(roles.has(name)&&Number.isInteger(count)&&count>0)result.roles[name]=Math.min(count,220);
 return result;
}
module.exports={empty,inspect};
