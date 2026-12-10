'use strict';
const {randomUUID}=require('node:crypto');
const commands=new Set(['test_desktop_notification','desktop_notification','dismiss_desktop_notification',
  'activate_desktop_notification','take_notification_navigation']);
class MacManagementNotifications {
  constructor({preferences,locked,display,navigate}){Object.assign(this,{preferences,locked,display,navigate});this.notices=new Map();this.seen=new Set();}
  show(notice,navigation){
    const item={...notice,id:notice.id||randomUUID()};
    const close=this.display(item,()=>this.activate(item.id));
    this.notices.set(item.id,{notice:item,navigation,close});
    if(this.notices.size>32){const first=this.notices.keys().next().value;this.dismiss(first);}
    return null;
  }
  received(position,payload){
    const prefs=this.preferences();
    if(!prefs.message_notifications||payload.route?.sender===payload.sender_id)return;
    const key=JSON.stringify([payload.account_id,payload.route?.conversation,payload.message?.native_message_id]);
    if(this.seen.has(key))return;this.seen.add(key);
    if(this.seen.size>512)this.seen.delete(this.seen.values().next().value);
    const row=require('./received-row.cjs').projectMacReceivedRow({position,payload},payload.account_id);
    if(!row)return;
    const body=prefs.notification_preview&&!this.locked()
      ? (row.body||({3:'[图片]',34:'[语音]',43:'[视频]',47:'[表情]',49:'[文件或应用消息]'}[row.kind]||'[新消息]')).slice(0,100)
      :'收到一条新消息，点击查看';
    return this.show({title:'WeAL · 新消息',body},{account:payload.account_id,conversation:row.chat,position,page:'history'});
  }
  task(id,account){
    if(!this.preferences().task_notifications||this.seen.has(id))return;
    this.seen.add(id);
    return this.show({title:'WeAL · 任务处理结束',body:'点击查看任务结果'},{account,conversation:'',position:0,page:'audio'});
  }
  activate(id){
    const row=this.notices.get(id);if(!row)return null;
    this.navigation=row.navigation;this.dismiss(id);this.navigate(row.navigation);return null;
  }
  dismiss(id){const row=this.notices.get(id);this.notices.delete(id);row?.close?.();return null;}
  call(command,args={}){
    switch(command){
      case 'test_desktop_notification':return this.show({title:'WeAL · 测试通知',body:'本机通知显示正常'},{account:'',conversation:'',position:0,page:'history'});
      case 'desktop_notification':{
        const row=Array.from(this.notices.values()).at(-1);if(!row)return null;
        return {...row.notice,body:this.locked()||!this.preferences().notification_preview?'点击查看新消息或任务结果':row.notice.body};
      }
      case 'dismiss_desktop_notification':return this.dismiss(args.id);
      case 'activate_desktop_notification':return this.activate(args.id);
      case 'take_notification_navigation':{const row=this.navigation||null;this.navigation=null;return row;}
      default:throw Object.assign(Error('UNSUPPORTED_PLATFORM'),{code:'UNSUPPORTED_PLATFORM'});
    }
  }
  close(){for(const id of this.notices.keys())this.dismiss(id);}
}
module.exports={MacManagementNotifications,commands};
