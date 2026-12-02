(() => {
 const api=window.desktopBridge.examples,oldBind=bind;
 let rows=[],draft={},results=[],working=false,query='';
 const val=k=>esc(draft[k]||'');
 const textarea=(id,label,key,max,lines=3)=>field(label,`<textarea id="${id}" name="${key}" rows="${lines}" maxlength="${max}">${val(key)}</textarea>`);
 renderExpression=function(){
  return heading('EXPRESSION','慢慢教会它，怎样接你的话。','核心人设保持独立。把满意的表达存成范例，相关时参考，随时可以撤回。')+
   `<div class="note">先填当时的情景、对方的话和你希望的回复，再保存。只有启用并确认可共享的范例会用于 AI 试聊与已授权微信聊天；最多选3段相关范例。这是表达参考，不是模型训练，也不会自动采集私人聊天。<br>范例里的人物和经历不会被当成当前事实。请使用去掉私人身份、隐私与密钥的内容。</div>`+
   `<div class="form-layout"><section class="card"><div class="card-head"><h2>${draft.id?'修改范例':'添加范例'}</h2><button class="button" id="expressionNew">新建</button></div><div class="card-body"><form id="expressionForm">`+
   field('范例名称',`<input name="title" maxlength="80" value="${val('title')}" placeholder="例如：给新朋友打个招呼">`)+
   textarea('exampleContext','当时的情景和必要前文（可选）','context',2000)+textarea('exampleInput','对方说了什么','input',1500)+
   textarea('exampleOriginal','原来的回复（可选，仅供你对照，不发给模型）','original',2000)+textarea('exampleReply','你希望温迪怎样回复','reply',2000)+
   field('场景标签（可选）',`<input name="tags" maxlength="160" value="${val('tags')}" placeholder="自我介绍 打招呼 日常接话">`)+
   `<label class="ai-check"><input type="checkbox" name="shared" ${draft.shared?'checked':''}>我确认范例不含私人信息，可以用于其他已授权聊天</label><label class="ai-check"><input type="checkbox" name="enabled" ${draft.enabled?'checked':''}>启用这个范例</label><p class="hint">不勾选启用可先保存草稿。无需修改原人设。</p><button class="button primary" ${working?'disabled':''}>保存范例</button></form></div></section>`+
   `<section class="card"><div class="card-head"><h2>我的范例</h2><span class="badge">${rows.filter(r=>r.enabled).length} 已启用 / ${rows.length}</span></div><div class="card-body"><input id="exampleSearch" value="${esc(query)}" placeholder="搜索名称、场景或内容" aria-label="搜索范例"><div class="spaced-actions" style="margin:16px 0"><button class="button" id="exampleExport">导出备份</button><button class="button" id="exampleImport">导入范例</button></div><p class="hint">导入会合并为停用草稿，不覆盖现有范例。每次保存保留一份本机上一版备份。</p>`+
   (rows.length?rows.map(r=>`<section data-example-row data-search="${esc((r.title+' '+r.input+' '+r.tags).toLowerCase())}" class="help-card" style="margin:14px 0"><b>${esc(r.title)}</b> <span class="badge">${r.enabled?'启用':'草稿/停用'}</span><p>${esc(r.input)}</p><p style="white-space:pre-wrap">${esc(r.reply)}</p><div class="spaced-actions"><button class="button" data-example-edit="${r.id}">编辑</button><button class="button" data-example-toggle="${r.id}">${r.enabled?'停用':'启用'}</button><button class="button" data-example-delete="${r.id}">删除</button></div></section>`).join(''):'<p class="hint">还没有范例。你也可以在聊天测试中收藏或改写温迪的一次回复。</p>')+
   `</div></section></div>`+
   card('同一个问题，对照看看',`<p class="hint">分别生成“不参考范例”和“参考已启用范例”的回答；每边最多请求一次，不自动重试，不发到微信，不写入当前聊天记忆。一次对照最多占用2次请求，只支持当前 OFM 连接。没有相关启用范例时不会强行引用；模型有随机性，两次回答的差异不一定来自范例。</p><form id="expressionCompare"><textarea id="comparisonInput" rows="3" maxlength="1500" placeholder="输入一个想测试的问题">${esc(draft.testInput||'')}</textarea><label class="ai-check"><input id="comparisonConsent" type="checkbox">允许将测试问题、人设与相关已启用范例发送到当前 OFM 模型</label><div class="spaced-actions"><button class="button primary" ${working?'disabled':''}>${working?'正在生成对照…':'生成两份回答'}</button><button class="button" type="button" id="comparisonCancel" ${working?'':'disabled'}>取消等待</button></div></form>`+
   (results.length?`<div class="columns" style="margin-top:20px">${results.map(r=>`<div><h3>${r.withExamples?'参考已启用范例':'不参考范例'}</h3><p style="white-space:pre-wrap">${esc(r.reply)}</p><small>${(r.elapsedMs/1000).toFixed(1)}秒</small></div>`).join('')}</div>`:''));
 };
 async function act(action,payload){try{const r=await api.action(action,payload);if(!r.ok){toast(r.message||'操作未完成');return null;}if(r.rows)rows=r.rows;return r;}catch{toast('无法操作范例库，请重试');return null;}}
 const refresh=()=>{if(location.hash==='#expression')render();};
 window.WendiExpression={capture(turn){draft={input:turn.text,original:turn.reply,reply:turn.reply,context:'',shared:false,enabled:false};location.hash='expression';refresh();}};
 bind=function(){oldBind();
  const form=$('#expressionForm');if(form){form.oninput=()=>{const f=new FormData(form);for(const k of ['title','context','input','original','reply','tags'])draft[k]=String(f.get(k)||'');draft.shared=f.has('shared');draft.enabled=f.has('enabled');};
   form.onsubmit=async e=>{e.preventDefault();if(working)return;if(await act('save',draft)){draft={};refresh();toast('范例已保存；启停会在下一次请求生效');}};
  }
  if($('#expressionNew'))$('#expressionNew').onclick=()=>{draft={};refresh();};
  document.querySelectorAll('[data-example-edit]').forEach(b=>b.onclick=()=>{draft={...rows.find(r=>r.id===b.dataset.exampleEdit)};refresh();$('#exampleInput')?.focus();});
  document.querySelectorAll('[data-example-toggle]').forEach(b=>b.onclick=async()=>{const row=rows.find(r=>r.id===b.dataset.exampleToggle);if(!row.shared){toast('请先编辑范例，确认不含私人信息并允许共享');return;}await act('toggle',{id:row.id,enabled:!row.enabled});refresh();});
  document.querySelectorAll('[data-example-delete]').forEach(b=>b.onclick=async()=>{if(!confirm('删除这个表达范例？原人设和聊天记录不会改变。'))return;await act('remove',{id:b.dataset.exampleDelete});if(draft.id===b.dataset.exampleDelete)draft={};refresh();});
  const search=$('#exampleSearch');if(search)search.oninput=e=>{query=e.target.value;document.querySelectorAll('[data-example-row]').forEach(r=>r.style.display=r.dataset.search.includes(query.toLowerCase())?'':'none');};
  for(const [id,action] of [['exampleExport','export'],['exampleImport','import']])if($('#'+id))$('#'+id).onclick=async()=>{await act(action);refresh();};
  const compare=$('#expressionCompare');if(compare){$('#comparisonInput').oninput=e=>draft.testInput=e.target.value;compare.onsubmit=async e=>{
   e.preventDefault();if(working)return;const input=$('#comparisonInput').value;if(!input.trim()){toast('先填写测试问题');return;}if(!$('#comparisonConsent').checked){toast('请先勾选发送测试内容的确认项');return;}
   working=true;results=[];refresh();try{const r=await window.desktopBridge.ai.action('compare-style',{text:input,consent:true});if(r.ok)results=r.results;else toast(r.message||'对照没有完成');}catch{toast('对照没有完成');}finally{working=false;refresh();}
  };}
  if($('#comparisonCancel'))$('#comparisonCancel').onclick=()=>window.desktopBridge.ai.action('cancel');
 };
 void act('list').then(refresh);
})();
