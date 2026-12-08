function renderPublicSetup(){return window.renderPublicSetup?.()||'正在准备首次设置…';}
function renderMedia(){return heading('MEDIA LIBRARY','素材库','正在读取本机素材');}
const KEY='weidu-bot-studio-v1';
const defaults={name:'小未',role:'一个温柔、有一点俏皮的 AI 好友。喜欢认真听人说话，回答自然、简洁，不假装自己是真人。',greeting:'你好呀，我是{name}，你的 AI 好友。有什么想聊的，尽管 @我～',style:'friendly',privateReply:true,groupReply:true,mentionOnly:true,quoteReply:true,paused:false,groups:'测试群',maxLength:300,smallBubbles:false,webSearchEnabled:true,personaSaved:false};
let config={...defaults},history=[],storageOK=true,mode='group';
try{const saved=JSON.parse(window.desktopState||'null');if(saved){config={...defaults,...cleanConfig(saved.config)};history=Array.isArray(saved.history)?saved.history.filter(x=>x&&typeof x.text==='string'&&typeof x.reply==='string').slice(-100):[];}}catch(e){storageOK=false;}
const $=s=>document.querySelector(s);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const titles={setup: '首次设置',runtimeLog:'运行日志',replyPrompt:'回复规则提示词',appearance:'外观设置',overview:'工作台',persona:'角色与人设',rules:'回复规则',playground:'聊天测试',connection:'微信接入',activity:'测试记录',expression:'语料库',memory:'记忆管理',sources:'公开资料',media:'素材库',help:'功能检索',music:'QQ音乐'};
function cleanConfig(raw){const o={};if(!raw||typeof raw!=='object')return o;for(const k of ['personaId','name','role','greeting','groups','ventiRevision','comebackRevision','comebackNaturalRevision','communicationRevision','punctuationLanguageRevision','nativeScope'])if(typeof raw[k]==='string')o[k]=raw[k].slice(0,k==='name'?20:k==='role'?200000:5000);for(const k of ['privateReply','groupReply','mentionOnly','quoteReply','paused','personaSaved','naturalDialogue','smallBubbles','webSearchEnabled'])if(typeof raw[k]==='boolean')o[k]=raw[k];if(Array.isArray(raw.promptLayout)&&raw.promptLayout.length<=2048&&raw.promptLayout.every(Number.isSafeInteger))o.promptLayout=raw.promptLayout;if(['friendly','concise','playful'].includes(raw.style))o.style=raw.style;if(Number.isInteger(raw.maxLength)&&raw.maxLength>=50&&raw.maxLength<=2000)o.maxLength=raw.maxLength;return o;}
async function persist(){try{await window.desktopBridge.postMessage({action:'save',payload:JSON.stringify({config,history})});storageOK=true;return true;}catch(e){storageOK=false;toast('保存失败：'+(e.message||'请检查数据文件夹权限'));return false;}}
let guideTarget=null,guideQuery='';
let personaCreating=false;
let timer;function toast(s){$('#toast').textContent=s;$('#toast').classList.add('visible');clearTimeout(timer);timer=setTimeout(()=>$('#toast').classList.remove('visible'),3000);}
function heading(k,title,sub,action=''){return `<div class="page-heading"><div><div class="eyebrow">${k}</div><h1>${title}</h1><p>${sub}</p></div>${action}</div>`;}
function button(text,attrs='',primary=false){return `<button class="button ${primary?'primary':''}" ${attrs}>${text}</button>`;}
function card(title,body,extra='',foot=''){return `<section class="card"><div class="card-head"><h2>${title}</h2>${extra}</div><div class="card-body">${body}</div>${foot}</section>`;}
function field(label,input,hint=''){return `<div class="field"><label class="field-label" for="${input.match(/id="([^"]+)"/)?.[1]||''}">${label}</label>${input}${hint?`<p class="hint">${hint}</p>`:''}</div>`;}
function toggle(k,title,description){return `<div class="switch-row" id="rule-${k}"><div><h3>${title}</h3><p>${description}</p></div><label class="toggle"><input type="checkbox" name="${k}" ${config[k]?'checked':''} aria-label="${title}"><span></span></label></div>`;}
function syncName(){document.querySelectorAll('[data-bot-name]').forEach(el=>el.textContent='温迪');document.title='温迪 公开版';}
function botPicture(){return '<img src="bot-icon.png" alt="" class="bot-portrait">';}
function intro(view=config){return view.greeting.replaceAll('{name}',view.name);}
function preview(view=config){return `<div class="preview"><div class="preview-title">我的测试群 · 微信效果预览</div><div class="chat-row user"><div class="face">友</div><div><div class="chat-name">群里的朋友</div><div class="bubble">@${esc(view.name)} 给新来的打声招呼</div></div></div><div class="chat-row bot"><div class="face">${botPicture()}</div><div><div class="chat-name">${esc(view.name)} <span class="badge">AI</span></div><div class="bubble">${esc(intro(view))}</div>${view.quoteReply?`<div class="quote">群里的朋友：@${esc(view.name)} 给新来的打声招呼</div>`:''}</div></div></div>`;}
function renderOverview(){return heading('YOUR BOT, YOUR WAY','给 AI 一个微信好友位。','从人设到回复规则，在这里慢慢把它变成你想要的样子。',`<a class="button" href="#playground">▷ 测试一下</a>`)+`<section class="hero"><div class="avatar">${botPicture()}</div><div><h2>温迪，等待第一次上线</h2><p>角色已就位。下一步，让它和微信里的朋友见面。</p></div><a class="button" href="#connection">设置微信接入 ↗</a></section><div class="stats"><div class="stat"><div><p>微信连接</p><strong style="font-size:20px">未连接</strong><small>等待验证账号与消息接入</small></div><span class="stat-icon">⌁</span></div><div class="stat"><div><p>本地测试次数</p><strong>${history.length.toString().padStart(2,'0')}</strong><small>仅统计本机应用演示</small></div><span class="stat-icon">◷</span></div><div class="stat"><div><p>群聊触发方式</p><strong style="font-size:20px">${config.groupReply?'点名或按群概率':'已关闭'}</strong><small>${config.paused?'回复规则已暂停':'可在回复规则中调整'}</small></div><span class="stat-icon">@</span></div></div><div class="columns">${card('让你的 Bot 准备好',`<div class="step"><span class="step-num ${config.personaSaved?'complete':''}">${config.personaSaved?'✓':'1'}</span><div><h3>赋予它一个角色</h3><p>设置名字、性格与打招呼的方式</p></div><a href="#persona">${config.personaSaved?'修改':'去设置'} →</a></div><div class="step"><span class="step-num ${history.length?'complete':''}">${history.length?'✓':'2'}</span><div><h3>试着和它说句话</h3><p>用本地演示检查 @触发与回复规则</p></div><a href="#playground">去测试 →</a></div><div class="step"><span class="step-num">3</span><div><h3>连接专用微信号</h3><p>验证私聊和群聊消息能否收发</p></div><a href="#connection">查看步骤 →</a></div>`,`<small>开始前的 3 件小事</small>`)}<section class="card"><div class="card-head"><h2>它在群里，会是这样</h2><span class="badge">示意预览</span></div>${preview()}<div class="card-foot"><span>预览使用固定文案，不调用模型</span><a class="text-link" href="#persona">修改人设 →</a></div></section></div><div class="section-label"><h2>日常维护，简单一点</h2><small>把常用操作放在手边</small></div><div class="quick-grid"><a href="#persona" class="quick"><span class="symbol">✧</span><div><h3>调整角色人设</h3><p>让它用你喜欢的方式说话</p></div><span class="arrow">↗</span></a><a href="#rules" class="quick"><span class="symbol">☷</span><div><h3>管理回复规则</h3><p>决定在哪里、什么时候回复</p></div><span class="arrow">↗</span></a><button id="exportQuick" class="quick"><span class="symbol">↥</span><div style="text-align:left"><h3>备份 Bot 配置</h3><p>导出人设和规则，留一份备份</p></div><span class="arrow">↗</span></button></div>`;}
function renderPersonaBody(view,isNew=false){const config=view;const parts=window.WendiPromptFields.fields(view);return heading('PERSONALITY','先认识一下，它是谁。','名字、语气、性格。让每一句回复，都带一点它自己的样子。')+`<form id="${isNew?'newPersonaForm':'personaForm'}"><div class="form-layout">${card('角色设定',field('Bot 名称',`<input id="botName" name="name" value="${esc(config.name)}" maxlength="20" required>`,'用于后台预览；微信昵称需在微信 App 中单独修改。')+field('人格提示词',`<textarea id="botRole" name="role" rows="10" maxlength="200000" required>
${esc(parts.persona)}</textarea>`,'身份、经历、性格和关系。')+(isNew?'':'<button class="button" id="restorePrompt" type="button">载入此人格原稿</button>')+field('说话风格',`<select id="botStyle" name="style"><option value="friendly" ${config.style==='friendly'?'selected':''}>温柔自然 · 像朋友一样</option><option value="concise" ${config.style==='concise'?'selected':''}>简洁直接 · 先说重点</option><option value="playful" ${config.style==='playful'?'selected':''}>轻松俏皮 · 多一点趣味</option></select>`)+field('打招呼的文案',`<textarea id="botGreeting" name="greeting" rows="3" maxlength="2000" ${isNew?'':'required'}>${esc(config.greeting)}</textarea>`,'用 {name} 自动替换成 Bot 名称。此文案也用于本地演示。'))}<div class="stack"><section class="card"><div class="card-head"><h2>微信对话预览</h2><span class="badge">${isNew?'新建预览':'已保存配置'}</span></div>${preview(config)}</section>${card('人设怎么写？',`<p class="tip-title">把它当作一个新朋友来介绍</p><ul class="tips"><li>它叫什么，是什么样的性格？</li><li>回答要简短，还是仔细解释？</li><li>不知道时，是否直接说不知道？</li><li>明确它是 AI，避免冒充真人。</li></ul>`)}</div></div><div class="save-bar"><span class="saved-label">配置仅保存在本机应用，可导出备份</span>${button(isNew?'创建人格':'保存角色设定','type="submit"',true)}</div></form>`;}
function personaEdit(base,text){
 const existing=window.WendiPromptFields.fields(base);
 if(window.WendiPromptFields.normal(existing.persona)===text)return {role:base.role,promptLayout:base.promptLayout};
 return {role:text,promptLayout:text?[text.length]:[]};
}

let sharedRulesDraft=null;
function renderSharedRules(){
 return heading('REPLY PROMPT','回复规则提示词','所有人格共用。保存后，下一次试聊和微信回复会使用新规则。')+
 '<form id="sharedPromptForm">'+card('通用回复规则',field('回复规则提示词','<textarea id="sharedPromptText" rows="22" maxlength="200000" disabled></textarea>','开发者识别、隐私、长度、标点和回复方式。'))+
 '<div class="save-bar"><span id="sharedStatus" role="status"></span>'+button('保存通用规则','type="submit" disabled',true)+'</div></form>';
}
async function bindSharedRules(){
 const form=$('#sharedPromptForm');if(!form)return;
 const input=form.querySelector('textarea'),save=form.querySelector('button[type=submit]'),status=form.querySelector('[role=status]');
 const api=window.desktopBridge.personas;
 try{
  const result=await api.action('getSharedRules');if(!result.ok)throw Error(result.message);
  if(!form.isConnected)return;
  const original=sharedRulesDraft?.original??result.text;
  input.value=sharedRulesDraft?.text??result.text;input.disabled=false;save.disabled=false;
  input.oninput=()=>{sharedRulesDraft={original,text:input.value};};
  form.onsubmit=async event=>{
   event.preventDefault();save.disabled=true;input.readOnly=true;
   const text=window.WendiPromptFields.normal(original)===input.value?original:input.value;
   try{const result=await api.action('saveSharedRules',{text,original});if(!result.ok)throw Error(result.message);
    sharedRulesDraft=null;if(form.isConnected){render();toast('通用回复规则已保存');}
   }catch(e){status.textContent=e.message;}finally{save.disabled=false;input.readOnly=false;}
  };
 }catch(e){status.textContent=e.message;}
}
function renderRules(){return heading('CONVERSATION RULES','什么时候开口，由你决定。','先从私聊直答、群聊 @回复开始，让它自然地参与对话。')+`<form id="rulesForm"><div class="form-layout"><div class="stack">${card('消息触发','<p class="hint" id="groupMentionHelp">'+"在微信输入 @ 后，从群成员列表选中当前登录的机器人账号。按账号 ID 判断，改昵称也有效；手打 @文字、@其他人或@所有人均不算。叫已分配的人格名和本群概率接话是独立触发方式。"+'</p>'+toggle('privateReply','私聊自动回复','收到其他人的新私聊时直接回复。')+toggle('groupReply','启用群聊回复','在允许的群里回复。普通消息的接话概率在微信接入的群聊授权列表逐群设置。')+toggle('mentionOnly','本地预览仅在被提及时回复','微信实聊按真正 @ 当前账号、叫人格名字和本群概率设置触发。')+toggle('quoteReply','显示引用效果','仅控制本地预览的引用样式。微信原生引用状态和规则请到“微信接入 → 微信原生引用”查看。'))}${card('实时联网查询',toggle('webSearchEnabled','按需查询最新公开消息','需要当前连接支持联网查询。温迪按问题意思决定是否联网，新闻、最新进展等会查来源；普通聊天不必查。每轮最多一次联网任务，查证后自然分享真实来源链接，必要时说明事件日期。搜索本身按当前官方说明不另收费，模型处理资料会消耗 token。失败或资料过旧时说明未核实；不能保证覆盖刚发生的所有事情。仅提炼公开主题，不把私人聊天作为检索词。'))}${card('回复气泡',toggle('smallBubbles','小气泡发送','开启后，纯文字概念解释和闲聊可以在自然停顿处分条。含公式的讲解按约 150 字分条，优先保留完整句子和公式。建议、计划和代码沿用常规排版。关闭后，闲聊和纯文字解释恢复常规排版。保存后生效。'))}${card('测试群与回复长度',field('允许回复的群名',`<textarea id="groups" name="groups" rows="3" maxlength="2000">${esc(config.groups)}</textarea>`,'仅用于本地演示；原生接入作用于已加入的群，按真正 @ 当前账号、叫人格名字或本群概率接话设置触发。')+field('本地固定示例最大字数',`<input id="maxLength" name="maxLength" type="number" min="50" max="2000" required value="${config.maxLength}">`,'仅本地固定示例使用。真实 AI：完整句子优先，日常一次回复总量参考23字，复杂内容按需展开。文学按内容自然展开，过长才按完整句子或停顿分条，不用省略号硬截；近期上下文与长期记忆可在“记忆管理”调整；群聊同时参考本群近期多人对话。发送“清空上下文”可重新开始，群内只清空该发言人的独立上下文。'))}</div><div class="stack">${card('回复总开关',toggle('paused','暂停所有回复','保存后暂停本地演示及微信自动回复。'))}<div class="note">“私聊自动回复”和“暂停所有回复”也控制真实微信自动回复。原生微信最多五个会话并行，每个会话分别记忆，同一会话按顺序回复。</div>${card('推荐的第一版规则',`<ul class="tips"><li>私聊：直接回复。</li><li>群聊：真正 @ 当前账号；叫人格名和本群概率另行触发。</li><li>先只启用一个测试群。</li><li>每个私聊与群聊分别维护上下文。</li></ul>`)}</div></div><div class="save-bar"><span class="saved-label">保存后，去聊天测试检查触发效果</span>${button('保存回复规则','type="submit"',true)}</div></form>`;}
function renderPlayground(){return heading('PLAYGROUND','发一句，看看会发生什么。','这里使用固定示例文案检查规则，不会发送微信消息，也不会调用真实 AI。',button('清空当前对话','id="clearChat"'))+`<div class="form-layout"><section class="card"><div class="card-head"><h2>和 ${esc(config.name)} 聊聊</h2><div class="segmented"><button type="button" data-mode="group" class="${mode==='group'?'active':''}">群聊测试</button><button type="button" data-mode="private" class="${mode==='private'?'active':''}">私聊测试</button></div></div><div class="test-options"><span id="modeDescription">${mode==='group'?'测试群：'+esc(config.groups.trim().split('\n')[0]||'未设置'):'测试好友：你'}</span><label><input id="mentionCheck" type="checkbox" checked ${mode==='private'?'disabled':''}>模拟真正的 @提及</label><span class="chip">固定文案演示</span></div><div class="chat-surface" id="chatMessages"><div class="empty-state"><strong>从一句「你好」开始</strong><span>试试 @提及，以及不 @时是否保持安静。</span></div></div><form class="chat-compose" id="chatForm"><input id="chatInput" maxlength="2000" placeholder="输入一条测试消息…" aria-label="测试消息" autocomplete="off" required><button class="button primary" type="submit">发送 ↗</button></form></section><div class="stack">${card('灵感，从这里开始',`<p class="hint">点击填入示例，再按发送。勾选上方 @提及可模拟微信里的真实提及。</p><button class="sample" data-sample="给新来的打声招呼">给新来的打声招呼 ↗</button><button class="sample" data-sample="你是谁呀？">你是谁呀？ ↗</button><button class="sample" data-sample="今天有什么有趣的事情？">今天有什么有趣的事情？ ↗</button>`)}${card('当前生效规则',`<div class="mini-status"><span>私聊回复</span><span>${config.privateReply?'开启':'关闭'}</span></div><div class="mini-status"><span>群聊回复</span><span>${config.groupReply?'开启':'关闭'}</span></div><div class="mini-status"><span>群聊触发</span><span>${config.groupReply?'点名或按群概率':'已关闭'}</span></div><div class="mini-status"><span>全局暂停</span><span>${config.paused?'已暂停':'未暂停'}</span></div><div class="mini-status"><span>演示模式</span><span>不调用模型</span></div>`)}<div class="note">本页只演示触发规则。返回真实试聊可使用已配置的模型回答问题。</div></div></div>`;}
function renderConnection(){return heading('WECHAT CONNECTION','给它一个真正的微信号。','使用一个专门的新账号，先完成小范围的私聊与群聊测试。')+`<div class="form-layout"><div class="stack">${card('普通微信号',`<div class="connection-main"><div class="connection-icon">⌁</div><div><h2>等待连接专用账号</h2><p>请在 Windows 微信登录温迪小号，再通过连接面板开启监听。</p><div style="margin-top:18px">${button('查看接入步骤','id="openGuide"',true)}</div></div></div>`,`<span class="status-pill">尚未接入</span>`)}${card('接入前的准备',`<ol class="checklist"><li><b>01</b><div>使用官方微信 App 注册新账号<br><small class="hint">注册及身份验证需要你本人完成。</small></div></li><li><b>02</b><div>添加测试好友并创建测试群<br><small class="hint">先只验证一位好友和一个群。</small></div></li><li><b>03</b><div>确认可用的消息接入方案<br><small class="hint">新号不保证支持网页登录，需核实系统、版本与账号限制。</small></div></li><li><b>04</b><div>运行消息服务，再连接 AI 模型<br><small class="hint">依次验证接收、触发、生成、发送四个步骤。</small></div></li></ol>`)}</div><div class="stack">${card('服务状态',`<div class="mini-status"><span>微信消息服务</span><span>未连接</span></div><div class="mini-status"><span>AI 模型</span><span>未连接</span></div><div class="mini-status"><span>配置存储</span><span>${storageOK?'本机应用':'保存不可用'}</span></div><div class="mini-status"><span>真实微信消息</span><span>尚无数据</span></div>`)}<div class="note">个人号自动化接入可能遇到登录限制及账号受限风险，需先验证可行性。此应用不会要求输入微信密码、验证码或模型密钥。</div>${card('配置备份',`<p class="hint" style="margin-top:0;margin-bottom:17px">导出角色与规则，换电脑前留一份备份。备份不包含聊天测试记录。</p><div class="spaced-actions">${button('导出配置','id="exportConfig"')}${button('导入配置','id="importConfig"')}</div>`)}</div></div>`;}
function renderActivity(){return heading('LOCAL ACTIVITY','每次测试，都有迹可循。','只展示本机应用中的演示记录，不包含任何真实微信聊天。',button('清空测试记录','id="clearHistory"'))+card('本地测试记录',history.length?history.slice().reverse().map(h=>`<div class="activity-item"><div class="meta"><span>${h.mode==='group'?'群聊':'私聊'} · ${h.responded?'已回复（示例）':'未触发'}</span><span>${esc(new Date(h.time).toLocaleString('zh-CN'))}</span></div><p>${esc(h.text)}</p><p class="reply">${esc(h.reply)}</p></div>`).join(''):'<div class="empty-state"><strong>还没有测试记录</strong>先到聊天测试发送第一条消息吧。<p><a href="#playground" class="text-link">去测试 →</a></p></div>',`<span class="badge">${history.length} 条 · 最多保留 100 条</span>`);}
let lastMotionPage=null, lastActivityTime=null;
function initializeSidebarGroups(){
 const groups=[...document.querySelectorAll('#nav details[data-nav-group]')];
 if(!groups.length)return;
 const key='wendi.sidebar.closed-groups.v1';
 let closed=[];
 try{
  const saved=JSON.parse(window.localStorage.getItem(key));
  if(Array.isArray(saved))closed=saved;
 }catch{/* The navigation also works when storage is unavailable. */}
 for(const group of groups){
  group.open=!closed.includes(group.dataset.navGroup);
  group.addEventListener('toggle',()=>{
   const value=JSON.stringify(groups.filter(item=>!item.open).map(item=>item.dataset.navGroup));
   try{
    if(window.localStorage.getItem(key)!==value)window.localStorage.setItem(key,value);
   }catch{/* Keep the current window's choices in the DOM. */}
  });
 }
}
function syncSidebarPage(page){
 for(const link of document.querySelectorAll('#nav a[data-page]')){
  const selected=link.dataset.page===page;
  link.classList.toggle('active',selected);
  if(selected){
   link.setAttribute('aria-current','page');
   // A deep link reveals its destination. Status refreshes respect a manual collapse.
   const group=link.closest('details');
   if(group&&page!==lastMotionPage&&!group.open)group.open=true;
  }else if(link.hasAttribute('aria-current')){
   link.removeAttribute('aria-current');
  }
 }
}
function animateView(page){
 const previous=lastMotionPage;
 lastMotionPage=page;
 const activityTime=page==='activity'?history.at(-1)?.time:null;
 const freshActivity=page==='activity'&&previous===page&&activityTime!=null&&activityTime!==lastActivityTime;
 lastActivityTime=activityTime;
 if(matchMedia('(prefers-reduced-motion: reduce)').matches)return;
 const content=document.querySelector('#content');
 if(page!==previous){
  content.getAnimations().forEach(animation=>animation.cancel());
  content.animate([{opacity:.45},{opacity:1}],{duration:240,easing:'ease-out'});
  const nav=document.querySelector('.sidebar nav');
  const from=previous&&nav?.querySelector('[data-page="'+previous+'"]');
  const to=nav?.querySelector('a.active');
  nav?.querySelectorAll('.nav-travel').forEach(el=>el.remove());
  if(from&&to&&from!==to&&from.getClientRects().length&&to.getClientRects().length){
   const delta=from.getBoundingClientRect().top-to.getBoundingClientRect().top;
   const marker=document.createElement('i');marker.className='nav-travel';marker.setAttribute('aria-hidden','true');to.append(marker);
   const movement=marker.animate([{transform:'translateY('+delta+'px)'},{transform:'translateY(0)'}],{duration:320,easing:'cubic-bezier(.2,.75,.2,1)'});
   movement.finished.then(()=>marker.remove(),()=>marker.remove());
  }
 }else if(freshActivity){content.querySelector('.activity-item')?.classList.add('fresh-activity');}
}
function render(){const rawPage=location.hash.slice(1),page=rawPage==='personas'?'persona':rawPage;const p=titles[page]?page:'overview';$('#pageLabel').textContent=titles[p];syncSidebarPage(p);$('#content').innerHTML=({setup:renderPublicSetup,appearance:()=>window.WendiAppearance.render(),overview:renderOverview,persona:renderPersona,replyPrompt:renderSharedRules,rules:renderRules,playground:renderPlayground,connection:renderConnection,runtimeLog:window.WendiRuntimeLog.render,activity:renderActivity,expression:renderExpression,memory:renderMemory,sources:renderSources,media:renderMedia,help:renderGuide,music:renderMusic})[p]();syncName();bind();window.WendiRuntimeLog.mount();positionGuide(p);animateView(p);}
function bind(){void bindSharedRules();window.WendiAppearance?.bind();bindGuide();bindPersonas();bindPersonaAssignments();const restore=$('#restorePrompt');if(restore)restore.onclick=async()=>{
 const form=restore.form;
 if(!confirm('载入此人格原稿？点击保存后生效。'))return;
 try{const result=await window.desktopBridge.personas.action('originalPrompt',{id:config.personaId});if(!result.ok)throw Error(result.message);
 const parts=window.WendiPromptFields.fields(result.prompt);form.promptBase=result.prompt;
 form.elements.role.value=parts.persona;
 form.elements.role.dispatchEvent(new Event('input'));
 }catch(e){toast(e.message);}
};const roleInput=$('#botRole');if(roleInput){const count=document.createElement('small');count.id='roleCount';count.className='saved-label';count.setAttribute('aria-live','polite');roleInput.after(count);const update=()=>count.textContent=roleInput.value.length.toLocaleString()+' / 200,000 字符';roleInput.addEventListener('input',update);update();}const persona=$('#personaForm');if(persona)persona.addEventListener('submit',async e=>{e.preventDefault();const f=new FormData(persona);const name=String(f.get('name')).trim();if(!name){toast('请填写 Bot 名称');return;}let prompt;try{prompt=personaEdit(persona.promptBase||config,String(f.get('role')));}catch(e){toast(e.message);return;}const previous=config;config={...config,name,...prompt,greeting:String(f.get('greeting')),style:f.get('style'),personaSaved:true};const ok=await persist();if(!ok){config=previous;return;}render();if(ok)toast('角色设定已保存到本机应用');});const rules=$('#rulesForm');if(rules)rules.addEventListener('submit',async e=>{e.preventDefault();const f=new FormData(rules);for(const k of ['privateReply','groupReply','mentionOnly','quoteReply','paused','smallBubbles','webSearchEnabled'])config[k]=f.has(k);config.groups=String(f.get('groups')).trim();config.maxLength=Number(f.get('maxLength'));const ok=await persist();render();if(ok)toast('回复规则已保存到本机应用');});document.querySelectorAll('[data-mode]').forEach(b=>b.onclick=()=>{mode=b.dataset.mode;render();});document.querySelectorAll('[data-sample]').forEach(b=>b.onclick=()=>{$('#chatInput').value=b.dataset.sample;$('#chatInput').focus();});if($('#chatForm'))$('#chatForm').onsubmit=sendTest;for(const id of ['exportConfig','exportQuick'])if($('#'+id))$('#'+id).onclick=exportConfig;if($('#importConfig'))$('#importConfig').onclick=importNativeConfig;if($('#openGuide'))$('#openGuide').onclick=()=>$('#guide').showModal();if($('#clearChat'))$('#clearChat').onclick=()=>{$('#chatMessages').innerHTML='<div class="empty-state"><strong>当前对话已清空</strong>历史记录仍可在测试记录中查看。</div>';};if($('#clearHistory'))$('#clearHistory').onclick=async ()=>{if(!history.length){toast('暂无需要清空的记录');return;}if(confirm('清空本机应用中的全部测试记录？')){history=[];await persist();render();toast('测试记录已清空');}};}
async function sendTest(e){e.preventDefault();const input=$('#chatInput'),text=input.value.trim();if(!text)return;const mention=mode==='group'&&$('#mentionCheck').checked;const display=mention?'@'+config.name+' '+text:text;let reason='';if(config.paused)reason='全局回复已暂停';else if(mode==='private'&&!config.privateReply)reason='私聊回复已关闭';else if(mode==='group'&&!config.groupReply)reason='群聊回复已关闭';else if(mode==='group'&&!config.groups.trim())reason='尚未设置允许回复的测试群';else if(mode==='group'&&config.mentionOnly&&!mention)reason='未被 @，保持安静';let reply='';if(reason)reply=reason;else if(/招呼|你好|hello|嗨/i.test(text))reply=intro();else if(/谁|名字|介绍/.test(text))reply=`我是${config.name}。这是一条用于检查触发规则的固定示例。`;else reply=config.style==='concise'?'这是一条固定示例回复。当前只测试消息触发规则，不调用已配置的模型。':config.style==='playful'?'收到你的消息啦～这次先练习接话！这是一条固定示例回复，不代表真实模型的回答。':'我收到你的消息啦。这是一条固定示例回复，返回真实试聊即可根据你的问题生成回答。';if(!reason)reply=reply.slice(0,config.maxLength);const surface=$('#chatMessages');if($('.empty-state'))surface.innerHTML='';surface.insertAdjacentHTML('beforeend',`<div class="chat-row user"><div class="face">你</div><div><div class="chat-name">你 · ${mode==='group'?'群聊测试':'私聊测试'}</div><div class="bubble">${esc(display)}</div></div></div>${reason?`<div class="preview-title">${esc(reason)} · 未生成回复</div>`:`<div class="chat-row bot"><div class="face">${botPicture()}</div><div><div class="chat-name">${esc(config.name)} <span class="badge">固定示例</span></div><div class="bubble">${esc(reply)}</div>${config.quoteReply&&mode==='group'?`<div class="quote">你：${esc(display)}</div>`:''}</div></div>`}`);history.push({time:new Date().toISOString(),mode,text:display,reply,responded:!reason});history=history.slice(-100);await persist();input.value='';surface.scrollTop=surface.scrollHeight;}
async function exportConfig(){try{const saved=await window.desktopBridge.postMessage({action:'export',payload:JSON.stringify({version:1,config},null,2)});if(saved)toast('配置已导出');}catch(e){toast('导出失败：'+(e.message||'无法写入文件'));}}
async function importNativeConfig(){try{const payload=await window.desktopBridge.postMessage({action:'import'});if(!payload)return;const raw=JSON.parse(payload);if(raw.version!==1||!raw.config||typeof raw.config.name!=='string'||!raw.config.name.trim())throw Error('请选择本应用导出的配置文件');if(!confirm('用此文件覆盖当前角色和规则？测试记录会保留。'))return;config={...defaults,...cleanConfig(raw.config)};if(await persist()){render();toast('配置已导入');}}catch(e){toast('导入失败：'+(e.message||'文件格式不正确'));}}
initializeSidebarGroups();
$('#exportTop').onclick=exportConfig;$('#closeGuide').onclick=()=>$('#guide').close();$('#guideDone').onclick=()=>$('#guide').close();for(const event of ['pointerdown','wheel','keydown'])window.addEventListener(event,abandonGuide,{passive:true,capture:true});window.addEventListener('hashchange',render);render();

function renderExpression(){return heading("EXPRESSION","表达调教","正在读取范例库…");}

function renderMemory(){return heading("MEMORY","记忆管理","正在读取…");}

function renderSources(){return heading("PUBLIC SOURCES","公开资料库","正在读取资料…");}



function guideSearchText(value){
 return String(value||'').normalize('NFKC').toLowerCase().trim();
}
function guideQueryParts(value){
 const text=guideSearchText(value);
 const clean=text.replace(/温迪|请问|能不能|我想|我可以|在哪[里儿]?|怎么(?:才能)?|如何|有没有|想知道|知道|为什么|帮我/gu,' ');
 const parts=clean.split(/(阿洛娜|群聊|群友|私聊|微信|学习|讲话|说话|聊天记录|清空|没收到|链接|接话|气泡|多少条|点歌|权限|音乐|引用|开关|进度|来源)/u);
 const stop=/^(?:我|让|的|能|是|在|把|吗|呢|了|会|被|进去|要|到|又|它|他|个|一下|哪|想|看|查|该|才|就|还|有|去|做)$/u;
 const words=[];
 for(const [i,part] of parts.entries()){
  if(!part.trim())continue;
  if(i%2===1){words.push(part);continue;}
  for(const token of guideSegmenter().segment(part))if(token.isWordLike&&!stop.test(token.segment))words.push(token.segment);
 }
 return {text,words:[...new Set(words)]};
}
function guideSegmenter(){
 return guideSegmenter.instance||(guideSegmenter.instance=new Intl.Segmenter('zh-CN',{granularity:'word'}));
}
function guideScore(query,title,keywords,content){
 if(!query.text)return 1;
 const phrase=query.text,words=query.words.length?query.words:[phrase];
 if(!words.every(w=>content.includes(w)))return 0;
 const phraseScore=title.includes(phrase)?100:keywords.includes(phrase)?65:content.includes(phrase)?35:0;
 return 1+phraseScore+words.reduce((s,w)=>s+(title.includes(w)?12:keywords.includes(w)?7:1),0);
}
function applyGuideSearch(){
 const input=$('#guideSearch');if(!input)return;
 guideQuery=input.value;const query=guideQueryParts(guideQuery);
 const rows=[...document.querySelectorAll('[data-guide-card]')].map((el,index)=>{
  const d=el.dataset,localName=window.WendiAppearance?.t(d.guideName||'')||'',searchName=(d.guideName+' '+localName).toLowerCase(),score=guideScore(query,searchName,d.guideTags||'',(d.guideSearch+' '+localName).toLowerCase());
  el.hidden=!score;return {el,score,order:Number(d.guideOrder??index)};
 });
 const grid=$('#guideResults');
 if(grid)grid.replaceChildren(...rows.sort((a,b)=>b.score-a.score||a.order-b.order).map(r=>r.el));
 const count=rows.filter(r=>r.score).length;
 $('#guideCount').textContent='显示 '+count+' / '+rows.length+' 项功能';
 $('#guideEmpty').hidden=count!==0;
 const clear=$('#guideClear');if(clear)clear.hidden=!guideQuery;
}
function abandonGuide(event){
 if(guideTarget?.awaitingChat&&location.hash==='#memory'&&(event.type==='wheel'||event.target?.closest?.('[data-memory-view],#memoryGroupSender')))return;
 if(location.hash!=='#help')guideTarget=null;
}
function bindGuide(){
 const input=$('#guideSearch');
 if(input){
  input.oninput=applyGuideSearch;
  const clear=$('#guideClear');if(clear)clear.onclick=()=>{input.value='';applyGuideSearch();input.focus();};
  applyGuideSearch();
 }
 document.querySelectorAll('[data-guide-target]').forEach(link=>link.onclick=()=>{
  guideTarget={page:link.hash.slice(1),id:link.dataset.guideTarget,until:Date.now()+4500};
 });
}
function positionGuide(page){
 const pending=guideTarget;if(!pending)return;
 if(pending.page!==page||Date.now()>pending.until){guideTarget=null;return;}
 let target=document.getElementById(pending.id);
 if(!target&&page==='memory'){
  target=document.getElementById('memoryChatList');
  if(target&&!pending.awaitingChat){pending.awaitingChat=true;pending.until=Date.now()+120000;}
 }else if(target&&pending.awaitingChat){pending.awaitingChat=false;pending.until=Date.now()+4500;}
 if(!target&&page==='connection')target=document.getElementById('accessUnavailable');
 if(!target||target===pending.last)return;
 pending.last=target;
 for(let details=target.closest('details');details;details=details.parentElement?.closest('details'))details.open=true;
 target.setAttribute('data-guide-arrival','');
 if(target.tabIndex<0&&!target.hasAttribute('tabindex'))target.setAttribute('tabindex','-1');
 target.focus({preventScroll:true});target.scrollIntoView({block:'center',inline:'nearest'});
}

function renderGuide(){
 const link=(page,label,target='')=>`<a class="button" href="#${page}" ${target?`data-guide-target="${target}"`:''}>${esc(label)} →</a>`;
 const items=[
  ['外观设置','外观设置','选择深色或浅色主题、风纹与城市背景，以及简体中文、繁体中文、美式英语、英式英语、日语、韩语界面。仅改变界面，不改变人格或微信回复语言。','appearance','','外观 主题 深色 浅色 背景 语言 日语 韩语 English language dark light theme appearance'],
  ['实时联网与最新消息','回复规则 → 实时联网查询','按问题意思查询新闻、近期进展、现任人物和产品版本等公开事实。只在需要时联网；查证后按语境引出真实来源链接，必要时说明日期；未查到时说明。可关闭并保存。','rules','rule-webSearchEnabled','联网 搜索 新闻 时事 实时 最新消息 旧知识 滞后 更新 世界动态 来源'],
  ['自动学习聊天风格','微信接入 → 聊天授权 → 表达习惯学习','选择一个聊天作为来源，也可以开启全部授权聊天。温迪在本机统计说话习惯，只共享表达方式，阿洛娜和温迪自己的发言会按账号排除。','connection','styleSources','学习来源 开关 群友 讲话 学人说话 学群友说话 私聊 群聊 阿洛娜 不学机器人 排除 模仿风格 自然'],
  ['查看学习进度和表达参考','微信接入 → 聊天授权 → 查看当前表达参考','查看有多少个来源、多少条历史和本次监听样本，以及当前哪些表达习惯会用于私聊和群聊。需要更新样本时可点“立即整理”。','connection','styleGuidance','学习进度 学了多少条 样本 学习效果 说话习惯 提示词 在学什么 查看规则 整理表达'],
  ['工作台开启微信监听','工作台 → 微信接收','在工作台查看连接状态；停止监听后，可从这里重新开启。','overview','dashboardConnection','打开监听 开启监听 连接微信 自动回复 后台 工作台'],
  ['接收微信引用与后台引用回复','微信接入 → 微信原生引用','温迪可以理解对方引用的原话。连接后在“微信原生引用”查看当前后端是否就绪；私聊可要求引用当前消息，群聊触发的普通文字优先引用，拆条时仅首个气泡带引用。','connection','nativeQuoteInfo','引用回复 主动引用 引用原文 引用气泡 回复某条 不占前台'],
  ['点歌链接与听歌偏好','QQ音乐 → 搜索与推荐','点歌时返回歌名、介绍和可点开的歌曲链接。可以指定歌名、版本或曲风；随便推荐会轮换主题。自己选的歌或明确喜欢的歌才可进入个人偏好。','music','musicSettings','点歌 推歌 音乐链接 歌曲链接 听歌偏好 QQ音乐 搜歌 收到歌曲 歌曲推送'],
  ['本机聊天记忆自检','记忆管理 → 本机自检','检查记忆数据库及读写链路。适合排查上下文丢失或历史搜索异常。','memory','memoryLocalCheck','诊断 本机测试 记不住 忘了 上下文'],

  ['回复规则提示词','回复规则提示词','所有人格共用。保存后，下一次试聊和微信回复会使用新规则。','replyPrompt','sharedPromptText','通用 全局 提示词 隐私 开发者 长度 标点'],
  ['角色、人设与说话方式','角色与人设','修改温迪的提示词、名字和语气，最多200,000字符；点“保存角色设定”后生效。微信昵称仍在微信里改。','persona','botRole','人格 提示词 标点 长度 称呼 外语 英语 日语'],
  ['小气泡发送','回复规则 → 回复气泡','在回复规则中切换并保存。纯文字概念可用小气泡，含公式的讲解按约 150 字自然分条。','rules','rule-smallBubbles','拆条 分句 断句 消息 排版'],
  ['暂停或恢复自动回复','回复规则／微信接入','“暂停所有回复”要保存；微信接入的“停止自动回复”停止本次连接。恢复总开关后，到微信接入重新开启。','rules','rule-paused','总开关 停止 开启'],
  ['私聊与群聊回复开关','回复规则 → 消息触发','开关私聊和群聊，保存后按提示重新开启微信接收。群里用微信 @ 菜单选中当前账号才算真正提及，手打 @文字不算。普通文字叫已分配的人格名仍可触发；可在聊天授权为指定群另开概率回复。','rules','rule-privateReply','触发 提及 at'],
  ['私聊备注','微信接入 → 好友私聊 → 添加备注','为已有好友添加或修改温迪本机备注；留空保存可清除。备注重启保留，微信昵称刷新不会覆盖，不改变授权或记忆。可按备注、昵称和ID搜索。','connection','accessPrivateTab','备注 改名 私聊名称 好友名字 名称暂未获取'],
  ['好友、群聊授权','微信接入 → 聊天授权','接收开启后，让对方发一句，群里真正@或叫温迪，再在好友／群聊列表授权。授权后从下一条开始回复；撤销即时生效。','connection','accessSearch','群聊权限 私聊权限 白名单 添加好友 添加群 授权管理 允许 撤销'],
  ['查看微信后端','微信接入 → 微信后端','在 WeAL 与 WeRC 按钮间选择后端，两套连接配置分别保存。先在目标后端连接微信，再切换；检查失败会保留原选择。Alpha 兼容性检查位于“其他后端”。','connection','backendCapabilities','WeAL WeRC Alpha 切换 后端'],
  ['群聊概率回复','微信接入 → 聊天授权 → 群聊','逐群设置概率。已授权群临时保留最近 10 分钟、最多 40 条多人发言和引用，总计上限 12000 字，供点名或随机接话理解当前消息。未触发的消息只放内存，不自动变成长期记忆；撤销授权或停止监听清空。','connection','accessGroupTab','随机 主动接话 自动接话 群里插话 概率回复 短期上下文'],
  ['群名称与群成员','记忆管理 → 刷新聊天名称','刷新可读取的好友和群名称；选中群的记忆后，可按真实发言人查看。暂时读不到名称时保留原标识，不猜群名。','memory','memoryRefreshNames','昵称 id 群聊名称'],
  ['每日处理额度','微信接入 → 每日处理额度','调整每天最多处理的消息数并保存，范围1至2000。所有授权聊天共用，北京时间次日恢复；重连不清零，也不会补发跳过的消息。这不是精确费用限额。','connection','dailyBudgetForm','次数 上限 200 限额 预算'],
  ['逐条发送记录','微信接入 → 发送回执','点“刷新发送记录”看最近10个气泡，并回查当前后端已关联的待确认任务。原生已确认表示接口确认，手机未核实；未知结果不自动重发。记录重启保留，不显示正文，旧版本记录不会补造。','connection','nativeReceipts','回执 漏回 重复 半条 发到哪里 没收到 第二个气泡 日志'],
  ['接收通道与健康检查','微信接入 → 接收通道巡检','空闲时每30秒检查接收进程，也可手动检查。当前后端的监听临时掉线后自动复查，间隔从10秒逐步延长到2分钟；在微信接入页可停止重连。只读本机，不调用模型或发送微信；有响应不代表模型可用或手机已收到。','connection','nativeHealth','掉线 连不上 稳定性 断网 故障'],
  ['右下角连接提醒','微信接入 → 检查右下角提醒','可以检查真实提醒是否可见。连接成功通知只显示“温迪已连接”。点击功能检索里的跳转不会自动弹测试提醒。','connection','nativeNoticeCheck','弹窗 通知'],
  ['已保存的模型连接','工作台 → 模型快捷切换','在工作台切换自己保存的模型连接。手动切换后，温迪会尝试恢复之前开启的监听。','overview','dashboardModelSwitch','切换模型 3.1 4.1 Flash 备用 端口 密钥'],
  ['查看模型用量与缓存命中','工作台 → 模型请求状态','查看最近一次聊天生成的输入、输出、实际调用次数，以及服务返回的缓存命中和未命中 token。图片识别与后台整理另记。','overview','dashboardUsage','缓存命中率 token 费用 计费 用量 输入 输出 一次花多少'],
  ['发送动画表情与导入素材包','素材库 → 导入并启用动画表情','可添加自有素材、导入素材包或启用内置动画表情。启用后可让温迪在微信里发给当前聊天。','media','mediaAnimated','动图 GIF 发动画表情 表情包 素材包 导入图片'],
  ['QQ音乐授权与搜索测试','QQ音乐 → 官方授权与搜索测试','在这里填写 QQ 音乐自己的 Key，也可以检查是否能搜到实际歌曲。搜索测试不会向微信发送歌曲。','music','musicCheck','QQ音乐授权 qmk key 搜歌测试 点歌失败 连不上音乐'],
  ['查看资料库和转移公开资料','公开资料 → 公开资料库','在同一页管理公开条目、导入或导出资料。导入先看预览，恢复前核对替换范围。','sources','publicSourcesRefresh','公开资料备份 批量导入 资料库恢复 导出 json'],
  ['AI服务、模型和密钥','聊天测试 → AI连接设置','展开设置，可选服务、模型和地址；密钥只填本机API Key框，可用Windows加密保存。保存后按提示重新开启微信接收，不把密钥写进人设。','playground','aiSettings','DeepSeek DS 模型 更换 key token 接口'],
  ['本机真实AI试聊','聊天测试','输入问题检验当前模型与人设，不发送到微信；请求按所选服务计费。“新对话”只清本页临时交流，不清微信记忆。','playground','aiChatForm','测试 提问 取消等待'],
  ['语料库与表达参考','语料库 → 参考设置','按人格开关语料库，筛选日常、角色或我的语料。优先参考日常表达，下一次回复即时生效，不改核心人设。','expression','expressionForm','风格 微调 教学 训练 像人 自然'],
  ['语料导入、导出和对照','语料库 → 全部语料','TXT / JSON 导入先预览、去重并确认为停用草稿。可先做免费本地检索预览；下方回答对照使用当前模型，按实际请求计费。','expression','exampleExport','范例备份 对比'],
  ['聊天记忆总开关','记忆管理 → 保存并使用聊天记忆','控制实际接收消息和回复的持久保存与使用；关闭后保留旧记录。更改后需重新开启微信接收，不能读取未触发的群历史。','memory','memoryEnabled','上下文 持久化'],
  ['近期上下文窗口','记忆管理 → 近期消息条数','调整近期保存到请求中的消息窗口，含双方消息，范围4至100；与整理间隔一起保存。2048是输出预算，不是这里的上下文条数。','memory','memoryRecent','多轮 最近 忘记 衔接'],
  ['长期记忆与来源','记忆管理 → 查看与编辑长期记忆','先选择聊天，群聊再选发言人。可编辑候选与事实、看来源、删除或标记过时；候选核对确认后才作为长期事实引用。','memory','memoryFacts','兴趣 偏好 项目 过时 冲突 确认'],
  ['后台自动整理','记忆管理 → 后台自动整理','开启后按设定间隔整理，满足近期消息数量才尝试；最多8次／UTC日，官方API按用量计费。失败保留原消息，候选不会直接覆盖确认事实。','memory','memoryAutomatic','摘要 间隔 更新'],
  ['手动整理记忆','记忆管理 → 对应聊天的立即整理','选对聊天，点“立即整理”触发一次整理请求；会使用现有模型并按原服务计费。这里跳转不替你执行整理。','memory','memoryChatList','提取 摘要 候选'],
  ['删除、清除或重置记忆','记忆管理 → 对应聊天的清除按钮','可重置近期、清长期或清全部记忆与历史。先核对确认范围，必要时先备份；清除会暂停接收，完成后重新开启。不会同时撤销聊天授权。','memory','memoryChatList','有害 错误 遗忘 不要记住 清空'],
  ['真实历史搜索','记忆管理 → 选聊天 → 历史搜索','按关键词检索已保存内容；群内按所选发言人区分。只检索当前聊天，不是微信全部历史，也不是本地测试记录。','memory','memorySearch','聊天记录 搜索 以前 说过 检索'],
  ['导入TXT或JSON聊天','记忆管理 → 选聊天 → 导入历史','选择目标聊天、文件，检查预览再确认；支持重复检测，不会自动导入本机全部微信记录。不支持的格式会提示。','memory','memoryImport','聊天导入 文件 历史'],
  ['多人群历史映射导入','记忆管理 → 选群 → 多人导入','明确将导入别名映射到本群已知成员，并逐条确认温迪回复归属；不能靠相邻顺序猜作者，不把不同成员记忆混在一起。','memory','memoryImport','群记录 作者 身份 映射'],
  ['记忆数据库备份与恢复','记忆管理 → 备份／恢复记忆数据库','备份含私人聊天，不含API Key和微信登录。恢复会替换全部记忆并可能带回已删内容，必须确认；功能检索只带你到按钮，不执行恢复。','memory','memoryBackup','迁移 保存 回滚'],
  ['只读Agent与工具轨迹','记忆管理 → 允许温迪按需查记忆与时间','控制支持工具调用的当前模型按需查询本地记忆与时间，最多3次模型请求／3次工具；额外模型请求计费。可看轨迹，不授予发送、执行代码或任意文件访问权限。','memory','memoryReadAgent','工具 调用 agent'],
  ['时间、日期与相对时间','记忆管理 → 按需查记忆与时间','程序提供可信北京时间；被询问或任务确需计算时才提及，不在普通回复里主动报时。这里没有独立的“每句显示时间”开关。','memory','memoryReadAgent','几点 今天 明天 昨天 时钟'],
  ['公开百科查询','记忆管理 → 允许明确指令查询公开百科','开启后发“查百科：关键词”，群聊仍需触发。只发关键词到中／英文维基百科，不发私人前文；不是全网搜索，生成回复仍按原模型用量计费。','memory','memoryEncyclopedia','联网 来源 知识 wiki'],
  ['人工公开资料库','公开资料','管理可共享的来源与正文，批量预览导入、导出 JSON 或单独恢复公开资料库。发“查资料：关键词”查询已启用的条目。','sources','publicSourceForm','知识库 资料 来源'],
  ['图片、表情素材管理','素材库','导入、批量导入、预览、命名、标签和启停；可从绑定大号的微信爱心栏接收一张收藏表情，或批量导入本机图片与 GIF。启用后可通过支持相应能力的当前后端发送 PNG、JPEG 或 GIF 动画表情。','media','mediaImport','图片库 表情包 头像'],
  ['接收微信爱心栏表情','素材库 → 微信收藏表情','单张可起名，连续接收可按从老到新编号为收藏栏目1、收藏栏目2。用绑定大号私聊逐张发送。收到原图后可预览和启停，GIF 保留动画。','media','wxStickerName','微信收藏 自定义表情 爱心栏 动图'],
  ['语境图片回复开关','素材库 → 允许温迪结合语境偶尔用图片接话','开启后轻松闲聊可偶尔选一张已启用图片代替文字；认真或知识问题优先文字，有聊天和全局冷却限制。','media','mediaContext','自动发图 随机表情'],
  ['明确要求温迪发图','素材库／微信聊天','支持自然口语要图和本聊天前文中的“发来吧”，也可用“发图：温迪头像”；群聊仍须触发。每次一张，可带简短配文，先确认图片再发配文；不会临时联网找图。素材库可检查发图理解（最多4次API请求，不发微信）。','media','mediaIntentCheck','发照片 主动图片'],
  ['默认回复语言','微信接入','为每个授权好友或群聊选择默认回复语言。','connection','personaAssignments','默认语言 英式英语 美式英语 韩语 日语 繁体 简体'],
  ['按聊天分配人格','微信接入 → 人格分配','为授权的私聊、群聊分别选择人格。未分配时默认温迪，保存后短暂重连；编辑人格本身不会改变任何聊天分配。','connection','personaAssignments','人格分配 好友人格 群聊人格 默认温迪'],
  ['多人格与快速切换','角色与人设 → 顶部人格标签与＋','自己添加名称和提示词，按私聊或群聊分别分配，默认温迪；每个人格独立保留上下文、记忆、偏好、表达学习和素材，切回即可继续。微信连接、模型密钥、授权和额度共用。','persona','personaTabs','人格 角色 添加 切换 独立记忆'],
  ['普通图片识别','微信接入 → 连接与回复说明','授权私聊直接发图；群里先真正 @ 当前账号或叫已分配的人格看图，90秒内同一人发图。按已配置的视觉通道用量计费；需所选服务支持图片输入。识别内容可供后续交流参考。','connection','nativeMediaInfo','看图 照片 视觉'],
  ['微信语音识别','微信接入 → 连接与回复','私聊直接发送普通语音；群里先 @ 或叫温迪听语音，90秒内同人发送。当前后端就绪的离线语音组件在本机转写，文字进入当前上下文，温迪用文字回复。最长60秒；不处理通话和视频声音，噪声或方言可能识别不准。','connection','nativeVoiceStatus','语音 听声音 转文字 ASR whisper'],
  ['动画表情理解','微信接入 → 连接与回复说明','私聊直接发；群里先叫“温迪看表情”，90秒同人发送。原生表情或作为文件发来的 GIF 均可接收。结合语境接话，长动图最多抽样6帧；资源不可取或动作漏采时可能无法理解。','connection','nativeMediaInfo','GIF 表情包 梗图 动画'],
  ['PDF、Word、PPT、Excel文档理解','微信接入 → 连接与回复说明','支持 PDF 文字层及 docx、pptx、xlsx；扫描PDF暂不做OCR。当前原生通道每个文件最多 8 MiB。私聊可以先发文件，再说明用途。群聊先从成员列表 @ 当前微信账号并说明用途，90 秒内由同一人发文件。可提取正文和表格。','connection','nativeMediaInfo','文件 pdf docx pptx xlsx 分析 用途'],
  ['微信视频与 MP4 文件理解','微信接入 → 连接与回复说明','当前原生通道支持普通视频气泡（最多 16 MiB）和作为文件发送的 MP4（最多 8 MiB）。时长最多 60 秒，最多看 6 帧，仅看画面。私聊可先发视频再说明用途；群聊先从成员列表 @ 当前微信账号说明用途，90 秒内由同一人发视频。','connection','nativeMediaInfo','mp4 看视频 抽帧'],
  ['QQ音乐搜歌与推荐','QQ音乐','独立加密填写官方Key、开关搜歌与推荐、调整推荐数量，按关键词搜索并返回真实详情链接；支持随机公开主题选歌，不读私人听歌历史。','music','musicSettings','音乐 歌曲 歌手 随机 推荐 授权 qmk'],
  ['运行状态与模型错误','工作台','看微信连接、实际模型、最近请求结果、并行和排队数量；微信连着也可能是模型请求失败。刷新状态不生成回复。','overview','dashboardUsage','502 429 错误 慢 稳定'],
  ['运行日志','运行日志','查看微信监听、断线重连、模型请求及消息发送回执。','runtimeLog','','日志 状态 错误 排查 断线 log'],
  ['本地演示测试记录','测试记录','仅本机固定示例演示记录，不是完整微信聊天或全部真实AI日志。查真实聊天去记忆管理，查是否发出去去微信接入的发送回执。','activity','','记录 历史 日志'],
  ['导出角色与规则配置','角色与人设 → 顶部导出配置','保存当前角色与规则供以后导入。不是全部数据备份，不包含加密连接、完整微信记忆或素材；这些分别按各页的入口管理。','persona','exportTop','备份 提示词 导入 配置']
 ];
 const query=guideQueryParts(guideQuery);
 const results=items.map(([title,place,body,page,target,tags],order)=>{
  const name=guideSearchText(title),keywords=guideSearchText(tags),content=guideSearchText([title,place,body,tags].join(' '));
  return {title,place,body,page,target,order,name,keywords,content,score:guideScore(query,name,keywords,content)};
 });
 const count=results.filter(row=>row.score).length;
 return heading('FEATURE FINDER','功能检索','搜索想做的事，看看功能的作用，再直接跳到对应页面。这里只导航，不会替你改设置、删除数据或发起测试。')+
 card('你想找什么',`<label class="field-label" for="guideSearch">搜索功能、用途或关键词</label><input id="guideSearch" type="search" value="${esc(guideQuery)}" placeholder="例如：学群友说话、学习进度、群聊权限、点歌链接" maxlength="120" autocomplete="off"><button type="button" id="guideClear" class="button" hidden>清空搜索</button><p id="guideCount" role="status" aria-live="polite">显示 ${count} / ${items.length} 项功能</p><div class="spaced-actions">${link('connection','查看学习进度','styleGuidance')}${link('connection','直接查看发送回执','nativeReceipts')}${link('memory','打开真实聊天记忆')}${link('rules','调整回复规则')}</div><p class="hint">需要先选聊天或成员的功能，会先跳到记忆管理，由你选择目标。菜单较长时，在左侧区域向下滚动，最后一项就是“功能检索”。</p>`)+
 `<div class="empty-state" id="guideEmpty" ${count?'hidden':''}><strong>没有找到匹配功能</strong>试试“记忆”“图片”“权限”等短词，或清空搜索查看全部。</div><div class="guide-grid" id="guideResults">${results.map(({title,place,body,page,target,order,name,keywords,content,score})=>`<div data-guide-card data-guide-order="${order}" data-guide-name="${esc(name)}" data-guide-tags="${esc(keywords)}" data-guide-search="${esc(content)}" ${score?'':'hidden'}>${card(esc(title),`<p class="guide-place">${esc(place)}</p><p>${esc(body)}</p>${link(page,'前往'+titles[page],target)}`)}</div>`).join('')}</div>`;
}

function renderMusic(){return heading('QQ MUSIC','QQ音乐','正在读取本机音乐设置…');}

function renderPersona(){
 const view=personaCreating?{...defaults,name:'',role:'',greeting:'',style:'friendly'}:config;
 return '<div class="persona-browser"><div id="personaTabs" class="persona-tabs" role="tablist" aria-label="人格标签">正在读取人格…</div><p class="persona-tab-hint">标签选择当前编辑的人格。<a href="#connection" data-guide-target="personaAssignments">给好友或群聊分配人格 →</a></p></div><div id="personaPanel" role="tabpanel">'+renderPersonaBody(view,personaCreating)+'</div>';
}
function personaEditorDirty(){
 const form=$('#personaForm')||$('#newPersonaForm');if(!form)return false;
 const f=new FormData(form),view=personaCreating?{name:'',role:'',greeting:'',style:'friendly'}:config;
 const parts=window.WendiPromptFields.fields(view);
 if(form.promptBase||f.get('role')!==window.WendiPromptFields.normal(parts.persona))return true;
 return ['name','greeting','style'].some(k=>String(f.get(k)??'')!==String(view[k]??''));
}
function bindPersonas(){
 const host=$('#personaTabs'),api=window.desktopBridge?.personas;if(!host||!api)return;
 const mayLeave=()=>!personaEditorDirty()||confirm('当前表单有未保存的修改。放弃这些修改并切换标签？');
 async function showSelected(){const saved=JSON.parse(await window.desktopBridge.load());config={...defaults,...cleanConfig(saved.config)};history=Array.isArray(saved.history)?saved.history.filter(x=>x&&typeof x.text==='string'&&typeof x.reply==='string').slice(-100):[];personaCreating=false;render();}
 async function switchTo(id){
  if(id===config.personaId&&!personaCreating)return;
  if(!mayLeave())return;
  if(id===config.personaId){personaCreating=false;render();return;}
  host.querySelectorAll('button').forEach(b=>b.disabled=true);
  try{const result=await api.action('switch',{id});if(!result.ok)throw Error(result.message);await showSelected();}
  catch(e){toast(e.message||'切换未完成');await refresh();}
 }
 async function refresh(){try{
  const r=await api.action('list');if($('#personaTabs')!==host)return;if(!r.ok)throw Error(r.message);
  host.innerHTML=r.rows.map(p=>'<button type="button" role="tab" aria-controls="personaPanel" aria-selected="'+(!personaCreating&&p.active)+'" class="persona-tab '+(!personaCreating&&p.active?'selected':'')+'" data-persona-switch="'+esc(p.id)+'">'+esc(p.name)+'</button>').join('')+
   (personaCreating?'<button type="button" role="tab" aria-controls="personaPanel" aria-selected="true" class="persona-tab selected">新人格</button>':'')+
   '<button type="button" class="persona-add" id="addPersonaTab" aria-label="添加新人格" title="添加新人格">＋</button>';
  host.querySelectorAll('[data-persona-switch]').forEach(b=>b.onclick=()=>switchTo(b.dataset.personaSwitch));
  $('#addPersonaTab').onclick=()=>{if(personaCreating||!mayLeave())return;personaCreating=true;render();$('#botName')?.focus();};
 }catch(e){host.textContent=e.message||'人格列表读取失败';}}
 void refresh();
 const form=$('#newPersonaForm');if(form)form.onsubmit=async e=>{
  e.preventDefault();const f=new FormData(form),b=form.querySelector('button[type="submit"]');b.disabled=true;
  try{const r=await api.action('create',{name:String(f.get('name')).trim(),role:String(f.get('role')),greeting:String(f.get('greeting')),style:String(f.get('style'))});if(!r.ok)throw Error(r.message);
   const selected=await api.action('switch',{id:r.id});if(!selected.ok){personaCreating=false;render();toast('人格已创建；'+(selected.message||'请点击它的标签继续编辑'));}else await showSelected();
  }catch(e){toast(e.message||'创建失败');}finally{b.disabled=false;}
 };
}

function chatLanguageForm(chat){
 const choices=[['zh-Hans','简体中文'],['zh-Hant','繁體中文'],['ja','日本語'],['ko','한국어'],['en-GB','English (UK)'],['en-US','English (US)']];
 return '<form class="rule-row" data-chat-language="'+esc(chat.id)+'"><label>默认回复语言<select name="locale">'+choices.map(([code,name])=>'<option value="'+code+'" '+(code===(chat.locale||'zh-Hans')?'selected':'')+'>'+name+'</option>').join('')+'</select></label><button class="button" type="submit">保存语言</button></form>';
}
function bindPersonaAssignments(){
 const host=$('#personaAssignments'),api=window.desktopBridge?.personas;if(!host||!api)return;
 async function refresh(){try{
  const r=await api.action('list');if($('#personaAssignments')!==host)return;if(!r.ok)throw Error(r.message);
  host.innerHTML=(r.chats||[]).filter(c=>c.enabled).map(c=>'<form class="rule-row" data-persona-assignment="'+esc(c.id)+'"><div><strong>'+esc(c.name&&c.name!==c.id?c.name:'名称暂未获取')+'</strong><p class="hint">'+(c.kind==='group'?'群聊':'私聊')+'</p></div><label>回复人格<select name="persona">'+r.rows.map(p=>'<option value="'+esc(p.id)+'" '+(p.id===c.personaId?'selected':'')+'>'+esc(p.name)+(p.original?'（默认）':'')+'</option>').join('')+'</select></label><button class="button" type="submit">保存分配</button></form>'+chatLanguageForm(c)).join('')||'<p>请先在上方添加聊天授权，再选择人格。</p>';
  host.querySelectorAll('[data-chat-language]').forEach(form=>form.onsubmit=async e=>{
   e.preventDefault();const b=form.querySelector('button');b.disabled=true;
   try{const result=await api.action('setChatLanguage',{chat:form.dataset.chatLanguage,locale:form.elements.locale.value});if(!result.ok)throw Error(result.message);toast(window.WendiLocales.translate('已保存默认回复语言',document.documentElement.lang));}
   catch(err){toast(err.message);await refresh();}finally{b.disabled=false;}
  });
  host.querySelectorAll('[data-persona-assignment]').forEach(form=>form.onsubmit=async e=>{
   e.preventDefault();const b=form.querySelector('button');b.disabled=true;b.textContent='正在保存…';
   try{const result=await api.action('assign',{chat:form.dataset.personaAssignment,id:form.elements.persona.value});if(!result.ok)throw Error(result.message);}
   catch(e){toast(e.message||'分配未完成');await refresh();}
  });
 }catch(e){host.textContent=e.message||'人格分配读取失败';}}
 void refresh();
}

