'use strict';
const fs=require('node:fs'),path=require('node:path');
const bad=()=>Object.assign(Error('每日额度记录不可用，请检查备份；不会自动清零。'),{code:'daily_budget_unavailable'});
const day=now=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(now));
class DailyBudget{
 constructor(file,{now=Date.now}={}){this.file=file;this.now=now;this.value={version:1,day:day(now()),used:0,limit:200};if(fs.existsSync(file)){try{const bytes=fs.readFileSync(file);if(bytes.length>2048)throw bad();const r=JSON.parse(bytes);if(r.version!==1||!/^\d{4}-\d{2}-\d{2}$/.test(r.day)||!Number.isFinite(Date.parse(r.day+'T00:00:00Z'))||!Number.isSafeInteger(r.used)||r.used<0||!Number.isInteger(r.limit)||r.limit<1||r.limit>2000)throw bad();this.value={version:1,day:r.day,used:r.used,limit:r.limit};}catch{throw bad();}}}
 snapshot(){const today=day(this.now()),r=this.value,t=today>r.day?{...r,day:today,used:0}:r;return {...t,remaining:Math.max(0,t.limit-t.used),blocked:t.used>=t.limit};}
 write(r){try{fs.mkdirSync(path.dirname(this.file),{recursive:true});if(fs.existsSync(this.file))fs.copyFileSync(this.file,this.file+'.previous');fs.writeFileSync(this.file+'.writing',JSON.stringify(r));fs.renameSync(this.file+'.writing',this.file);this.value=r;}catch{throw bad();}}
 reserve(){const r=this.snapshot();if(r.blocked)return false;this.write({version:1,day:r.day,used:r.used+1,limit:r.limit});return true;}
 setLimit(limit){if(!Number.isInteger(limit)||limit<1||limit>2000)throw bad();const r=this.snapshot();this.write({version:1,day:r.day,used:r.used,limit});return this.snapshot();}
}
module.exports={DailyBudget};
