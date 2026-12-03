'use strict';
// One explicit click selects a previously encrypted, fixed model destination.
// It never retries a WeChat send or silently changes models on provider errors.
function createQuickSwitch({ai,getWechat}){
 let busy=false,resumeVersion=0;
 const state=async()=> (await ai.action('status')).state;
 return {get busy(){return busy;},cancelResume(){resumeVersion++;},
  async switchTo(id){
   if(busy)return {ok:false,message:'正在切换模型，请稍候。'};
   busy=true;const version=resumeVersion;let prepared,paused=false,activated=false,resume=false,wx;
   try{
    prepared=ai.prepareSaved(id); // May decrypt only in main process; no secrets in IPC.
    if(prepared.unchanged)return {ok:true,state:await state(),message:'已经在使用'+prepared.label+'。'};
    wx=getWechat();const before=wx.status();
    if(before.mode&&before.mode!=='ai'&&before.connected)throw Error('unsupported_mode');
    if(['connecting','stopping','cleanup_pending'].includes(before.stage))throw Error('busy_channel');
    resume=before.mode==='ai'&&(before.connected||before.stage==='reconnecting');
    await wx.dispose();paused=true;
    if(wx.status().stage==='cleanup_pending')throw Error('cleanup_pending');
    prepared.activate();activated=true;
    let resumed=false;
    if(resume&&resumeVersion===version){const r=await wx.action('connect-ai',{consent:true});resumed=r.ok===true&&r.state?.connected===true;}
    return {ok:true,state:await state(),resumed,message:'已切换到'+prepared.label+'。'+(resumed?'微信监听已恢复。':resume&&resumeVersion===version?'模型已保存，但微信监听尚未恢复，请在工作台查看连接状态。':'微信监听保持关闭。')};
   }catch(error){
    let restored=true;try{prepared?.rollback?.();}catch{restored=false;}
    if(paused&&restored&&resume&&resumeVersion===version&&wx.status().stage!=='cleanup_pending')await wx.action('connect-ai',{}).catch(()=>{});
    const message=!restored?'恢复原连接未完成，请检查本机设置；没有继续监听。':activated?'模型已还原，切换未完成。':error.code==='not_configured'?'该模型尚无有效的加密连接，请先在 AI 设置中保存。':error.code==='secure_storage'?'无法解密这套连接，当前模型保持不变。':error.message==='cleanup_pending'?'旧监听尚未清理完成，模型未切换。':'切换未完成，当前模型保持不变，请稍后重试。';
    return {ok:false,state:await state(),message};
   }finally{prepared?.release?.();busy=false;}
  }
 };
}
module.exports={createQuickSwitch};
