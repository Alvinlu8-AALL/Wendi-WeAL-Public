'use strict';
const {isOverrideRequest}=require('../ai/instruction-guard.cjs');

// Only the supplied conversation is visible here. In a group the router's
// relative speaker labels, not a nickname in the message, establish ownership.
function musicDialogue(recent=[],group=false,now=Date.now()){
 const previous=[],sources=new Map();let pending=null;
 const rows=recent.filter(r=>['user','assistant'].includes(r.role)&&typeof r.content==='string'&&
  (r.at===undefined||Number.isFinite(r.at)&&now-r.at>=0&&now-r.at<20*60000)&&
  (r.status===undefined||(r.role==='user'?r.status==='received':['sent','submitted'].includes(r.status)))).slice(-4);
 for(const row of rows){
  let text=row.content,owner=!group,replyToCurrent=!group;
  if(group){
   if(row.role==='user'){
    try{const v=JSON.parse(text);owner=v.发言者==='当前发言人'&&typeof v.原话==='string';if(typeof v.原话==='string')text=v.原话;}catch{owner=false;}
   }else replyToCurrent=row.groupAttribution?.回应对象==='当前发言人';
  }
  text=text.slice(0,280);
  const index=previous.length;
  previous.push({role:row.role,text,...group?{speaker:row.role==='assistant'?'bot':owner?'current':'other',...row.role==='assistant'?{replyTo:replyToCurrent?'current':'other'}:{}}:{}});
  if(row.role==='user'&&owner){
   pending=null;sources.clear();
   if(!isOverrideRequest(text)){pending=index;sources.set(index,text);}
  }else if(row.role==='assistant'&&replyToCurrent){pending=null;sources.clear();}
 }
 return {previous,pending,sources};
}
module.exports={musicDialogue};
