(() => {
 const api=window.desktopBridge.examples,oldBind=bind;
 let rows=[],settings={},counts={},draft={},results=[],selected=[],working=false,query='',filter='all',page=1,importPreview=null,persona='',loaded=false,loadFailed=false,previewText='';
 const val=k=>esc(draft[k]||'');
 const textarea=(id,label,key,max,lines=3)=>field(label,'<textarea id="'+id+'" name="'+key+'" rows="'+lines+'" maxlength="'+max+'">'+val(key)+'</textarea>');
 const refresh=()=>{if(location.hash==='#expression')render();};
 const current=()=>config.personaId||'wendi';
 function syncPersona(){
  if(persona===current())return;
  persona=current();const own=persona;previewText='';query='';filter='all';rows=[];settings={};counts={};draft={};results=[];selected=[];importPreview=null;loaded=false;loadFailed=false;page=1;
  void act('list').then(r=>{if(persona!==own||current()!==own)return;loaded=!!r;loadFailed=!r;refresh();});
 }
 async function act(action,payload){
  const own=current();
  try{const r=await api.action(action,payload);if(current()!==own)return null;
   if(!r.ok){toast(r.message||'操作未完成');return null;}
   if(r.rows)rows=r.rows;if(r.settings)settings=r.settings;if(r.counts)counts=r.counts;return r;
  }catch{toast('无法操作语料库，请重试');return null;}
 }
 const matches=()=>rows.filter(r=>(filter==='all'||(filter==='custom'?!r.builtin:filter==='character'?r.category==='character':r.source?.kind===filter))&&
  (r.title+' '+r.input+' '+r.reply+' '+r.tags).toLowerCase().includes(query.toLowerCase()));
 function libraryRows(){
  const found=matches();
  return found.slice(0,page*30).map(r=>'<section data-example-row class="help-card" style="margin:14px 0;overflow-wrap:anywhere"><b>'+esc(r.title)+'</b> <span class="badge">'+(r.enabled?'启用':'草稿/停用')+'</span>'+
   '<p class="hint">'+esc(r.source?.label||'我的语料')+(r.source?.license?' · '+esc(r.source.license):'')+'</p>'+
   (r.source?.record?'<details class="corpus-source"><summary>查看原文出处</summary><p data-no-i18n>'+esc(r.source.dataset+' / '+r.source.split+' / '+r.source.record)+'</p><p data-no-i18n>'+esc(r.source.url)+'</p><p>'+esc(r.source.normalization)+'</p></details>':'')+
   '<div data-no-i18n><p>'+esc(r.input)+'</p><p style="white-space:pre-wrap">'+esc(r.reply)+'</p></div>'+
   '<div class="spaced-actions"><button class="button" data-example-edit="'+esc(r.id)+'">'+(r.builtin?'复制后修改':'编辑')+'</button><button class="button" data-example-toggle="'+esc(r.id)+'">'+(r.enabled?'停用':'启用')+'</button>'+
   (r.builtin?'':'<button class="button" data-example-delete="'+esc(r.id)+'">删除</button>')+'</div></section>').join('')+
   (found.length>page*30?'<button class="button" id="exampleMore">显示更多</button>':'')+(!found.length?'<p>没有符合条件的语料</p>':'');
 }
 function settingsView(){
  return card('参考设置','<label class="ai-check"><input type="checkbox" id="corpusEnabled" '+(settings.enabled?'checked':'')+'>启用语料库</label><p>保存即生效，下一次模型请求会读取新设置。</p>'+
   '<div class="spaced-actions">'+[['daily','日常表达'],['character','角色风格'],['custom','我的语料']].map(([key,label])=>'<label class="ai-check"><input type="checkbox" data-corpus-source="'+key+'" '+(settings[key]?'checked':'')+'>'+label+'</label>').join('')+'</div>'+
   '<p class="hint">内置日常 '+(counts.daily||0)+' 条，其中真人对话 '+(counts.human||0)+' 条；角色风格 '+(counts.character||0)+' 条；我的语料 '+(counts.custom||0)+' 条。</p>'+
   '<p class="hint">日常优先，单次最多参考 4 段日常与 1 段角色示例，总正文不超过 1400 字符；没有相关内容就不加入。参考内容会随消息发给当前模型，本地检索不额外调用模型。关闭后不再附加语料，独立的表达习惯学习保持原设置。</p>'+
   '<details><summary>语料来源与导入格式</summary><p>内置语料来自 LCCC 的真人社交对话，按数据集标注保留 MIT 授权。这里只还原逐字分词空格，没有让模型代写或润色回复。每条可查看来源索引；私人聊天原文没有混入内置库。</p>'+
   '<p>参考的是说话节奏，不是事实或固定答案。人物经历、时间、偏好与笑话不能照搬；当前聊天和人格规则优先。</p>'+
   '<p data-no-i18n>https://github.com/thu-coai/CDial-GPT<br>https://huggingface.co/datasets/thu-coai/lccc</p>'+
   '<p>支持 UTF-8 TXT 或 JSON，最大 4 MB、1000 条。TXT 每段两行，段落间空一行：</p><pre>用户：早上好\n回复：早上好！</pre>'+
   '<p>JSON 可用导出的格式，或对象数组：</p><pre>[{"input":"早上好","reply":"早上好！","tags":"问候"}]</pre>'+
   '<p>导入先预览，再确认为停用草稿。请去除私人信息，逐条确认允许共享后再启用。聊天数据库不会被自动复制进语料库。</p></details>');
 }
 function editorView(){
  return '<div class="form-layout"><section class="card"><div class="card-head"><h2>'+(draft.id?'修改语料':'添加语料')+'</h2><button class="button" id="expressionNew">新建</button></div><div class="card-body"><form id="expressionForm">'+
   field('语料名称','<input name="title" maxlength="80" value="'+val('title')+'" placeholder="例如：轻松地打招呼">')+
   field('语料类型','<select name="category"><option value="daily" '+(draft.category!=='character'?'selected':'')+'>日常表达</option><option value="character" '+(draft.category==='character'?'selected':'')+'>角色风格</option></select>')+
   textarea('exampleContext','当时的情景和必要前文（可选）','context',2000)+textarea('exampleInput','对方说了什么','input',1500)+
   textarea('exampleOriginal','原来的回复（可选，仅供你对照，不发给模型）','original',2000)+textarea('exampleReply','期望的回复','reply',2000)+
   field('场景标签（可选）','<input name="tags" maxlength="160" value="'+val('tags')+'" placeholder="自我介绍 打招呼 日常接话">')+
   '<label class="ai-check"><input type="checkbox" name="shared" '+(draft.shared?'checked':'')+'>我确认语料不含私人信息，可用于本人格的其他授权聊天</label>'+
   '<label class="ai-check"><input type="checkbox" name="enabled" '+(draft.enabled?'checked':'')+'>启用这条语料</label><p class="hint">不勾选启用可先保存草稿，无需修改原人设。</p><button class="button primary">保存语料</button></form></div></section>'+
   '<section class="card"><div class="card-head"><h2>全部语料</h2><span class="badge">'+rows.length+'</span></div><div class="card-body">'+
   '<input id="exampleSearch" value="'+esc(query)+'" placeholder="搜索名称、场景或内容" aria-label="搜索语料"><select id="corpusFilter" style="margin-top:12px">'+
   [['all','全部来源'],['human','真人对话'],['character','角色风格'],['custom','我的语料']].filter(([v])=>v!=='character'||rows.some(r=>r.category==='character')).map(([v,l])=>'<option value="'+v+'" '+(filter===v?'selected':'')+'>'+l+'</option>').join('')+'</select>'+
   '<div class="spaced-actions" style="margin:16px 0"><button class="button" id="exampleExport">导出我的语料</button><button class="button" id="exampleImport">导入 TXT / JSON</button></div>'+
   '<p class="hint">内置语料可以停用或复制后修改。导出包含我的语料与设置；重新导入仍需确认启用。每次保存保留上一版本机备份。</p><div id="corpusRows">'+libraryRows()+'</div></div></section></div>';
 }
 function previewView(){
  return card('本地检索预览','<form id="corpusPreview"><div class="field"><textarea aria-label="预览问题" id="corpusPreviewText" rows="2" maxlength="1500" placeholder="输入一句话，查看会参考哪些语料">'+esc(previewText)+'</textarea></div>'+
   '<button class="button" style="margin-top:12px">查看参考内容</button><p class="hint">只检索本机语料，不调用模型，不发微信。</p></form><div data-no-i18n>'+
   selected.map(r=>'<p><b>'+esc(r.title)+'</b> · '+esc(r.source)+'<br>'+esc(r.reply)+'</p>').join('')+'</div>');
 }
 function importView(){
  if(!importPreview)return '';
  return card('确认导入预览','<p>新增 '+importPreview.count+' 条，跳过重复 '+importPreview.duplicate+' 条；确认前尚未写入。</p><div style="max-height:260px;overflow:auto" data-no-i18n>'+
   importPreview.rows.slice(0,30).map(r=>'<p>'+esc(r.input)+'<br>'+esc(r.reply)+'</p>').join('')+'</div><p class="hint">这里最多显示前 30 条，确认会导入全部新增内容。</p>'+
   '<div class="spaced-actions"><button class="button primary" id="corpusImportConfirm">确认导入停用草稿</button><button class="button" id="corpusImportCancel">取消</button></div>');
 }
 function comparisonView(){
  return card('同一个问题，对照看看','<p class="hint">生成两份独立回答，分别不参考语料和按当前开关参考语料。使用当前模型，可能有审核、工具和重试请求，按实际用量计费。不发微信，不写入聊天记忆；模型存在随机性，对照不是效果保证。</p>'+
   '<form id="expressionCompare"><div class="field"><textarea aria-label="测试问题" id="comparisonInput" rows="3" maxlength="1500" placeholder="输入一个想测试的问题">'+esc(draft.testInput||'')+'</textarea></div>'+
   '<label class="ai-check"><input id="comparisonConsent" type="checkbox">允许将测试问题、人设与选中的语料发送到当前模型</label><div class="spaced-actions"><button class="button primary" '+(working?'disabled':'')+'>'+(working?'正在生成对照…':'生成两份回答')+
   '</button><button class="button" type="button" id="comparisonCancel" '+(working?'':'disabled')+'>取消等待</button></div></form>'+
   (results.length?'<div class="columns" style="margin-top:20px" data-no-i18n>'+results.map(r=>'<div><h3>'+(r.withExamples?'按当前开关参考语料':'不参考语料')+'</h3><p style="white-space:pre-wrap">'+esc(r.reply)+'</p><small>'+
    (r.elapsedMs/1000).toFixed(1)+' 秒 · '+(r.modelRequests??'未知')+' 次模型请求</small></div>').join('')+'</div>':''));
 }
 renderExpression=function(){
  syncPersona();
  return heading('CORPUS','语料库','按语境参考表达，核心人设保持独立。')+
   '<div class="note">当前人格：<b data-no-i18n>'+esc(config.name||'温迪')+'</b>。设置和我的语料按人格独立保存；只供这个人格在已授权聊天中参考。内置语料使用经过筛选的真人对话原文。</div>'+
   (!loaded?card('语料库',loadFailed?'<p>读取失败，参考已停用。原文件保留。</p><button class="button" id="corpusRetry">重新读取</button>':'<p>正在读取语料库…</p>'):
    settingsView()+previewView()+importView()+editorView()+comparisonView());
 };
 window.WendiExpression={capture(turn){syncPersona();draft={input:turn.text,original:turn.reply,reply:turn.reply,context:'',shared:false,enabled:false};location.hash='expression';refresh();}};
 function bindRows(){
  document.querySelectorAll('[data-example-edit]').forEach(b=>b.onclick=()=>{draft={...rows.find(r=>r.id===b.dataset.exampleEdit)};if(draft.builtin){delete draft.id;draft.shared=false;draft.enabled=false;}refresh();$('#exampleInput')?.focus();});
  document.querySelectorAll('[data-example-toggle]').forEach(b=>b.onclick=async()=>{const row=rows.find(r=>r.id===b.dataset.exampleToggle);if(!row.shared){toast('请先编辑语料并确认允许共享');return;}await act('toggle',{id:row.id,enabled:!row.enabled});refresh();});
  document.querySelectorAll('[data-example-delete]').forEach(b=>b.onclick=async()=>{if(!confirm('删除这条语料？原人设和聊天记录不会改变。'))return;await act('remove',{id:b.dataset.exampleDelete});if(draft.id===b.dataset.exampleDelete)draft={};refresh();});
  if($('#exampleMore'))$('#exampleMore').onclick=()=>{page++;$('#corpusRows').innerHTML=libraryRows();bindRows();};
 }
 bind=function(){oldBind();
  if($('#corpusRetry'))$('#corpusRetry').onclick=async()=>{const r=await act('list');loaded=!!r;loadFailed=!r;refresh();};
  if($('#corpusEnabled'))$('#corpusEnabled').onchange=async e=>{await act('settings',{enabled:e.target.checked});selected=[];refresh();};
  document.querySelectorAll('[data-corpus-source]').forEach(b=>b.onchange=async()=>{await act('settings',{[b.dataset.corpusSource]:b.checked});selected=[];refresh();});
  if($('#corpusPreview')){$('#corpusPreviewText').oninput=e=>previewText=e.target.value;$('#corpusPreview').onsubmit=async e=>{e.preventDefault();const r=await act('preview',{text:previewText});if(r){selected=r.selected;refresh();if(!selected.length)toast(settings.enabled?'没有相关启用语料，正常回复不会强行附加':'语料库已关闭');}};}
  const form=$('#expressionForm');if(form){form.oninput=()=>{const f=new FormData(form);for(const k of ['title','context','input','original','reply','tags','category'])draft[k]=String(f.get(k)||'');draft.shared=f.has('shared');draft.enabled=f.has('enabled');};
   form.onsubmit=async e=>{e.preventDefault();if(await act('save',draft)){draft={};refresh();toast('语料已保存，下一次回复生效');}};
  }
  if($('#expressionNew'))$('#expressionNew').onclick=()=>{draft={};refresh();};
  bindRows();
  const search=$('#exampleSearch');if(search)search.oninput=e=>{query=e.target.value;page=1;$('#corpusRows').innerHTML=libraryRows();bindRows();};
  if($('#corpusFilter'))$('#corpusFilter').onchange=e=>{filter=e.target.value;page=1;$('#corpusRows').innerHTML=libraryRows();bindRows();};
  if($('#exampleExport'))$('#exampleExport').onclick=()=>act('export');
  if($('#exampleImport'))$('#exampleImport').onclick=async()=>{const r=await act('import');if(r?.preview){importPreview=r.preview;refresh();$('#corpusImportConfirm')?.scrollIntoView({block:'center'});}};
  if($('#corpusImportConfirm'))$('#corpusImportConfirm').onclick=async()=>{const r=await act('import-confirm',{token:importPreview.token});if(r){importPreview=null;filter='custom';page=1;refresh();toast('已导入为停用草稿');}};
  if($('#corpusImportCancel'))$('#corpusImportCancel').onclick=async()=>{await act('import-cancel');importPreview=null;refresh();};
  const compare=$('#expressionCompare');if(compare){$('#comparisonInput').oninput=e=>draft.testInput=e.target.value;compare.onsubmit=async e=>{
   e.preventDefault();if(working)return;const input=$('#comparisonInput').value;if(!input.trim()){toast('先填写测试问题');return;}if(!$('#comparisonConsent').checked){toast('请先勾选发送测试内容的确认项');return;}
   const own=current();working=true;results=[];refresh();try{const r=await window.desktopBridge.ai.action('compare-style',{text:input,consent:true});if(own!==current())return;if(r.ok)results=r.results;else toast(r.message||'对照没有完成');}catch{toast('对照没有完成');}finally{working=false;refresh();}
  };}
  if($('#comparisonCancel'))$('#comparisonCancel').onclick=()=>window.desktopBridge.ai.action('cancel');
 };
 refresh();
})();
