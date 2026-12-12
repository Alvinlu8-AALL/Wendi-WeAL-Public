const { app, BrowserWindow, Menu, dialog, ipcMain, shell, protocol, safeStorage, nativeTheme } = require('electron');
const { createAiManager } = require('./ai/manager.cjs');
let aiManager;
let modelSwitcher;
let aiMutationBusy=false;
let memoryManager;
let memoryManagers=new Map();
let musicManager;
const {createMusicManager}=require('./music/service.cjs');
const {createMemoryManager}=require('./memory/manager.cjs');
const { createNativeManager } = require('./wechat-native/manager.cjs');
const { createWechatTransport } = require('./wechat-native/werc-transport.cjs');
const showNativeNotice = require('./wechat-native/notice.cjs');
let wechatManager;
const fs = require('node:fs');
const path = require('node:path');
const { fileURLToPath } = require('node:url');
const { createStorage } = require('./storage.cjs');
const {StyleExamples}=require('./ai/style-examples.cjs');
const { applyPersonaAddon, applyNaturalComebackAddon, applyCommunicationAddon, applyPunctuationLanguageAddon } = require('./ai/persona-addon.cjs');
app.setName('温迪 公开版');
const testDataDir = process.env.WENDI_PUBLIC_TEST_DATA;
const publicProfile = testDataDir
  ? path.resolve(testDataDir) + '.electron-profile'
  : path.join(app.getPath('appData'), 'WendiPublic');
app.setPath('userData', publicProfile);
if (testDataDir) app.setPath('sessionData', publicProfile);
if (process.platform === 'win32') app.setAppUserModelId('local.wendi.public');
const baseDir = path.dirname(process.execPath);
// Public edition uses an isolated per-user data directory.
const dataDir = process.env.WENDI_PUBLIC_TEST_DATA || path.join(app.getPath('userData'),'data');fs.mkdirSync(dataDir,{recursive:true});
ipcMain.handle('runtime-log:read',(event,source)=>{
 if(!mainWindow||event.sender!==mainWindow.webContents||!isAppFrame(event.senderFrame))throw Error('不允许的请求');
 return require('./runtime-log.cjs').readLogs(dataDir,source);
});
const appearanceStore=require('./appearance-store.cjs').createAppearanceStore(dataDir);
const uiTranslate=require('./ui-locales.js').translate;
let menuTemplate=null;
function installMenu(){
 if(!menuTemplate)return;
 const locale=appearanceStore.load().locale;
 const walk=rows=>rows.map(row=>({...row,...(row.label?{label:uiTranslate(row.label,locale)}:{}),...(row.submenu?{submenu:walk(row.submenu)}:{})}));
 Menu.setApplicationMenu(Menu.buildFromTemplate(walk(menuTemplate)));
 // Keep menu accelerators and Alt access without reserving a permanent toolbar.
 if(process.platform==='win32'&&mainWindow&&!mainWindow.isDestroyed()){
  mainWindow.setAutoHideMenuBar(true);
  mainWindow.setMenuBarVisibility(false);
 }
}
for(const action of ['load','save'])ipcMain.handle('appearance:'+action,(event,value)=>{if(!mainWindow||event.sender!==mainWindow.webContents||!isAppFrame(event.senderFrame))throw Error('不允许的请求');if(action==='load')return appearanceStore.load();const result=appearanceStore.save(value);nativeTheme.themeSource=result.theme;mainWindow.setBackgroundColor(result.theme==='dark'?'#101f24':'#f1f2eb');installMenu();return result;});
const {Personas}=require('./personas.cjs');
const personas=new Personas(dataDir,path.join(__dirname,'state.seed.json'));
const storage=personas;
let switchingPersona=false,changingBinding=false,activeOperations=0;
let createWechatManager;
function handle(channel,handler){ipcMain.handle(channel,async(...args)=>{if(changingBinding)throw Error('正在切换微信账号，请稍后');if(switchingPersona)throw Error('正在切换人格，请稍后');activeOperations++;try{return await handler(...args);}finally{activeOperations--;}});}
let styleLibrary=null;try{styleLibrary=new StyleExamples(path.join(personas.directory(),'表达范例'),{builtin:true,character:personas.active==='wendi'});}catch{}
const getExamples=text=>styleLibrary?.select(text)||[];
let mainWindow;
function isAppFrame(frame) {
  try { return frame && frame.parent === null && path.resolve(fileURLToPath(frame.url).split('#')[0]) === path.resolve(__dirname, 'index.html'); }
  catch { return false; }
}
function menuAction(action) { mainWindow?.webContents.send('ui:action', action); }
function createWindow() {
  nativeTheme.themeSource=appearanceStore.load().theme;
  mainWindow = new BrowserWindow({
    width: 1220, height: 880, minWidth: 940, minHeight: 660,
    autoHideMenuBar: process.platform==='win32',
    title: process.platform==='win32'?'温迪 Bot · 微信 AI 好友工作台':'温迪 公开版',
    icon: path.join(__dirname, process.platform==='darwin'?'bot-icon.png':'bot.ico'), backgroundColor: appearanceStore.load().theme==='dark'?'#101f24':'#f1f2eb', show: false,
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true }
  });
  mainWindow.once('ready-to-show', () => mainWindow.show());
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event, url) => {
    try { if (path.resolve(fileURLToPath(url)) !== path.resolve(__dirname, 'index.html')) event.preventDefault(); }
    catch { event.preventDefault(); }
  });
  mainWindow.webContents.session.setPermissionRequestHandler((_contents, _permission, done) => done(false));
  menuTemplate=[
    ...(process.platform==='darwin'?[{role:'appMenu'}]:[]),
    { label: '文件', submenu: [
      { label: '导入 Bot 配置…', accelerator: 'CmdOrCtrl+O', click: () => menuAction('import') },
      { label: '导出 Bot 配置…', accelerator: 'CmdOrCtrl+S', click: () => menuAction('export') },
      { type: 'separator' },
      { label: '打开数据文件夹', click: async () => { fs.mkdirSync(dataDir, { recursive: true }); await shell.openPath(dataDir); } },
      { type: 'separator' }, { label: '退出', role: 'quit' }
    ] },
    { label: '编辑', submenu: [
      { label: '撤销', role: 'undo' }, { label: '重做', role: 'redo' }, { type: 'separator' },
      { label: '剪切', role: 'cut' }, { label: '复制', role: 'copy' }, { label: '粘贴', role: 'paste' }, { label: '全选', role: 'selectAll' }
    ] },
    { label: '窗口', submenu: [{ label: '最小化', role: 'minimize' }, { label: '缩小', role: 'zoomOut' }, { label: '放大', role: 'zoomIn' }, { label: '恢复默认大小', role: 'resetZoom' }] },
    { label: '帮助', submenu: [{ label: '关于温迪 Bot', click: () => dialog.showMessageBox(mainWindow, { type: 'info', title: '温迪 Bot', message: '温迪 '+app.getVersion()+' · '+(process.platform==='darwin'?'macOS':'Windows')+' '+process.arch, detail: '支持用户自行配置模型、人设、聊天权限及记忆。\nWeAL 为本机微信后端；OFM 为可选的独立模型服务。\n数据目录：'+dataDir }) }] }
  ];installMenu();
  initializeManagers();
  if(process.platform==='darwin')mainWindow.on('close',event=>{if(!quitting){event.preventDefault();mainWindow.hide();}});
  mainWindow.on('closed',()=>{modelSwitcher?.cancelResume();wechatManager?.dispose();aiManager?.dispose();});
  mainWindow.loadFile(path.join(__dirname, 'index.html'),{hash:'overview'});
}
function initializeManagers(){
 const contentDir=personas.directory();
 const {PersonaRuntime}=require('./persona-runtime.cjs');
 const runtime=new PersonaRuntime(personas,()=>require('./wechat-native/manager.cjs').loadPair(dataDir,safeStorage).account);
 const memories=new Map(),styles=new Map(),musics=new Map();memoryManagers=memories;
 const memoryFor=id=>{if(!memories.has(id))memories.set(id,makePersonaMemory(personas.directory(id)));return memories.get(id);};
 const runtimeExamples=text=>{const id=runtime.id();if(!styles.has(id))styles.set(id,new StyleExamples(path.join(personas.directory(id),'表达范例'),{builtin:true,character:id==='wendi'}));return styles.get(id).select(text);};
 const runtimeMusic=()=>{const id=runtime.id();if(!musics.has(id))musics.set(id,createMusicManager({dataDir,safeStorage}));return musics.get(id);};
 styleLibrary=new StyleExamples(path.join(contentDir,'表达范例'),{builtin:true,character:personas.active==='wendi'});
  musicManager=createMusicManager({dataDir,safeStorage,stopWechat:()=>wechatManager?.dispose(),openAuth:()=>shell.openExternal('https://y.qq.com/n/ryqq_v2/qqmusic_skills')});
  createWechatManager=()=>{
   const manager=createNativeManager({window:mainWindow,dataDir,contentDir,contextRouter:runtime,safeStorage,makeTransport:createWechatTransport,notice:showNativeNotice,getExamples:runtimeExamples,getMemory:()=>memoryFor(runtime.id()),getMusic:runtimeMusic,getConfig:()=>runtime.config()});
   const nativeDispose=manager.dispose;
   manager.dispose=()=>{for(const m of musics.values())m.cancel();return nativeDispose();};
   return manager;
  };
  wechatManager=createWechatManager();
  aiManager=createAiManager({dataDir,safeStorage,getExamples,getMusic:()=>musicManager,getConfig:()=>personas.runtimeConfig(),projectRoot:baseDir});
  modelSwitcher=require('./ai/quick-switch.cjs').createQuickSwitch({ai:aiManager,getWechat:()=>wechatManager});
  memoryManager=memoryFor(personas.active);
  function makePersonaMemory(contentDir){return createMemoryManager({dataDir:contentDir,connectionDir:dataDir,safeStorage,
   chooseSourceFile:async mode=>{
    const r=await dialog.showOpenDialog(mainWindow,{title:mode==='restore'?'选择公开资料备份':'选择要合并的公开资料',properties:['openFile'],filters:[{name:'温迪公开资料 JSON',extensions:['json']}]});
    return r.canceled?null:r.filePaths[0];
   },
   chooseSourceExport:async()=>{
    const r=await dialog.showSaveDialog(mainWindow,{title:'导出公开资料库',defaultPath:'温迪公开资料-'+new Date().toISOString().slice(0,10)+'.json',filters:[{name:'温迪公开资料 JSON',extensions:['json']}]});
    return r.canceled?null:r.filePath;
   },
   confirmSourceRestore:async info=>{
    const r=await dialog.showMessageBox(mainWindow,{type:'warning',title:'恢复公开资料库',message:'用预览的资料替换当前公开资料库？',
     detail:(info.current===null?'当前资料库无法读取，将单独保留损坏原件。':'当前 '+info.current+' 份，其中 '+info.removed+' 份不在所选备份中。')+'恢复后共 '+info.total+' 份，'+info.enabled+' 份可供查询。恢复会暂停当前微信监听。',
     buttons:['取消','替换并恢复'],defaultId:0,cancelId:0,noLink:true});
    return r.response===1;
   },confirmDeleteSource:async row=>{const r=await dialog.showMessageBox(mainWindow,{type:'warning',title:'删除公开资料',message:'删除这份共享资料？',detail:'标题：'+row.title+'\n删除后不会继续用于新回复，操作会暂停微信接收。本地仍保留上一次资料库备份。',buttons:['取消','确认删除'],defaultId:0,cancelId:0,noLink:true});return r.response===1;},checkReadAgent:()=>aiManager.action('check-read-tools',{consent:true}),getStatus:()=>wechatManager.status(),stopWechat:()=>wechatManager.dispose(),exportBackup:async file=>{const root=path.join(contentDir,'聊天记忆','backups');if(path.dirname(path.resolve(file))!==path.resolve(root))throw Error('backup_path');const result=await dialog.showSaveDialog(mainWindow,{title:'导出记忆数据库（含私人聊天内容，请妥善保管）',defaultPath:'wendi-memory.sqlite3',filters:[{name:'温迪记忆数据库',extensions:['sqlite3']}]});if(!result.canceled&&result.filePath)fs.copyFileSync(file,result.filePath);},chooseRestore:async()=>{const result=await dialog.showOpenDialog(mainWindow,{title:'选择温迪记忆备份（恢复前校验）',properties:['openFile'],filters:[{name:'温迪记忆数据库',extensions:['sqlite3']}]});if(result.canceled||!result.filePaths.length)return null;const file=result.filePaths[0];if(fs.statSync(file).size>50*1024*1024)throw Error('backup_large');const name='restore-'+require('node:crypto').randomUUID().replace(/-/g,'')+'.sqlite3';const root=path.join(contentDir,'聊天记忆');fs.mkdirSync(root,{recursive:true});fs.copyFileSync(file,path.join(root,name));return name;},confirmMergeMemory:async(row,keep,other,content)=>{const r=await dialog.showMessageBox(mainWindow,{type:'question',title:'确认归并两条记忆',message:'将另一条标记过时，并把合并结果保存为待确认候选？',detail:'聊天：'+(row.name||'当前聊天')+'\n原记忆1：'+keep.content+'\n原记忆2：'+other.content+'\n合并后：'+content+'\n来源将合并保留，不删除原始历史。此操作会暂停微信接收。',buttons:['取消','确认归并'],defaultId:0,cancelId:0,noLink:true});return r.response===1;},confirmDeleteMemory:async(row,memory)=>{const r=await dialog.showMessageBox(mainWindow,{type:'warning',title:'确认删除这一条记忆',message:'删除所选长期记忆？',detail:'聊天：'+(row.name&&row.name!==row.id?row.name:'名称暂未获取')+'\n记忆：'+memory.content+'\n原始聊天可在本机手动查询。温迪会从自动上下文、历史检索和记忆整理中排除这条记忆的来源消息，以及当时对应的回复。操作会暂停微信接收，不能撤销。',buttons:['取消','确认删除'],defaultId:0,cancelId:0,noLink:true});return r.response===1;},confirmRestore:async()=>{const r=await dialog.showMessageBox(mainWindow,{type:'warning',title:'确认恢复记忆数据库',message:'用所选备份替换当前全部聊天记忆？',detail:'这会暂停微信接收，先备份当前数据库，再校验并恢复。旧备份可能带回你后来删除的历史和记忆。人设、API Key与聊天权限不会改变。恢复后需重新开启微信接收。',buttons:['取消','确认恢复'],defaultId:0,cancelId:0,noLink:true});return r.response===1;},chooseImport:async()=>{const result=await dialog.showOpenDialog(mainWindow,{title:'导入聊天历史（先预览，不立即入库）',properties:['openFile'],filters:[{name:'聊天记录 TXT/JSON',extensions:['txt','json']}]});if(result.canceled||!result.filePaths.length)return null;const file=result.filePaths[0];if(fs.statSync(file).size>80000)throw Error('文件超过80KB，请分批导入');const content=new TextDecoder('utf-8',{fatal:true}).decode(fs.readFileSync(file));return {text:content,format:path.extname(file).slice(1).toLowerCase()};},confirmClear:async(row,scope)=>{const labels={recent:'重置近期上下文（保留原始历史和长期记忆）',memories:'删除长期记忆（保留原始历史，并阻止原来源自动再次提取）',all:'删除这个聊天的全部历史、摘要和长期记忆'};const result=await dialog.showMessageBox(mainWindow,{type:'warning',title:'确认清除聊天记忆',message:labels[scope],detail:'目标：'+(row.name&&row.name!==row.id?row.name:'名称暂未获取')+'\n聊天标识：'+row.id+'\n此操作会暂停微信接收，不能撤销。',buttons:['取消','确认清除'],defaultId:0,cancelId:0,noLink:true});return result.response===1;}});
 }
}
ipcMain.handle('personas:action',async(event,message)=>{
 if(!mainWindow||event.sender!==mainWindow.webContents||!isAppFrame(event.senderFrame))throw Error('不允许的请求');
 if(switchingPersona)return {ok:false,message:'正在切换人格，请稍后'};
 try{
  if(message?.action==='list'){
   const state=wechatManager.status(),account=require('./wechat-native/manager.cjs').loadPair(dataDir,safeStorage).account;
   const chats=(state.permissions?.chats||[]).map(c=>({...c,personaId:personas.forChat(account,c.id),locale:personas.languageFor(account,c.id).locale}));
   return {ok:true,rows:personas.list(),active:personas.active,chats};
  }
  if(message?.action==='getSharedRules')return {ok:true,text:personas.sharedRules()};
  if(message?.action==='saveSharedRules'){
   const current=personas.sharedRules();
   if(current!==message.payload?.original)throw Error('通用规则已在别处更新，请重新打开页面');
   personas.writeSharedRules(message.payload.text);return {ok:true};
  }
  if(message?.action==='setChatLanguage'){
   const {chat,locale}=message.payload||{};
   if(!wechatManager.status().permissions?.chats?.some(c=>c.enabled&&c.id===chat))throw Error('请先授权这个聊天');
   personas.setLanguage(require('./wechat-native/manager.cjs').loadPair(dataDir,safeStorage).account,chat,locale);
   return {ok:true};
  }
  if(message?.action==='originalPrompt'){if(message.payload?.id!==personas.active)throw Error('当前人格已切换');return {ok:true,prompt:personas.originalPrompt()};}
  if(message?.action==='create'){const id=personas.create(message.payload||{});return {ok:true,id,rows:personas.list()};}
  if(!['switch','assign'].includes(message?.action))throw Error('不支持的操作');
  const id=message.payload?.id;if(!personas.list().some(p=>p.id===id))throw Error('人格不存在');
  if(message.action==='switch'&&id===personas.active)return {ok:true};
  if(activeOperations)throw Error('请先结束当前试聊、保存或文件对话框，再切换人格');
  switchingPersona=true;const previous=personas.active,previousAssignments={...personas.assignments};
  const resume=wechatManager.status().connected&&wechatManager.status().mode==='ai';
  aiManager?.dispose();musicManager?.cancel();await wechatManager.dispose();
  if(wechatManager.status().stage==='cleanup_pending')throw Error('旧连接尚未清理完成，未切换人格');
  for(let n=0;activeOperations&&n<100;n++)await new Promise(r=>setTimeout(r,50));
  if(activeOperations)throw Error('还有文件对话框或操作未完成，请关闭后重试');
  await Promise.all([...memoryManagers.values()].map(m=>m.close()));
  try{
   if(message.action==='assign'){
    const status=wechatManager.status(),chat=message.payload.chat;
    if(!status.permissions?.chats?.some(c=>c.id===chat&&c.enabled))throw Error('请先授权这个聊天');
    personas.assign(require('./wechat-native/manager.cjs').loadPair(dataDir,safeStorage).account,chat,id);
   }else personas.activate(id);
   initializeManagers();
  }catch(e){personas.commit(previous,previousAssignments);initializeManagers();throw e;}
  let result;if(resume)result=await wechatManager.action('connect-ai',{});
  switchingPersona=false;
  await mainWindow.loadFile(path.join(__dirname,'index.html'),{hash:message.action==='assign'?'connection':'persona'});
  return {ok:true,resumed:result?.ok===true};
 }catch(e){
  if(switchingPersona&&!activeOperations&&wechatManager?.status().stage!=='cleanup_pending'){
   try{await Promise.all([...memoryManagers.values()].map(m=>m.close()));initializeManagers();}catch{}
  }
  return {ok:false,message:e.message||'人格切换未完成'};
 }finally{switchingPersona=false;}
});
handle('music:action',async(event,message)=>{if(!mainWindow||event.sender!==mainWindow.webContents||!isAppFrame(event.senderFrame)||!message||typeof message!=='object')throw Error('不允许的请求');return musicManager.action(message.action,message.payload);});
handle('memory:action',async(event,message)=>{if(!mainWindow||event.sender!==mainWindow.webContents||!isAppFrame(event.senderFrame)||!message||typeof message!=='object')throw Error('不允许的请求');return memoryManager.action(message.action,message.payload);});
const publicSetup=require('./public-setup.cjs').createSetup({dataDir,safeStorage,shell,stop:async()=>{
 modelSwitcher?.cancelResume();
 await wechatManager.dispose();
 if(wechatManager.status().stage==='cleanup_pending')throw Error('微信连接仍在关闭');
}});
handle('public:setup',async(event,message)=>{
 if(!mainWindow||event.sender!==mainWindow.webContents||!isAppFrame(event.senderFrame))throw Error('Invalid view');
 if(message.action==='paste-connection'){mainWindow.webContents.paste();return {ok:true};}
 if(message.action!=='import')return publicSetup(message.action,message.payload);
 if(activeOperations!==1||modelSwitcher?.busy)return {ok:false,message:'请等候当前操作结束，再导入微信连接。'};
 changingBinding=true;
 try{
  const result=await publicSetup('import',message.payload);
  if(result.ok){
   wechatManager=createWechatManager();
   await wechatManager.action('status');
  }
  return result;
 }finally{changingBinding=false;}
});
handle('ai:action',async(event,message)=>{
 if(!mainWindow||event.sender!==mainWindow.webContents||!isAppFrame(event.senderFrame)||!message||typeof message!=='object')throw new Error('不允许的请求');
 if(aiMutationBusy&&message.action!=='status')return {ok:false,message:'正在保存或切换模型，请稍候。'};
 if(['switch-saved','configure','connect-ofm','connect-ofm-desktop','forget'].includes(message.action)){
  aiMutationBusy=true;
  try{if(message.action==='switch-saved')return await modelSwitcher.switchTo(message.payload?.id);await wechatManager?.dispose();return await aiManager.action(message.action,message.payload);}
  finally{aiMutationBusy=false;}
 }
 return aiManager.action(message.action,message.payload);
});
handle('wechat:action',async(event,message)=>{if(!mainWindow||event.sender!==mainWindow.webContents||!isAppFrame(event.senderFrame)||!message||typeof message!=='object')throw new Error('不允许的请求');if(message.action==='stop')modelSwitcher?.cancelResume();else if(modelSwitcher?.busy&&message.action!=='status')return {ok:false,message:'正在切换模型，请稍候；仍可停止监听。'};try{return await wechatManager.action(message.action,message.payload);}catch(e){return {ok:false,message:e.message};}});
handle('examples:action',async(event,message)=>{
 if(!mainWindow||event.sender!==mainWindow.webContents||!isAppFrame(event.senderFrame)||!message||typeof message!=='object')throw new Error('不允许的请求');
 try{
  const library=styleLibrary;
  if(!library)return {ok:false,message:'语料库读取失败，已停用参考。原文件保留，请从备份恢复。'};
  const p=message.payload||{};
  switch(message.action){
   case 'list':break;
   case 'settings':library.configure(p);break;
   case 'preview':
    if(typeof p.text!=='string'||p.text.length>1500)throw Error('input_invalid');
    return {ok:true,selected:library.preview(p.text),...library.snapshot()};
   case 'save':library.upsert(p);break;
   case 'toggle':library.toggle(p.id,p.enabled===true);break;
   case 'remove':library.remove(p.id);break;
   case 'export':{
    const content=library.export();
    const r=await dialog.showSaveDialog(mainWindow,{title:'备份我的语料',defaultPath:'wendi-expression-examples.json',filters:[{name:'语料 JSON',extensions:['json']}]});
    if(r.canceled||!r.filePath)return {ok:true,canceled:true};fs.writeFileSync(r.filePath,content,'utf8');break;
   }
   case 'import':{
    const r=await dialog.showOpenDialog(mainWindow,{title:'选择语料文件，先预览再导入',properties:['openFile'],filters:[{name:'语料 JSON / TXT',extensions:['json','txt']}]});
    if(r.canceled||!r.filePaths.length)return {ok:true,canceled:true};
    const file=r.filePaths[0],format=path.extname(file).toLowerCase();
    if(!['.json','.txt'].includes(format))throw Error('invalid_library');
    if(fs.statSync(file).size>4000000)throw Error('example_file_large');
    return {ok:true,preview:library.prepareImport(fs.readFileSync(file,'utf8'),format.slice(1))};
   }
   case 'import-confirm':{
    const imported=library.commitImport(p.token);return {ok:true,imported,...library.snapshot()};
   }
   case 'import-cancel':library.pendingImport=null;break;
   default:throw Error('invalid');
  }
  return {ok:true,...library.snapshot()};
 }catch(e){
  const errors={invalid_txt:'TXT 格式不匹配：每段使用“用户：…”和下一行“回复：…”，段落之间空一行。',
   example_file_large:'文件超过 4 MB，尚未保存。',example_full:'我的语料最多 1000 条，请减少后重试。',
   import_expired:'预览已过期或人格已切换，请重新选择文件。',example_sharing_required:'请先确认这条语料可以共享，再启用。',
   unsafe_example:'语料包含覆盖指令或明显私人标识、密钥，不能作为表达参考。',
   example_incomplete:'请填写对方的话和期望回复。'};
  return {ok:false,message:errors[e.message]||'语料操作未完成：请检查文件格式与内容。原文件保留；如读取失败，模型会停用语料参考。'};
 }
});
const {MediaLibrary}=require('./agent/media-library.cjs');
const media=()=>new MediaLibrary(path.join(personas.directory(),'素材库'));
handle('media:action',async(event,message)=>{
 if(!mainWindow||event.sender!==mainWindow.webContents||!isAppFrame(event.senderFrame)||!message||typeof message!=='object')throw Error('不允许的请求');
 try{const p=message.payload||{};
  if(['arm-wechat-sticker','arm-numbered-stickers','cancel-wechat-sticker','finish-numbered-stickers'].includes(message.action))return wechatManager.action(message.action,p);
  if(message.action==='list')return {ok:true,stickerCapture:wechatManager?.stickerCapture(),rows:media().list(),pictureSettings:require('./agent/context-pictures.cjs').readSettings(path.join(personas.directory(),'素材库'))};
  if(message.action==='picture-settings')return {ok:true,pictureSettings:require('./agent/context-pictures.cjs').saveSettings(path.join(personas.directory(),'素材库'),p.enabled)};
  if(message.action==='preview')return {ok:true,url:media().preview(p.id)};
  if(message.action==='edit'){media().edit(p);return {ok:true,rows:media().list()};}
  if(message.action==='import-animated'){
   const result=media().importPack(path.join(__dirname,'media','noto-animated-pack.json'),true,true);
   return {ok:true,rows:media().list(),...result};
  }
  if(message.action==='import-starter'){
   const result=media().importPack(path.join(__dirname,'media','starter-pack','pack.json'),true,true);
   return {ok:true,rows:media().list(),...result};
  }
  if(message.action==='import-pack'){
   if(p.approved!==true)return {ok:false,message:'请先确认素材可供温迪使用。'};
   const picked=await dialog.showOpenDialog(mainWindow,{title:'选择素材包清单（pack.json）',properties:['openFile'],filters:[{name:'素材包清单',extensions:['json']}]});
   if(picked.canceled||!picked.filePaths.length)return {ok:true,canceled:true};
   const result=media().importPack(picked.filePaths[0],true);
   return {ok:true,rows:media().list(),...result};
  }
  if(message.action==='import-avatar'){if(p.approved!==true)return {ok:false,message:'请先确认素材使用权限。'};const result=media().import(path.join(__dirname,'bot-icon.png'),true);if(!result.duplicate)media().edit({id:result.id,label:'温迪头像',tags:'头像',enabled:false});return {ok:true,rows:media().list(),duplicate:result.duplicate};}
  if(message.action==='import'){
   if(p.approved!==true)return {ok:false,message:'请先确认素材可供温迪使用。'};
   const picked=await dialog.showOpenDialog(mainWindow,{title:'选择图片或 GIF（可以多选）',properties:['openFile','multiSelections'],filters:[{name:'图片或动画表情',extensions:['png','jpg','jpeg','gif']}]});
   if(picked.canceled||!picked.filePaths.length)return {ok:true,canceled:true};
   let imported=0,duplicates=0;const problems=[],library=media();
   for(const file of picked.filePaths){try{const result=library.import(file,true);if(result.duplicate)duplicates++;else imported++;}catch(e){problems.push(path.basename(file)+'：'+(e.message==='library_full'?'素材库已满':'格式或大小不受支持'));}}
   return {ok:true,rows:library.list(),imported,duplicates,problems};
  }
  return {ok:false,message:'不支持的素材操作。'};
 }catch{return {ok:false,message:'素材操作未完成：支持8MiB以内、边长4096以内的PNG、JPEG、GIF，最多100份。文件改变或目录损坏时请先检查备份，原文件不会被覆盖。'};}
});
handle('desktop', async (event, message) => {
  if (!mainWindow || event.sender !== mainWindow.webContents || !isAppFrame(event.senderFrame)) throw new Error('不允许的请求');
  if (!message || typeof message !== 'object') throw new Error('请求格式无效');
  switch (message.action) {
    case 'load': return storage.load();
    case 'save': return storage.save(message.payload);
    case 'export': {
      if (typeof message.payload !== 'string' || Buffer.byteLength(message.payload) > 2000000) throw new Error('导出内容无效');
      const content = JSON.parse(message.payload);
      if (content.version !== 1 || !content.config) throw new Error('导出配置格式无效');
      const result = await dialog.showSaveDialog(mainWindow, { title: '导出 Bot 配置', defaultPath: 'wechat-bot-config.json', filters: [{ name: 'Bot 配置 JSON', extensions: ['json'] }] });
      if (result.canceled || !result.filePath) return false;
      fs.writeFileSync(result.filePath, message.payload, 'utf8');
      return true;
    }
    case 'import': {
      const result = await dialog.showOpenDialog(mainWindow, { title: '导入 Bot 配置', properties: ['openFile'], filters: [{ name: 'Bot 配置 JSON', extensions: ['json'] }] });
      if (result.canceled || !result.filePaths.length) return false;
      const stat = fs.statSync(result.filePaths[0]);
      if (stat.size > 2000000) throw new Error('文件过大，请选择导出的配置 JSON');
      return fs.readFileSync(result.filePaths[0], 'utf8');
    }
    default: throw new Error('不支持的操作');
  }
});
let quitting=false;
app.on('before-quit',event=>{if(!quitting){event.preventDefault();quitting=true;musicManager?.cancel();Promise.resolve().then(()=>wechatManager?.dispose()).then(()=>Promise.all([...memoryManagers.values()].map(m=>m.close()))).finally(()=>app.quit());}});
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('activate',()=>{if(mainWindow&&!mainWindow.isDestroyed()){mainWindow.show();mainWindow.focus();}});
  app.on('second-instance', () => { if (mainWindow) { if (mainWindow.isMinimized()) mainWindow.restore(); mainWindow.show(); mainWindow.focus(); } });
  app.whenReady().then(()=>{
    if(process.platform==='darwin')app.dock?.setIcon(path.join(__dirname,'bot-icon.png'));
    // Public installations use only the bundled, reviewed seed.
    createWindow();
  });
  app.on('window-all-closed', () => app.quit());
}
