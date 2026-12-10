'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {DatabaseSync}=require('node:sqlite');
const {ReceiveChannel}=require('../app/receive-channel.cjs');
const {normalize}=require('../app/mac/onebot-message.cjs');
const {MacManagementNotifications}=require('../app/mac/management-notifications.cjs');
test('committed live observations notify once, obey preview and lock, and click opens the actual row',t=>{
  const db=new DatabaseSync(':memory:');const receive=new ReceiveChannel(db);
  const delivered=[],navigated=[];let locked=false,preferences={message_notifications:true,notification_preview:false,task_notifications:true};
  const notices=new MacManagementNotifications({preferences:()=>preferences,locked:()=>locked,
    display:(notice,click)=>{delivered.push({notice,click});return ()=>{};},navigate:value=>navigated.push(value)});
  receive.onObserved=(position,payload)=>notices.received(position,payload);
  const self='wxid_owned_self',peer='wxid_owned_peer',now=Date.now();
  const binding=receive.bind('owned_account',self,'mac-personal-wechat');
  const create=id=>normalize({post_type:'message',message_type:'private',self_id:self,user_id:peer,sender:{user_id:peer},
    from_wxid:peer,to_wxid:self,sender_wxid:peer,time:now,message_id:String(id),message:[{type:'text',data:{text:'Owned visible preview'}}]},
    {self,account:'owned_account',source:'mac-personal-wechat'},now);
  t.after(()=>{notices.close();db.close();});
  assert.equal(binding.accept(create(1)),true);assert.equal(binding.accept(create(1)),false);
  assert.equal(delivered.length,1);assert.doesNotMatch(delivered[0].notice.body,/Owned visible/);
  preferences={...preferences,notification_preview:true};binding.accept(create(2));
  assert.equal(delivered[1].notice.body,'Owned visible preview');
  locked=true;binding.accept(create(3));assert.doesNotMatch(delivered[2].notice.body,/Owned visible/);
  const saved=db.prepare('SELECT position FROM receive_messages WHERE message_id=?').get('3');
  delivered[2].click();assert.deepEqual(navigated[0],{account:'owned_account',conversation:peer,position:saved.position,page:'history'});
  assert.deepEqual(notices.call('take_notification_navigation'),navigated[0]);assert.equal(notices.call('take_notification_navigation'),null);
  preferences={...preferences,message_notifications:false,task_notifications:false};binding.accept(create(4));notices.task('owned-task','owned_account');
  assert.equal(delivered.length,3);
});
