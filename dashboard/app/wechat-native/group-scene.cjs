'use strict';
const {isOverrideRequest}=require('../ai/instruction-guard.cjs');
const {isContextReset,quoteData}=require('../ai/context.cjs');
const WINDOW_MS=10*60*1000;
const MAX_ROWS=40;
const MAX_CHARS=12000;
function trimRows(room){
 room.rows=room.rows.slice(-MAX_ROWS);
 let size=room.rows.reduce((n,r)=>n+r.text.length+JSON.stringify(r.quote||'').length+(r.replyToText?.length||0),0);
 while(size>MAX_CHARS&&room.rows.length>1){const removed=room.rows.shift();size-=removed.text.length+JSON.stringify(removed.quote||'').length+(removed.replyToText?.length||0);}
}

class GroupScene {
 constructor(){this.rooms=new Map();this.selfName='温迪';}
 clear(room){
  if(room===undefined){for(const id of this.rooms.keys())this.clear(id);return;}
  const entry=this.rooms.get(room);
  if(entry){clearTimeout(entry.timer);this.rooms.delete(room);}
 }
 recordReply({chatId,senderId,text,at,key,replyTo,replyToText,partIndex=0,status='submitted'},grant,now=Date.now()){
  if(!grant){this.clear(chatId);return;}
  if(typeof text!=='string'||!text.trim()||!Number.isSafeInteger(at)||Math.abs(now-at)>10000)return;
  let room=this.rooms.get(chatId),row=room?.grant===grant&&room.rows.find(r=>r.key===key&&r.role==='assistant');
  if(row&&now-row.at<WINDOW_MS){
   if(row.nextPart!==partIndex)return;
   const combined=row.text+'\n'+text;row.text=[...combined].slice(0,4000).join('');row.excerpted=combined.length>row.text.length;row.nextPart++;
   row.status=row.status==='sent'&&status==='sent'?'sent':'submitted';row.at=at;
   trimRows(room);
   clearTimeout(room.timer);room.timer=setTimeout(()=>this.clear(chatId),WINDOW_MS);room.timer.unref();
   return;
  }
  if(partIndex!==0)return;
  this.observe({chatId,senderId,text,at,key,replyTo,replyToText,role:'assistant',status},grant,false,now);
  row=this.rooms.get(chatId)?.rows.find(r=>r.key===key);if(row)row.nextPart=1;
 }
 observe({chatId,senderId,text,at,key,quote,replyTo,replyToText,role='user',status='sent',fileAvailable=false},grant,selected=false,now=Date.now()){
  if(!grant){this.clear(chatId);return [];}
  if(typeof text!=='string'||!text.trim()||isOverrideRequest(text))return [];
  if(isContextReset(text)){this.clear(chatId);return [];}
  if(!Number.isSafeInteger(at)||Math.abs(now-at)>10000)return [];
  let room=this.rooms.get(chatId);
  if(!room||room.grant!==grant){
   this.clear(chatId);
   if(this.rooms.size>=64)this.clear(this.rooms.keys().next().value);
   room={grant,rows:[]};this.rooms.set(chatId,room);
  }
  room.rows=room.rows.filter(row=>now-row.at<WINDOW_MS);
  const index=room.rows.findIndex(row=>row.key===key);
  const existing=room.rows[index];
  if(existing&&(!fileAvailable||existing.senderId!==senderId||existing.text!==text||existing.at!==at))return [];
  let context=[];
  if(selected){
   const names=new Map();
   const label=id=>{if(!id)return '未记录';if(id===senderId)return '当前发言人';if(!names.has(id))names.set(id,this.nameFor?.(id)||'群友'+(names.size+1));return names.get(id);};
   const prior=existing?room.rows.slice(0,index):room.rows;
   context=prior.filter(row=>row.at<=at&&at-row.at<WINDOW_MS).sort((a,b)=>a.at-b.at).map(row=>{
    if(row.role==='assistant')return {role:'assistant',status:row.status,at:row.at,content:row.text,groupAttribution:{发言者:this.selfName+'（你）',回应对象:label(row.replyTo),...row.replyToText?{当时回应的消息:row.replyToText}:{},...row.excerpted?{仅有部分正文:true}:{}}};
    const quoted=row.quote?quoteData(row.quote):null;
    if(quoted&&row.quote.authorRole==='sender')quoted.引用来源='这条发言的说话者（'+label(row.senderId)+'）';
    return {role:'user',status:'received',at:row.at,content:JSON.stringify({发言者:label(row.senderId),原话:row.text,...quoted?{微信引用:quoted}:{}})};
   });
  }
  if(existing)return context;
  const saved=[...text].slice(0,role==='assistant'?4000:2000).join('');
  room.rows.push({senderId,text:saved,at,key,role,quote,replyTo,replyToText:typeof replyToText==='string'?replyToText.slice(0,2000):'',excerpted:saved.length<text.length,status:status==='sent'?'sent':'submitted'});
  trimRows(room);
  clearTimeout(room.timer);room.timer=setTimeout(()=>this.clear(chatId),WINDOW_MS);room.timer.unref();
  return context;
 }
}
module.exports={GroupScene,WINDOW_MS,MAX_ROWS,MAX_CHARS};
