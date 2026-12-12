const pages=window.backend.mac?['connection','overview','bots','messages','outbox','capabilities','diagnostics','speech','management','appearance']:['overview','connection','bots','messages','outbox','capabilities','diagnostics','speech','management','appearance'];
const shapes={speech:'M9 5a3 3 0 0 1 6 0v6a3 3 0 0 1-6 0z M5 11a7 7 0 0 0 14 0 M12 18v4 M8 22h8',live:'M3 4h18v13H3z M7 21h10 M12 17v4',overview:'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',connection:'M3 5h7v7H3z M14 12h7v7h-7z M10 8h7v4',bots:'M5 3h14v17H5z M8 7h8 M8 11h3 M8 15l2 2 5-5',messages:'M3 4h18v13H9l-6 4z M7 8h10 M7 12h7',appearance:'M3 3h18v18H3z M6 15l9-9 M8 18L18 8 M13 18l5-5'};
const macDataPages=['messages','outbox','overview','capabilities'];
const icon=(key)=>'<svg aria-hidden="true" viewBox="0 0 24 24"><path d="'+(shapes[key]||shapes.messages)+'"/></svg>';
const esc=v=>String(v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let prefs,filter='all',draft='',pending=false;
const visiblePages=()=>window.wealMode?.pages(pages)||pages;
const simpleMode=()=>window.wealMode?.get()==='simple';
const page=()=>visiblePages().includes(location.hash.slice(1))?location.hash.slice(1):visiblePages()[0];
const t=k=>strings[k]?.[prefs.locale]||k;
const btn=(key,act,disabled=false,secondary=false)=>'<button class="'+(secondary?'secondary':'primary')+'" data-act="'+act+'" '+(disabled?'disabled':'')+'>'+t(key)+'</button>';
const link=(key,label)=>'<a class="link" href="#'+key+'">'+t(label)+' <span aria-hidden="true">↗</span></a>';
const panel=(title,inside)=>'<section class="panel"><h2>'+t(title)+'</h2>'+inside+'</section>';
let service={online:false,statusUnavailable:true,bots:[],rows:[],events:[],total:0,port:5042},busy=false,activeOperation='',polling=null,notice='',query='',botName='温迪',botAccessDraft=null;
let selectedInstallation='',apiPort=5042,portDirty=false,diagnostic=null;
let installation=null;
let speechBusy=false,speechText='',speechStatus='';
function renderReceived(row){
 const quote=row.quote;
 const direction=row.direction?'<small class="receive-detail">'+esc(t(row.direction==='outgoing'?'recoveredSent':row.captured?'capturedTextRestored':'recoveredReceived'))+'</small>':'';
 const author=row.author?'<small class="receive-detail">'+t('receivedSender')+' '+esc(row.authorName?row.authorName+' · '+row.author:row.author)+'</small>':'';
 const attachment=row.fileName&&row.fileName!==row.body?'<small class="receive-detail">'+t('receivedFile')+' '+esc(row.fileName)+'</small>':'';
 const quoted=quote?'<blockquote class="received-quote">'+esc((quote.author?(quote.authorName||quote.author)+' · ':'')+quote.text)+'</blockquote>':'';
 const chat='<b>'+esc(row.chatName||row.chat)+'</b>'+(row.chatName?'<small class="receive-detail">'+esc(row.chat)+'</small>':'');
 return '<li><div>'+chat+direction+author+'<p>'+esc(row.body||row.fileName||t('mediaMessage')+' '+row.kind)+'</p>'+attachment+quoted+'</div><time>'+esc(row.at)+'</time></li>';
}
function view(route,s){
 if(s.locked)return panel('locked','<input id="unlockPassword" type="password" autocomplete="current-password" maxlength="1024">'+btn('unlock','unlock',busy));
 if(route==='management')return '<iframe id="managementFrame" class="management-frame" title="WeAL 管理工具" src="management/index.html" allow="clipboard-write" sandbox="allow-scripts allow-same-origin allow-forms allow-modals allow-downloads"></iframe>';
 if(route==='speech')return panel('speech','<p>'+t('wavFormat')+'</p>'+btn('asrChoose','asrChoose',speechBusy)+'<p role="status">'+(speechStatus?t(speechStatus):'')+'</p>'+(speechText?'<p class="asr-text">'+esc(speechText)+'</p>':''));
 const status=t(s.statusUnavailable?'stateUnavailable':s.online?'running':'offline');
 const server='<section class="service-banner"><div class="service-copy"><h2>'+t(window.backend.mac?'wxApi':'service')+'</h2><strong class="service-state" data-online="'+s.online+'"><i></i>'+status+'</strong><code>127.0.0.1:'+s.port+'</code></div><div class="service-action">'+btn(s.online?'shutdown':'startup',s.online?'stop':'start',busy,s.online)+'</div></section>';
 const nativeStatus=t(s.statusUnavailable?'stateUnavailable':window.backend.mac&&s.messageBridge?.phase==='connected'?'bridgeBound':s.native?.connected?'nativeConnected':s.connecting?'connectingWechat':'nativeDisconnected');
 const errors=(s.native?.error||s.resumeError)?'<p class="error-code">'+esc(t('wechatConnectFailed'))+'</p>':'';
 const metric=(route,key,value)=>'<a class="metric" href="#'+route+'">'+icon(route)+'<span>'+t(key)+'</span><strong>'+esc(value)+'</strong><i aria-hidden="true">↗</i></a>';
 if(window.backend.mac&&route==='connection'){
  const apiProblem=s.apiError?'<p role="status">'+esc(t(s.apiError))+'</p>':'';
  const cancelRestore=s.resumeApi&&!s.online?btn('disableApiRestore','stop',busy,true):'';
  const port=panel('apiPort','<input id="apiPort" type="number" min="1024" max="65535" value="'+apiPort+'" '+(s.online?'disabled':'')+'><p>'+t('macLocalApi')+'</p>'+apiProblem+cancelRestore);
  const advanced='<details data-wx-fold="diagnostics" '+(s.apiError||s.selection?.pending?'open':'')+'><summary>'+t('wxAdvanced')+'</summary>'+port+macLocalView(s)+macNativeView(s)+macSelectionView(s)+'</details>';
  return server+'<p>'+t('wxLocalOnly')+'</p>'+macBridgeView(s)+(simpleMode()?'':advanced);
 }
 if(route==='overview')return server+'<div class="metrics">'+metric('connection','hero',nativeStatus)+metric('bots','bots',s.bots.filter(b=>!b.revoked).length)+metric('messages','messages',s.total)+'</div>'+errors+panel('events',s.events.length?'<ol class="records">'+s.events.map(e=>'<li><b>'+t('event_'+e.kind)+'</b><time>'+esc(new Date(e.at).toLocaleString(prefs.locale))+'</time></li>').join('')+'</ol>':'<p class="blank-state">'+t('noActivity')+'</p>');
 if(route==='connection'){
  const clients=s.installations||[];
  const detected=clients.length?'<label>'+t('wechatClient')+'<select id="wechatClient">'+clients.map(c=>'<option value="'+esc(c.id)+'" '+(selectedInstallation===c.id?'selected':'')+'>'+esc(c.version+' · '+c.architecture+' · '+t(c.compatibility==='native_check_required'?'adapterReady':'adapterPending')+(c.process_ids.length?' · '+t('clientRunning'):''))+'</option>').join('')+'</select></label>':'';
  return server+panel('hero','<p class="native-state">'+nativeStatus+'</p>'+errors+(s.accountLabel?'<p>'+esc(s.accountLabel)+'</p>':'')+detected+'<p>'+t(s.autoConnect?'autoConnectOn':'autoConnectOff')+'</p><div class="actions">'+btn(s.autoConnect?'disableAutoConnect':'enableAutoConnect','autoConnect',busy,true)+btn('detectWechat','detectWechat',busy,true)+btn(activeOperation==='connect'||s.connecting?'connectingWechat':s.native?.connected?'disconnectNative':'connectNative',s.native?.connected?'disconnect':'connect',busy||s.connecting)+'</div>')+panel('apiPort','<input id="apiPort" type="number" min="1024" max="65535" value="'+apiPort+'" '+(s.online?'disabled':'')+'><p>'+t('apiNote')+'</p>');
 }
 if(route==='bots'){
  const access=botAccessDraft || (s.canSend?(s.canReadChatNames?'reply-directory':'reply'):'status');
  const option=(value,key)=>'<option value="'+value+'" '+(access===value?'selected':'')+'>'+t(key)+'</option>';
  const directoryOptions=window.backend.mac&&s.canReadChatNames
   ? option('read-directory','chatReadDirectory')+(s.canSend?option('reply-directory','chatReplyDirectory'):''):'';
  const reason=s.statusUnavailable?'stateUnavailable':!s.receiveAccount?'pairNeedsWechat':!s.canSend?'pairNeedsSend':null;
  const quick=window.backend.mac?'<p>'+t('pairScope')+'</p>'+btn('pairWendi','grantWendi',busy||!!reason)+
   (reason?'<p role="status">'+t(reason)+'</p>':'<p>'+t('pairSteps')+'</p>'):'';
  const custom='<label>'+t('botName')+' <input id="botName" maxlength="60" value="'+esc(botName)+'" placeholder="温迪"></label><p>'+t('scope')+'</p>'+
   (s.receiveAccount?'<label>'+t('botAccess')+' <select id="botAccess">'+option('status','statusOnly')+option('read','chatRead')+
   (s.canSend?option('reply','chatReply'):'')+directoryOptions+'</select></label>':'')+
   btn('issue','grant',busy||!s.online)+(s.online?'':'<p>'+t('pairNeedsApi')+'</p>');
  const records='<ol class="records">'+s.bots.map(b=>'<li><b>'+esc(b.label)+'</b>'+(b.revoked?'<span>'+t('revokedGrant')+'</span>':'<button data-revoke="'+esc(b.id)+'">'+t('revoke')+'</button>')+'</li>').join('')+'</ol>';
  return panel('bots',quick+(!simpleMode()?'<details data-wx-fold="custom-bot"><summary>'+t('customBot')+'</summary>'+custom+'</details>':'')+records);
 }
 if(route==='messages')return panel('messages','<p>'+t(s.messagesUnavailable?'receivedListUnavailable':'recentNative')+'</p><label>'+t('liveFind')+' <input id="search" maxlength="200" value="'+esc(query)+'"></label><div class="actions">'+btn('liveFind','state',busy)+'</div><ol class="records">'+s.rows.map(renderReceived).join('')+'</ol>')+panel('localFiles',(s.archiveUnavailable?'<p>'+t('archiveUnavailable')+'</p>':'')+'<div class="actions">'+btn('localImport','import',busy,true)+btn('liveExport','export',busy,true)+'</div><ol class="records">'+(s.archiveRows||[]).map(r=>'<li><div><b>'+esc(r.chat)+'</b><p>'+esc(r.body)+'</p></div><time>'+esc(r.at)+'</time></li>').join('')+'</ol>');
 if(route==='outbox'){
  const rows=window.backend.mac&&s.statusUnavailable?[]:s.outbox||[];
  const records=rows.map(row=>{
   const time=Number.isFinite(row.updatedAt)?'<time>'+esc(new Date(row.updatedAt*1000).toLocaleString(prefs.locale))+'</time>':'';
   const check=window.backend.mac&&row.canReconcile
    ? '<button class="secondary" data-reconcile="'+esc(row.id)+'" '+(busy?'disabled':'')+'>'+t('receiptCheck')+'</button>':'';
   return '<li><code>'+esc(row.id)+'</code><b>'+esc(t('send_'+(row.evidence||row.state)))+'</b>'+time+check+'</li>';
  }).join('');
  const empty=window.backend.mac&&!s.receiveAccount?'<p>'+t('receiptNeedsAccount')+'</p>':'';
  return panel('outbox','<p>'+t(s.receiptsUnavailable?'receiptListUnavailable':'receiptNote')+'</p>'+btn('refresh','state',busy,true)+empty+'<ol class="records">'+records+'</ol>');
 }
 if(route==='capabilities'){
  const mac=window.backend.mac;
  const rows=(mac&&s.statusUnavailable?[]:s.capabilities||[]).map(c=>{
   const title=mac?t('macCapability_'+c.id):c.title||c.name||c.id;
   const status=mac?t(c.availability==='ready'?'capabilityReady':'capabilityUnavailable'):c.status||c.availability||'';
   return '<li><div><b>'+esc(title)+'</b>'+(c.description?'<p>'+esc(c.description)+'</p>':'')+'</div><code>'+esc(status)+'</code></li>';
  }).join('');
  const empty=mac&&s.statusUnavailable?'<p role="status">'+t('stateUnavailable')+'</p>':'';
  return panel('capabilities','<p>'+t(mac?'macCapabilityNote':'capabilityNote')+'</p>'+empty+'<ol class="records">'+rows+'</ol>');
 }
 if(route==='diagnostics')return panel('diagnostics',btn('refresh','diagnostic',busy,true)+(diagnostic?'<pre class="diagnostic">'+esc(JSON.stringify(diagnostic,null,2))+'</pre>':'<p>'+t('diagnosticNote')+'</p>'));
 return panel('scenery','<div class="skins">'+['wind','city','plain'].map(k=>choice('scenery',k,'<i class="swatch '+k+'"></i>'+t(k),prefs.scenery===k)).join('')+'</div><label class="check"><input type="checkbox" data-setting="decoration" '+(prefs.decoration?'checked':'')+'>'+t('decor')+'</label><label class="check"><input type="checkbox" data-setting="motion" '+(prefs.motion?'checked':'')+'>'+t('motion')+'</label>')+'<div class="cols">'+panel('theme','<div class="choices">'+['light','dark'].map(k=>choice('theme',k,t(k),prefs.theme===k)).join('')+'</div>')+panel('language','<select aria-label="'+t('language')+'" data-setting="locale">'+Object.entries(localeNames).map(([k,v])=>'<option value="'+k+'" '+(k===prefs.locale?'selected':'')+'>'+v+'</option>').join('')+'</select>')+'</div>';
}
function choice(field,value,label,sel){return '<button data-field="'+field+'" data-value="'+value+'" aria-pressed="'+sel+'">'+label+'</button>';}
let lastPage, lastEvent, lastNavLocale, lastMode;
function render(){
 const route=page(),s=service,root=document.documentElement;
 root.lang=prefs.locale;Object.assign(root.dataset,{theme:prefs.theme,skin:prefs.scenery,decor:String(prefs.decoration),motion:String(prefs.motion)});
 const oldTab=document.querySelector('nav [aria-current]')?.getBoundingClientRect();
 const subtitleLocale=prefs.locale.startsWith('en')?'zh-CN':'en-US';
 const navLink=k=>{
  const selected=k===route?' aria-current="page"':'';
  return '<a href="#'+k+'" aria-label="'+esc(t(k))+'"'+selected+'>'+icon(k)+
    '<span class="nav-caption"><b>'+esc(t(k))+'</b><small aria-hidden="true" lang="'+subtitleLocale+'">'+
    esc(strings[k][subtitleLocale])+'</small></span></a>';
 };
 if(route!==lastPage)window.wealSidebar.reveal(route);
 const content='<article><div class="page-head"><h1>'+t(route)+'</h1></div>'+view(route,s)+'<div role="status" id="notice">'+esc(notice)+'</div></article>';
 if(!document.querySelector('.side-nav')||lastNavLocale!==prefs.locale||lastMode!==simpleMode()){
  const scroll=document.querySelector('.side-nav')?.scrollTop||0;
  document.querySelector('#app').innerHTML='<header class="mast"><div class="mast-inner"><a class="brand" href="#overview" aria-label="WeAL"><img src="assets/alwe-icon.png" alt=""><span class="brand-type"><b>WeAL</b><small>workspace</small></span></a><span class="build-version">'+esc(window.backend.version||'0.4.7-public-preview')+'</span><div class="interface-mode" role="group" aria-label="'+t('interfaceMode')+'">'+
   ['simple','professional'].map(mode=>'<button data-interface-mode="'+mode+'" aria-pressed="'+((window.wealMode?.get()||'professional')===mode)+'">'+t(mode==='simple'?'modeSimple':'modeProfessional')+'</button>').join('')+'</div></div></header><nav class="side-nav" aria-label="'+t('navSections')+'">'+window.wealSidebar.html(navLink,t,visiblePages())+'</nav><main>'+content+'</main>';
  document.querySelector('.side-nav').scrollTop=scroll;lastNavLocale=prefs.locale;lastMode=simpleMode();
 }else if(route!=='management'||lastPage!==route||!document.querySelector('#managementFrame')){
  const main=document.querySelector('main');
  const folds=route===lastPage ? [...main.querySelectorAll('details[data-wx-fold][open]')].map(el=>el.dataset.wxFold) : [];
  main.innerHTML=content;
  if(folds.length)for(const el of main.querySelectorAll('details[data-wx-fold]'))if(folds.includes(el.dataset.wxFold))el.open=true;
 }else{
  // Preserve the management frame, forms and pending requests when a state
  // read that began on the previous page finishes after navigation.
  document.querySelector('#notice').textContent=notice;
 }
 // Keep the actual sidebar nodes alive during state polling and page changes.
 // Native details animations, keyboard focus and scroll position then stay intact.
 window.wealSidebar.sync(route);
 const latest=s.events[0];
 if(route!==lastPage){
  document.querySelector('article').classList.add('page-enter');
  const tab=document.querySelector('nav [aria-current]');
  if(oldTab?.height>0 && prefs.motion && matchMedia('(prefers-reduced-motion: no-preference)').matches){
   const current=tab.getBoundingClientRect();
   const marker=document.createElement('i');marker.className='tab-travel';marker.setAttribute('aria-hidden','true');
   tab.append(marker);
   const distance=oldTab.top+oldTab.height/2-current.top-current.height/2;
   const slide=marker.animate([{transform:'translateY('+distance+'px) scaleY('+oldTab.height/current.height+')'},{transform:'none'}],{duration:320,easing:'cubic-bezier(.2,.75,.2,1)'});
   slide.finished.then(()=>marker.remove(),()=>marker.remove());
  }
 }else if(latest && latest.id!==lastEvent?.id &&
    (route==='overview' || (route==='messages' && (filter==='all'||filter===latest.kind)))){
  document.querySelector('.records li')?.classList.add('event-enter');
 }
 lastPage=route;
 lastEvent=latest;
}
async function save(key,value){
 if(pending)return;pending=true;
 try{prefs=await window.appearance.save({...prefs,[key]:value});render();}
 catch{render();document.querySelector('#notice').textContent=t('failed');}finally{pending=false;}
}
document.addEventListener('click',e=>{const b=e.target.closest('button');if(!b||b.disabled)return;
 if(b.dataset.field){if(b.dataset.field==='filter'){filter=b.dataset.value;render();}else void save(b.dataset.field,b.dataset.value);return;}
 if(window.backend.mac&&b.dataset.reconcile){void action('macOutboxReconcile',{id:b.dataset.reconcile,account:service.receiveAccount});return;}
 if(b.dataset.revoke){void action('revoke',{id:b.dataset.revoke});return;}
 if(b.dataset.act==='macSelectionArm'){const field=document.querySelector('#selectionText');const text=field.value;field.value='';void action('macSelectionArm',{text});return;}
 if(b.dataset.act==='asrChoose'){void chooseSpeech();return;}
 if(b.dataset.act==='unlock'){const field=document.querySelector('#unlockPassword');const password=field.value;field.value='';void action('unlock',{password});return;}
 if(b.dataset.act)void action(b.dataset.act);
});
async function chooseSpeech(){
 if(speechBusy)return;
 speechBusy=true;speechStatus='asrWait';render();
 try{
  const r=await window.speech.choose();
  if(!r.canceled)speechText=r.ok?r.text:'';
  speechStatus=r.canceled?'':!r.ok?r.error:r.text?'':'asrEmpty';
 }catch{speechStatus='liveError';speechText='';}
 finally{speechBusy=false;if(page()==='speech')render();}
}
function stateForPage(result){
 if(!window.backend.mac)return result;
 const route=page();
 return {...result,...route==='messages'?{}:{rows:[],archiveRows:[]},...route==='outbox'?{}:{outbox:[]},
  ...route==='capabilities'?{}:{capabilities:[]},...route==='diagnostics'?{}:{diagnostic:undefined}};
}
async function action(op,extra={}){
 if(window.backend.mac)extra={view:page(),...macBridgePayload(op),...extra};
 if(busy)return;busy=true;activeOperation=op;notice=op==='connect'?t('connectingWechat'):'';
 const payload={...(op==='autoConnect'?{enabled:!service.autoConnect}:{}),label:botName.trim()||'温迪',query,port:apiPort,installationId:selectedInstallation||document.querySelector('#wechatClient')?.value,...(op==='grant'?{access:document.querySelector('#botAccess')?.value||'status',account:service.receiveAccount}:{}),...extra};render();
 try{if(polling)await polling;const r=await window.backend.action(op,payload);if(!r.ok){notice=op==='start'&&window.backend.mac?t(r.error):['connect','start'].includes(op)?t('wechatConnectFailed'):t('liveError')+' · '+t(r.error);if(op==='state')service={...service,statusUnavailable:true,canSend:false};}else{service=stateForPage(r);notice=op==='connect'?t(r.native?.connected?'wechatConnected':'wechatConnectFailed'):'';if(op==='start')portDirty=false;if(!portDirty)apiPort=r.port;if(r.diagnostic&&(!window.backend.mac||page()==='diagnostics'))diagnostic=r.diagnostic;if(op==='grant'||op==='grantWendi'){notice=t(op==='grantWendi'?'pairCopied':'copied');}}}
 catch{notice=['connect','start'].includes(op)?t('wechatConnectFailed'):t('liveError');}finally{
  busy=false;activeOperation='';render();
  if(window.backend.mac && payload.view!==page() && macDataPages.includes(page()))void action('state');
 }
}
document.addEventListener('input',e=>{if(e.target.id==='search')query=e.target.value;if(e.target.id==='botName'){botName=e.target.value;const grant=document.querySelector('[data-act=grant]');if(grant)grant.disabled=busy||!service.online;}});
document.addEventListener('change',e=>{if(e.target.id==='botAccess')botAccessDraft=e.target.value;if(e.target.id==='wechatClient')selectedInstallation=e.target.value;if(e.target.id==='apiPort'){apiPort=Number(e.target.value);portDirty=true;}if(e.target.dataset.setting)void save(e.target.dataset.setting,e.target.type==='checkbox'?e.target.checked:e.target.value);});
addEventListener('hashchange',()=>{
 if(!prefs)return;
 if(window.backend.mac&&page()!=='diagnostics')diagnostic=null;
 service=stateForPage(service);
 render();
 if(window.backend.mac && macDataPages.includes(page()))void action('state');
});
window.appearance.load().then(v=>{prefs=v;render();void action('state');});
window.backend.onNavigate?.(route=>{location.hash=route;});
setInterval(async()=>{
 if(page()==='management'||!prefs||busy||polling||document.hidden||['INPUT','SELECT','TEXTAREA'].includes(document.activeElement?.tagName))return;
 let changed=false;
 polling=(async()=>{
 try{const r=await window.backend.action('state',window.backend.mac?{view:page(),query}:{query});if(r.ok){service=stateForPage(r);if(!portDirty)apiPort=r.port;changed=true;}else if(r.error!=='busy'){service={...service,statusUnavailable:true,canSend:false};changed=true;}}catch{service={...service,statusUnavailable:true,canSend:false};changed=true;}finally{if(changed)render();}
 })();try{await polling;}finally{polling=null;}
},5000);

document.addEventListener('click',event=>{
 const button=event.target.closest('[data-interface-mode]');
 if(!button||busy||!window.wealMode?.set(button.dataset.interfaceMode))return;
 if(!visiblePages().includes(location.hash.slice(1)))location.hash=visiblePages()[0];
 render();
});
