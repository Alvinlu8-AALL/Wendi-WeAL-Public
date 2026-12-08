(()=>{
 'use strict';
 const defaults={version:1,locale:'zh-CN',theme:'light',scenery:'wind',decoration:true,detailMode:'professional'};
 let state={...defaults},saving=false,message='';
 const textOrigins=new WeakMap(),attrOrigins=new WeakMap();
 const locales=window.WendiLocales;
 const t=text=>locales.translate(text,state.locale);
 const sidebar=document.getElementById('mainSidebar'),sidebarToggle=document.getElementById('sidebarToggle');
 if(sidebar&&sidebarToggle){
  const key='wendi.ui.sidebarCollapsed';
  function setCollapsed(collapsed){
   if(collapsed&&sidebar.contains(document.activeElement))sidebarToggle.focus();
   document.documentElement.toggleAttribute('data-sidebar-collapsed',collapsed);
   sidebar.inert=collapsed;
   sidebarToggle.setAttribute('aria-expanded',String(!collapsed));
   sidebarToggle.setAttribute('aria-label',collapsed?'展开侧边栏':'收起侧边栏');
   sidebarToggle.title=sidebarToggle.getAttribute('aria-label');
  }
  let collapsed=false;
  try{collapsed=localStorage.getItem(key)==='1';}catch{}
  setCollapsed(collapsed);
  sidebarToggle.addEventListener('click',()=>{
   document.documentElement.setAttribute('data-sidebar-motion','');
   collapsed=!collapsed;setCollapsed(collapsed);
   try{localStorage.setItem(key,collapsed?'1':'0');}catch{}
  });
 }
 const escape=value=>String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 // Only application chrome is translated. Editable content and data displays are excluded.
 const exclude='script,style,textarea,code,pre,[translate="no"],[data-no-i18n],[data-bot-name],.bubble,.quote,.chat-name,.persona-tab,.activity-item p,#memorySearchResults,#memoryDetails,#musicMessage,#aiMessages,.ai-chat,[data-example-row] p,[data-example-row] b,#personaAssignments option,#memoryChatList option,[data-access-row] b,[data-access-row] strong';
 const eligible='nav,.sidebar,.topbar,footer,.page-heading,h1,h2,h3,button,.button,.field-label,label,summary,.hint,.note,.saved-label,.badge,.card-head,.card-foot,.stat,.mini-status,.help-card,.tips,.tip-title,.empty-state,.persona-tab-hint,.guide-place,.guide-grid,.appearance-intro,.appearance-footnote,.appearance-save-status,.appearance-choice,.live-health,.hero,option,#toast';
 function translateText(value){
  const core=value.trim();if(!core)return value;
  const translated=t(core);if(translated!==core)return value.replace(core,translated);
  // Stable status composition, no arbitrary Chinese-character substitution.
  if(core.includes(' · ')){const parts=core.split(' · ').map(x=>t(x));return value.replace(core,parts.join(' · '));}
  return value;
 }
 function translateDOM(root=document.body){
  observer?.disconnect();
  try{
   const walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT);
   while(walker.nextNode()){
    const node=walker.currentNode,parent=node.parentElement;if(!parent||parent.closest(exclude)||!parent.closest(eligible))continue;
    // Options without explicit values derive submitted values from their text.
    if(parent.tagName==='OPTION'&&!parent.hasAttribute('value'))continue;
    let old=textOrigins.get(node);if(!old||node.nodeValue!==old.shown)old={source:node.nodeValue};
    const shown=translateText(old.source);if(node.nodeValue!==shown)node.nodeValue=shown;
    textOrigins.set(node,{source:old.source,shown});
   }
   root.querySelectorAll('[placeholder],[title],[aria-label]').forEach(el=>{
    if(el.closest('[translate="no"],[data-no-i18n]'))return;
    const originals=attrOrigins.get(el)||{};
    for(const attr of ['placeholder','title','aria-label'])if(el.hasAttribute(attr)){
     const current=el.getAttribute(attr),old=originals[attr],source=old&&old.shown===current?old.source:current,shown=translateText(source);
     if(current!==shown)el.setAttribute(attr,shown);originals[attr]={source,shown};
    }attrOrigins.set(el,originals);
   });
  }finally{observer?.observe(document.body,{childList:true,subtree:true,characterData:true,attributes:true,attributeFilter:['placeholder','title','aria-label']});}
 }
 let scheduled=false;
 const observer=new MutationObserver(()=>{if(scheduled)return;scheduled=true;queueMicrotask(()=>{scheduled=false;translateDOM();});});
 function apply(){
  document.documentElement.dataset.detailMode=state.detailMode;document.documentElement.dataset.theme=state.theme;document.documentElement.dataset.scenery=state.scenery;document.documentElement.dataset.decoration=String(state.decoration);document.documentElement.lang=state.locale;
  translateDOM();
 }
 const ready=(async()=>{try{state={...defaults,...await window.desktopBridge.appearance.load()};if(state.readError)message='外观设置文件无法读取，当前使用默认外观';}catch{message='外观设置文件无法读取，当前使用默认外观';}apply();})();
 function choice(key,value,body,extra=''){return `<button type="button" class="appearance-choice ${extra}" data-appearance-key="${key}" data-appearance-value="${value}" aria-pressed="${state[key]===value}" ${saving?'disabled':''}>${body}</button>`;}
 function render(){
  return `<div class="page-heading"><div><div class="eyebrow">WIND · LIGHT · LANGUAGE</div><h1>${t('外观设置')}</h1><p>${t('仅改变界面外观与语言，不改变人格和微信回复语言。')}</p></div></div>
  <section class="appearance-intro"><div><small>温迪 / BOT STUDIO</small><h2>${t('选择你喜欢的光与风')}</h2><p>${t('让温迪的工作空间，成为你喜欢的样子。')}</p></div></section>
  <div class="appearance-grid"><section class="card appearance-wide"><div class="card-head"><h2>${t('界面模式')}</h2></div><div class="card-body"><div class="appearance-options">
  ${choice('detailMode','simple',`<strong>${t('简洁模式')}</strong><small>${t('隐藏辅助说明，让界面更清爽')}</small>`)}
  ${choice('detailMode','professional',`<strong>${t('专业模式')}</strong><small>${t('保留全部说明与详细信息')}</small>`)}</div></div></section><section class="card"><div class="card-head"><h2>${t('明暗主题')}</h2></div><div class="card-body"><div class="appearance-options">
  ${choice('theme','light',`<div class="appearance-swatch swatch-light" aria-hidden="true"><span></span><span></span></div><strong>${t('浅色')}</strong><small>${t('晨光与青绿')}</small>`)}
  ${choice('theme','dark',`<div class="appearance-swatch swatch-dark" aria-hidden="true"><span></span><span></span></div><strong>${t('深色')}</strong><small>${t('夜色与微光')}</small>`)}</div><p class="appearance-footnote">${t('选择后立即生效，自动保存到本机。')}</p></div></section>
  <section class="card"><div class="card-head"><h2>${t('界面语言')}</h2></div><div class="card-body"><div class="appearance-options">
  ${[['zh-CN','简体中文','Simplified Chinese'],['zh-TW','繁體中文','Traditional Chinese'],['en-US','English (US)','American English'],['en-GB','English (UK)','British English'],['ja-JP','日本語','Japanese'],['ko-KR','한국어','Korean']].map(([code,name,desc])=>choice('locale',code,`<strong translate="no">${name}</strong><small translate="no">${desc}</small>`,'appearance-language')).join('')}
  </div></div></section><section class="card appearance-wide"><div class="card-head"><h2>${t('背景与纹样')}</h2></div><div class="card-body"><div class="appearance-options scenery-options">
  ${[['wind','风之纹','轻盈线条与罗盘星纹'],['city','风城远景','城墙、风车与远山'],['plain','纯净底色','专注文字，隐藏背景装饰']].map(([key,title,description])=>choice('scenery',key,`<div class="scenery-thumb ${key}" aria-hidden="true"></div><strong>${t(title)}</strong><small>${t(description)}</small>`)).join('')}
  </div><label class="appearance-inline"><input id="appearanceDecoration" type="checkbox" ${state.decoration?'checked':''} ${saving?'disabled':''}>${t('显示背景装饰')}</label><p class="appearance-footnote">${t('风城远景使用你提供的蒙德城截图。')}</p></div></section></div>
  <p class="appearance-save-status" role="status">${escape(t(message))}</p><p class="appearance-footnote">${t('人格文本、聊天记录、昵称与原始错误信息保持原文。部分详细说明暂保留简体中文。')}</p>`;
 }
 async function update(patch){
  if(saving)return;const previous={...state};saving=true;message='正在保存…';state={...state,...patch};apply();window.render?.();
  try{state=await window.desktopBridge.appearance.save(state);message='设置已保存';}
  catch{state=previous;message='保存失败，已恢复原设置';}
  finally{saving=false;apply();if(location.hash==='#appearance')window.render?.();}
 }
 function bind(){
  document.querySelectorAll('[data-appearance-key]').forEach(button=>button.onclick=()=>update({[button.dataset.appearanceKey]:button.dataset.appearanceValue}));
  const decoration=document.getElementById('appearanceDecoration');if(decoration)decoration.onchange=()=>update({decoration:decoration.checked});
 }
 window.WendiAppearance={ready,render,bind,t,translateDOM,get settings(){return {...state};}};
})();
