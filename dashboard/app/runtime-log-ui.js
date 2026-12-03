(()=>{
 const labels={wechat:'微信监听',model:'模型请求',send:'发送回执',idle:'空闲',available:'通道可用',probing:'检查通道',connecting:'连接中',listening:'监听中',reconnecting:'重新连接',paused:'已暂停',stopping:'停止中',cleanup_pending:'等待清理',fixed_sent:'已发送测试消息',sending:'正在发送',thinking:'正在生成回复',success:'请求成功',failed:'请求失败',usage:'模型用量',submitting:'提交中',not_submitted:'尚未提交',unknown:'结果未知',queued_unconfirmed:'已入队，等待确认',native_confirmed:'微信已确认发送'};
 const t=s=>window.WendiAppearance.t(s);
 let timer,selection='all',generation=0;
 function render(){return '<div class="section-head"><h1>运行日志</h1></div><section class="card" style="padding:20px"><div style="display:flex;gap:12px;align-items:center;flex-wrap:wrap"><label>日志来源 <select id="runtimeSource"><option value="all">全部</option><option value="wechat">微信监听</option><option value="model">模型请求</option><option value="send">发送回执</option></select></label><button class="button" id="runtimeRefresh">刷新</button><small id="runtimeInfo" role="status"></small></div><ol id="runtimeRows" style="list-style:none;padding:0"></ol></section>';}
 function mount(){
   clearInterval(timer);const id=++generation,select=document.getElementById('runtimeSource');
   if(!select)return;
   const rows=document.getElementById('runtimeRows'),info=document.getElementById('runtimeInfo');
   select.value=selection;let version=0,busy=false;
   async function refresh(force){
     if(!select.isConnected||id!==generation)return;
     if(busy&&!force)return;
     const request=++version;busy=true;
     try{
       const result=await window.desktopBridge.logs.read(select.value);
       if(request!==version||!select.isConnected)return;
       const fragment=document.createDocumentFragment();
       for(const row of result.rows){
         const item=document.createElement('li'),date=new Date(row.at);
         item.style.cssText='display:flex;align-items:baseline;gap:1em;flex-wrap:wrap;padding:.55em 0;border-bottom:1px solid #81959833';
         const values=[date.toLocaleString(document.documentElement.lang),t(labels[row.source]),t(labels[row.status])];
         if(row.http!=null)values.push('HTTP '+row.http);
         if(row.failureLabel)values.push(t(row.failureLabel));
         if(row.retries!=null)values.push(t('已重试')+' '+row.retries+' '+t('次'));
         if(row.retryStopLabel)values.push(t(row.retryStopLabel));
         if(row.ms!=null)values.push(row.ms+' ms');
         if(row.total>1&&row.part!=null)values.push((row.part+1)+' / '+row.total);
         if(row.tokens!=null)values.push('↑ '+row.tokens+' tokens');
         if(row.out!=null)values.push('↓ '+row.out+' tokens');
         for(const value of values){const span=document.createElement('span');span.textContent=value;item.append(span);}
         fragment.append(item);
       }
       rows.replaceChildren(fragment);
       info.textContent=t(result.partial?'部分记录无法读取':result.rows.length?'每五秒刷新，最多显示最近两百条':'暂无运行记录');
     }catch{if(request===version&&select.isConnected)info.textContent=t('日志读取失败，请刷新重试');}
     finally{if(request===version)busy=false;}
   }
   select.onchange=()=>{selection=select.value;rows.replaceChildren();refresh(true);};
   document.getElementById('runtimeRefresh').onclick=()=>refresh(true);
   refresh(true);timer=setInterval(()=>refresh(false),5000);
 }
 window.WendiRuntimeLog={render,mount};
})();
