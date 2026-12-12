(()=>{
 const api=window.desktopBridge.publicSetup;let feedback='',working=false;
 titles.setup='首次设置';
 const mac = window.desktopBridge.platform === 'darwin';
 const macChannel = '在 WeAL 连接并确认自己的微信账号，再导入收发授权。监听好友、群聊和回复规则统一在温迪设置。';
 if(mac){
  const guide=document.querySelector('#guide');
  guide.querySelector('p').textContent=macChannel;
  guide.querySelector('ol').hidden=true;
  guide.querySelector('.note').textContent='在 WeAL 完成微信连接，并在 Bot 授权中创建温迪的收发授权。';
 }
 window.renderPublicSetup=()=>{
  const model = card('1. 连接 AI', `<p>在聊天测试页选择 DeepSeek、OpenAI 或兼容接口，填写自己的 API Key，读取模型后保存。模型费用由服务商收取。</p><a class="button" href="#playground">配置 AI</a><p>OFM 需要另行安装、启动本机服务并按其说明设置，不附带账号或免费额度保证。</p><button class="button" id="officialOfm">打开 OFM 官方发布页</button>`);
  const savedBinding=window.publicWealConfigured?'<p>已在本机保存微信连接。开启自动回复时会重新核对当前账号和权限。</p>':'';
  const quickConnect = `<button class="button primary" id="publicClipboardConnect" ${working?'disabled':''}>从剪贴板连接 WeAL</button>`;
  const connectionForm = `${savedBinding}<form id="publicConnect"><textarea id="publicConnection" rows="5" autocomplete="off" spellcheck="false" placeholder="粘贴 WeAL 连接配置，不要发给别人"></textarea>${mac?'<button class="button" type="submit" value="check-service" '+(working?'disabled':'')+'>检查本机连接</button>':''}<button class="button primary" ${working?'disabled':''}>${working?'正在检查…':mac?'核对收发权限并保存':'检查并保存'}</button></form><p role="status">${esc(feedback)}</p>`;
  const channel = mac
   ? card('2. 本机微信', `<p>${macChannel}</p><p>打开 WeAL 连接自己的微信账号，启动本机服务，在「Bot 授权」创建收发授权并复制连接配置。</p>${quickConnect}<details ${working||feedback?'open':''}><summary>检查或导入 WeAL 连接</summary>${connectionForm}</details>`)
   : card('2. 导入 WeAL 连接', `<p>打开 WeAL 公开版，登录并连接自己的 Windows 微信，在 Bot 授权页创建收发授权，复制连接配置后粘贴到这里。配置只在本机加密保存。</p>${quickConnect}${connectionForm}`);
  const personas = card(mac?'3. 设置人格':'3. 人格和聊天权限', `<p>默认温迪。可以创建自己的角色，分别为聊天分配人格。首次安装没有聊天授权，不会自动对所有人回复。</p><a class="button" href="#persona">编辑人格</a>${mac&&!window.publicWealConfigured?'':' <a class="button" href="#connection">选择聊天并开启监听</a>'}`);
  return heading('GET STARTED','温迪',mac?'配置模型后即可与温迪试聊。':'用你自己的模型和微信开始。')+model+channel+personas;
 };
 const connectClipboard=async()=>{
  if(working)return;
  const input=$('#publicConnection');if(!input)return;
  const details=input.closest('details');if(details)details.open=true;
  input.value='';input.focus();working=true;feedback='';
  let timer,listener;
  const pasted=new Promise(resolve=>{
   const finish=()=>{clearTimeout(timer);input.removeEventListener('input',listener);resolve(input.value);};
   listener=finish;input.addEventListener('input',listener,{once:true});timer=setTimeout(finish,2500);
  });
  try{
   await api.action('paste-connection');
   const value=await pasted;input.value='';
   if(!value.trim()){feedback='系统未提供剪贴板内容。请在输入框按 ⌘V 粘贴，再点「核对收发权限并保存」。';return;}
   render();
   const r=await api.action('import',value);if(r.ok)window.publicWealConfigured=true;
   feedback=r.message||'连接未完成';
  }catch{feedback='无法执行系统粘贴。请在输入框按 ⌘V，再核对并保存。';}
  finally{clearTimeout(timer);input.removeEventListener('input',listener);working=false;render();}
 };
 const oldBind=bind;bind=function(){oldBind();const clip=$('#publicClipboardConnect');if(clip)clip.onclick=connectClipboard;const form=$('#publicConnect');if(form)form.onsubmit=async e=>{e.preventDefault();const op=e.submitter?.value==='check-service'?'check-service':'import';const value=$('#publicConnection').value;$('#publicConnection').value='';working=true;feedback='';render();try{const r=await api.action(op,value);if(r.ok&&op==='import')window.publicWealConfigured=true;feedback=r.message||'已保存';}catch{feedback='无法连接到微信';}finally{working=false;render();}};const ofm=$('#officialOfm');if(ofm)ofm.onclick=()=>api.action('ofm-download');};
 if(!document.querySelector('[data-page=setup]'))document.querySelector('#nav').insertAdjacentHTML('afterbegin','<a href="#setup" data-page="setup">＋ <span>首次设置</span></a>');
 const initialRoute=location.hash;
 api.action('status').then(async connection=>{
  window.publicWealConfigured=connection.configured===true;
  if(window.publicWealConfigured){render();return;}
  if(!mac){location.hash='setup';return;}
  const model=await window.desktopBridge.ai.action('status');
  if(location.hash===initialRoute && (!initialRoute||initialRoute==='#overview')){
   location.hash=model?.state?.hasKey?'playground':'setup';
  }else{render();}
 }).catch(()=>{if(!location.hash)location.hash='setup';});
})();
