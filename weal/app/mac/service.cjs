'use strict';
const {accountRestorePermissions,retainAccountLinkOnError}=require('./conversation-scope.cjs');
const {ipcMain, clipboard, dialog, shell, systemPreferences, safeStorage, powerMonitor, globalShortcut, Notification} = require('electron');
const {Backend} = require('../backend.cjs');
const {chooseArchive} = require('../archive-files.cjs');
const {inspect, empty} = require('./local.cjs');
const {createAccess} = require('./access.cjs');
const {readApiPreferences, saveApiPreferences, validPort} = require('./api-preferences.cjs');
const {BridgeConfig, validateConfig} = require('./onebot-config.cjs');
const {isBundled} = require('./personal-driver.cjs');
const {OneBotChannel} = require('./onebot-channel.cjs');
const {sameContactScope} = require('./onebot-directory.cjs');
const {person} = require('./onebot-message.cjs');
const {createSelectionCheck} = require('./selection-check.cjs');
const {NativeSetup} = require('./native-setup.cjs');
const {PersonalRuntime} = require('./personal-runtime.cjs');

function install(dir, windowFor, options = {}) {
  const stopSpeech = require('../speech-ipc.cjs').installSpeech(windowFor);
  let access, loadFailed = false, backend;
  try { access = createAccess(); } catch { loadFailed = true; }
  const selection = createSelectionCheck({shortcut: globalShortcut,
    trusted: () => !!access && systemPreferences.isTrustedAccessibilityClient(false),
    read: (text, signal) => access.selectedText(text, signal)});
  const cancelSelection = () => selection.cancel();
  powerMonitor?.on('suspend', cancelSelection);
  powerMonitor?.on('lock-screen', cancelSelection);
  let result = empty(), phase = 'idle', eventDenied = false, pending, closing = false;
  const preferences = readApiPreferences(dir);
  let apiError = preferences.error;
  let apiTransition = Promise.resolve();
  let checkedAt = null;
  let nativeImage = null, commandCatalog = null, commandRequest;
  const cancelCommandRequest = () => commandRequest?.abort();
  powerMonitor?.on('suspend', cancelCommandRequest);
  powerMonitor?.on('lock-screen', cancelCommandRequest);

  async function readCommands(win, consent) {
    const desktop = consent ? commandCatalog.desktop_instance : undefined;
    const request = commandRequest = new AbortController();
    commandCatalog = {state:'checking'};
    win.once('closed', cancelCommandRequest);
    try {
      let report = await access.scripting(consent, request.signal, desktop);
      if (consent && report.state === 'permitted' && !request.signal.aborted)
        report = await access.scripting(false, request.signal, desktop);
      commandCatalog = request.signal.aborted ? null : report;
    } catch { commandCatalog = request.signal.aborted ? null : {state:'query_failed'}; }
    finally {
      win.removeListener('closed', cancelCommandRequest);
      commandRequest = null;
    }
  }
  const personalBundled = isBundled();
  const nativeSetup = new NativeSetup(dir, safeStorage);
  let personalRuntime = null;
  let personalConversationOwner = null;
  const personalConversations = account => {
    const current = personalRuntime?.configuration.conversations;
    if(personalRuntime?.configuration.accountWide === true)return current || [];
    return current?.length && (!personalConversationOwner || personalConversationOwner === account)
      ? current : nativeSetup.draftFor(account);
  };
  let contactDirectory = null, contactRead = null;
  const clearContacts = () => { contactRead?.abort(); contactDirectory = null; };
  powerMonitor?.on('suspend', clearContacts);
  powerMonitor?.on('lock-screen', clearContacts);
  const contactScope = () => {
    if (bridge?.phase !== 'confirm' || !bridge.candidate || !bridge.loginSession) return null;
    if (bridge.personal ? !personalRuntime || !bridge.desktopInstance : bridge.directoryAvailable !== true) return null;
    return {self_id:bridge.candidate, login_session_id:bridge.loginSession,
      ...(bridge.desktopInstance ? {desktop_instance:bridge.desktopInstance} : {})};
  };
  const currentContactScope = (owner, generation, scope) => bridge === owner && bridge.generation === generation &&
    sameContactScope(scope, contactScope());
  let selectedAccount = null, accountRead = null;
  const clearSelectedAccount = () => {
    accountRead?.abort();
    selectedAccount = null;
  };
  powerMonitor?.on('suspend', clearSelectedAccount);
  powerMonitor?.on('lock-screen', clearSelectedAccount);
  const bridgeStore = new BridgeConfig(dir, safeStorage);
  const personalResumeStore = new BridgeConfig(dir, safeStorage, {personal:true});
  const preparedKey = () => nativeSetup.snapshot().draftContext;
  let bridge, bridgeConfig = null, bridgeError = null;
  let bridgeResume = null, bridgeResumeError = null;
  let personalResume = null, personalResumeError = null;
  try { bridgeConfig = bridgeStore.read(); } catch (error) { bridgeError = error.message; }
  if (bridgeConfig) {
    try { bridgeResume = bridgeStore.readResume(bridgeConfig); }
    catch (error) { bridgeResumeError = error.message; }
  }
  if (personalBundled && preparedKey()) {
    try { personalResume = personalResumeStore.readResume(preparedKey()); }
    catch (error) { personalResumeError = error.message; }
  }
  const suspendBridge = () => bridge?.suspend();
  const resumeBridge = () => bridge?.resume();
  powerMonitor?.on('suspend', suspendBridge);
  powerMonitor?.on('resume', resumeBridge);
  function interfaceStatus() {
    return {last_checked: checkedAt, version: result.version, running_at_last_check: result.running,
      observation_active: access?.events().active === true};
  }
  function openBackend() { return backend ??= new Backend(dir, preferences.port, interfaceStatus, {voiceStorage:safeStorage}); }
  let managementStore,managementHistory,managementSnapshots,managementModels,managementPlans,managementCaptures,managementArticles;
  const exportTargets=new Map(),exportedFiles=new Set(),openTargets=new Map();
  const path=require('node:path');
  const getStore=()=>managementStore??=new (require('./management-store.cjs').MacManagementStore)(dir,{backend:openBackend(),safeStorage});
  const consumeOpenTarget=({path:file,kind})=>{
    const selected=openTargets.get(file);openTargets.delete(file);
    if(!selected||Date.now()-selected.at>300000||(kind==='history'&&selected.kind!=='history'))
      throw Object.assign(Error('请重新选择要导入的文件'),{code:'FILE_SELECTION_REQUIRED'});
    return file;
  };
  const getSnapshots=()=>managementSnapshots??=new (require('./management-snapshots.cjs').MacManagementSnapshots)({
    backend:openBackend,accountExists:id=>managementCore.accounts().some(row=>row.id===id),safeStorage,consumeOpenTarget});
  const getModels=()=>managementModels??=new (require('./management-models.cjs').MacManagementModels)({
    store:getStore(),consumeLocalFile:async file=>require('node:fs/promises').open(consumeOpenTarget({path:file}), 'r')});
  const getHistory=()=>managementHistory??=new (require('./management-history.cjs').MacManagementHistory)({
    backend:openBackend,snapshots:getSnapshots,
    accountExists:id=>id==='weal-local-imports'||managementCore.accounts().some(row=>row.id===id),
    consumeSaveTarget:async ({path:file,format})=>{
      const selected=exportTargets.get(file);exportTargets.delete(file);
      if(selected&&Date.now()-selected.at<=300000&&selected.format===format){exportedFiles.add(file);return file;}
      // Older history forms provide only a suggested filename. Ask for its
      // destination here instead of interpreting that name as a filesystem grant.
      if(typeof file!=='string'||path.basename(file)!==file||!file||
        !['json','jsonl','csv','txt','html','md','sql','xlsx','zip'].includes(format))
        throw Object.assign(Error('请重新选择导出位置'),{code:'SAVE_PATH_REQUIRED'});
      const selectedFile=await dialog.showSaveDialog(windowFor(),{defaultPath:file,
        filters:[{name:format.toUpperCase(),extensions:[format]}]});
      if(selectedFile.canceled||!selectedFile.filePath)throw Object.assign(Error('已取消导出'),{code:'CANCELLED'});
      exportedFiles.add(selectedFile.filePath);return selectedFile.filePath;
    }
  });
  const getPlans=()=>managementPlans??=new (require('./management-export-plans.cjs').MacManagementExportPlans)({
    dir,backend:openBackend,history:getHistory,accountExists:id=>managementCore.accounts().some(row=>row.id===id),safeStorage,
    onComplete:({id})=>{try{managementCore.notifications.task(id,'');}catch{}}});
  const getCaptures=()=>managementCaptures??=new (require('./management-captures.cjs').MacManagementCaptures)({
    backend:openBackend,history:getHistory,accountExists:id=>managementCore.accounts().some(row=>row.id===id),safeStorage,
    consumeSaveTarget:args=>getHistory().consumeSaveTarget(args),
    onComplete:({id})=>{try{managementCore.notifications.task(id,'');}catch{}}});
  const getArticles=()=>managementArticles??=new (require('./management-articles.cjs').MacManagementArticles)({
    backend:openBackend(),store:getStore(),captures:getCaptures,consumeSaveTarget:args=>getHistory().consumeSaveTarget(args)});
  const managementCore = new (require('./management-core.cjs').MacManagementCore)({
    dir,safeStorage,backend:openBackend,history:getHistory,snapshots:getSnapshots,models:getModels,plans:getPlans,
    captures:getCaptures,articles:getArticles,storageControl:options.storageControl,
    channel:()=>bridge,
    onClose:async ()=>{
      managementSnapshots?.close();managementCaptures?.close();await managementPlans?.close();
      await managementArticles?.dispose();await managementModels?.dispose();await managementStore?.dispose();
    },
    notificationDisplay:(notice,clicked)=>{
      if(!Notification?.isSupported())throw Object.assign(Error('系统通知不可用'),{code:'NOTIFICATIONS_UNAVAILABLE'});
      const notification=new Notification({title:notice.title,body:notice.body,silent:true});
      notification.on('click',clicked);notification.show();return ()=>notification.close();
    },
    notificationNavigate:()=>{const win=windowFor();if(win&&!win.isDestroyed()){win.show();win.focus();win.webContents.send('backend:navigate','messages');}},
    choosePath:async (command,args)=>{
      const win=windowFor();
      if(command==='choose_local_file'){
        const result=await dialog.showOpenDialog(win,{properties:['openFile']});
        const file=result.canceled?null:result.filePaths[0]||null;
        if(file)openTargets.set(file,{at:Date.now(),kind:args.kind});
        return file;
      }
      const extension=typeof args.extension==='string'?args.extension:typeof args.format==='string'?args.format:'json';
      if(!['json','jsonl','csv','txt','html','md','sql','xlsx','srt','zip','png','wav','mp4','gif'].includes(extension))
        throw Object.assign(Error('导出格式不支持'),{code:'INVALID_ARGUMENT'});
      const name=typeof args.suggestedName==='string'?path.basename(args.suggestedName):'WeAL-export.'+extension;
      const result=await dialog.showSaveDialog(win,{defaultPath:name,filters:[{name:extension.toUpperCase(),extensions:[extension]}]});
      if(result.canceled||!result.filePath)return null;
      exportTargets.set(result.filePath,{format:extension,at:Date.now()});return result.filePath;
    },
    showExport:async args=>{
      if(!exportedFiles.has(args.path)&&!managementPlans?.hasArtifact(args.path)&&!await getArticles().hasArtifact(args.path))
        throw Object.assign(Error('请先完成导出'),{code:'SAVE_PATH_REQUIRED'});
      shell.showItemInFolder(args.path);return null;
    },
    store:getStore,
    api:async args => {
      try {
        return await setApiEnabled(args.enabled === true, args.port);
      } catch (error) {
        const code = {invalidPort:'INVALID_PORT', portBusy:'PORT_BUSY',
          apiAlreadyRunning:'API_ALREADY_RUNNING', apiPreferencesWrite:'API_PREFERENCES_WRITE'}[error.message]
          || 'API_START_FAILED';
        throw Object.assign(Error(code), {code});
      }
    },
    disconnect:async () => { clearContacts(); bridge?.stop(); personalRuntime?.close(); return null; },
    diagnostic:() => openBackend().desktopDiagnostic()
  });
  const managementNative = {
    core:managementCore,
    setAutoConnect:enabled => { if (!enabled) {clearBridgeResume();clearPersonalResume();} }
  };
  const closeManagement = require('../management-ipc.cjs').install(managementNative,windowFor,options.onPreferences);
  getPlans();
  getArticles();
  Promise.resolve().then(() => managementCore.call('desktop_preferences')).then(options.onPreferences).catch(() => {});
  function clearBridgeResume() {
    bridgeStore.forgetResume();
    bridgeResume = null;
    bridgeResumeError = null;
    if (bridge && !bridge.personal) bridge.autoResume = false;
  }
  function clearPersonalResume() {
    personalResumeStore.forgetResume();
    personalResume = null;
    personalResumeError = null;
    if (bridge?.personal) bridge.autoResume = false;
  }
  async function loadAccountDirectory(owner,self) {
    const runtime=personalRuntime,scope=contactScope(),generation=owner.generation;
    if(!scope || scope.self_id!==self || runtime?.configuration.accountWide!==true)return;
    try {
      const directory=await runtime.contacts(scope,new AbortController().signal);
      if(bridge===owner && runtime===personalRuntime && currentContactScope(owner,generation,scope))
        owner.setContactDirectory(directory.entries.map(row=>row.id),directory.entries);
    } catch { /* A missing directory must not block the account transport. */ }
  }
  function createBridge(personal) {
    return new OneBotChannel(openBackend().receive, {personal, personalRuntime,
      onBound:()=>{
        managementCore.drafts().wake();
        if(personal && personalRuntime?.configuration.accountWide === true && bridge?.phase==='connected') {
          const owner=bridge;
          void owner.confirmedResumeScope().then(scope=>{
            if(owner!==bridge || owner.phase!=='connected')return;
            personalResume=personalResumeStore.saveResume(preparedKey(),scope);
            personalResumeError=null;owner.autoResume=true;
          }).catch(error=>{personalResumeError=error.message;});
        }
      },
      onAccountReady:async(owner,self)=>{
        const saved=personalResume;
        if(!personal || personalRuntime?.configuration.accountWide!==true)return;
        const p=accountRestorePermissions(saved,self);
        if(!p)return;
        await loadAccountDirectory(owner,self);
        await owner.confirm(self,p.text||p.quote,{text:p.text,quote:p.quote,kinds:p.kinds,quoteMediaKinds:p.quote_media_kinds,
          syncSentText:p.sync_sent_text,syncSentMessages:p.sync_sent_messages,nativeHistory:p.native_history,
          recoverMessages:p.recover_messages},false,p.recover_history);
      },
      verifyDesktopInstance: access?.verifyDesktopInstance,
      matchAccountPane: personal ? undefined : access?.matchAccountPane,
      observeAccountPane: personal ? undefined : access?.observeAccountPane,
      onResumeInvalidated: reason => {
        if(personal && retainAccountLinkOnError(reason))return;
        try { personal ? clearPersonalResume() : clearBridgeResume(); }
        catch { if (personal) personalResumeError = 'bridgeConfigWrite'; else bridgeResumeError = 'bridgeConfigWrite'; }
      }});
  }
  function saveIntent(port, resume) {
    try { saveApiPreferences(dir, port, resume); }
    catch { throw Error('apiPreferencesWrite'); }
    Object.assign(preferences, {port, resume});
  }
  function apiFailure(error) {
    if (error.code === 'EADDRINUSE') return 'portBusy';
    return error.message === 'apiPreferencesWrite' ? error.message : 'apiStartFailed';
  }
  function setApiEnabled(enabled, requestedPort) {
    const transition = apiTransition.then(async () => {
      if (enabled) {
        await restoringApi;
        const service = openBackend();
        const port = requestedPort ?? service.port;
        if (!validPort(port)) throw Error('invalidPort');
        if (service.server?.listening) {
          const activePort = service.server.address().port;
          if (activePort !== port) throw Error('apiAlreadyRunning');
          return 'http://127.0.0.1:' + activePort;
        }
        service.port = port;
        try {
          await service.start();
          saveIntent(port, true);
          apiError = null;
          return 'http://127.0.0.1:' + service.server.address().port;
        } catch (error) {
          apiError = apiFailure(error);
          await service.stop().catch(() => {});
          throw Error(apiError);
        }
      }
      // A pending connection restore must finish before stop clears it.
      await restoring;
      try {
        saveIntent(preferences.port, false);
        apiError = null;
      } catch (error) {
        apiError = 'apiPreferencesWrite';
        throw error;
      } finally {
        bridge?.stop();
        try { clearBridgeResume(); clearPersonalResume(); }
        finally { await backend?.stop(); }
      }
      return null;
    });
    apiTransition = transition.catch(() => {});
    return transition;
  }
  const restoringApi = (async () => {
    if (preferences.resume) {
      try { await openBackend().start(); }
      catch (error) {
        apiError = apiFailure(error);
        await backend?.stop().catch(() => {});
      }
    }
  })();
  const restoring = restoringApi.then(async () => {
    if (personalResume && !closing) {
      try {
        const saved = personalResume;
        const running=access?.detect()?.running === true;
        personalRuntime = new PersonalRuntime(nativeSetup.launchConfiguration(saved.conversations, saved.account_wide === true),
          saved.account_wide && !running ? {} : {recoverInstance:saved.desktop_instance,recoveryDirectory:saved.recovery_directory || null});
        personalConversationOwner = saved.self_id;
        bridge = createBridge(true);
        await bridge.connect(undefined, null, saved.account_wide ? undefined : saved);
      } catch (error) {
        try { if(!retainAccountLinkOnError(error.message))clearPersonalResume(); } catch { /* Keep the error visible. */ }
        personalResumeError = error.message;
      }
    } else if (personalBundled && nativeSetup.prepared && !bridgeResume && !closing) {
      try {
        // A prepared installation was explicitly approved when configured.
        // Establish identity only; first pairing still requires account consent.
        personalRuntime=new PersonalRuntime(nativeSetup.launchConfiguration([],true));
        bridge=createBridge(true);
        await bridge.connect();
      } catch(error){personalResumeError=error.message;}
    } else if (bridgeResume && !closing) {
      try {
        bridge = createBridge(false);
        await bridge.connect(bridgeConfig, null, bridgeResume);
      } catch (error) { bridgeResumeError = error.message; }
    }
  });
  void restoring.then(()=>managementCore.drafts().wake()).catch(()=>{});
  async function snapshot(view, query = '') {
    if (contactDirectory && !currentContactScope(contactDirectory.owner, contactDirectory.generation, contactDirectory.scope))
      clearContacts();
    let localClient = null;
    try { localClient = access?.detect() ?? null; } catch { /* Optional fast detection. */ }
    const diagnosis = () => ({diagnosis: result, phase, apiError, resumeApi: preferences.resume, accessModuleError: loadFailed,
      scripting: {available:!!access, state:commandCatalog?.state, count:commandCatalog?.commands?.length,
        includes:commandCatalog?.external_includes},
      interfaceEvents: access?.events() ?? null, eventDenied, nativeImage, localClient, selection: selection.snapshot(),
      messageBridge: {personalBundled, nativeSetup: {...nativeSetup.snapshot(),
        launchOwned: !!personalRuntime && !personalRuntime.closed,
        accountWide:personalRuntime?.configuration?.accountWide === true,
        conversations: personalConversations(bridge?.personal ? bridge.expected || bridge.candidate : null),
        directorySelection: bridge?.directoryConversations || [],
        contacts: view === 'connection' && contactDirectory ? {revision:contactDirectory.revision,
          entries:contactDirectory.entries.filter(row => row.kind !== 'other').map(({relation, ...entry}) => entry),
          source:contactDirectory.source,
          complete:contactDirectory.complete} : null}, canReadAccount: !!access?.readAccountPane,
        selectedWechatId: view === 'connection' ? selectedAccount?.display_wechat_id : undefined,
        personal: bridge?.personal === true, configured: !!bridgeConfig, url: bridgeConfig?.url || 'http://127.0.0.1:58080',
        ...(bridge?.snapshot() || {phase: 'idle'}), configError: bridgeError,
        autoResume: bridge?.personal ? !!personalResume : !!bridgeResume,
        resumeError: bridge?.personal || !bridge && personalResumeError ? personalResumeError : bridgeResumeError}});
    try {
      const service = openBackend();
      const messages = await service.desktopMessages(view, query);
      return {ok: true, ...service.state(), ...messages, ...diagnosis(),
        ...(view === 'capabilities' ? {capabilities:service.desktopCapabilities()} : {}),
        native: {connected: !!service.receive.session}};
    } catch {
      return {ok: true, online: false, port: preferences.port, bots: [], rows: [], events: [], total: 0,
        statusUnavailable: true, archiveUnavailable: true, archiveRows: [], ...diagnosis()};
    }
  }
  async function action(win, op, data) {
    if (op === 'start' || op === 'stop') await setApiEnabled(op === 'start', data.port);
    else if (op !== 'state' && op !== 'macBridgeStop') await restoring;
    switch (op) {
      case 'state':
      case 'start':
      case 'stop': break;
      case 'macBridgeSave': {
        const url = typeof data.url === 'string' ? data.url.replace(/\/$/, '') : data.url;
        const token = data.token || (url === bridgeConfig?.url ? bridgeConfig.token : '');
        const checked = validateConfig({url, token});
        if (checked.url === 'http://127.0.0.1:' + openBackend().port) throw Error('bridgeAddress');
        clearBridgeResume();
        const saved = bridgeStore.save(checked);
        if (!bridge?.personal) bridge?.stop();
        bridgeConfig = saved; bridgeError = null;
        break;
      }
      case 'macSelectDesktopAccount':
      case 'macClearDesktopAccount': {
        if (!access?.readAccountPane || data.view !== 'connection' || !win.isFocused() || bridge?.running)
          throw Error('unavailable');
        clearSelectedAccount();
        win.removeListener('close', clearSelectedAccount);
        if (op === 'macClearDesktopAccount') break;
        win.once('close', clearSelectedAccount);
        const request = accountRead = new AbortController();
        try {
          const account = await access.readAccountPane(request.signal);
          if (request.signal.aborted || !person(account?.display_wechat_id) ||
              !access.verifyDesktopInstance(account.desktop_instance)) throw Error('bridgeReadAccountFailed');
          selectedAccount = account;
        } catch { throw Error('bridgeReadAccountFailed'); }
        finally { accountRead = null; }
        break;
      }
      case 'macNativeChooseClient': {
        if (data.view !== 'connection' || !win.isFocused()) throw Error('unavailable');
        if (personalRuntime && !personalRuntime.closed) throw Error('bridgeNativeRestartRequired');
        const selected = await dialog.showOpenDialog(win, {title:'选择用于接入的官方微信',
          defaultPath:nativeSetup.selection ? require('node:path').dirname(nativeSetup.selection) : '/Applications',
          properties:['openFile'], filters:[{name:'macOS 应用', extensions:['app']}]});
        if (!selected.canceled && selected.filePaths.length === 1) {
          const previous = preparedKey();
          await nativeSetup.review(selected.filePaths[0]);
          if (preparedKey() !== previous) clearPersonalResume();
        }
        break;
      }
      case 'macNativeReviewClient':
        // Read-only file inspection is safe when the user switches windows.
        // The IPC handler still requires this window's main frame.
        if (data.view !== 'connection') throw Error('bridgeNativeReviewRequired');
        await nativeSetup.review(nativeSetup.selection || '/Applications/WeChat.app');
        break;
      case 'macNativePrepareClient': {
        if (data.view !== 'connection' || !nativeSetup.plan) throw Error('bridgeNativeReviewRequired');
        if (personalRuntime && !personalRuntime.closed) throw Error('bridgeNativeRestartRequired');
        const destination = await dialog.showSaveDialog(win, {title:'保存独立的微信接入副本',
          defaultPath:require('node:path').join(require('node:os').homedir(), 'WeChat-WeAL.app'),
          filters:[{name:'macOS 应用', extensions:['app']}], buttonLabel:'选择位置'});
        if (destination.canceled || !destination.filePath) break;
        const approval = await dialog.showMessageBox(win, {type:'warning',
          message:'创建并重新签名这个微信副本？',
          detail:`来源：${nativeSetup.selection}\n副本：${destination.filePath}\n\n这会复制微信，给副本加入 WeAL 组件，并重新签名副本的主程序、加载库和两个辅助程序（WeChatHelper、XPlayer）。辅助程序会允许加载本地签名库，保留原有沙盒。副本会获得对 WeAL 随包连接程序目录的只读访问，用于核验本机连接，不增加账号数据目录的访问权限。原应用保持原样，现有文件不会被覆盖。此次操作不启动微信、不读取账号或聊天。\n\n本地签名可能使副本无法复用现有登录或钥匙串权限，不能保证免扫码。创建副本后仍需登录、核对账号并授权聊天。实际收发请以本次接收记录和发件箱回执为准。副本仅供本机使用，不能上传发布。`,
          buttons:['取消', '创建独立副本'], defaultId:0, cancelId:0});
        if (approval.response === 1) {
          await nativeSetup.prepare(destination.filePath);
          clearPersonalResume();
        }
        break;
      }
      case 'macNativeForgetClient':
        clearContacts();
        if (bridge?.personal) { bridge.stop(); bridge = null; }
        personalRuntime?.close(); personalRuntime = null;
        personalConversationOwner = null;
        clearPersonalResume();
        nativeSetup.forget();
        break;
      case 'macNativeClearChatDraft':
        if (data.view !== 'connection' || !win.isFocused()) throw Error('bridgeConfirm');
        nativeSetup.clearChatDraft();
        clearPersonalResume();
        break;
      case 'macPersonalConnect':
      case 'macBridgeConnect': {
        const personal = op === 'macPersonalConnect';
        if (personal && !personalBundled) throw Error('bridgeNativeUnavailable');
        if (!personal && !bridgeConfig) throw Error('bridgeConfigRead');
        if (personal && (!personalRuntime || personalRuntime.needsNewApproval)) {
          if (data.view !== 'connection') throw Error('unavailable');
          const previous = personalRuntime;
          const launch = nativeSetup.launchConfiguration(previous
            ? (personalConversationOwner ? [] : previous.configuration.conversations) : data.conversations, true);
          const approval = await dialog.showMessageBox(win, {type:'warning',
            message:'启动已配置的微信并核对登录账号？',
            detail:`应用：${launch.bundle}\n连接范围：当前微信账号的后台收发接口。监听与回复哪些好友或群聊，在温迪中统一设置。\n\n已有同一接入副本运行时会尝试重新连接；原版微信运行时需要你自行退出，WeAL 不会替你退出。启动副本会运行加入的接入组件，可能触发微信自身的登录或钥匙串提示，现有登录能否复用尚未验证。\n\n连接后先读取当前登录账号，确认账号后才能接收新消息；温迪的监听名单和回复规则由温迪管理。发送需在下一步另行勾选。停止连接会停止订阅；微信继续运行。宿主异常后可尝试接回同一副本，不会重发结果未知的消息。WeAL 更新后旧副本可能需要重新制作。`,
            buttons:['取消', '启动并核对账号'], defaultId:0, cancelId:0});
          if (approval.response !== 1 || closing || win.isDestroyed()) break;
          if (previous) {
            clearContacts();
            if (bridge?.personal) { bridge.stop(); bridge = null; }
            await previous.closeForReplacement();
            if (closing || win.isDestroyed()) break;
          }
          personalRuntime = new PersonalRuntime(launch);
          personalConversationOwner = null;
          clearSelectedAccount();
        }
        if (!bridge || bridge.personal !== personal) {
          bridge?.stop();
          bridge = createBridge(personal);
        }
        clearBridgeResume();
        await bridge.connect(personal ? undefined : bridgeConfig, selectedAccount);
        break;
      }
      case 'macNativeLoadContacts': {
        const scope = contactScope();
        if (data.view !== 'connection' || !win.isFocused() || !scope) throw Error('bridgeConfirm');
        const owner = bridge, generation = owner.generation;
        const directorySource = owner.personal ? '微信本机联系人表或已加载缓存' : '已连接的本机消息服务';
        const botLabels = owner.personal ? '' : '\n\n所选聊天的昵称和备注可单独授权给温迪或其他 Bot。';
        const approval = await dialog.showMessageBox(win, {type:'question', message:'确认此账号并读取聊天目录？',
          detail:`账号：${scope.self_id}\n来源：${directorySource}\n\n目录列出可用的聊天 ID、昵称、备注和微信号，供你搜索并选择聊天。目录和名称可能不完整或尚未更新。目录仅保存在内存。\n\nBot 需要另行取得目录授权才能读取名称和分类。收发范围仍由你选择。同名聊天按不同 ID 分别列出。${botLabels}`,
          buttons:['取消', '确认账号并读取目录'], defaultId:0, cancelId:0});
        if (approval.response !== 1) break;
        if (!currentContactScope(owner, generation, scope)) throw Error('bridgeAccountChanged');
        clearContacts();
        const read = contactRead = new AbortController();
        const cancel = () => read.abort();
        win.once('closed', cancel);
        try {
          const reply = owner.personal
            ? await personalRuntime.contacts(scope, read.signal)
            : await owner.contacts(scope, read.signal);
          if (read.signal.aborted || contactRead !== read || !currentContactScope(owner, generation, scope))
            throw Error('bridgeAccountChanged');
          contactDirectory = {scope, owner, generation, ...reply, revision:require('node:crypto').randomUUID()};
        } finally {
          if (contactRead === read) contactRead = null;
          win.removeListener('closed', cancel);
        }
        break;
      }
      case 'macNativeUseContacts': {
        const scope = contactScope(), directory = contactDirectory;
        if (data.view !== 'connection' || !win.isFocused() || !directory || data.revision !== directory.revision ||
            !currentContactScope(directory.owner, directory.generation, directory.scope) ||
            !sameContactScope(scope, directory.scope) || !Array.isArray(data.conversations) ||
            !data.conversations.length || data.conversations.length > 512) throw Error('bridgeConfirm');
        const available = new Set(directory.entries.filter(row => row.kind !== 'other').map(row => row.id));
        // Keep previously selected valid IDs even if absent from this partial cache.
        const previous = bridge.personal ? personalConversations(scope.self_id) : bridge.directoryConversations;
        for (const chat of previous || []) available.add(chat);
        if (data.conversations.some(chat => !available.has(chat))) throw Error('bridgeNativeChatsRequired');
        if (bridge.personal) {
          await personalRuntime.selectConversations(data.conversations, scope);
          if (!currentContactScope(directory.owner, directory.generation, scope)) throw Error('bridgeConfirm');
          personalConversationOwner = scope.self_id;
          nativeSetup.rememberSelectedChats(scope.self_id, personalRuntime.configuration.conversations);
        }
        else await bridge.selectDirectoryConversations(data.conversations, scope, directory.entries);
        break;
      }
      case 'macBridgeBind': {
        if (data.confirmed !== true || !bridge) throw Error('bridgeConfirm');
        const owner = bridge, runtime = personalRuntime;
        if (owner.personal) {
          const scope = contactScope(), generation = owner.generation;
          if (!scope || scope.self_id !== data.self) throw Error('bridgeConfirm');
          const chats = personalConversations(scope.self_id);
          if (!chats.length && runtime.configuration.accountWide !== true) throw Error('bridgeNativeChatsRequired');
          if (runtime.configuration.accountWide !== true && chats !== runtime.configuration.conversations) await runtime.selectConversations(chats, scope);
          if (!currentContactScope(owner, generation, scope)) throw Error('bridgeConfirm');
          const directory = contactDirectory;
          if(runtime.configuration.accountWide === true) await loadAccountDirectory(owner,scope.self_id);
          else owner.setContactDirectory(chats, directory && currentContactScope(directory.owner, directory.generation, directory.scope)
            ? directory.entries : []);
          personalConversationOwner = scope.self_id;
        }
        await owner.confirm(data.self, data.sendEnabled === true, data.capabilities,
          data.compareAccountPane === true, data.recoverHistory === true);
        managementCore.drafts().wake();
        if (owner.personal && owner === bridge && runtime === personalRuntime && owner.phase === 'connected') {
          if (runtime.configuration.accountWide === true) {
            const saved = await owner.confirmedResumeScope();
            personalResume = personalResumeStore.saveResume(preparedKey(), saved);
            personalResumeError = null; owner.autoResume = true;
          } else nativeSetup.rememberSelectedChats(owner.expected, runtime.configuration.conversations);
        }
        clearContacts();
        break;
      }
      case 'macBridgeAutoResume': {
        if (data.view !== 'connection' || !win.isFocused() || !bridge) throw Error('bridgeResumeUnavailable');
        if (bridge.personal && personalResume) { clearPersonalResume(); break; }
        if (!bridge.personal && bridgeResume) { clearBridgeResume(); break; }
        const owner = bridge, scope = await owner.confirmedResumeScope();
        if (owner !== bridge) throw Error('bridgeResumeUnavailable');
        if (owner.personal) {
          clearBridgeResume();
          personalResume = personalResumeStore.saveResume(preparedKey(), scope);
          personalResumeError = null;
        } else {
          clearPersonalResume();
          bridgeResume = bridgeStore.saveResume(bridgeConfig, scope);
          bridgeResumeError = null;
        }
        owner.autoResume = true;
        break;
      }
      case 'macBridgeStop':
        clearContacts(); bridge?.stop();
        if (!bridge || bridge.personal) clearPersonalResume();
        if (!bridge || !bridge.personal) clearBridgeResume();
        break;
      case 'macBridgeForget':
        if (!bridge?.personal) bridge?.stop();
        bridgeStore.forget(); bridgeConfig = null; bridgeError = null;
        bridgeResume = null; bridgeResumeError = null;
        break;
      case 'grantWendi':
        if(data.view!=='bots')throw Error('unavailable');
        await require('./wendi-grant.cjs').issueWendiGrant(openBackend(),
          ()=>setApiEnabled(true,preferences.port),clipboard);
        break;
      case 'grant': {
        const service = openBackend();
        const mode = data.access;
        const directory = mode === 'read-directory' || mode === 'reply-directory';
        if (!directory && !['status', 'read', 'reply'].includes(mode)) throw Error('unavailable');
        if (mode !== 'status') {
          const session = service.receive.session;
          if (!session || data.account !== session.account || !await service.receive.verified(session) ||
              session !== service.receive.session) throw Error('unavailable');
        }
        const grant = service.grant(typeof data.label==='string'&&data.label.trim()?data.label:'温迪', {receive:mode !== 'status', send:mode === 'reply' || mode === 'reply-directory', directory});
        clipboard.writeText(JSON.stringify(grant, null, 2));
        break;
      }
      case 'revoke': {
        const service = openBackend();
        const bot = service.state().bots.find(bot => bot.id === data.id);
        if (!bot) throw Error('unavailable');
        const choice = await dialog.showMessageBox(win, {type: 'warning', message: '撤销「'+bot.label+'」的连接授权？',
          buttons: ['取消', '撤销授权'], defaultId: 0, cancelId: 0});
        if (choice.response === 1) service.revoke(bot.id);
        break;
      }
      case 'macOutboxReconcile':
        if (data.view !== 'outbox' || !win.isFocused()) throw Error('unavailable');
        await openBackend().desktopReconcile(data.account, data.id);
        break;
      case 'diagnostic': {
        if (data.view !== 'diagnostics') throw Error('unavailable');
        const state = await snapshot('diagnostics', data.query);
        const b = state.messageBridge;
        return {...state, diagnostic:{...openBackend().desktopDiagnostic(),
          macos:process.getSystemVersion?.() || null,
          wechat:{version:state.localClient?.version || null, build:state.localClient?.build || null,
            running:state.localClient?.running === true},
          bridge:{phase:b.phase, error:b.error || null, autoResume:b.autoResume,
            received:b.received ?? 0, ignored:b.ignored ?? 0, gaps:b.gaps ?? 0}}};
      }
      case 'import': case 'export': await chooseArchive(win, op, dialog, openBackend); break;
      case 'macCopy':
        if (phase === 'checked') clipboard.writeText(JSON.stringify(result, null, 2));
        break;
      case 'macScriptingRead':
      case 'macScriptingAllow': {
        const consent = op === 'macScriptingAllow';
        if (!access || commandRequest || data.view !== 'connection' || !win.isFocused() ||
            (consent && commandCatalog?.state !== 'consent_required')) throw Error('unavailable');
        void readCommands(win, consent);
        break;
      }
      case 'macScriptingCopy':
        if (commandCatalog?.state === 'received') clipboard.writeText(JSON.stringify(commandCatalog, null, 2));
        break;
      case 'macNativeInspect':
        try { nativeImage = access ? await access.inspectNative() : {ok: false}; }
        catch { nativeImage = {ok: false}; }
        break;
      case 'macSelectionArm':
        if (!win.isFocused() || data.view !== 'connection') throw Error('unavailable');
        win.removeListener('close', cancelSelection);
        win.once('close', cancelSelection);
        selection.arm(data.text);
        break;
      case 'macSelectionCancel':
        selection.cancel();
        break;
      case 'macNativeCopy':
        if (nativeImage?.ok) clipboard.writeText(JSON.stringify(nativeImage, null, 2));
        break;
      case 'macAccess':
        if (access) systemPreferences.isTrustedAccessibilityClient(true);
        await shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility');
        break;
      case 'macStartEvents':
        eventDenied = !access?.start().active;
        break;
      case 'macStopEvents':
        access?.stop();
        eventDenied = false;
        break;
      case 'macInspect':
        try {
          if (loadFailed) throw Error('native module unavailable');
          result = access ? await access.inspect() : await inspect();
          checkedAt = new Date().toISOString();
          phase = 'checked';
        } catch { result = empty(); checkedAt = null; phase = 'failed'; }
        break;
      default: throw Error('unavailable');
    }
    const view = data.view === 'messages' && !['state', 'import', 'export'].includes(op) ? undefined : data.view;
    return snapshot(view, data.query);
  }
  ipcMain.handle('backend:action', async (event, op, data = {}) => {
    const win = windowFor();
    if (closing || pending || !win || event.sender !== win.webContents || event.senderFrame !== win.webContents.mainFrame)
      return {ok: false, error: 'busy'};
    try {
      pending = action(win, op, data);
      return await pending;
    } catch (error) {
      return {ok: false, error: error.code === 'EADDRINUSE' ? 'portBusy'
        : ['invalidPort', 'format', 'portBusy', 'apiAlreadyRunning', 'apiStartFailed', 'apiPreferencesWrite','pairNeedsSend','pairClipboardFailed'].includes(error.message) || /^bridge[A-Za-z]+$/.test(error.message)
          ? error.message : op === 'start' ? 'apiStartFailed' : 'unavailable'};
    } finally { pending = null; }
  });
  return async () => {
    closing = true;
    const managementDrained=closeManagement();
    await managementCore.close();
    await managementDrained;
    if (bridge?.restoringPersonal) {
      bridge.stop();
      personalRuntime?.close();
    }
    clearContacts();
    powerMonitor?.removeListener('suspend', clearContacts);
    powerMonitor?.removeListener('lock-screen', clearContacts);
    clearSelectedAccount();
    windowFor()?.removeListener('close', clearSelectedAccount);
    powerMonitor?.removeListener('suspend', clearSelectedAccount);
    powerMonitor?.removeListener('lock-screen', clearSelectedAccount);
    cancelCommandRequest();
    powerMonitor?.removeListener('suspend', cancelCommandRequest);
    powerMonitor?.removeListener('lock-screen', cancelCommandRequest);
    cancelSelection();
    windowFor()?.removeListener('close', cancelSelection);
    powerMonitor?.removeListener('suspend', cancelSelection);
    powerMonitor?.removeListener('lock-screen', cancelSelection);
    stopSpeech();
    ipcMain.removeHandler('backend:action');
    powerMonitor?.removeListener('suspend', suspendBridge);
    powerMonitor?.removeListener('resume', resumeBridge);
    await restoring;
    await pending?.catch(() => {});
    access?.stop();
    bridge?.stop();
    personalRuntime?.close();
    await backend?.close();
  };
}
module.exports = {install};
