(()=>{
 const bridge=window.desktopBridge;
 let wx={connected:false,stage:'loading',received:0,replied:0},ai={hasKey:false,model:'',lastDiagnostic:null},loading=true,busy=false,readError=false;
 let starting=false;
 let switchingModel=false,modelSwitchMessage='';
 const previousBind=bind;
 function view(){
  const d=ai.lastDiagnostic,failed=d&&d.result!=='success';
  const wxLabel=wx.connected?'微信已连接':wx.stage==='reconnecting'?'等待微信后端恢复':wx.stage==='connecting'?'微信连接中':wx.stage==='loading'?'读取微信状态…':wx.error?'监听未开启 · 请检查连接':wx.stage==='available'?'后端已核对 · 监听未开启':'监听未开启';
  const modelLabel=!ai.hasKey?'AI 未配置':failed?'最近请求失败'+(d.httpStatus?' · '+d.httpStatus:'')+(d.failureLabel?' · '+d.failureLabel:''):d?'最近请求成功':'已配置 · 待验证';
  const headline=loading?'正在读取温迪状态':readError?'部分状态读取失败':wx.connected?(failed?'微信在线，模型请求遇到问题':'温迪正在听消息'):'温迪已准备好';
  const detail=wx.connected?'原生接收已开启，不需要保持微信前台。':!ai.hasKey?'AI 模型尚未配置。微信后端可独立连接；配置模型后再开启温迪自动回复。':wx.rememberedConsent?'已记住当前小号，可直接开启监听。':'开启即确认使用已绑定的小号，将授权聊天及上下文交给当前模型。成功后记住此选择。';
  const modelSummary=!ai.hasKey?'AI 未配置':failed?'最近请求失败':d?'最近请求成功':'已配置 · 待验证';
  const failureDetail=failed?[d.httpStatus?'HTTP '+d.httpStatus:'',d.failureLabel||'请求未完成'].filter(Boolean).join(' · '):'';
  return {d,failed,wxLabel,modelLabel,modelSummary,failureDetail,headline,detail};
 }
 function failureText(v){return (v.d?.httpStatus?'<span class="failure-code">HTTP '+esc(v.d.httpStatus)+'</span>':'')+'<span class="failure-label">'+esc(v.d?.failureLabel||'请求未完成')+'</span>';}
 function paintBadge(){const v=view(),tag=$('.demo-tag');if(tag)tag.textContent=v.wxLabel+' · '+v.modelSummary;const label=document.querySelector('.workspace small');if(label)label.innerHTML='<i class="dot '+(wx.connected?'':'amber')+'"></i> '+esc(v.wxLabel);}
 window.WendiDashboard={paintBadge,get active(){return location.hash==='#overview';}};
 function modelPicker(){
  const rows=ai.savedConnections;if(!Array.isArray(rows)||!rows.length)return '';
  return card('模型快捷切换',`<div class="spaced-actions" id="dashboardModelSwitch">${rows.map(row=>`<button class="button ${row.selected?'primary':''}" data-model-profile="${esc(row.id)}" aria-pressed="${row.selected?'true':'false'}" ${switchingModel||row.selected||!row.saved?'disabled':''}>${esc(row.label)}${row.selected?' · 当前使用':row.saved?' · 切换':' · 尚未保存'}</button>`).join('')}</div><p class="hint" data-ui-essential role="status">${esc(switchingModel?'正在切换模型并恢复原有监听…':modelSwitchMessage||'选择已保存的模型连接。密钥在本机加密保存。')}</p><p class="hint" data-ui-detail>切换会取消尚未完成的生成并短暂重连，人设与聊天记忆保留。不会自动换模型。更换某套 Key 时，先切到它，再到 AI 连接设置保存。</p>`);
 }
 async function switchModel(id){
  if(switchingModel)return;switchingModel=true;modelSwitchMessage='';render();
  try{const result=await bridge.ai.action('switch-saved',{id});if(result.state){const s=result.state;ai={hasKey:s.hasKey,model:s.model,lastDiagnostic:s.lastDiagnostic,savedConnections:s.savedConnections};}modelSwitchMessage=result.message||'切换未完成，请检查连接状态。';}
  catch{modelSwitchMessage='切换结果暂未读到，请刷新状态确认当前模型。';}
  finally{switchingModel=false;await refresh();if(location.hash==='#overview')render();}
 }
 renderOverview=function(){
  const v=view(),p=wx.permissions,allowed=p?.chats.filter(x=>x.enabled)||[],priv=allowed.filter(x=>x.kind==='private').length,groups=allowed.filter(x=>x.kind==='group').length;
  const receipt=wx.sendRecords?.[0];
  const receiptLabel={queued_unconfirmed:'后台已入队，送达待确认',submitting:'正在提交',native_confirmed:'原生已确认（手机未核实）',unknown:'结果未知，不重发',native_failed:'客户端发送任务失败，送达未确认',not_submitted:'提交前已取消'}[receipt?.evidence||receipt?.status];
  const diagnostic=v.d?'最近一次：'+esc(new Date(v.d.at).toLocaleString('zh-CN',{hour12:false}))+(v.d.elapsedMs!==undefined?' · '+(v.d.elapsedMs/1000).toFixed(1)+' 秒':'')+(v.failed&&v.d.retries!==undefined?' · 已重试 '+v.d.retries+' 次':'')+(v.failed&&v.d.retryStopLabel?' · '+esc(v.d.retryStopLabel):''):'尚无与当前连接对应的请求结果。';
  const u=v.d?.usage||{},usageLine=Number.isSafeInteger(u.prompt_tokens)?`本次聊天输入 ${u.prompt_tokens} token，输出 ${u.completion_tokens??'未知'} token`:'尚无接口返回的实际用量；不以字符数估算计费用量。';
  const cacheLine=Number.isSafeInteger(u.prompt_cache_hit_tokens)&&Number.isSafeInteger(u.prompt_cache_miss_tokens)?`缓存命中 ${u.prompt_cache_hit_tokens}，未命中 ${u.prompt_cache_miss_tokens} token`:'上游尚未提供缓存命中数据';
  return heading('WENDI · LIVE','温迪的工作台','连接、授权和回复进度，都在这里。',`<button class="button" id="dashboardRefresh">刷新状态</button>`)+
   `<section class="hero live-hero" id="dashboardConnection"><div class="avatar">${botPicture()}</div><div><h2>${esc(v.headline)}</h2><p ${wx.connected||wx.rememberedConsent?'data-ui-detail':'data-ui-essential'}>${esc(v.detail)}</p></div><div class="spaced-actions">${wx.connected?'':listenButton()}<a class="button" href="#connection">管理连接与授权</a></div></section>`+
   `<div class="live-stats"><section class="stat"><div><p>微信接收</p><strong class="live-value">${esc(v.wxLabel)}</strong><small data-ui-detail>${wx.connected?'已开启原生消息通道':'本次打开需要开启连接'}</small></div><span class="stat-icon">⌁</span></section><section class="stat"><div><p>AI 模型</p><strong class="live-value ${v.failed?'live-warning':''}">${esc(v.modelSummary)}</strong>${v.failureDetail?'<small class="live-failure-reason" data-ui-essential>'+failureText(v)+'</small>':''}<small data-ui-detail>${esc(ai.model||'尚未选择模型')}</small></div><span class="stat-icon">✧</span></section><section class="stat"><div><p>本次接收 / 原生确认回复</p><strong>${wx.received||0} / ${wx.replied||0}</strong><small>${wx.activeChats||0} 个会话处理中 · ${wx.queued||0} 条排队</small>${receiptLabel?'<small>最近发送 · '+esc(receiptLabel)+'</small>':''}</div><span class="stat-icon">↗</span></section></div>`+modelPicker()+
   `<div class="columns">${card('模型请求状态',`<p class="live-health ${v.failed?'live-warning':''}"><span>${esc(v.modelSummary)}</span>${v.failureDetail?'<span class="live-failure-detail" data-ui-essential>'+failureText(v)+'</span>':''}</p><p class="hint" data-ui-detail>${diagnostic}</p><p class="hint" data-ui-detail id="dashboardUsage">${esc(usageLine)}${v.d?.requests!==undefined?' · 实际调用 '+v.d.requests+' 次':''}</p><p class="hint" data-ui-detail>${esc(cacheLine)}。仅含本次聊天生成，图片识别与后台整理另记；命中仍计入输入token，费用按官网规则。</p><p class="hint" data-ui-detail>${v.failed?'微信接收与模型生成分别工作。模型请求失败时可能无法回复，不能把微信已连接当作模型可用。':'这里显示最近一次真实请求结果，不代表模型一直可用。刷新只读本机记录，不会发起生成或收费请求。'}</p><a class="button" href="#playground">查看 AI 设置与试聊 →</a>`)}${card('聊天授权',`<div class="mini-status"><span>回复范围</span><span>${p?.mode==='all'?'所有聊天（撤销除外）':p?'仅授权列表':'正在读取'}</span></div><div class="mini-status"><span>已授权好友 / 群聊</span><span>${priv} / ${groups}</span></div><div class="mini-status"><span>群聊触发</span><span>真正 @ 当前微信账号、叫已分配的人格名，或本群开启概率接话</span></div><p class="hint">真正 @ 指微信成员列表选中的当前账号，不按昵称或手打 @文字判断。</p><p class="hint">新聊天先发消息出现在列表，授权后从下一条开始回复。最多五个会话并行，各自单独记忆。</p><a class="button" href="#connection">添加或撤销聊天权限 →</a>`)}</div>`+
   card('日常管理',`<div class="spaced-actions"><a class="button" href="#persona">修改温迪人设</a><a class="button" href="#rules">回复规则</a><a class="button" href="#connection">${wx.connected?'查看运行状态':'开启自动回复'}</a></div><p class="hint" data-ui-essential>${esc(wx.message||'正在读取连接状态。')}</p><p class="hint" data-ui-essential>${config.paused?'回复总开关已暂停。':'回复总开关未暂停。'} 每次打开的接收计数与本地演示记录分别统计。</p>`);
 };
 bind=function(){previousBind();if(location.hash==='#overview')paintBadge();const b=$('#dashboardRefresh');if(b)b.onclick=refresh;const listen=$('#dashboardListen');if(listen)listen.onclick=startListening;for(const button of document.querySelectorAll?.('[data-model-profile]')||[])button.onclick=()=>switchModel(button.dataset.modelProfile);};
 function listenButton(){
  const locked=loading||starting||switchingModel||['connecting','stopping','cleanup_pending'].includes(wx.stage);
  return '<button class="button primary" id="dashboardListen" '+(locked?'disabled':'')+'>'+(starting?'正在开启…':!ai.hasKey?'配置 AI 后开启监听':'开启监听')+'</button>';
 }
 async function startListening(){
  if(starting||wx.connected)return;
  if(!ai.hasKey){location.hash='playground';return;}
  starting=true;render();
  try{
   const result=await bridge.wechat.action('connect-ai',{consent:wx.rememberedConsent!==true});
   if(result.state)wx=result.state;
   if(!result.ok)toast(result.message||'监听未能开启');
  }catch{toast('连接请求未完成，请刷新状态');}
  finally{starting=false;if(location.hash==='#overview')render();}
 }
 async function refresh(){if(busy||location.hash!=='#overview')return;busy=true;try{
  const results=await Promise.allSettled([bridge.wechat.action('status'),bridge.ai.action('status')]);readError=false;
  if(results[0].status==='fulfilled'&&results[0].value.ok)wx=results[0].value.state;else readError=true;
   if(results[1].status==='fulfilled'&&results[1].value.ok){const s=results[1].value.state;ai={hasKey:s.hasKey,model:s.model,lastDiagnostic:s.lastDiagnostic,savedConnections:s.savedConnections};}else readError=true;
 }finally{loading=false;busy=false;if(location.hash==='#overview')render();}}
 bridge.wechat.onStatus(next=>{wx=next;if(location.hash==='#overview'&&!busy)render();});
 window.addEventListener('hashchange',refresh);setInterval(refresh,3000);refresh();
})();

