const fs=require('node:fs'),path=require('node:path');
const {usageOf}=require('./usage.cjs');
const {failureDetails}=require('./failure.cjs');
function readHealth(directory,connection){
 try{const file=path.join(directory,'请求诊断','latest.json');if(fs.statSync(file).size>8192)return null;const v=JSON.parse(fs.readFileSync(file,'utf8'));if(v.provider!==connection.provider||v.model!==connection.model||!Number.isFinite(Date.parse(v.at)))return null;const profile=path.join(directory,'ai-connection.json');if(fs.existsSync(profile)&&Date.parse(v.at)<fs.statSync(profile).mtimeMs)return null;
 return {at:v.at,result:v.result==='success'?'success':'failed',...failureDetails(v),usage:usageOf(v.usage),...Number.isSafeInteger(v.requests)&&v.requests>=0&&v.requests<=100?{requests:v.requests}:{},...Number.isInteger(v.httpStatus)&&v.httpStatus>=100&&v.httpStatus<=599?{httpStatus:v.httpStatus}:{},...Number.isFinite(v.elapsedMs)&&v.elapsedMs>=0?{elapsedMs:v.elapsedMs}:{}};
 }catch{return null;}
}
module.exports={readHealth};
