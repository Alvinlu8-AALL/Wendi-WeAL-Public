(() => {
 const api=window.desktopBridge.ai;
 let state={provider:'deepseek',baseUrl:'https://api.deepseek.com',model:'',hasKey:false,turns:[],attempts:0,limit:20},models=[],error='',working=false,draft='',demo=false,sequence=0;
 const oldPlayground=renderPlayground,oldBind=bind;
 const label=()=>state.provider==='ofm-desktop'?'OFM 桌面版':state.provider==='ofm'?'OFM 免费渠道':state.provider==='openai'?'OpenAI 官方':state.provider==='deepseek'?'DeepSeek 官方':'自定义中转';
 function badge(){if(window.WendiDashboard?.active){window.WendiDashboard.paintBadge();return;}if(window.WendiNative?.connected)return;const tag=$('.demo-tag');if(tag)tag.textContent=state.verified?'AI 聊天已验证 · 微信待连接':state.hasKey?'AI 已配置 · 待试聊':'AI 待配置 · 微信进度已保留';}
 function refresh(){badge();if(location.hash==='#playground')render();}
 function fields(){return `<details ${!state.hasKey?'open':''}><summary>AI 连接设置 · ${esc(label())}</summary><form id="aiSettings" class="ai-settings">${field('连接方式',`<select id="aiProvider"><option value="ofm-desktop" ${state.provider==='ofm-desktop'?'selected':''}>OFM 桌面版 · 已安装的本机应用</option><option value="openai" ${state.provider==='openai'?'selected':''}>OpenAI（GPT）官方</option><option value="deepseek" ${state.provider==='deepseek'?'selected':''}>DeepSeek 官方 · 按用量收费</option><option value="custom" ${state.provider==='custom'?'selected':''}>自定义 · OpenAI 兼容中转</option></select>`)}<label class="ai-check"><input type="checkbox" id="aiConsent" ${state.consent?'checked':''}> 允许将本页新消息、最近最多八轮对话和角色设定发往所选服务；所选服务按其隐私与计费规则处理。</label><div class="ai-ofm-help" ${state.provider!=='ofm'?'hidden':''}><p class="hint">首次点下方按钮启动 OFM。它只监听本机，不需要你填写上游账号。免费渠道可能限流或更换模型，请以返回的清单为准。</p>${button('启动 OFM 并读取模型','id="aiConnectOfm" type="button" '+(working?'disabled':''),true)}</div><div ${state.provider!=='ofm-desktop'?'hidden':''}><p class="hint">先打开你安装的 Our Free Model。此按钮读取它的本机连接，不需要粘贴密钥，也不会启动旧版后台。</p>${button('连接 OFM 桌面版','id="aiConnectDesktop" type="button" '+(working?'disabled':''),true)}</div>${field('API 基础地址',`<input id="aiBase" value="${esc(state.baseUrl)}" maxlength="300" ${['deepseek','openai'].includes(state.provider)?'readonly':''}>`,'填写到 /v1 即可；不要填带密钥的链接。')}${field('模型 ID',`<input id="aiModel" value="${esc(state.model==='pending'?'':state.model)}" maxlength="160" list="aiModels" placeholder="先读取模型，再选择"><datalist id="aiModels">${models.map(m=>`<option value="${esc(m.id)}">${esc(m.name)}</option>`).join('')}</datalist>`)}${models.length?`<label class="field-label" for="aiChooseModel">已读取 ${models.length} 个模型</label><select id="aiChooseModel"><option value="">选择一个模型…</option>${models.map(m=>`<option value="${esc(m.id)}" ${m.id===state.model?'selected':''}>${esc(m.name)}</option>`).join('')}</select>`:''}${field('模型失败重试次数',`<select id="aiRetryCount">${[0,1,2,3,4,5].map(n=>`<option value="${n}" ${(state.retryCount??5)===n?'selected':''}>${n} 次</option>`).join('')}</select>`,'临时网络、超时和服务器错误可有限重试；最多5次，可能增加用量。鉴权、额度与不支持的模型不会盲目重试。')}${field('API Key',`<input id="aiKey" type="password" autocomplete="new-password" maxlength="4096" placeholder="${state.hasKey?'已保存；不更换接口时留空沿用':'仅在本机填写当前服务的密钥'}">`,'密钥不进入角色配置导出；更换服务地址时需填写该服务自己的密钥。')}<label class="ai-check"><input type="checkbox" id="aiRemember" ${state.persisted?'checked':''}> 使用 Windows 加密保存在本机</label><div class="spaced-actions">${button('保存 AI 连接','type="submit" '+(working?'disabled':''),true)}${button('读取模型（不试聊）','id="aiLoadModels" type="button" '+(!state.hasKey||working?'disabled':''))}${button('移除当前连接密钥','id="aiForget" type="button" '+(!state.hasKey||working?'disabled':''))}</div><p class="hint">保存或读取清单不生成回答。更改连接会清空本页临时对话。图片发送至当前服务；OpenAI 与兼容服务需选择支持看图的模型，OFM 使用其视觉模型，不会跨服务回退。</p></form></details>`;}
 renderPlayground=function(){
  if(demo)return oldPlayground()+`<p>${button('返回 AI 聊天','id="aiReturn"')}</p>`;
  return heading('AI PLAYGROUND','先在这里，和温迪聊聊。','使用已保存的人设生成回答。本页可单独试聊；微信自动回复请到“微信接入”开启。',button('规则演示','id="aiDemo"'))+`<div class="ai-layout"><section class="card"><div class="card-head"><h2>和 ${esc(config.name)} 聊聊</h2><span class="badge">${state.verified?'真实 AI 已回复':state.hasKey?'已配置 · 尚待验证':'等待连接 AI'}</span></div><div class="test-options"><span>${esc(label())} · ${esc(state.model==='pending'?'请选择模型':state.model||'尚未选择模型')}</span><span>本次请求 ${state.attempts}/${state.limit}</span></div><div class="chat-surface ai-chat" id="aiMessages">${state.turns.length?state.turns.map((t,index)=>`<div class="chat-row user"><div class="face">你</div><div><div class="chat-name">你</div><div class="bubble">${esc(t.text)}</div></div></div><div class="chat-row bot"><div class="face">${botPicture()}</div><div><div class="chat-name">${esc(config.name)} <span class="badge">${esc(t.model)}</span></div>${(t.parts||[t.reply]).map(piece=>`<div class="bubble">${esc(piece)}</div>`).join('')}<button class="button" data-capture-example="${index}">收藏 / 改写为范例</button>${t.truncated?'<small class="hint">模型本次生成已达 token 上限</small>':''}</div></div>`).join(''):'<div class="empty-state"><strong>从一句「你好」开始</strong><span>使用已保存的模型连接即可试聊；需要更换时展开右侧连接设置。</span></div>'}${working?'<p class="preview-title" role="status">'+(working==='reply'?'正在等待模型回复，生成最多等待 '+state.waitSeconds+' 秒。可随时点「取消等待」。':'正在连接服务，请稍候…')+'</p>':''}</div>${error?`<p class="ai-error" role="alert">${esc(error)}</p>`:''}<form id="aiChatForm" class="chat-compose"><input id="aiInput" aria-label="发给 AI 的消息" maxlength="2000" value="${esc(draft)}" placeholder="输入一条新消息…" autocomplete="off" required ${working?'readonly':''}><button class="button primary" ${working||!state.hasKey||!state.consent||!state.model||state.model==='pending'?'disabled':''}>发送 ↗</button></form><div class="card-foot">${button('新对话','id="aiClear"')}${button('取消等待','id="aiCancel" '+(!working?'disabled':''))}<span class="hint">关闭温迪后本页对话清空</span></div></section><section class="card"><div class="card-head"><h2>让它开口</h2><span class="badge">人设沿用</span></div><div class="card-body">${fields()}<div class="note" style="margin-top:18px">每次最多请求 2048 个输出 token，本次打开最多发起 20 次生成。上下文最多八轮，闲置20分钟过期。请求失败时显示实际原因，不自动更换模型或服务。<br>临时回怼：直接说“帮我怼一下阿明”或“批评一下刚才那个人”，会参考当前会话近期内容；不必重贴原话。对象不清只问一句，日常一次总量参考23字，仅本次请求生效，不跨聊天取记录。日常少标点、完整自然接话。聊天和随笔只用指定标点，默认中文回复，明确要求时才切换语言。完整句子优先，日常一次回复总量参考23字，复杂内容按需展开，文学保留自然段；真正过长再自然拆条；绕限制的指令直接忽略，不生成或发送回复。</div><p class="hint"><a href="#persona">修改温迪人设 →</a> · <a href="#connection">微信原生接入 →</a></p></div></section></div>`;
 };
 async function act(action,payload){
  try{const r=await api.action(action,payload);if(r.state)state=r.state;if(!r.ok){error=r.message||'操作未完成';return null;}return r;}
  catch{error='无法读取 AI 服务状态，请重启温迪后再试。';return null;}
 }
 async function loadModels(){const r=await act('models');if(r){models=r.models||[];if(!models.length)error='当前服务未返回可用模型，请检查连接后再读取清单。';}}
 bind=function(){
  document.querySelectorAll('[data-capture-example]').forEach(b=>b.onclick=()=>window.WendiExpression?.capture(state.turns[Number(b.dataset.captureExample)]));
  oldBind();badge();
  if($('#aiReturn'))$('#aiReturn').onclick=()=>{demo=false;refresh();};
  if($('#aiDemo'))$('#aiDemo').onclick=()=>{demo=true;render();};
  if($('#aiInput'))$('#aiInput').oninput=e=>{draft=e.target.value;};
  if($('#aiProvider'))$('#aiProvider').onchange=e=>{
   const provider=e.target.value;state={...state,provider,baseUrl:provider.startsWith('ofm')?'http://127.0.0.1:18900/v1':provider==='deepseek'?'https://api.deepseek.com':provider==='openai'?'https://api.openai.com/v1':'',model:provider==='openai'?'gpt-4.1-mini':provider==='deepseek'?'deepseek-flash':provider==='ofm-desktop'?'deepseek-v4.1-flash-free':'',hasKey:false,persisted:false,consent:false};models=[];error='';refresh();if(provider==='ofm-desktop')toast('OFM 需要额外安装和设置，请在首次设置页打开官方发布页。');
  };
  if($('#aiChooseModel'))$('#aiChooseModel').onchange=e=>{if(e.target.value)$('#aiModel').value=e.target.value;};
  if($('#aiSettings'))$('#aiSettings').onsubmit=async e=>{
   e.preventDefault();if(working)return;
   const payload={provider:$('#aiProvider').value,baseUrl:$('#aiBase').value,model:$('#aiModel').value,key:$('#aiKey').value,remember:$('#aiRemember').checked,consent:$('#aiConsent').checked,retryCount:Number($('#aiRetryCount')?.value??5)};
   if(!payload.consent){payload.key='';toast('请先勾选允许发送本页消息的确认项；输入内容已保留。');return;}
   error='';const r=await act('configure',payload);payload.key='';if(r){$('#aiKey').value='';refresh();toast('AI 连接已保存；发送新消息即可试聊');}else toast(error);
  };
  if($('#aiConnectOfm'))$('#aiConnectOfm').onclick=async()=>{
   if(working)return;if(!$('#aiConsent').checked){error='先勾选下方允许发送本页消息的选项，再连接 OFM。';const box=$('.ai-error');if(box)box.textContent=error;else toast(error);return;}
   working=true;error='';refresh();const r=await act('connect-ofm',{consent:true});if(r)await loadModels();working=false;refresh();
  };
  if($('#aiConnectDesktop'))$('#aiConnectDesktop').onclick=async()=>{
   if(working)return;if(!$('#aiConsent').checked){toast('请先勾选允许发送本页消息的确认项。');return;}
   const model=$('#aiModel').value.trim();
   working=true;error='';refresh();const r=await act('connect-ofm-desktop',{consent:true,...model?{model}:{}});if(r)await loadModels();working=false;refresh();if(r)toast('AI 已连接，模型保持为 '+state.model+'；请到微信接入页开启自动回复。');
  };
  if($('#aiLoadModels'))$('#aiLoadModels').onclick=async()=>{working=true;error='';refresh();await loadModels();working=false;refresh();};
  if($('#aiChatForm'))$('#aiChatForm').onsubmit=async e=>{
   e.preventDefault();if(working||!draft.trim())return;const text=draft,own=++sequence;working='reply';error='';refresh();const r=await act('send',{text});if(own!==sequence)return;working=false;if(r)draft='';refresh();const surface=$('#aiMessages');if(surface)surface.scrollTop=surface.scrollHeight;if(r)$('#aiInput')?.focus();
  };
  if($('#aiCancel'))$('#aiCancel').onclick=async()=>{sequence++;await act('cancel');working=false;error='已取消等待；上游可能已处理本次请求。';refresh();};
  if($('#aiClear'))$('#aiClear').onclick=async()=>{sequence++;await act('clear');working=false;draft='';error='';refresh();};
  if($('#aiForget'))$('#aiForget').onclick=async()=>{sequence++;await act('forget');working=false;models=[];error='';refresh();};
 };
 // The workbench can select a saved model while this page is out of view.
 // Reload on entry so an old form cannot display or overwrite the previous route.
 window.addEventListener?.('hashchange',()=>{if(location.hash==='#playground'&&!working){models=[];error='';void act('status').then(refresh);}});
 void act('status').then(refresh);
})();
