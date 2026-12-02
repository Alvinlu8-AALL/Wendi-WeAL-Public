'use strict';
// Parallel conversations; each conversation stays strictly sequential through send receipt.
class ConversationScheduler{
 constructor({run,onError=()=>{},onChange=()=>{},limit=5,perChatLimit=8,totalLimit=80}){Object.assign(this,{run,onError,onChange,limit,perChatLimit,totalLimit});this.queues=new Map();this.active=new Set();this.closed=false;}
 get pending(){return [...this.queues.values()].reduce((n,q)=>n+q.length,0);}
 busy(key){return this.active.has(key)||!!this.queues.get(key)?.length;}
 enqueue(key,item,perChatLimit=this.perChatLimit){if(this.closed||this.pending>=this.totalLimit||(this.queues.get(key)?.length||0)>=perChatLimit)return false;if(!this.queues.has(key))this.queues.set(key,[]);this.queues.get(key).push(item);this.drain();return true;}
 drain(){if(this.closed)return;for(const [key,q] of this.queues){if(this.active.size>=this.limit)break;if(!q.length||this.active.has(key))continue;const item=q.shift();this.active.add(key);Promise.resolve().then(()=>this.closed?undefined:this.run(item,key)).catch(e=>this.onError(e)).finally(()=>{this.active.delete(key);const rest=this.queues.get(key);this.queues.delete(key);if(rest?.length)this.queues.set(key,rest);this.onChange();this.drain();});}this.onChange();}
 close(){this.closed=true;this.queues.clear();this.onChange();}
}
module.exports={ConversationScheduler};
