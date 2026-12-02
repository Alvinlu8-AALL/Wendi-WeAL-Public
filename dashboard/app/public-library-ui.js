(()=>{
 const api=window.desktopBridge.memory,previous=bind;let rows=[],editing=null,busy=false,error='';
 let transfer=null;
 function transfersCard(){
  const buttons=[['import','批量导入 JSON'],['export','导出 JSON'],['restore','从文件恢复'],['previous','恢复上一版']];
  let preview='';
  if(transfer){
   const v=transfer,merge=v.mode==='merge';
   const labels={add:'新增',same:merge?'已存在，跳过':'保留',conflict:'同一编号内容不同，跳过',replace:'替换'};
   const items=v.details.map(x=>'<details class="help-card"><summary>'+esc(x.title)+' · '+esc(labels[x.status])+'</summary><p style="overflow-wrap:anywhere">'+esc(x.url)+'</p><p style="white-space:pre-wrap">'+esc(x.content)+'</p>'+
     (!merge?'<p>'+ (x.enabled?'恢复后可引用':'恢复后停用')+'</p>':'')+'</details>').join('');
   const removed=v.removed.length?'<p>恢复时移出当前库的资料：'+v.removed.map(esc).join('、')+'</p>':'';
   preview='<section class="help-card"><h3>'+(merge?'导入预览':'恢复预览')+'</h3><p>'+
     (v.damaged?'当前资料库损坏。恢复时会单独保留损坏原件。':'当前 '+esc(v.currentCount)+' 份。')+
     (merge?'新增 '+v.details.filter(x=>x.status==='add').length+' 份，重复或冲突 '+v.details.filter(x=>x.status!=='add').length+' 份。':'')+
     '操作后共 '+esc(v.total)+' 份。</p>'+items+removed+
     (v.changed?'<label class="ai-check"><input id="publicTransferShared" type="checkbox">我已核对这些内容可以向所有授权聊天共享</label>':'<p>此次操作没有变更。</p>')+
     '<div class="spaced-actions">'+(v.changed?'<button class="button primary" id="publicTransferApply" disabled>'+(merge?'添加预览中的新资料':'确认恢复备份')+'</button>':'')+'<button class="button" id="publicTransferCancel">'+(v.changed?'取消':'关闭预览')+'</button></div></section>';
  }
  return card('批量管理与备份','<p class="hint">导入先预览，新增资料默认停用。导出的 JSON 保留启用状态，可单独恢复公开资料库。恢复会暂停微信监听。</p><div class="spaced-actions">'+
   buttons.map(([id,label])=>'<button class="button" id="publicTransfer-'+id+'" '+(busy?'disabled':'')+'>'+label+'</button>').join('')+'</div>'+
   '<details><summary>批量导入格式</summary><p>UTF-8 JSON，最多 30 份、1 MB。也可直接选择以前导出的文件。</p><pre style="white-space:pre-wrap">'+
    esc(JSON.stringify({version:1,rows:[{title:'资料标题',url:'https://example.org/article',content:'可以公开共享的正文'}]},null,2))+'</pre></details>'+preview);
 }
 async function fileAction(kind){
  if(busy)return;
  const previewing=['import','restore','previous'].includes(kind);
  if(kind==='apply'&&(!transfer||!$('#publicTransferShared')?.checked))return;
  busy=true;
  try{
   let result;
   if(previewing)result=await api.action('public-file-preview',{mode:kind==='import'?'merge':'restore',previous:kind==='previous'});
   else if(kind==='apply')result=await api.action('public-file-commit',{token:transfer.token,shared:true});
   else if(kind==='export')result=await api.action('public-file-export');
   else result=await api.action('public-file-cancel');
   if(previewing||kind==='cancel'||kind==='apply')transfer=null;
   if(!result.ok){error=result.message;toast(error);return;}
   error='';
   if(result.preview)transfer=result.preview;
   if(kind==='export'&&!result.canceled)toast('已导出 '+result.count+' 份公开资料');
   if(kind==='apply'&&!result.canceled){
    editing=null;const latest=await api.action('public-sources');if(latest.ok)rows=latest.rows;
    toast(result.stopped?'公开资料已恢复，可在工作台重新开启监听':'已添加 '+(result.added||0)+' 份资料，可按需启用');
   }
  }catch{error='公开资料操作暂未完成，请刷新列表核对。';}
  finally{busy=false;if(location.hash==='#sources')render();}
 }
 renderSources=function(){return heading('PUBLIC SOURCES','公开资料库','人工添加的共享资料，与私人聊天记忆分开。')+transfersCard()+card('资料与来源',`<p class="hint">只保存你确认可以给所有已授权聊天引用的公开内容，不要粘贴私人聊天、联系方式或密钥。不会自动访问来源网址，也不代表已经联网核实。发送“查资料：关键词”才查询本库；群聊仍需叫已分配的人格名或真正 @ 当前微信账号。编辑、停用和删除会暂停自动回复，完成后请到微信接入页重新开启。每次修改保留上一次本地备份。</p><p>共 ${rows.length}/30 份资料</p>${error?`<p class="ai-error">${esc(error)}</p>`:''}<button class="button" id="publicSourcesRefresh">刷新列表</button><form id="publicSourceForm"><h3>${editing?'编辑资料':'添加资料'}</h3><label class="field">标题<input name="title" required maxlength="80" value="${esc(editing?.title||'')}"></label><label class="field">公开来源链接（HTTPS，不带查询参数）<input name="url" required type="url" maxlength="600" value="${esc(editing?.url||'')}" placeholder="https://example.org/article"></label><label class="field">你提供的资料正文<textarea name="content" required maxlength="6000" rows="7">${esc(editing?.content||'')}</textarea></label><label class="ai-check"><input name="enabled" type="checkbox" ${editing?.enabled===false?'':'checked'}>允许引用这份资料</label><label class="ai-check"><input name="shared" type="checkbox" required>我确认上述内容是可向所有已授权聊天共享的公开资料</label><div class="spaced-actions"><button class="button primary" ${busy?'disabled':''}>保存公开资料</button><button type="button" class="button" id="publicSourceCancel">取消编辑</button></div></form>`+rows.map((r,i)=>`<section class="help-card" style="margin-top:14px"><h3>${esc(r.title)}</h3><p>${r.enabled?'可引用':'已停用'} · ${r.content.length}字符</p><p style="overflow-wrap:anywhere">${esc(r.url)}</p><details><summary>查看正文</summary><p style="white-space:pre-wrap">${esc(r.content)}</p></details><div class="spaced-actions"><button class="button" data-public-edit="${i}">编辑</button><button class="button" data-public-toggle="${i}">${r.enabled?'停用':'启用'}</button><button class="button" data-public-delete="${i}">删除资料</button></div></section>`).join(''));};
 async function reload(){const r=await api.action('public-sources');error=r.ok?'':r.message;if(r.ok)rows=r.rows;if(location.hash==='#sources')render();}
 async function mutate(action,p){if(busy)return;busy=true;try{const r=await api.action(action,p);if(!r.ok){error=r.message;toast(r.message);return;}if(!r.canceled){editing=null;transfer=null;toast('公开资料已更新，请重新开启微信自动回复');}busy=false;await reload();}finally{busy=false;}}
 bind=function(){previous();if(location.hash!=='#sources')return;
  for(const kind of ['import','export','restore','previous']){
   const btn=$('#publicTransfer-'+kind);if(btn)btn.onclick=()=>fileAction(kind);
  }
  const confirm=$('#publicTransferShared'),apply=$('#publicTransferApply');
  if(confirm&&apply){confirm.onchange=()=>{apply.disabled=!confirm.checked||busy;};apply.onclick=()=>fileAction('apply');}
  if($('#publicTransferCancel'))$('#publicTransferCancel').onclick=()=>fileAction('cancel');
  if($('#publicSourcesRefresh'))$('#publicSourcesRefresh').onclick=reload;
  if($('#publicSourceCancel'))$('#publicSourceCancel').onclick=()=>{editing=null;render();};
  if($('#publicSourceForm'))$('#publicSourceForm').onsubmit=async e=>{e.preventDefault();const data=new FormData(e.target);await mutate('save-public-source',{row:{...editing?.id?{id:editing.id}:{},title:String(data.get('title')),url:String(data.get('url')),content:String(data.get('content')),enabled:data.has('enabled'),shared:data.has('shared')}});};
  document.querySelectorAll('[data-public-edit]').forEach(b=>b.onclick=()=>{editing={...rows[Number(b.dataset.publicEdit)]};render();});
  document.querySelectorAll('[data-public-toggle]').forEach(b=>b.onclick=()=>{const r=rows[Number(b.dataset.publicToggle)];void mutate('save-public-source',{row:{...r,enabled:!r.enabled,shared:true}});});
  document.querySelectorAll('[data-public-delete]').forEach(b=>b.onclick=()=>void mutate('delete-public-source',{id:rows[Number(b.dataset.publicDelete)].id}));
 };
 window.addEventListener('hashchange',()=>{if(location.hash==='#sources')void reload();});
})();
