'use strict';
const {randomUUID,randomBytes,createHash,createHmac} = require('node:crypto');
const {setImmediate:yieldToIO} = require('node:timers/promises');
const commands = new Set(['create_text_draft','create_quote_draft','create_voice_draft','create_image_draft',
  'create_file_draft','create_video_draft','create_emoticon_draft','create_mention_draft','preview_send','list_sends',
  'list_send_history','approve_send','cancel_send','reconcile_send','native_prepared_recipients']);
const failure = (code,message)=>Object.assign(new Error(message),{code});
const hash = text=>createHash('sha256').update(text).digest('hex');
const active = new Set(['awaiting_approval','queued']);
const targetPattern = /^[A-Za-z0-9_.@-]{1,128}$/;
const serverPattern = /^[1-9][0-9]{0,19}$/;
function textValue(text) {
  if (typeof text !== 'string' || !text.trim() || Buffer.byteLength(text) > 10000 || text.includes('\0'))
    throw failure('INVALID_ARGUMENT','文字需非空且不超过10000个UTF-8字节');
  return text;
}
function targetValue(target) { if (typeof target !== 'string' || !targetPattern.test(target)) throw failure('INVALID_TARGET','收件标识无效'); return target; }
function keyValue(key) { if (typeof key !== 'string' || !/^[!-~]{16,128}$/.test(key)) throw failure('INVALID_ARGUMENT','幂等键须为16至128个可见ASCII字符'); return key; }
function ownerValue(owner) { if (typeof owner !== 'string' || !/^[a-f0-9]{24}$/.test(owner)) throw failure('INVALID_CREATOR','HTTP草稿须关联实际管理令牌'); return owner; }
function authorizeNow(callback,scope) {
  if(typeof callback!=='function')throw failure('AUTHORIZATION_REQUIRED','此操作需重新核验令牌权限');
  const result=callback(scope);
  if(result?.then) {Promise.resolve(result).catch(()=>{});throw failure('AUTHORIZATION_REQUIRED','执行权限核验须同步完成');}
  if(result===false)throw failure('AUTH_REVOKED','令牌执行权限已撤销');
}
function codeOf(error) { return /^[A-Z][A-Z0-9_]+$/.test(error?.code || '') ? error.code : 'SEND_PREPARATION_FAILED'; }

class MacManagementOutbox {
  constructor({backend,store,channel,onChange=()=>{},now=()=>Math.floor(Date.now()/1000)}) {
    Object.assign(this,{backend,store,channel,onChange,now});
    this.db = backend.db; this.closed = false; this.running = false; this.timer = null;
    this.selections = new Map(); this.submitting = new Map(); this.pending = new Set(); this.executionAuthorities = new Map();
    this.db.exec(`CREATE TABLE IF NOT EXISTS mac_management_sends(
      position INTEGER PRIMARY KEY AUTOINCREMENT,id TEXT UNIQUE NOT NULL,account TEXT NOT NULL,
      key_hash TEXT NOT NULL,content_hash TEXT NOT NULL,metadata TEXT NOT NULL,sealed BLOB NOT NULL,
      state TEXT NOT NULL,approval BLOB,approval_expires INTEGER,scheduled_at INTEGER,attempt_id TEXT,
      updated_at INTEGER NOT NULL,error_code TEXT,UNIQUE(account,key_hash));
      CREATE TABLE IF NOT EXISTS mac_management_send_secrets(account TEXT PRIMARY KEY,wrapped_key BLOB NOT NULL);
      UPDATE mac_management_sends SET state='unknown' WHERE state='submitting';`);
    this.wake();
  }
  storage() { return this.store.protectedStorage(); }
  sign(account,value) {
    const storage = this.storage();
    let row = this.db.prepare('SELECT wrapped_key FROM mac_management_send_secrets WHERE account=?').get(account);
    if (!row) {
      const key = randomBytes(32);
      try { this.db.prepare('INSERT INTO mac_management_send_secrets VALUES(?,?)').run(account,storage.encryptString(key.toString('base64'))); }
      finally { key.fill(0); }
      row = this.db.prepare('SELECT wrapped_key FROM mac_management_send_secrets WHERE account=?').get(account);
    }
    const key = Buffer.from(storage.decryptString(Buffer.from(row.wrapped_key)),'base64');
    try { if (key.length !== 32) throw Error('key'); return createHmac('sha256',key).update(value).digest('hex'); }
    finally { key.fill(0); }
  }
  seal(metadata,payload) { return this.storage().encryptString(JSON.stringify({metadata,payload})); }
  open(row) {
    try {
      const value = JSON.parse(this.storage().decryptString(Buffer.from(row.sealed)));
      if (JSON.stringify(value.metadata) !== row.metadata || value.metadata.account_id !== row.account || value.metadata.id !== row.id)
        throw Error('metadata');
      return value;
    } catch (error) {
      if (error.code === 'PROTECTION_UNAVAILABLE') throw error;
      throw failure('OUTBOX_CORRUPTED','草稿校验失败，没有提交');
    }
  }
  row(account,id) {
    this.store.account(account);
    if (typeof id !== 'string') throw failure('INVALID_ARGUMENT','发送任务编号无效');
    this.expire();
    const row = this.db.prepare('SELECT * FROM mac_management_sends WHERE account=? AND id=?').get(account,id);
    if (!row) throw failure('NOT_FOUND','发送任务不存在');
    return row;
  }
  expire() {
    this.db.prepare(`UPDATE mac_management_sends SET state='expired',updated_at=? WHERE attempt_id IS NULL AND
      ((state='awaiting_approval' AND json_extract(metadata,'$.expires_at')<=?) OR (state='queued' AND approval_expires<=?))`)
      .run(this.now(),this.now(),this.now());
  }
  status(row) {
    const metadata = JSON.parse(row.metadata),task = row.attempt_id ? this.backend.outbox.lookup(row.account,row.id) : null;
    let state = row.state,evidence = null,error = row.error_code;
    if (task) {
      state = ['server_accepted','recipient_confirmed'].includes(task.outcome) ? task.outcome : 'unknown';
      evidence = task.outcome === 'native_failed' ? 'unknown' : task.outcome;
      if (task.outcome === 'native_failed') error = 'NATIVE_SEND_FAILED';
    } else if (state === 'rejected') evidence = 'rejected_before_submission';
    return {metadata,state,approval_expires_at:row.approval_expires,scheduled_at:row.scheduled_at,
      attempt_id:row.attempt_id,evidence,updated_at:Math.max(row.updated_at,task?.updated_at || 0),...(error ? {error_code:error} : {})};
  }
  offlineContext(account,target) {
    const identity = this.db.prepare('SELECT self FROM receive_identities WHERE account=?').get(account);
    return {sender_id:identity?.self || '',target_id:target,target_display_name:target,identity_verified:false,target_verified:false,
      epoch:'',installation_sha256:'',adapter_sha256:'',execution_mode:'native'};
  }
  current(account,target,kind) {
    const owner = this.channel?.(),session = this.backend.receive.session;
    if (!owner?.personal || owner.phase !== 'connected' || !owner.binding || !session || session.version !== 'mac-personal-wechat' ||
      session.account !== account || session.self !== owner.expected || session.sender !== owner.sender || !session.loginHash ||
      !owner.loginSession || !owner.desktopInstance || typeof session.verifyLogin !== 'function' || session.abort.signal.aborted)
      throw failure('NATIVE_CONNECTION_REQUIRED','需要当前已核验的个人微信连接');
    if (!owner.personalRuntime?.configuration?.conversations?.includes(target) || target === session.self || !owner.allowsConversation(target))
      throw failure('TARGET_NOT_AUTHORIZED','此聊天未在当前接入配置中获准');
    if (!['text','quote'].includes(kind) || typeof session.sender?.[kind] !== 'function' ||
      (kind === 'text' ? owner.allowText !== true : owner.allowQuote !== true))
      throw failure('SEND_SCOPE_REQUIRED','当前连接未获准执行这种发送');
    const epoch = hash(JSON.stringify([session.self,session.loginHash,owner.loginSession,owner.desktopInstance,owner.generation]));
    const label = session.contactLabels?.find(row=>row.username === target);
    const context = {...this.offlineContext(account,target),sender_id:session.self,identity_verified:true,target_verified:true,
      target_display_name:label?.remark?.trim() || label?.nickname?.trim() || target,epoch};
    return {owner,session,context,revision:owner.generation};
  }
  async checked(account,target,kind) {
    const before = this.current(account,target,kind);
    if (!await this.backend.receive.verified(before.session)) throw failure('IDENTITY_NOT_VERIFIED','当前微信账号核验未通过');
    if(this.closed)throw failure('UNAVAILABLE','本机发送队列已关闭');
    const after = this.current(account,target,kind);
    if (before.owner !== after.owner || before.session !== after.session || before.context.epoch !== after.context.epoch)
      throw failure('CONNECTION_CHANGED','核验期间连接发生变化');
    return after;
  }
  async recipients(account) {
    this.store.account(account);
    const owner = this.channel?.(),session = this.backend.receive.session;
    if (!owner?.personal || !session || session.account !== account || !await this.backend.receive.verified(session)) return [];
    const kind = typeof session.sender?.text === 'function' ? 'text' : 'quote';
    const result = [];
    for (const target of owner.personalRuntime?.configuration?.conversations || []) {
      try { const {context} = this.current(account,target,kind); result.push({target_id:target,display_name:context.target_display_name,expires_at:null}); }
      catch { /* Configured chats without current send authorization are not prepared recipients. */ }
    }
    return result;
  }
  quote(account,position,context) {
    const receive = this.backend.receive,session = context.session;
    const payload = receive.mediaPayload(session,position);
    if (!payload || payload.account_id !== account || payload.source !== session.version ||
      payload.route?.conversation !== context.context.target_id || !serverPattern.test(payload.message?.native_message_id || '') ||
      BigInt(payload.message.native_message_id) > 18446744073709551615n)
      throw failure('QUOTE_SOURCE_CHANGED','所选原消息不在当前已核验接收范围');
    const origin = receive.resolveReplyOrigin(session,payload.route.conversation,{position,server_id:payload.message.native_message_id});
    if (!origin) throw failure('QUOTE_SOURCE_CHANGED','所选原消息的账号或发言人已变化');
    const message = payload.message,kind = message.message_type,attachment = message.attachment;
    if (kind !== 1 && !attachment && !(kind === 49 && message.app_subtype === 57))
      throw failure('UNSUPPORTED_PLATFORM','当前管理页暂不支持该消息类型的引用');
    if (attachment && !session.sender.canQuoteMedia?.(attachment)) throw failure('SEND_SCOPE_REQUIRED','原媒体引用尚未获准');
    const privateCard = kind === 49 && message.app_subtype === 57 && !payload.route.conversation.endsWith('@chatroom');
    if (privateCard && !session.sender.privateQuoteCards?.()) throw failure('SEND_SCOPE_REQUIRED','私聊引用卡片尚未获准');
    let text = kind === 1 ? message.text : '';
    if (typeof text !== 'string') throw failure('QUOTE_SOURCE_CHANGED','原消息正文缺失');
    if (kind === 1 && payload.route.conversation.endsWith('@chatroom')) text = text.replace(/^[A-Za-z0-9_.-]{1,127}:\r?\n/,'');
    return {source:{server_id:origin.server_id,text,sha256:hash(text),position,
      ...(kind === 1 ? {} : {native_type:kind === 49 ? 49+(message.app_subtype || 0)*4294967296 : kind})},
      origin,...attachment ? {quotedMedia:attachment} : {},...privateCard ? {quotedCardSubtype:57} : {}};
  }
  // Only the desktop's observed-message projection calls this. The renderer
  // receives an opaque selection, never a means to invent native source fields.
  async registerQuoteSelection(account,position) {
    this.store.account(account);
    if (!Number.isSafeInteger(position) || position < 1) throw failure('INVALID_ARGUMENT','原消息位置无效');
    const row = this.db.prepare('SELECT conversation FROM receive_deliveries WHERE account=? AND position=?').get(account,position);
    if (!row) throw failure('NOT_FOUND','原消息不存在');
    const context = await this.checked(account,row.conversation,'quote');this.quote(account,position,context);
    for (const [id,value] of this.selections) if (value.expires <= this.now()) this.selections.delete(id);
    const view = randomUUID();this.selections.set(view,{account,position,target:row.conversation,epoch:context.context.epoch,expires:this.now()+300});
    return {view_id:view,local_id:String(position),source:null};
  }
  createOwnedTextDraft(args,owner) { return this.track(this.create('text',args,ownerValue(owner))); }
  createOwnedQuoteDraft(args,owner) { return this.track(this.create('quote',args,ownerValue(owner))); }
  getCreator(account,id) { return this.open(this.row(account,id)).metadata.creator_id; }
  async create(kind,args,creator='desktop') {
    if(this.closed)throw failure('UNAVAILABLE','本机发送队列已关闭');
    if(creator!=='desktop')ownerValue(creator);
    if(!['text','quote'].includes(kind))throw failure('UNSUPPORTED_PLATFORM','当前原生发送器尚未提供此类发送');
    const {accountId,text,idempotencyKey} = args;
    this.store.account(accountId);textValue(text);keyValue(idempotencyKey);this.expire();
    let target = args.targetId,quote;
    if (kind === 'quote') {
      const selected = this.selections.get(args.selection?.view_id);
      if (!selected || selected.account !== accountId || selected.expires <= this.now() ||
        args.selection.local_id !== String(selected.position) || args.selection.source !== null)
        throw failure('QUOTE_SELECTION_REQUIRED','请从当前已核验的原消息重新选择引用');
      target = selected.target;
      const current = await this.checked(accountId,target,kind);
      if (current.context.epoch !== selected.epoch) throw failure('CONNECTION_CHANGED','引用选择所属登录已变化');
      quote = this.quote(accountId,selected.position,current);
      if(creator!=='desktop') {
        const original=args.expectedOriginal;
        if(!original || original.position!==quote.source.position || original.target!==target ||
          (original.serverId!==undefined && original.serverId!==quote.source.server_id) ||
          (quote.source.native_type!==undefined && original.serverId!==quote.source.server_id))
          throw failure('QUOTE_SOURCE_CHANGED','HTTP引用与最后核验的原消息不一致');
      }
    }
    targetValue(target);
    const content = {kind,target,text,...quote ? {quote:quote.source} : {}};
    if(creator!=='desktop' && (kind==='quote'||args.authorize))authorizeNow(args.authorize);
    const contentHash = this.sign(accountId,JSON.stringify(content)),keyHash = this.sign(accountId,'key:'+(creator==='desktop' ? idempotencyKey : JSON.stringify([creator,idempotencyKey])));
    const old = this.db.prepare('SELECT * FROM mac_management_sends WHERE account=? AND key_hash=?').get(accountId,keyHash);
    if (old) { if (old.content_hash !== contentHash) throw failure('IDEMPOTENCY_CONFLICT','此幂等键已经用于另一份草稿'); return this.status(old); }
    if (this.db.prepare("SELECT COUNT(*) AS n FROM mac_management_sends WHERE account=? AND state IN ('awaiting_approval','queued')").get(accountId).n >= 512)
      throw failure('QUOTA_EXCEEDED','待处理草稿已达512项');
    const id = randomUUID(),now = this.now(),payload = {context:this.offlineContext(accountId,target),text,...quote ? {quote:quote.source} : {}};
    const metadata = {schema_version:kind === 'quote' ? 8 : 1,id,account_id:accountId,creator_id:creator,idempotency_digest:keyHash,
      request_digest:this.sign(accountId,JSON.stringify(payload)),context_digest:this.sign(accountId,JSON.stringify(payload.context)),
      connection_revision:0,installation_sha256:'',created_at:now,expires_at:now+3600};
    this.db.prepare(`INSERT INTO mac_management_sends(id,account,key_hash,content_hash,metadata,sealed,state,updated_at)
      VALUES(?,?,?,?,?,?,'awaiting_approval',?)`).run(id,accountId,keyHash,contentHash,JSON.stringify(metadata),this.seal(metadata,payload),now);
    this.onChange();return this.status(this.row(accountId,id));
  }
  async preview(account,id) {
    let row = this.row(account,id),{metadata,payload} = this.open(row),live = null;
    const kind = payload.quote ? 'quote' : 'text';
    try { live = await this.checked(account,payload.context.target_id,kind); }
    catch { /* An offline draft stays readable, with its verification flags cleared. */ }
    if (live && row.state === 'awaiting_approval') {
      if (payload.quote) {
        const current = this.quote(account,payload.quote.position,live);
        if (JSON.stringify(current.source) !== JSON.stringify(payload.quote)) throw failure('QUOTE_SOURCE_CHANGED','原消息内容已变化');
      }
      payload = {...payload,context:live.context};
      metadata = {...metadata,request_digest:this.sign(account,JSON.stringify(payload)),context_digest:this.sign(account,JSON.stringify(live.context)),connection_revision:live.revision};
      this.db.prepare('UPDATE mac_management_sends SET metadata=?,sealed=? WHERE id=? AND state=\'awaiting_approval\'')
        .run(JSON.stringify(metadata),this.seal(metadata,payload),id);
      row = this.row(account,id);
    }
    if (!live) payload = {...payload,context:{...payload.context,identity_verified:false,target_verified:false}};
    return {status:this.status(row),payload,schedule_before:live ? metadata.expires_at : null,local_record:null};
  }
  async approve({accountId,outboxId,requestDigest,confirmed,scheduledAt=null}) {
    let row = this.row(accountId,outboxId);const {metadata,payload} = this.open(row);
    if (confirmed !== true) throw failure('APPROVAL_REQUIRED','请核对内容并逐条批准');
    if (row.state !== 'awaiting_approval' || row.attempt_id) throw failure('INVALID_TRANSITION','此草稿不能再次批准');
    if (metadata.request_digest !== requestDigest) throw failure('APPROVAL_MISMATCH','预览内容已变化，请重新打开');
    const current = await this.checked(accountId,payload.context.target_id,payload.quote ? 'quote' : 'text');
    if (JSON.stringify(current.context) !== JSON.stringify(payload.context) || current.revision !== metadata.connection_revision)
      throw failure('CONNECTION_CHANGED','身份或收件范围已变化，请重新预览');
    if (payload.quote && JSON.stringify(this.quote(accountId,payload.quote.position,current).source) !== JSON.stringify(payload.quote))
      throw failure('QUOTE_SOURCE_CHANGED','引用原消息已变化');
    row = this.row(accountId,outboxId);
    if (row.state !== 'awaiting_approval' || JSON.parse(row.metadata).request_digest !== requestDigest)
      throw failure('APPROVAL_MISMATCH','草稿已变化或被取消');
    const now = this.now();
    if (scheduledAt !== null && (!Number.isSafeInteger(scheduledAt) || scheduledAt <= now || scheduledAt >= metadata.expires_at))
      throw failure('SCHEDULE_INVALID','计划时间须在未来且早于草稿到期时间');
    const expires = Math.min((scheduledAt ?? now)+300,metadata.expires_at);
    const proof = this.storage().encryptString(JSON.stringify({id:outboxId,requestDigest,contextDigest:metadata.context_digest,expires,scheduledAt}));
    this.db.prepare("UPDATE mac_management_sends SET state='queued',approval=?,approval_expires=?,scheduled_at=?,updated_at=? WHERE id=? AND state='awaiting_approval'")
      .run(proof,expires,scheduledAt,now,outboxId);
    this.wake();this.onChange();return this.status(this.row(accountId,outboxId));
  }
  submitOwned(args) { return this.track(this.submitOwnedChecked(args)); }
  async submitOwnedChecked({accountId,outboxId,owner,requireExecution}) {
    ownerValue(owner);
    if(this.closed)throw failure('UNAVAILABLE','本机发送队列已关闭');
    if(typeof requireExecution!=='function')throw failure('AUTHORIZATION_REQUIRED','HTTP提交需有效执行权限');
    let row=this.row(accountId,outboxId);const original=this.open(row),kind=original.payload.quote?'quote':'text';
    if(original.metadata.creator_id!==owner)throw failure('NOT_FOUND','发送任务不属于此令牌');
    if(row.state!=='awaiting_approval'||row.attempt_id)throw failure('INVALID_TRANSITION','此草稿不能重复提交');
    const authorization={accountId,outboxId,targetId:original.payload.context.target_id,kind,owner};
    authorizeNow(requireExecution,authorization);
    const current=await this.checked(accountId,authorization.targetId,kind);
    if(original.payload.quote && JSON.stringify(this.quote(accountId,original.payload.quote.position,current).source)!==JSON.stringify(original.payload.quote))
      throw failure('QUOTE_SOURCE_CHANGED','引用原消息已变化');
    authorizeNow(requireExecution,authorization);
    row=this.row(accountId,outboxId);
    if(row.state!=='awaiting_approval'||row.attempt_id)throw failure('INVALID_TRANSITION','草稿已被取消或提交');
    const fresh=this.open(row);
    if(fresh.metadata.creator_id!==owner||fresh.payload.text!==original.payload.text||
      fresh.payload.context.target_id!==authorization.targetId||JSON.stringify(fresh.payload.quote)!==JSON.stringify(original.payload.quote))
      throw failure('CONNECTION_CHANGED','核验期间草稿内容变化');
    const payload={...fresh.payload,context:current.context},metadata={...fresh.metadata,
      request_digest:this.sign(accountId,JSON.stringify(payload)),context_digest:this.sign(accountId,JSON.stringify(current.context)),connection_revision:current.revision};
    const expires=Math.min(this.now()+300,metadata.expires_at);
    const proof=this.storage().encryptString(JSON.stringify({id:outboxId,requestDigest:metadata.request_digest,contextDigest:metadata.context_digest,
      expires,scheduledAt:null,authorization:'token',creator_id:owner}));
    this.executionAuthorities.set(outboxId,{owner,requireExecution});
    try {this.db.prepare("UPDATE mac_management_sends SET metadata=?,sealed=?,state='queued',approval=?,approval_expires=?,scheduled_at=NULL,updated_at=? WHERE id=? AND state='awaiting_approval'")
      .run(JSON.stringify(metadata),this.seal(metadata,payload),proof,expires,this.now(),outboxId);}
    catch(error){this.executionAuthorities.delete(outboxId);throw error;}
    this.wake();this.onChange();return this.status(this.row(accountId,outboxId));
  }
  cancel(account,id) {
    const row = this.row(account,id);
    if (!active.has(row.state) || row.attempt_id) throw failure('INVALID_TRANSITION','已经提交或结束的任务不能取消或重发');
    this.db.prepare("UPDATE mac_management_sends SET state='canceled',updated_at=? WHERE id=?").run(this.now(),id);
    this.executionAuthorities.delete(id);
    this.wake();this.onChange();return this.status(this.row(account,id));
  }
  async execute(row) {
    let beforeAttempt = true,desktopApproval = false,waitingForConnection = false;
    try {
      const {metadata,payload} = this.open(row),kind = payload.quote ? 'quote' : 'text';
      const proof = JSON.parse(this.storage().decryptString(Buffer.from(row.approval)));
      if (proof.id !== row.id || proof.requestDigest !== metadata.request_digest || proof.contextDigest !== metadata.context_digest ||
        proof.expires !== row.approval_expires || proof.scheduledAt !== row.scheduled_at) throw failure('OUTBOX_CORRUPTED','批准记录校验失败');
      desktopApproval=proof.authorization===undefined;
      let requireExecution;
      if(proof.authorization==='token') {
        const authority=this.executionAuthorities.get(row.id);
        if(!authority||authority.owner!==metadata.creator_id||proof.creator_id!==metadata.creator_id)
          throw failure('AUTH_REVOKED','HTTP执行授权已结束，请创建新的草稿');
        requireExecution=()=>authorizeNow(authority.requireExecution,{accountId:row.account,outboxId:row.id,targetId:payload.context.target_id,kind,owner:authority.owner});
        requireExecution();
      }
      const current = await this.checked(row.account,payload.context.target_id,kind);
      if (current.context.epoch !== payload.context.epoch || current.revision !== metadata.connection_revision ||
        this.sign(row.account,JSON.stringify(current.context)) !== metadata.context_digest) throw failure('CONNECTION_CHANGED','批准后身份或收件范围已变化');
      const message = {kind,username:payload.context.target_id,text:payload.text};
      if (payload.quote) {
        const quoted = this.quote(row.account,payload.quote.position,current);
        if (JSON.stringify(quoted.source) !== JSON.stringify(payload.quote)) throw failure('QUOTE_SOURCE_CHANGED','引用原消息已变化');
        Object.assign(message,{position:payload.quote.position,serverId:payload.quote.server_id,replyOrigin:quoted.origin,
          ...quoted.quotedMedia ? {quotedMedia:quoted.quotedMedia} : {},...quoted.quotedCardSubtype ? {quotedCardSubtype:quoted.quotedCardSubtype} : {}});
      }
      const latest = this.row(row.account,row.id);
      if (this.closed || latest.state !== 'queued' || latest.attempt_id || latest.approval_expires <= this.now()) return;
      requireExecution?.();
      this.db.exec('SAVEPOINT management_send_attempt');
      try {
        this.db.prepare("INSERT INTO send_tasks(id,account,key_hash,payload_hash,outcome,updated_at) VALUES(?,?,?,?,'unknown',?)")
          .run(row.id,row.account,hash('desktop/'+row.id),hash(JSON.stringify(message)),this.now());
        this.db.prepare("UPDATE mac_management_sends SET state='submitting',attempt_id=?,updated_at=? WHERE id=?")
          .run(row.id,this.now(),row.id);
        this.db.exec('RELEASE management_send_attempt');
      } catch (error) { this.db.exec('ROLLBACK TO management_send_attempt; RELEASE management_send_attempt');throw error; }
      beforeAttempt = false;
      const abort = new AbortController(),signal = AbortSignal.any([abort.signal,current.session.abort.signal,AbortSignal.timeout(8000)]);
      this.submitting.set(row.id,abort);
      const receipt = value=>{if (!this.closed) {this.backend.outbox.update(current.session,row.id,value);this.onChange();}};
      let interrupted;
      const canceled = new Promise(resolve=>{interrupted=resolve;signal.addEventListener('abort',resolve,{once:true});if(signal.aborted)resolve();});
      try {
        signal.throwIfAborted();
        const result = await Promise.race([Promise.resolve(current.session.sender[kind]({...message,id:row.id,account:row.account,signal,receipt})),canceled]);
        receipt(result);
      } catch { /* After handoff, failure or interruption cannot prove non-submission. */ }
      finally {
        signal.removeEventListener('abort',interrupted);this.submitting.delete(row.id);
        this.db.prepare("UPDATE mac_management_sends SET state='unknown',updated_at=? WHERE id=?").run(this.now(),row.id);
      }
    } catch (error) {
      if(beforeAttempt&&desktopApproval&&error.code==='NATIVE_CONNECTION_REQUIRED')waitingForConnection=true;
      else if (!this.closed && beforeAttempt) this.db.prepare("UPDATE mac_management_sends SET state='rejected',error_code=?,updated_at=? WHERE id=? AND state='queued' AND attempt_id IS NULL")
        .run(codeOf(error),this.now(),row.id);
    } finally {
      this.executionAuthorities.delete(row.id);
    }
    if (!this.closed) this.onChange();
    return waitingForConnection;
  }
  wake() {
    if (this.closed || this.running) return;
    clearTimeout(this.timer);this.timer=null;
    this.running = true;
    this.drainPromise=(async()=>{
      let waitingForConnection=false;
      try {
        await yieldToIO();
        while (!this.closed) {
          this.expire();
          const row = this.db.prepare("SELECT * FROM mac_management_sends WHERE state='queued' AND (scheduled_at IS NULL OR scheduled_at<=?) ORDER BY position LIMIT 1").get(this.now());
          if (!row) break;
          waitingForConnection=await this.execute(row);
          if(waitingForConnection)break;
        }
      } finally {
        this.running = false;
        if (!this.closed) {
          const row = this.db.prepare(waitingForConnection ?
            "SELECT MIN(approval_expires) AS at FROM mac_management_sends WHERE state='queued'" :
            "SELECT MIN(scheduled_at) AS at FROM mac_management_sends WHERE state='queued'").get();
          if (row.at !== null) {this.timer=setTimeout(()=>this.wake(),Math.max(1,(row.at-this.now())*1000));this.timer.unref?.();}
        }
      }
    })();
  }
  async reconcile(account,id) {
    const row = this.row(account,id),{payload} = this.open(row);
    if (!row.attempt_id) throw failure('INVALID_TRANSITION','未提交的草稿没有可回查回执');
    const current = await this.checked(account,payload.context.target_id,payload.quote ? 'quote' : 'text');
    if (current.context.epoch !== payload.context.epoch) throw failure('CONNECTION_CHANGED','任务所属登录已变化');
    await this.backend.outbox.reconcile(current.session,this.backend.outbox.lookup(account,id));
    return this.status(this.row(account,id));
  }
  async dispose() {
    this.closed=true;clearTimeout(this.timer);for(const abort of this.submitting.values())abort.abort();this.selections.clear();
    await Promise.allSettled([...this.pending,this.drainPromise]);
    this.executionAuthorities.clear();
  }
  track(work) { this.pending.add(work);work.then(()=>this.pending.delete(work),()=>this.pending.delete(work));return work; }
  call(command,args={}) {
    return this.track(this.dispatch(command,args));
  }
  async dispatch(command,args={}) {
    if (this.closed) throw failure('UNAVAILABLE','本机发送队列已关闭');
    const {accountId,outboxId} = args;
    switch (command) {
      case 'create_text_draft': return this.create('text',args);
      case 'create_quote_draft': return this.create('quote',args);
      case 'native_prepared_recipients': return this.recipients(accountId);
      case 'preview_send': return this.preview(accountId,outboxId);
      case 'approve_send': return this.approve(args);
      case 'cancel_send': return this.cancel(accountId,outboxId);
      case 'reconcile_send': return this.reconcile(accountId,outboxId);
      case 'list_sends':
        this.store.account(accountId);this.expire();return this.db.prepare('SELECT * FROM mac_management_sends WHERE account=? ORDER BY position DESC LIMIT 512').all(accountId).map(row=>this.status(row));
      case 'list_send_history': {
        this.store.account(accountId);this.expire();const before=args.before ?? null;
        if (before !== null && (!Number.isSafeInteger(before) || before < 1)) throw failure('INVALID_ARGUMENT','历史分页位置无效');
        const rows = this.db.prepare('SELECT * FROM mac_management_sends WHERE account=? AND (? IS NULL OR position<?) ORDER BY position DESC LIMIT 101').all(accountId,before,before);
        return {data:rows.slice(0,100).map(row=>this.status(row)),next_cursor:rows.length > 100 ? rows[99].position : null};
      }
      default: throw failure('UNSUPPORTED_PLATFORM','当前 Mac 原生发送器尚未提供此类发送，未创建或提交任务');
    }
  }
}
module.exports = {MacManagementOutbox,commands};
