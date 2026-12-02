'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {judgeMusicDelivery}=require('../app/music/delivery-intent.cjs');
const {runReadAgent}=require('../app/agent/read-loop.cjs');
test('music decision sees accepted dialogue but excludes drafts, future turns and old archives',async()=>{
 const at=Date.now();let data;
 await judgeMusicDelivery({body:{model:'deepseek-flash'},current:'那挺实用',recent:[
 {role:'assistant',status:'submitted',content:'联网功能刚能用了',at:at-1000},
 {role:'assistant',status:'draft',content:'未发出的推荐',at:at-100},
 {role:'user',status:'received',content:'旧的听歌请求',at:at-86400000},
 {role:'user',status:'received',content:'未来消息',at:at+10000}],request:async b=>{data=JSON.parse(b.messages.at(-1).content);return {choices:[{message:{tool_calls:[]}}]};}});
 assert.deepEqual(data.previous,[{role:'assistant',text:'联网功能刚能用了'}]);
});
test('rejected music proposal returns normal dialogue without searching or replaying proposal text',async()=>{
 const current='这个功能好厉害',sent=[];let n=0;
 const func=(name,args)=>({choices:[{message:{tool_calls:[{id:'t'+n,type:'function',function:{name,arguments:JSON.stringify(args)}}]}}]});
 const out=await runReadAgent({body:{model:'deepseek-flash',messages:[{role:'system',content:'温迪人设'},{role:'user',content:current}]},pictureRequestText:current,allowMusic:true,request:async body=>{
  sent.push(body);n++;if(n===1)return func('find_qq_music',{kind:'recommend',terms:[],requestQuote:current});
  if(n===2)return func('judge_music_delivery',{outcome:'chat',selection:'current',basis:'none',evidence:''});
  assert(!body.tools);assert(!JSON.stringify(body.messages).includes('"tool_calls"'));return {choices:[{message:{content:'以后查新消息就方便了'}}]};
 }});
 assert.equal(out.musicPlan,undefined);assert.equal(out.value.choices[0].message.content,'以后查新消息就方便了');assert.equal(n,3);
});
