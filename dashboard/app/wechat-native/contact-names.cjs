'use strict';
const {isOverrideRequest}=require('../ai/instruction-guard.cjs');
// One resolver belongs to one authenticated transport. Never share between accounts.
const cleanName=value=>typeof value==='string'&&!isOverrideRequest(value)&&value.trim().length<=100&&
 !/[\u0000-\u001f\u007f]/u.test(value)&&!/(?:^wxid_|@chatroom$)/iu.test(value)?value.trim():'';
const contactId=value=>typeof value==='string'&&/^[A-Za-z0-9_.@-]{1,160}$/.test(value);
class ContactNames {
 constructor(api,signal,{now=Date.now,onUpdate=()=>{}}={}){this.api=api;this.signal=signal;this.now=now;this.onUpdate=onUpdate;this.rows=new Map();this.next=0;this.pending=null;this.lastError=null;}
 get(id,{speaker=false}={}){const row=this.rows.get(id);return row?(speaker?row.nickname:row.remark||row.nickname):'';}
 refresh(force=false){
  if(this.signal.aborted)return Promise.resolve();
  if(this.pending)return this.pending;
  if(!force&&this.now()<this.next)return Promise.resolve();
  this.pending=Promise.resolve().then(async()=>{
   try{
    if(typeof this.api.getContactDirectory!=='function')return;
    // First local unlock includes installation verification plus a bounded scan.
    // This refresh is background work; sender lookup keeps its own short wait.
    const rows=await this.api.getContactDirectory(AbortSignal.any([this.signal,AbortSignal.timeout(90000)]));
    if(this.signal.aborted)return;
    const next=new Map();
    for(const row of rows.slice(0,50000))if(contactId(row?.username))next.set(row.username,{nickname:cleanName(row.nickname),remark:cleanName(row.remark)});
    this.rows=next;this.next=this.now()+60000;this.lastError=null;this.onUpdate();
   }catch(e){this.lastError=Number.isInteger(e.status)?'HTTP_'+e.status:'unavailable';this.next=this.now()+30000;}
   finally{this.pending=null;}
  });return this.pending;
 }
}
module.exports={ContactNames,cleanName,contactId};
