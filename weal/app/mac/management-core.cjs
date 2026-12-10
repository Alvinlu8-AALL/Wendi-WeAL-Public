'use strict';
const {EventEmitter}=require('node:events');
const {randomUUID}=require('node:crypto');
const error=code=>Object.assign(Error(code),{code});

// Desktop management operates on WeAL's own data. A local account slot never
// claims a WeChat login or causes the native connection to start.
class MacManagementCore extends EventEmitter {
  constructor({dir,safeStorage,backend,store,api,disconnect,diagnostic,history,snapshots,models,plans,captures,articles,storageControl,channel,
    choosePath,showExport,notificationDisplay,notificationNavigate,onClose}) {
    super();Object.assign(this,{backend,store,api,disconnect,diagnostic,history,snapshots,models,plans,captures,articles,storageControl,channel,choosePath,showExport,onClose});
    const db=this.backend().db;
    db.exec(`CREATE TABLE IF NOT EXISTS management_accounts(id TEXT PRIMARY KEY,label TEXT NOT NULL,created_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS mac_management_selection(id INTEGER PRIMARY KEY CHECK(id=1),account TEXT,revision INTEGER NOT NULL);
      INSERT OR IGNORE INTO mac_management_selection VALUES(1,NULL,0)`);
    this.tokens=new (require('./management-tokens.cjs').MacManagementTokens)(this.backend());
    this.lock=new (require('./management-lock.cjs').MacManagementLock)(dir,{safeStorage,
      onChanged:status=>this.emit('service-event',{name:'werc-lock-changed',value:status})});
    this.notifications=new (require('./management-notifications.cjs').MacManagementNotifications)({
      preferences:()=>this.store().preferences(),locked:()=>{try{return this.lock.status().locked;}catch{return true;}},
      display:notificationDisplay||(()=>{throw error('NOTIFICATIONS_UNAVAILABLE');}),navigate:notificationNavigate||(()=>{})});
    this.observed=(position,payload)=>this.notifications.received(position,payload);
    this.backend().receive.onObserved=this.observed;
    this.httpOutbox=new (require('./management-http-outbox.cjs').MacManagementHttpOutbox)({backend:this.backend(),drafts:()=>this.drafts()});
    this.backend().managementHttpOutbox=this.httpOutbox;
    if(this.history){
      this.httpHistory=new (require('./management-http-history.cjs').MacManagementHttpHistory)({backend:this.backend(),history:this.history});
      this.backend().managementHttpHistory=this.httpHistory;
    }
  }
  media(){
    if(!this.mediaInstance){
      this.mediaInstance=new (require('./management-media.cjs').MacManagementMedia)({backend:this.backend(),store:this.store(),
        onChange:()=>this.notifyTasks()});
      this.finishedTasks=new Set(this.backend().db.prepare("SELECT id FROM mac_management_operations WHERE state IN ('succeeded','failed')").all().map(row=>row.id));
    }
    return this.mediaInstance;
  }
  notifyTasks(){
    if(!this.finishedTasks)return;
    for(const row of this.backend().db.prepare("SELECT id,account FROM mac_management_operations WHERE state IN ('succeeded','failed')").all()){
      if(this.finishedTasks.has(row.id))continue;this.finishedTasks.add(row.id);
      try{this.notifications.task(row.id,row.account);}catch{}
    }
  }
  drafts(){return this.draftInstance??=new (require('./management-outbox.cjs').MacManagementOutbox)({
    backend:this.backend(),store:this.store(),channel:this.channel||(()=>null)});}
  accounts(){
    const accounts=this.backend().db.prepare(`SELECT id,label,created_at FROM management_accounts
      UNION ALL SELECT account AS id,self AS label,created_at FROM receive_identities
      WHERE account NOT IN (SELECT id FROM management_accounts) ORDER BY created_at`).all()
      .map(row=>({...row,state:'active'}));
    const archived=this.history?.().archiveAccount();
    return archived?[...accounts,archived]:accounts;
  }
  current(){
    const session=this.backend().receive.session;
    const saved=this.backend().db.prepare('SELECT account,revision FROM mac_management_selection WHERE id=1').get();
    const account=session?.account||(saved.account==='weal-local-imports'?null:saved.account);
    return {account_id:this.accounts().some(row=>row.id===account)?account:null,revision:String(saved.revision),
      selection_required:false,identity_verified:!!session&&session.account===account};
  }
  async call(command,args={}){
    const {managementLockCommands}=require('./management-lock.cjs');
    if(managementLockCommands.has(command))return this.lock.call(command,args);
    this.lock.requireOpen(command);
    if(require('./management-notifications.cjs').commands.has(command))return this.notifications.call(command,args);
    if(this.storageControl?.supports(command))return this.storageControl.call(command,args);
    const b=this.backend();
    switch(command){
      case 'startup_status':return {phase:'ready',copied:0,total:0,error:null};
      case 'setup_pause':return null;
      case 'setup_status':return {run:null,active:false,working:false,dismissed:false};
      case 'bootstrap':return {
        status:{product:'WeAL',version:'0.4.7-public-preview',stage:'preview',platform:'darwin',local_drafts:true,api_enabled:!!b.server?.listening,
          real_wechat_verified:false},
        current_connection:this.current(),accounts:this.accounts(),
        tokens:[...this.tokens.list(),...b.db.prepare('SELECT id,label,created AS created_at,account_id FROM grants ORDER BY created DESC').all()
          .filter(row=>!this.tokens.info(row.id)).map(row=>({...row,account_ids:row.account_id?[row.account_id]:[],
            scopes:[],revoked:false,expires_at:'9999-12-31T23:59:59+00:00'}))],
        capabilities:b.desktopCapabilities({requireApi:false}).map(c=>({id:({sendText:'messages.send_text',sendQuote:'messages.send_quote',
          sendImage:'messages.send_image',sendEmoticon:'messages.send_emoticon',receive:'messages.observe',readMedia:'media.read',
          chatNames:'contacts.read',speech:'audio.transcribe',localApi:'api.http',receipts:'messages.receipts'})[c.id]||c.id,
          availability:c.availability==='ready'?'ready':'needs_setup',evidence:'implemented',
          reason:c.availability==='ready'?'本机功能已就绪':'需连接并授权相应功能',
          execution_mode:'background',requires_foreground:false,requires_user_action:false})),
        api_address:b.server?.listening?'http://127.0.0.1:'+b.server.address().port:null,
        bindings:[],key_statuses:[],...this.media().snapshot(this.accounts().filter(row=>row.id!=='weal-local-imports').map(row=>row.id)),
        history_sources:this.history?this.accounts().flatMap(row=>this.history().sources(row.id)):[]
      };
      case 'register_account':{
        if(typeof args.label!=='string'||!args.label.trim()||args.label.length>100)throw error('INVALID_ARGUMENT');
        const row={id:randomUUID(),label:args.label.trim(),created_at:new Date().toISOString()};
        b.db.prepare('INSERT INTO management_accounts VALUES(?,?,?)').run(row.id,row.label,row.created_at);
        const current=this.current();
        if(!current.account_id)b.db.prepare('UPDATE mac_management_selection SET account=?,revision=revision+1 WHERE id=1').run(row.id);
        return {...row,state:'active'};
      }
      case 'select_current_connection':{
        if(args.accountId==='weal-local-imports')throw error('ARCHIVE_READ_ONLY');
        const current=this.current();
        if(String(args.revision)!==current.revision)throw error('CONNECTION_CHANGED');
        if(!this.accounts().some(row=>row.id===args.accountId))throw error('ACCOUNT_NOT_FOUND');
        // Switching the offline workspace cannot replace a verified live login.
        if(b.receive.session&&b.receive.session.account!==args.accountId)throw error('DISCONNECT_REQUIRED');
        b.db.prepare('UPDATE mac_management_selection SET account=?,revision=revision+1 WHERE id=1').run(args.accountId);
        return this.current();
      }
      case 'remove_account':{
        if(b.receive.session?.account===args.id||b.db.prepare('SELECT 1 FROM receive_identities WHERE account=?').get(args.id))
          throw error('ACCOUNT_IN_USE');
        if(!b.db.prepare('DELETE FROM management_accounts WHERE id=?').run(args.id).changes)throw error('ACCOUNT_NOT_FOUND');
        b.db.prepare('UPDATE mac_management_selection SET account=NULL,revision=revision+1 WHERE account=?').run(args.id);
        return null;
      }
      case 'set_api_enabled':return this.api(args);
      case 'issue_token':{
        if(args.accountIds?.includes('weal-local-imports'))throw error('ARCHIVE_READ_ONLY');
        if(!Array.isArray(args.accountIds)||args.accountIds.some(id=>!this.accounts().some(a=>a.id===id)))throw error('ACCOUNT_NOT_FOUND');
        if(args.accountIds.length!==1||this.current().account_id!==args.accountIds[0])throw error('CONNECTION_CHANGED');
        return this.tokens.issue(args);
      }
      case 'revoke_token':b.revoke(args.id);return null;
      case 'native_disconnect':return this.disconnect();
      case 'diagnostic_report':return this.diagnostic();
      case 'resume_connection_status':return {current_connection:this.current(),api_enabled:!!b.server?.listening};
      case 'native_status':return {connected:!!b.receive.session,account_id:b.receive.session?.account||null,
        component_available:require('./personal-driver.cjs').isBundled(),error_code:b.receive.session?null:'NOT_CONNECTED',
        provider:b.receive.session?.version||null,scope:null,process_id:this.channel?.()?.desktopInstance?.pid||null};
      case 'mac_quote_selection':return this.drafts().registerQuoteSelection(args.accountId,args.position);
      case 'choose_directory_export_path':case 'choose_media_save_path':case 'choose_local_file':
        if(!this.choosePath)throw error('SAVE_PATH_REQUIRED');
        return this.choosePath(command,args);
      case 'show_directory_export':
        if(!this.showExport)throw error('SAVE_PATH_REQUIRED');
        return this.showExport(args);
      case 'cancel_browse':
        this.media().cancel(args.requestId);
        this.snapshots?.().cancel(args.requestId);
        this.captures?.().cancel(args.requestId);
        this.articles?.().cancel(args.requestId);
        if(this.history?.().supports(command))await this.history().call(command,args);
        return this.store().call(command,args);
      default:{
        if(require('./management-outbox.cjs').commands.has(command))return this.drafts().call(command,args);
        if(this.models&&require('./management-models.cjs').commands.has(command))return this.models().call(command,args);
        if(this.plans?.().supports(command))return this.plans().call(command,args);
        if(this.captures?.().supports(command))return this.captures().call(command,args);
        if(this.articles?.().supports(command))return this.articles().call(command,args);
        if(this.snapshots?.().supports(command))return this.snapshots().call(command,args);
        if(require('./management-media.cjs').commands.has(command))
          return require('../management-limits.cjs').decodeReply(await this.media().call(command,args));
        if(this.history&&this.history().supports(command)){
          const result=await this.history().call(command,args);
          if(command==='native_messages'){
            const session=b.receive.session;
            const scope=this.channel?.();
            if(session&&session.account===args.accountId&&scope?.allowQuote&&typeof session.sender?.quote==='function'&&await b.receive.verified(session)){
              for(const row of result.data){
                const p=row.payload;
                try{
                  const context=this.drafts().current(session.account,p?.route?.conversation,'quote');
                  this.drafts().quote(session.account,row.position,context);
                  row.quote_available=true;
                }catch{}
              }
            }
          }
          return result;
        }
        return this.store().call(command,args);
      }
    }
  }
  async close(){
    if(this.backend().receive.onObserved===this.observed)this.backend().receive.onObserved=null;
    this.notifications.close();this.lock.close();this.tokens.close();this.history?.().close();
    await this.draftInstance?.dispose();await this.mediaInstance?.dispose();await this.onClose?.();
  }
}
module.exports={MacManagementCore,error};
