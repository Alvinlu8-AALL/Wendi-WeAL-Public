'use strict';
const {permitsConversation}=require('./conversation-scope.cjs');
const http = require('node:http');
const {createHash, randomUUID} = require('node:crypto');
const WebSocket = require('./vendor/ws-8.23.1');
const {PersonalDriver, configuration: personalConfig} = require('./personal-driver.cjs');
const {validateConfig, validateResumeScope} = require('./onebot-config.cjs');
const {normalize, person, room, accountKey, validMessageId, incomingPost} = require('./onebot-message.cjs');
const {SendReceipts} = require('./onebot-receipts.cjs');
const {readAttachment, attachmentFormat, attachmentKinds, mediaQuoteKinds, permittedAttachment, legacyKinds, nativeMediaSpec, nativeFileSpec} = require('./onebot-attachment.cjs');
const {contactDirectoryPath, readContactDirectory, contactLabels} = require('./onebot-directory.cjs');
const {historyLimit, historyChatsLimit, historyWindow, readHistoryReply, sentTextPost, readSentText, sentMessagePost, readSentMessage} = require('./onebot-history.cjs');
const {CapturedTextRecovery} = require('./captured-text-recovery.cjs');
const {BackfillStore,NativeBackfill} = require('./native-backfill.cjs');

function sendRequest(config, endpoint, body, signal, responseLimit = 65536) {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const bytes = Buffer.from(JSON.stringify(body));
    const req = http.request(config.url + endpoint, {method: 'POST', signal, agent: false,
      headers: {Authorization: 'Bearer ' + config.token, 'Content-Type': 'application/json', 'Content-Length': bytes.length}}, res => {
      const chunks = []; let size = 0;
      res.on('data', chunk => {
        size += chunk.length;
        if (size > responseLimit) res.destroy(Error('bridgeResponse'));
        else chunks.push(chunk);
      });
      res.once('error', () => reject(Error('bridgeSendUnknown')));
      res.once('end', () => {
        try {
          if (res.statusCode !== 200) throw Error();
          const reply = JSON.parse(Buffer.concat(chunks));
          if (reply?.status !== 'ok') throw Error();
          resolve(reply.data);
        } catch { reject(Error('bridgeSendUnknown')); }
      });
    });
    req.once('error', () => reject(Error('bridgeSendUnknown')));
    // HTTP redirects are never followed and a failed POST is never retried.
    req.end(bytes);
  });
}

function online(status) {
  if (!status || status.online === false || status.good === false) return false;
  if (status.online === true) return status.good === true || status.good === undefined;
  return status.good === true && status.online == null;
}

function sameDesktop(left, right) {
  return !!left && !!right && left.pid === right.pid && left.started_us === right.started_us;
}

const loginIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
// The service retains the user's selection across manual connections and driver changes.
const invalidatedSelections = new WeakSet();
function loginId(packet) {
  if (!Object.hasOwn(packet, 'login_session_id')) return null;
  const id = packet.login_session_id;
  return typeof id === 'string' && id.length === 36 && loginIdPattern.test(id) ? id : undefined;
}

function personalLoginKey(self, desktop, login) {
  return createHash('sha256').update(JSON.stringify([self, desktop.pid, desktop.started_us, login])).digest('hex');
}

class OneBotChannel {
  constructor(receive, {timeout = 5000, retryDelay = 1000, heartbeat = 10000, verifyDesktopInstance, matchAccountPane,
    observeAccountPane, personal = false, personalRuntime, onResumeInvalidated, onBound, onAccountReady} = {}) {
    this.receive = receive;
    this.personal = personal;
    this.source = personal ? 'mac-personal-wechat' : 'mac-onebot-development';
    this.personalRuntime = personal ? personalRuntime : null;
    this.verifyDesktopInstance = this.personalRuntime ? instance => this.personalRuntime.verifyDesktop(instance) : verifyDesktopInstance;
    this.matchAccountPane = matchAccountPane;
    this.observeAccountPane = observeAccountPane;
    this.onResumeInvalidated = onResumeInvalidated;
    this.onBound = onBound;
    this.onAccountReady = onAccountReady;
    this.autoResume = false;
    this.receipts = new SendReceipts(receive.db, personal);
    if (personal) {
      receive.db.exec('CREATE TABLE IF NOT EXISTS mac_ended_personal_logins (login_key TEXT PRIMARY KEY NOT NULL)');
      this.endLogin = receive.db.prepare('INSERT OR IGNORE INTO mac_ended_personal_logins(login_key) VALUES(?)');
      this.endedLogin = receive.db.prepare('SELECT 1 FROM mac_ended_personal_logins WHERE login_key=?');
    }
    this.timeout = timeout; this.retryDelay = retryDelay; this.heartbeat = heartbeat;
    this.phase = 'idle'; this.error = null; this.generation = 0; this.pending = new Map();
    this.counts = {received: 0, ignored: 0, duplicates: 0, gaps: 0};
    this.history = {enabled:false, nativeEnabled:false, chats:new Map(), gap:null, status:null, added:0};
    this.capturedText = personal ? new CapturedTextRecovery() : null;
    if(personal)receive.backfill ??= new BackfillStore(receive.db,receive);
    this.historyIntervalAvailable=false;this.recoverMessages=false;
    this.directoryLabels = [];
    this.directoryRows = [];
    this.sentTextAvailable = false; this.syncSentText = false;
    this.sentMessagesAvailable = false; this.syncSentMessages = false;
    this.sendTail = Promise.resolve(); this.queued = 0;
  }
  snapshot() {
    return {accountWide:this.personalRuntime?.configuration?.accountWide === true, phase: this.phase, error: this.error, candidate: this.candidate || null,
      account: this.binding ? accountKey(this.config.url, this.expected) : null,
      loginSessionReported: !!this.loginSession && ['confirm', 'connected'].includes(this.phase),
      desktopInstanceChecked: !!this.desktopInstance && ['confirm', 'connected'].includes(this.phase),
      canCompareAccountPane: this.phase === 'confirm' && !!this.desktopInstance && !!this.loginSession && !!this.matchAccountPane,
      accountPaneMatched: this.phase === 'connected' && this.accountPaneMatched === true,
      onlineReported: ['confirm', 'connected'].includes(this.phase) && Boolean(this.statusKnown || this.inbox?.heartbeatSelf),
      canSaveResume: this.canSaveResume(),
      textAvailable: !!this.textAvailable, quoteAvailable: !!this.quoteAvailable,
      quoteMediaKinds: [...((this.expected ? this.approvedQuoteMedia : this.offeredQuoteMedia) || [])],
      directoryAvailable: this.directoryAvailable === true, historyAvailable: this.historyAvailable === true,
      nativeHistoryAvailable: this.nativeHistoryAvailable === true,
      historyIntervalAvailable:this.historyIntervalAvailable,recoverMessages:this.recoverMessages,
      backfillStatus:this.recoverMessages?this.receive.backfill?.status():null,
      historyStatus: this.history.status, recoveredText: this.history.added,
      sentTextAvailable: this.sentTextAvailable, syncSentText: this.syncSentText,
      sentMessagesAvailable: this.sentMessagesAvailable, syncSentMessages: this.syncSentMessages,
      attachmentKinds: [...((this.expected ? this.approvedKinds : this.offeredKinds) || [])],
      sendEnabled: !!this.sender, quoteEnabled: typeof this.sender?.quote === 'function', ...this.counts};
  }
  async connect(config, selectedAccount = null, resume = null) {
    const checked = this.personal ? personalConfig : validateConfig(config);
    const saved = resume ? validateResumeScope(resume) : null;
    if (saved && this.personal && (saved.selected_account || !this.personalRuntime?.matchesRecovery(saved)))
      throw Error('bridgeResumeUnavailable');
    if (checked.url !== this.config?.url) {
      this.needsOnline = false; this.statusKnown = undefined; this.heartbeatSeen = false;
    } else if (this.statusKnown === false) this.statusKnown = undefined;
    this.stop();
    if (invalidatedSelections.has(selectedAccount)) {
      this.fail('bridgeVisibleAccountChanged');
      throw Error('bridgeVisibleAccountChanged');
    }
    this.config = checked; this.running = true; this.retry = 0;
    this.selectedAccount = selectedAccount;
    this.counts = {received: 0, ignored: 0, duplicates: 0, gaps: 0};
    if (saved) {
      const {permissions, selected_account:selected} = saved;
      this.expected = saved.self_id;
      this.loginSession = saved.login_session_id;
      this.desktopInstance = saved.desktop_instance;
      this.selectedAccount = selected && {...selected, desktop_instance:this.desktopInstance};
      this.directoryConversations = this.personal ? null : saved.conversations;
      this.allowText = permissions.text;
      this.allowQuote = permissions.quote;
      this.approvedKinds = permissions.kinds;
      this.approvedQuoteMedia = permissions.quote_media_kinds;
      this.history.enabled = permissions.recover_history;
      this.history.nativeEnabled = this.personal && this.history.enabled && permissions.native_history === true;
      this.syncSentText = permissions.sync_sent_text;
      this.syncSentMessages = permissions.sync_sent_messages === true;
      this.recoverMessages = this.personal && permissions.recover_messages === true;
      this.autoResume = true;
      this.restoringPersonal = this.personal;
      if (!this.personal) {
        try { this.checkDesktop(this.desktopInstance); }
        catch { return this.snapshot(); }
      }
    }
    await this.open();
    return this.snapshot();
  }
  canSaveResume() {
    const connected = this.phase === 'connected' && !!this.binding && !!this.desktopInstance && !!this.loginSession;
    return connected && (!this.personal || this.personalRuntime?.verifyDesktop(this.desktopInstance) === true &&
      (this.personalRuntime.configuration.accountWide === true || !!this.personalRuntime.configuration.conversations?.length));
  }
  async confirmedResumeScope() {
    if (!this.canSaveResume() || !await this.verifyLogin(this.generation, this.expected) || !this.canSaveResume())
      throw Error('bridgeResumeUnavailable');
    return {self_id:this.expected, login_session_id:this.loginSession, desktop_instance:this.desktopInstance,
      ...(this.personal && this.personalRuntime.recoveryDirectory
        ? {recovery_directory:this.personalRuntime.recoveryDirectory} : {}),
      ...(this.personal && this.personalRuntime.configuration.accountWide === true ? {account_wide:true} : {}),
      conversations:this.personal ? [...this.personalRuntime.configuration.conversations] : this.directoryConversations,
      permissions:{
        text:typeof this.sender?.text === 'function',
        quote:typeof this.sender?.quote === 'function',
        kinds:this.approvedKinds,
        quote_media_kinds:typeof this.sender?.quote === 'function' ? this.approvedQuoteMedia : [],
        recover_history:this.history.enabled,
        ...(this.recoverMessages ? {recover_messages:true} : {}),
        ...(this.history.nativeEnabled ? {native_history:true} : {}),
        sync_sent_text:this.syncSentText,
        ...(this.syncSentMessages ? {sync_sent_messages:true} : {})
      },
      selected_account:this.selectedAccount ? {display_wechat_id:this.selectedAccount.display_wechat_id} : null};
  }
  invalidateAutoResume(reason) {
    if (!this.autoResume) return;
    this.autoResume = false;
    this.onResumeInvalidated?.(reason);
  }
  dispose(unqueued = 0) {
    ++this.generation;
    this.paneRead?.controller.abort();
    this.paneRead = null;
    this.confirmation?.abort();
    this.confirmation = null;
    this.historyRead?.abort(); this.historyRead = null;
    this.backfillJob?.close();this.backfillJob=null;
    this.accountPaneMatched = false;
    this.healthWait?.finish();
    clearTimeout(this.retryTimer); clearInterval(this.watchdog);
    this.binding?.close((this.inbox?.count ?? 0) + unqueued); this.binding = null;
    if (this.inbox) this.inbox.pending.length = 0;
    this.inbox = null;
    this.sender = null;
    for (const request of this.pending.values()) request.reject(Error('bridgeDisconnected'));
    this.pending.clear();
    const socket = this.socket; this.socket = null;
    socket?.terminate();
  }
  stop() {
    this.running = false; this.dispose(); this.loginSession = undefined; this.replyFloor = undefined; this.desktopInstance = undefined; this.expected = null; this.candidate = null;
    this.selectedAccount = null;
    this.approvedKinds = []; this.offeredKinds = [];
    this.approvedQuoteMedia = []; this.offeredQuoteMedia = [];
    this.directoryAvailable = false; this.directoryConversations = null;
    this.directoryLabels = [];
    this.directoryRows = [];
    this.historyAvailable = false; this.nativeHistoryAvailable = false;
    this.historyIntervalAvailable=false;this.recoverMessages=false;
    this.history = {enabled:false, nativeEnabled:false, chats:new Map(), gap:null, status:null, added:0};
    this.capturedText?.clear();
    this.sentTextAvailable = false; this.syncSentText = false;
    this.sentMessagesAvailable = false; this.syncSentMessages = false;
    this.allowText = false; this.allowQuote = false; this.textAvailable = false; this.quoteAvailable = false;
    this.autoResume = false;
    this.restoringPersonal = false;
    this.phase = 'idle'; this.error = null;
  }
  fail(code) { this.invalidateAutoResume(code); this.stop(); this.phase = 'error'; this.error = code; }
  endConfirmedLogin() {
    try {
      this.endLogin.run(personalLoginKey(this.expected, this.desktopInstance, this.loginSession));
    } finally {
      this.fail('bridgeLoginSessionChanged');
    }
  }
  suspend() {
    if (!this.running || this.phase === 'sleeping') return;
    if (this.binding || this.inbox?.count) this.counts.gaps++;
    this.noteHistoryGap();
    this.dispose(); this.phase = 'sleeping';
  }
  resume() {
    if (this.running && this.phase === 'sleeping') void this.open();
  }
  lost(generation, code, unqueued = 0) {
    if (generation !== this.generation || !this.running) return;
    if (this.restoringPersonal) { this.fail('bridgeNativeTryAgain'); return; }
    if (this.binding || this.inbox?.count) this.counts.gaps++;
    if (this.capturedText && code === 'bridge_waitingLogin') {
      this.capturedText.clear();
      this.history.chats.clear();
      this.history.gap = null;
      this.history.status = null;
    } else this.noteHistoryGap();
    if (code === 'bridge_waitingLogin') this.replyFloor = undefined;
    this.dispose(unqueued); this.phase = 'reconnecting'; this.error = code;
    const wait = Math.min(30000, this.retryDelay * 2 ** Math.min(this.retry++, 5));
    this.retryTimer = setTimeout(() => { if (this.running) void this.open(); }, wait);
    this.retryTimer.unref?.();
  }
  identityFailed(generation, error) {
    if (['bridge_waitingLogin', 'bridgeAccountChanged', 'bridgeDesktopUnverified', 'bridgeDesktopChanged', 'bridgeLoginSessionChanged', 'bridgeSelectedMismatch', 'bridgeVisibleAccountChanged'].includes(error?.message)) return error.message;
    if (!this.running || generation !== this.generation) return 'bridgeDisconnected';
    if (['bridgeTimeout', 'bridgeDisconnected'].includes(error?.message)) {
      this.lost(generation, 'bridgeUnavailable');
      return 'bridgeUnavailable';
    }
    this.fail('bridgeIdentity');
    return 'bridgeIdentity';
  }
  async open() {
    if (!this.running) return;
    if (this.heartbeatSeen) this.needsOnline = true;
    this.phase = this.expected ? 'reconnecting' : 'connecting';
    const generation = ++this.generation;
    this.inbox = {generation, pending: [], count: 0, bytes: 0, checking: false};
    const current = () => this.running && generation === this.generation;
    const socket = this.socket = this.personal ? (this.personalRuntime?.open(this.timeout) || new PersonalDriver(this.timeout)) : new WebSocket(this.config.url.replace('http:', 'ws:') + '/ws', {
      headers: {Authorization: 'Bearer ' + this.config.token},
      maxPayload: 262144, perMessageDeflate: false, followRedirects: false, handshakeTimeout: this.timeout
    });
    let finish;
    const ready = new Promise(resolve => { finish = resolve; });
    if (this.personal) {
      socket.once('unavailable', error => { if (current()) this.fail(error); finish(); });
      socket.on('loginEnded', scope => {
        if (!current() || !this.expected || scope?.self_id !== this.expected ||
            loginId(scope) !== this.loginSession || !sameDesktop(scope.desktop_instance, this.desktopInstance)) return;
        this.endConfirmedLogin();
        finish();
      });
    }
    socket.on('error', () => { if (current()) this.lost(generation, 'bridgeUnavailable'); finish(); });
    socket.on('close', () => { if (current()) this.lost(generation, 'bridgeDisconnected'); finish(); });
    socket.on('unexpected-response', (_req, res) => {
      if (current()) {
        if ([401, 403].includes(res.statusCode)) this.fail('bridgeUnauthorized');
        else if (res.statusCode === 409) this.fail('bridgeOccupied');
        else if ([502, 503, 504].includes(res.statusCode)) this.lost(generation, 'bridgeUnavailable');
        else this.fail('bridgeProtocol');
      }
      res.destroy(); finish();
    });
    socket.on('message', (bytes, binary) => {
      if (!current()) return;
      if (binary) { this.counts.ignored++; return; }
      let event;
      try {
        // The bundled Node 24 exposes the original JSON number spelling. A
        // native uint64 ID must not pass through a rounded JavaScript Number.
        event = JSON.parse(bytes.toString('utf8'), (key, value, context) => {
          if (key !== 'message_id' || typeof value !== 'number') return value;
          if (typeof context?.source !== 'string') throw Error('bridgeProtocol');
          return context.source;
        });
      } catch { this.counts.ignored++; return; }
      if (!event || typeof event !== 'object') { this.counts.ignored++; return; }
      if (!Object.hasOwn(event, 'post_type') && !Object.hasOwn(event, 'message_type') &&
          typeof event.echo === 'string' && this.pending.has(event.echo)) {
        const request = this.pending.get(event.echo);
        if (event.status === 'ok') request.resolve(event.data);
        else request.reject(Error(event.retcode === 1404 ? 'bridgeUnsupported' : 'bridgeProtocol'));
        return;
      }
      if (event.post_type === 'meta_event' && event.meta_event_type === 'heartbeat') {
        if (!person(event.self_id)) return;
        if (this.desktopInstance) {
          if (!Object.hasOwn(event, 'desktop_instance')) { this.fail('bridgeDesktopChanged'); return; }
          if (!sameDesktop(this.desktopInstance, event.desktop_instance)) { this.counts.ignored++; return; }
        }
        const id = loginId(event);
        if (id === undefined || (this.loginSession !== undefined && this.loginSession !== id)) {
          this.counts.ignored++; return;
        }
        this.heartbeatSeen = true;
        const bound = this.expected || this.candidate || this.inbox.heartbeatSelf;
        if (bound && event.self_id !== bound) { this.fail('bridgeAccountChanged'); return; }
        if (!online(event.status)) {
          this.replyFloor = undefined;
          this.needsOnline = true;
          if (this.healthWait) this.healthWait.revision++;
          else this.lost(generation, 'bridge_waitingLogin');
        } else {
          this.inbox.heartbeatLogin = id;
          this.inbox.heartbeatSelf = event.self_id;
          this.healthWait?.finish(event.self_id);
        }
        return;
      }
      // A confirmed provider can start replaying as soon as the socket opens.
      // First-time connections ignore all messages until explicit confirmation.
      const sentText = event.post_type === sentTextPost, sentMessage = event.post_type === sentMessagePost;
      const ownSent = sentText || sentMessage;
      if (!this.expected || (sentMessage ? !this.syncSentMessages : sentText ? !(this.syncSentText || this.syncSentMessages) : !['private', 'group'].includes(event.message_type))) return;
      if (loginId(event) !== this.loginSession || (!ownSent && !incomingPost(event))) { this.counts.ignored++; return; }
      if (this.desktopInstance || Object.hasOwn(event, 'desktop_instance')) {
        if (!sameDesktop(this.desktopInstance, event.desktop_instance)) { this.counts.ignored++; return; }
      }
      if (this.needsOnline && !this.inbox.healthReady) return;
      if (event.self_id !== this.expected) { this.fail('bridgeAccountChanged'); return; }
      const chat = sentText ? event.conversation_id
        : event.message_type === 'group' ? event.group_id : event.sender?.user_id ?? event.user_id;
      if (!this.allowsConversation(chat)) { this.counts.ignored++; return; }
      this.queueIncoming(event, bytes.length);
    });
    socket.once('open', async () => {
      try {
        if (this.personal) this.bindDesktop({desktop_instance:socket.desktopInstance});
        if (!this.needsOnline) {
          const ready = await this.readStatus(generation, !this.personal && this.statusKnown !== true);
          if (!current()) return;
          if (ready === null) this.statusKnown = false;
          if (ready === false) {
            this.needsOnline = true;
            // A reconnecting service may have replayed rows before answering get_status.
            if (this.expected) { this.lost(generation, 'bridge_waitingLogin'); return; }
          }
        }
        let heartbeatSelf;
        if (this.needsOnline) {
          const recovery = this.waitForOnline(generation);
          finish(); // The interface can show the offline state and still allow disconnect.
          heartbeatSelf = await recovery;
          if (!current()) return;
        }
        const identity = await this.identity(Boolean(heartbeatSelf && this.statusKnown));
        if (!current()) return;
        const {self} = identity;
        if (this.expected && this.expected !== self) {
          this.fail('bridgeAccountChanged'); return;
        }
        this.needsOnline = false;
        this.updateCapabilities(identity);
        if (this.restoringPersonal && !this.autoResume) { this.fail('bridgeNativeTryAgain'); return; }
        this.candidate = self;
        if (this.expected) {
          await this.bindReceiver(generation, identity);
          if (current()) this.restoringPersonal = false;
        }
        else { this.phase = 'confirm'; await this.onAccountReady?.(this, self); }
        if (!current()) return;
        this.error = null; this.retry = 0;
        let checking = false;
        this.watchdog = setInterval(async () => {
          if (checking || !current()) return;
          checking = true;
          try {
            const identity = await this.identity();
            if (!current()) return;
            if (identity.self !== this.candidate) this.fail('bridgeAccountChanged');
            else {
              this.updateCapabilities(identity);
              if (!identity.nativeQuote) this.disableQuote();
            }
          } catch (error) { this.identityFailed(generation, error); }
          finally { checking = false; }
        }, this.heartbeat);
        this.watchdog.unref?.();
      } catch (error) { this.identityFailed(generation, error); }
      finally { finish(); }
    });
    return ready;
  }
  queueIncoming(event, size) {
    const inbox = this.inbox;
    if (inbox.count >= 128 || inbox.bytes + size > 2 * 1024 * 1024) {
      this.lost(inbox.generation, 'bridgeUnavailable', 1);
      return;
    }
    inbox.count++;
    inbox.bytes += size;
    inbox.pending.push({event, size, receivedAt: Date.now()});
    this.scheduleIncoming(inbox);
  }
  scheduleIncoming(inbox) {
    if (this.binding && inbox.pending.length && !inbox.checking) {
      inbox.checking = true;
      setImmediate(() => this.drainIncoming(inbox));
    }
  }
  async drainIncoming(inbox) {
    try {
      while (this.inbox === inbox && inbox.pending.length) {
        // Only events already present when the identity question is sent are
        // covered by its reply. Later arrivals form a separate batch.
        const batch = inbox.active = inbox.pending.splice(0);
        if (!await this.verifyLogin(inbox.generation, inbox.self) || this.inbox !== inbox) return;
        const sentRecords = [];
        for (const {event, size, receivedAt} of batch) {
          if (event.post_type === sentTextPost || event.post_type === sentMessagePost) {
            const row = event.post_type === sentMessagePost
              ? this.syncSentMessages && readSentMessage(event, inbox.self, receivedAt)
              : (this.syncSentText || this.syncSentMessages) && readSentText(event, inbox.self, receivedAt);
            if (!row || !this.allowsConversation(row.chat) ||
                (this.personal && !permitsConversation(this.personalRuntime?.configuration,row.chat,this.expected))) this.counts.ignored++;
            else {
              sentRecords.push(row);
              if (!this.personal) this.rememberHistoryChat(row.chat);
            }
          } else {
            const row = normalize(event, {self: inbox.self, account: inbox.account,
              source: this.source, readAttachments: this.approvedKinds.length > 0, kinds: this.approvedKinds}, receivedAt);
            if (!row || !this.allowsConversation(row.target_id)) this.counts.ignored++;
            else {
              // Inline voice disappears from the client's receive object. Copy
              // it into WeAL's own encrypted cache before notifying the bot.
              if (row.message.message_type === 34 && this.receive.voiceCache?.available()) {
                try {
                  await this.attachment({account:inbox.account, kind:'voice', payload:row,
                    signal:this.receive.session.abort.signal, maxBytes:20 * 1024 ** 2},
                    inbox.generation, inbox.account, inbox.self);
                } catch { /* Keep the observed message even if its audio could not be saved. */ }
                if (this.inbox !== inbox || !this.binding) return;
              }
              if (this.binding.accept(row)) {
                this.counts.received++;
                this.rememberHistoryChat(row.target_id, row.message.native_message_id, row.observed_at);
              } else {
                this.counts.duplicates++;
                if (!this.personal) this.rememberHistoryChat(row.target_id);
              }
            }
          }
          inbox.count--;
          inbox.bytes -= size;
        }
        if (sentRecords.length) {
          this.binding.storeSentMessages(sentRecords);
          if (this.personal) for (const row of sentRecords) if (!row.kind || row.kind === 1) this.rememberHistoryChat(row.chat, row.serverId, row.at);
        }
        inbox.active = null;
      }
    } catch { if (this.inbox === inbox) this.fail('bridgeReceiveError'); }
    finally { inbox.checking = false; }
  }
  async verifyLogin(generation, self) {
    return !!await this.refreshBoundIdentity(generation, self);
  }
  async refreshBoundIdentity(generation, self) {
    if (!this.binding || generation !== this.generation || this.expected !== self) return null;
    try {
      const identity = await this.identity();
      if (!this.binding || generation !== this.generation || this.expected !== self) return null;
      if (identity.self !== self) { this.fail('bridgeAccountChanged'); return null; }
      this.updateCapabilities(identity);
      if (!identity.nativeQuote) this.disableQuote();
      return identity;
    } catch (error) { this.identityFailed(generation, error); return null; }
  }
  rpc(action) {
    if (this.personal) return this.socket?.request(action) ?? Promise.reject(Error('bridgeDisconnected'));
    return new Promise((resolve, reject) => {
      if (this.socket?.readyState !== WebSocket.OPEN) { reject(Error('bridgeDisconnected')); return; }
      const echo = randomUUID();
      const done = (fn, value) => { clearTimeout(timer); this.pending.delete(echo); fn(value); };
      const timer = setTimeout(() => done(reject, Error('bridgeTimeout')), this.timeout);
      this.pending.set(echo, {resolve: value => done(resolve, value), reject: error => done(reject, error)});
      this.socket.send(JSON.stringify({action, echo}), error => {
        if (error && this.pending.has(echo)) done(reject, Error('bridgeDisconnected'));
      });
    });
  }
  async readStatus(generation, optional = false) {
    try {
      const data = await this.rpc('get_status');
      if (generation !== this.generation) throw Error('bridgeDisconnected');
      this.statusKnown = true;
      const healthy = online(data);
      if (!healthy) this.replyFloor = undefined;
      return healthy;
    } catch (error) {
      if (generation !== this.generation) throw Error('bridgeDisconnected');
      if (optional && ['bridgeTimeout', 'bridgeUnsupported'].includes(error.message)) return null;
      return false;
    }
  }
  waitForOnline(generation) {
    this.phase = 'waitingLogin'; this.error = null;
    const gate = Promise.withResolvers();
    const wait = this.healthWait = {revision: 0, finish: self => {
      if (this.healthWait !== wait) return;
      this.healthWait = null; clearInterval(this.watchdog);
      if (generation === this.generation) this.inbox.healthReady = true;
      gate.resolve(self);
    }};
    let active = false;
    const poll = async () => {
      if (active) return;
      active = true;
      const revision = wait.revision;
      try {
        if (await this.readStatus(generation) && this.healthWait === wait && wait.revision === revision) wait.finish();
      } catch { /* Closing this socket also releases its wait. */ }
      finally { active = false; }
    };
    this.watchdog = setInterval(poll, this.heartbeat); this.watchdog.unref?.();
    void poll();
    return gate.promise;
  }
  checkDesktop(instance) {
    let valid = false;
    try { valid = this.verifyDesktopInstance?.(instance) === true; } catch { /* A missing OS check cannot confirm a process. */ }
    if (!valid) {
      this.fail('bridgeDesktopUnverified');
      throw Error('bridgeDesktopUnverified');
    }
  }
  bindDesktop(weal) {
    const offered = Object.hasOwn(weal, 'desktop_instance');
    const stamp = weal.desktop_instance;
    const valid = Number.isInteger(stamp?.pid) && stamp.pid >= 2 && stamp.pid <= 2147483647 &&
      Number.isSafeInteger(stamp.started_us) && stamp.started_us > 0;
    if ((this.personal || offered) && !valid) {
      this.fail('bridgeDesktopUnverified');
      throw Error('bridgeDesktopUnverified');
    }
    // Pin the first handshake, including the legacy contract, until a new manual connection.
    if (this.desktopInstance !== undefined && (offered !== !!this.desktopInstance ||
        (offered && !sameDesktop(this.desktopInstance, stamp)))) {
      this.fail('bridgeDesktopChanged');
      throw Error('bridgeDesktopChanged');
    }
    if (offered) {
      this.checkDesktop(stamp);
      this.desktopInstance ??= Object.freeze({pid: stamp.pid, started_us: stamp.started_us});
    } else this.desktopInstance = null;
  }
  scopedBody(body) {
    if (this.desktopInstance) body.desktop_instance = this.desktopInstance;
    if (this.loginSession) body.login_session_id = this.loginSession;
    return body;
  }
  async checkVisibleAccount(generation) {
    // Multiple API reads can ask about the same login concurrently. Only share
    // a pending observation; never reuse a completed match for the next request.
    let read = this.paneRead;
    if (!read) {
      const {desktop_instance, display_wechat_id} = this.selectedAccount;
      const controller = new AbortController();
      const result = Promise.resolve().then(() => this.observeAccountPane(desktop_instance, display_wechat_id, controller.signal));
      read = this.paneRead = {controller, result};
    }
    let state;
    try { state = await read.result; }
    catch { /* A closed or inaccessible settings pane cannot establish an account change. */ }
    finally { if (this.paneRead === read) this.paneRead = null; }
    if (generation !== this.generation) throw Error('bridgeDisconnected');
    if (state === 'different') {
      invalidatedSelections.add(this.selectedAccount);
      this.fail('bridgeVisibleAccountChanged');
      throw Error('bridgeVisibleAccountChanged');
    }
  }
  async identity(checkStatus = true) {
    const generation = this.generation;
    if (checkStatus && this.statusKnown) {
      const healthy = await this.readStatus(generation);
      if (generation !== this.generation) throw Error('bridgeDisconnected');
      if (!healthy) {
        this.needsOnline = true;
        this.lost(generation, 'bridge_waitingLogin');
        throw Error('bridge_waitingLogin');
      }
    }
    const result = await this.rpc('get_login_info');
    if (generation !== this.generation) throw Error('bridgeDisconnected');
    if (!person(result?.user_id)) throw Error('bridgeIdentity');
    if (this.inbox.heartbeatSelf && this.inbox.heartbeatSelf !== result.user_id) {
      this.fail('bridgeAccountChanged');
      throw Error('bridgeAccountChanged');
    }
    const weal = result.weal?.version === 1 ? result.weal : {};
    const id = loginId(weal);
    // A replacement can occur while the previous host is asleep or disconnected.
    if (this.personal && this.expected && this.loginSession && id && sameDesktop(weal.desktop_instance, this.desktopInstance) &&
        (id !== this.loginSession || result.user_id !== this.expected)) {
      this.checkDesktop(this.desktopInstance);
      this.endConfirmedLogin();
      throw Error('bridgeLoginSessionChanged');
    }
    if ((this.personal && !id) || id === undefined || (this.loginSession !== undefined && id !== this.loginSession) ||
        (this.inbox.heartbeatLogin !== undefined && id !== this.inbox.heartbeatLogin)) {
      this.fail('bridgeLoginSessionChanged'); throw Error('bridgeLoginSessionChanged');
    }
    this.bindDesktop(weal);
    if (this.personal && this.endedLogin.get(personalLoginKey(result.user_id, this.desktopInstance, id))) {
      this.fail('bridgeLoginSessionChanged'); throw Error('bridgeLoginSessionChanged');
    }
    this.loginSession = id;
    const displayId = Object.hasOwn(weal, 'display_wechat_id') ? weal.display_wechat_id : result.user_id;
    if (this.selectedAccount && (!id || !person(displayId) || displayId !== this.selectedAccount.display_wechat_id ||
        !sameDesktop(this.desktopInstance, this.selectedAccount.desktop_instance))) {
      this.fail('bridgeSelectedMismatch');
      throw Error('bridgeSelectedMismatch');
    }
    if (this.selectedAccount && this.observeAccountPane) {
      await this.checkVisibleAccount(generation);
      if (generation !== this.generation) throw Error('bridgeDisconnected');
      this.checkDesktop(this.desktopInstance);
    }
    const kinds = attachmentKinds(weal);
    return {self: result.user_id, displayId: person(displayId) ? displayId : null,
      nativeQuote: weal.native_quote === true, scopedText: weal.scoped_text === true,
      privateQuoteCards: this.personal && !!id && weal.native_quote === true && weal.private_quote_cards === true,
      contactDirectory: !this.personal && !!id && weal.contact_directory_v1 === true,
      historyReplay: !!id && this.statusKnown === true && (this.personal || weal.history_replay_v1 === true),
      nativeHistoryReplay: this.personal && !!id && this.statusKnown === true && weal.history_replay_v1 === true,
      nativeHistoryInterval:this.personal && !!id && this.statusKnown===true && weal.history_interval_v1===true,
      sentText: !!id && weal.sent_text_v1 === true,
      sentMessages: !!id && weal.sent_messages_v1 === true,
      kinds, quoteMedia: id ? mediaQuoteKinds(weal, kinds) : [],
      sendReceipts: weal.scoped_text === true && weal.send_receipts === true};
  }
  updateCapabilities(identity) {
    // Once text sending is authorised, reconnects must retain the same contract.
    if (this.allowText && !identity.scopedText) {
      this.fail('bridgeProtocol');
      throw Error('bridgeProtocol');
    }
    if (this.autoResume && (
      (this.allowQuote && !identity.nativeQuote) ||
      (this.history.enabled && !identity.historyReplay) ||
      (this.recoverMessages && !identity.nativeHistoryInterval) ||
      (this.history.nativeEnabled && !identity.nativeHistoryReplay) ||
      (this.syncSentText && !identity.sentText) ||
      (this.syncSentMessages && !identity.sentMessages) ||
      this.approvedKinds.some(kind => !identity.kinds.includes(kind)) ||
      this.approvedQuoteMedia.some(kind => !identity.quoteMedia.includes(kind)))) this.invalidateAutoResume();
    this.offeredKinds = identity.kinds;
    this.offeredQuoteMedia = identity.quoteMedia;
    this.offeredPrivateQuoteCards = identity.privateQuoteCards;
    this.directoryAvailable = identity.contactDirectory;
    if (!this.personal && !this.directoryAvailable && this.directoryLabels.length) {
      this.directoryLabels = [];
      this.directoryRows = [];
      this.binding?.setContactLabels(this.directoryLabels, this.directoryRows);
    }
    this.historyAvailable = identity.historyReplay;
    this.nativeHistoryAvailable = identity.nativeHistoryReplay === true;
    this.historyIntervalAvailable=identity.nativeHistoryInterval===true;
    if(!this.historyIntervalAvailable){
      this.recoverMessages=false;this.backfillJob?.close();this.backfillJob=null;
      if(this.receive.session)this.receive.session.backfillChats=[];
    }
    this.sentTextAvailable = identity.sentText;
    if (!this.sentTextAvailable) this.syncSentText = false;
    this.sentMessagesAvailable = identity.sentMessages === true;
    if (!this.sentMessagesAvailable) this.syncSentMessages = false;
    if (this.history.enabled && !this.historyAvailable) {
      this.history.enabled = false;
      this.history.gap = null;
      this.history.status = this.capturedText ? null : 'unavailable';
      this.capturedText?.clear();
      this.historyRead?.abort();
    }
    if (this.personal && !this.nativeHistoryAvailable) {
      this.history.chats.clear();
      if (this.history.gap?.anchors) {
        this.history.gap = null;
        this.history.status = 'unavailable';
        this.historyRead?.abort();
      }
    }
    if (this.expected) {
      this.approvedKinds = this.approvedKinds.filter(kind => identity.kinds.includes(kind));
      this.approvedQuoteMedia = this.approvedQuoteMedia.filter(kind => identity.quoteMedia.includes(kind));
    }
    this.textAvailable = identity.scopedText;
    this.quoteAvailable = identity.nativeQuote;
  }
  disableQuote() {
    if (!this.sender?.quote) return;
    delete this.sender.quote;
    if (!this.sender.text) {
      if (this.receive.session?.sender === this.sender) this.receive.session.sender = null;
      this.sender = null;
    }
  }
  async confirm(self, sendEnabled, capabilities = {
    text: this.textAvailable, quote: this.quoteAvailable, kinds: this.offeredKinds, quoteMediaKinds: this.offeredQuoteMedia,
    nativeHistory: this.nativeHistoryAvailable
  }, compareAccountPane = false, recoverHistory = false) {
    if (this.confirmation) throw Error('bridgeConfirm');
    const confirmation = this.confirmation = new AbortController();
    try {
      await this.confirmAccount(self, sendEnabled, capabilities, compareAccountPane, recoverHistory, confirmation.signal);
    } finally {
      if (this.confirmation === confirmation) this.confirmation = null;
    }
  }
  async confirmationIdentity(self, generation) {
    let identity;
    try { identity = await this.identity(); }
    catch (error) { throw Error(this.identityFailed(generation, error)); }
    if (!this.running || generation !== this.generation) throw Error('bridgeDisconnected');
    if (this.phase !== 'confirm') throw Error('bridgeConfirm');
    if (identity.self !== self) {
      this.fail('bridgeAccountChanged');
      throw Error('bridgeAccountChanged');
    }
    return identity;
  }
  async confirmAccount(self, sendEnabled, capabilities, compareAccountPane, recoverHistory, signal) {
    if (this.phase !== 'confirm' || self !== this.candidate || !person(self) || typeof sendEnabled !== 'boolean')
      throw Error('bridgeConfirm');
    if (!capabilities || typeof capabilities.text !== 'boolean' || typeof capabilities.quote !== 'boolean')
      throw Error('bridgeConfirm');
    const requestedKinds = capabilities.kinds === undefined ? legacyKinds : capabilities.kinds;
    const requestedQuotes = capabilities.quoteMediaKinds ?? [];
    if (!Array.isArray(requestedKinds) || !Array.isArray(requestedQuotes)) throw Error('bridgeConfirm');
    const syncSentText = capabilities.syncSentText === true;
    const syncSentMessages = capabilities.syncSentMessages === true;
    const recoverMessages=capabilities.recoverMessages===true;
    if (syncSentText && !this.sentTextAvailable) throw Error('bridgeProtocol');
    if (syncSentMessages && !this.sentMessagesAvailable) throw Error('bridgeProtocol');
    const kinds = this.offeredKinds.filter(kind => requestedKinds.includes(kind));
    const quoteMedia = this.offeredQuoteMedia.filter(kind => requestedQuotes.includes(kind));
    const text = sendEnabled && capabilities.text, quote = sendEnabled && capabilities.quote;
    if ((text && !this.textAvailable) || (quote && !this.quoteAvailable)) throw Error('bridgeSendChanged');
    const generation = this.generation;
    const nativeHistoryOffered = capabilities.nativeHistory === true && this.nativeHistoryAvailable;
    let identity = await this.confirmationIdentity(self, generation);
    if (compareAccountPane) {
      const {displayId} = identity;
      if (!this.desktopInstance || !this.loginSession || !displayId || !this.matchAccountPane) throw Error('bridgePaneUnconfirmed');
      let matched = false;
      try { matched = await this.matchAccountPane(this.desktopInstance, displayId, signal); }
      catch { /* An unreadable pane cannot corroborate the source. */ }
      if (signal.aborted || generation !== this.generation) throw Error('bridgeDisconnected');
      if (matched !== true) throw Error('bridgePaneUnconfirmed');
      identity = await this.confirmationIdentity(self, generation);
      if (identity.displayId !== displayId) throw Error('bridgePaneUnconfirmed');
    }
    if (signal.aborted || generation !== this.generation) throw Error('bridgeDisconnected');
    this.updateCapabilities(identity);
    if (recoverHistory && !this.historyAvailable) throw Error('bridgeProtocol');
    if(recoverMessages&&!this.historyIntervalAvailable)throw Error('bridgeProtocol');
    if (syncSentText && !this.sentTextAvailable) throw Error('bridgeProtocol');
    if (syncSentMessages && !this.sentMessagesAvailable) throw Error('bridgeProtocol');
    if (sendEnabled && !identity.scopedText && !identity.nativeQuote) throw Error('bridgeScopedSendUnavailable');
    if (sendEnabled && ((!text && !quote) || (text && !identity.scopedText) || (quote && !identity.nativeQuote)))
      throw Error('bridgeSendChanged');
    this.approvedKinds = kinds.filter(kind => identity.kinds.includes(kind));
    this.approvedQuoteMedia = quote ? quoteMedia.filter(kind =>
      this.approvedKinds.includes(kind) && identity.quoteMedia.includes(kind)) : [];
    this.expected = self;
    this.history.enabled = recoverHistory === true;
    this.recoverMessages=recoverMessages;
    this.history.nativeEnabled = this.history.enabled && nativeHistoryOffered === true && this.nativeHistoryAvailable;
    this.syncSentText = syncSentText; this.syncSentMessages = syncSentMessages;
    this.allowText = text; this.allowQuote = quote;
    try { await this.bindReceiver(generation, identity); }
    catch (error) {
      if (this.generation !== generation) throw error;
      const code = error.message === 'bridgeIdentity' ? 'bridgeIdentity' : 'bridgeReceiveError';
      this.fail(code);
      throw Error(code);
    }
    if (this.generation === generation) this.accountPaneMatched = compareAccountPane === true;
  }
  async bindReceiver(generation, identity) {
    const account = accountKey(this.config.url, this.expected), self = this.expected;
    if (this.personal) {
      const scope = this.scopedBody({self_id:self});
      const accepted = await this.socket.request('subscribe', {...scope, permissions: {
        ...(this.personalRuntime?.configuration?.accountWide === true ? {account_scope:true} : {}),
        text: this.allowText && identity.scopedText, quote: this.allowQuote && identity.nativeQuote,
        attachment_kinds: this.approvedKinds,
        ...(this.history.nativeEnabled && identity.nativeHistoryReplay ? {recover_history:true} : {}),
        ...(this.recoverMessages && identity.nativeHistoryInterval ? {recover_messages:true} : {}),
        ...(this.syncSentText && identity.sentText ? {sync_sent_text:true} : {}),
        ...(this.syncSentMessages && identity.sentMessages ? {sync_sent_messages:true} : {}),
        ...(this.approvedQuoteMedia.length ? {quote_media_kinds:this.approvedQuoteMedia} : {})
      }});
      if (this.generation !== generation) throw Error('bridgeDisconnected');
      if (accepted.self_id !== self || accepted.login_session_id !== scope.login_session_id ||
          !sameDesktop(scope.desktop_instance, accepted.desktop_instance)) throw Error('bridgeIdentity');
      this.checkDesktop(scope.desktop_instance);
    }
    const text = this.allowText && identity.scopedText, quote = this.allowQuote && identity.nativeQuote;
    const sender = text || quote ? {} : null;
    if (text) sender.text = message => this.enqueue('text', message, generation, account, self);
    if (quote) {
      sender.quote = message => this.enqueue('quote', message, generation, account, self);
      if (this.personal) sender.privateQuoteCards = () => generation === this.generation &&
        typeof sender.quote === 'function' && this.offeredPrivateQuoteCards === true;
      if (this.loginSession) {
        sender.quoteMediaKinds = () => typeof sender.quote === 'function' ? [...this.approvedQuoteMedia] : [];
        sender.canQuoteMedia = descriptor => typeof sender.quote === 'function' &&
          (!this.personal || descriptor?.native_lookup === true) &&
          this.approvedQuoteMedia.includes(descriptor?.kind) && permittedAttachment(this.approvedKinds, descriptor);
      }
    }
    if (sender && identity.sendReceipts) sender.lookup = task => this.lookup(task, generation, account, self);
    const readMedia = this.approvedKinds.length ? args => this.attachment(args, generation, account, self) : null;
    if (readMedia) readMedia.permitsSaved = (payload, kind) => {
      const chat = payload.route.conversation, attachment = payload.message.attachment;
      const selected = this.personal ? permitsConversation(this.personalRuntime?.configuration,chat,this.expected) : this.allowsConversation(chat);
      return generation === this.generation && selected === true && payload.source === this.source &&
        attachment?.kind === kind && permittedAttachment(this.approvedKinds, attachment);
    };
    this.binding = this.receive.bind(account, self, this.source, sender, readMedia,
      () => this.verifyLogin(generation, self), this.desktopInstance ? this.replyFloor : null,
      this.loginSession ? createHash('sha256').update(this.loginSession).digest('hex') : null);
    this.binding.setContactLabels(this.directoryLabels, this.directoryRows);
    // Only a reconnect to the pinned, OS-verified desktop may finish work on an
    // earlier row. Logout or a fresh confirmation starts after the current cursor.
    this.replyFloor = this.binding.replyFloor;
    Object.assign(this.inbox, {self, account});
    this.sender = sender;
    this.phase = 'connected';
    try{this.onBound?.();}catch{}
    if (this.capturedText) this.restoreCapturedText();
    this.scheduleIncoming(this.inbox);
    if (this.history.gap) void this.recoverHistory(generation, self, this.binding);
    if(this.personal&&this.recoverMessages&&identity.nativeHistoryInterval){
      const session=this.receive.session,binding=this.binding,socket=this.socket;
      const chats=[...this.personalRuntime.configuration.conversations];
      session.backfillChats=chats;
      this.backfillJob=new NativeBackfill(this.receive.backfill,{session,binding,chats,
        scope:this.scopedBody({self_id:self}),request:(input,signal)=>socket.request('history_interval_page',input,signal),
        verify:async()=>generation===this.generation&&this.binding===binding&&this.recoverMessages&&
          this.historyIntervalAvailable&&await this.verifyLogin(generation,self)});
    }
  }
  allowsConversation(chat) {
    return !this.directoryConversations || this.directoryConversations.includes(chat);
  }
  async confirmedDirectoryScope(scope, generation) {
    if (this.personal || !this.directoryAvailable || !this.loginSession || scope?.login_session_id !== this.loginSession ||
        (this.desktopInstance ? !sameDesktop(scope.desktop_instance, this.desktopInstance) : !!scope.desktop_instance))
      throw Error('bridgeConfirm');
    const identity = await this.confirmationIdentity(scope.self_id, generation);
    if (!identity.contactDirectory) throw Error('bridgeUnsupported');
  }
  async contacts(scope, signal) {
    const generation = this.generation;
    return readContactDirectory({scope, signal, request: async (body, requestSignal) => {
      await this.confirmedDirectoryScope(scope, generation);
      requestSignal.throwIfAborted();
      const result = await sendRequest(this.config, contactDirectoryPath, body, requestSignal, 262144);
      await this.confirmedDirectoryScope(scope, generation);
      requestSignal.throwIfAborted();
      return result;
    }});
  }
  async selectDirectoryConversations(chats, scope, entries = []) {
    if (!Array.isArray(chats) || !chats.length || chats.length > 512 ||
        chats.some(chat => (!person(chat) && !room(chat)) || chat === scope?.self_id)) throw Error('bridgeNativeChatsRequired');
    const generation = this.generation;
    await this.confirmedDirectoryScope(scope, generation);
    if (generation !== this.generation || this.phase !== 'confirm') throw Error('bridgeConfirm');
    this.directoryConversations = [...new Set(chats)];
    this.setContactDirectory(chats, entries);
  }
  setContactDirectory(chats, entries) {
    const selected = new Set(chats);
    this.directoryLabels = contactLabels(entries.filter(row => row.kind !== 'other' && selected.has(row.id)));
    this.directoryRows = this.personal ? contactLabels(entries) : this.directoryLabels;
  }
  rememberHistoryChat(chat, serverId, at) {
    if (!this.history.enabled || !this.allowsConversation(chat)) return;
    const chats = this.history.chats;
    if (this.personal && (!this.history.nativeEnabled || !this.nativeHistoryAvailable || !validMessageId(serverId) ||
        !permitsConversation(this.personalRuntime?.configuration,chat,this.expected) || chats.get(chat)?.at > at)) return;
    chats.delete(chat);
    chats.set(chat, this.personal ? {serverId, at} : true);
    if (chats.size > historyChatsLimit) chats.delete(chats.keys().next().value);
  }
  noteHistoryGap() {
    if (!this.binding || !this.history.enabled) return;
    if (this.capturedText) {
      const candidates = [...(this.inbox.active || []), ...this.inbox.pending];
      const retained = this.capturedText.retain(this.capturedTextScope(),
        this.personalRuntime?.configuration?.conversations, candidates);
      this.history.status = retained ? 'captured_pending' : null;
      if (!this.history.nativeEnabled || !this.nativeHistoryAvailable) return;
    }
    if (this.history.gap || !this.history.chats.size) return;
    // Overlap the live window in case a delivery was in flight when the
    // socket closed. Storage reconciles duplicates by the exact server ID.
    const chats = [...this.history.chats.keys()].reverse();
    this.history.gap = {from:Date.now() - 10000, chats,
      ...(this.personal ? {anchors:Object.fromEntries(chats.map(chat => [chat,this.history.chats.get(chat).serverId]))} : {})};
    this.history.status = 'pending';
  }
  capturedTextScope() {
    return {account:this.inbox.account, self:this.inbox.self, login:this.loginSession, desktop:this.desktopInstance};
  }
  restoreCapturedText() {
    const records = this.capturedText.take(this.capturedTextScope(), this.personalRuntime?.configuration?.conversations);
    this.history.status = null;
    if (!records.length) return;
    try {
      const added = this.binding.storeHistoryText(records);
      this.history.added += added;
      if (added) this.history.status = 'captured_restored';
    } catch {
      this.history.status = 'captured_unavailable';
    }
  }
  async recoverHistory(generation, self, binding) {
    const {gap} = this.history;
    const controller = this.historyRead = new AbortController();
    const native = !!gap.anchors;
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(native ? 15000 : 5000)]);
    const isCurrent = () => generation === this.generation && this.binding === binding && this.history.gap === gap;
    const guard = () => {
      signal.throwIfAborted();
      if (!isCurrent() || !this.history.enabled ||
          (native && (!this.history.nativeEnabled || !this.nativeHistoryAvailable))) throw Error('bridgeDisconnected');
    };
    try {
      guard();
      this.history.status = 'pending';
      const to = Date.now(), from = Math.max(gap.from, to - historyWindow);
      if (from >= to) { this.history.status = 'partial'; this.history.gap = null; return; }
      const selected = this.personalRuntime?.configuration?.conversations;
      const chats = native ? gap.chats.filter(chat => permitsConversation(this.personalRuntime?.configuration,chat,self)) : gap.chats;
      if (!chats.length) { this.history.gap = null; this.history.status = null; return; }
      const request = this.scopedBody({self_id:self, conversation_ids:chats,
        from_ms:from, to_ms:to, limit:historyLimit,
        ...(native ? {anchors:Object.fromEntries(chats.map(chat => [chat,gap.anchors[chat]]))} : {})});
      const reply = native ? await this.socket.request('history_text', request, signal)
        : await sendRequest(this.config, '/weal/v1/history/text', request, signal);
      guard();
      const {records, complete} = readHistoryReply(reply, request);
      const verified = await this.verifyLogin(generation, self);
      guard();
      if (!verified) throw Error('bridgeDisconnected');
      this.history.added += binding.storeHistoryText(records);
      if (native) for (const row of records) this.rememberHistoryChat(row.chat, row.serverId, row.at);
      this.history.status = native ? 'anchored' : complete && from === gap.from ? 'complete' : 'partial';
      this.history.gap = null;
    } catch {
      if (isCurrent()) this.history.status = 'unavailable';
    } finally {
      if (this.historyRead === controller) this.historyRead = null;
    }
  }
  async attachment({account, kind, payload, signal, maxBytes}, generation, expectedAccount, self) {
    const {native_message_id: serverId, attachment} = payload.message;
    const chat = payload.route.conversation;
    const lookup = this.personal && payload.source === this.source && attachment?.native_lookup === true;
    if (generation !== this.generation || !permittedAttachment(this.approvedKinds, attachment) || account !== expectedAccount ||
        payload.account_id !== account || payload.route.receiver !== self || chat !== payload.target_id ||
        (!room(chat) && !person(chat)) || !this.allowsConversation(chat) || !validMessageId(serverId) ||
        attachment?.kind !== kind || !Number.isSafeInteger(maxBytes) || maxBytes < 1) throw Error('bridgeAttachment');
    if (lookup) {
      const spec = nativeMediaSpec(kind), sender = attachment.sender_wxid;
      const file = kind === 'file' ? nativeFileSpec(attachment.name) : null;
      const appEmoticon = kind === 'emoticon' && attachment.converted_cache === true && payload.message.message_type === 49;
      if (!spec || (!appEmoticon && spec.type !== payload.message.message_type) || !person(sender) || sender === self ||
          payload.route.sender !== chat || (person(chat) && sender !== chat) ||
          (kind === 'file' && !file) ||
          payload.message.text !== (room(chat) ? sender + ':\n' : '') + (file ? file.name : ''))
        throw Error('bridgeAttachment');
      maxBytes = Math.min(maxBytes, file ? file.max : spec.max);
    } else if (!attachmentFormat(attachment) || attachment.size > maxBytes) throw Error('bridgeAttachment');
    signal.throwIfAborted();
    const cache = kind === 'voice' ? this.receive.voiceCache : null;
    const voiceIdentity = cache?.identity(payload, this.receive.session);
    const cached = cache?.get(voiceIdentity);
    if (cached && cached.bytes.length <= maxBytes) return cached;
    if (!await this.verifyLogin(generation, self)) throw Error('bridgeDisconnected');
    signal.throwIfAborted();
    if (!permittedAttachment(this.approvedKinds, attachment)) throw Error('bridgeAttachment');
    const keys = this.scopedBody({self_id: self, conversation_id: chat, server_id: serverId, kind});
    let result;
    if (lookup) {
      result = await this.socket.readNativeMedia({...keys, sender_wxid:attachment.sender_wxid, max_bytes:maxBytes,
        ...(kind === 'file' ? {file_name:attachment.name} : {})}, signal);
    } else {
      result = this.personal ? await this.socket.readAttachment(keys, attachment, signal)
        : await readAttachment(this.config, keys, attachment, signal);
    }
    signal.throwIfAborted();
    // A correct digest proves which bytes arrived. Revalidate their login and
    // current permission before releasing them to the caller.
    if (!await this.verifyLogin(generation, self)) throw Error('bridgeDisconnected');
    signal.throwIfAborted();
    if (!permittedAttachment(this.approvedKinds, attachment)) throw Error('bridgeAttachment');
    if (voiceIdentity) {
      try { cache.put(voiceIdentity, result); }
      catch { /* A failed local cache write must not discard a usable live voice. */ }
    }
    return result;
  }
  async lookup({account, id, signal}, generation, expectedAccount, self) {
    const guard = () => {
      signal.throwIfAborted();
      if (!this.binding || generation !== this.generation || this.expected !== self ||
          account !== expectedAccount || !this.sender) throw Error('bridgeDisconnected');
    };
    guard();
    if (!this.receipts.has(account, id, this.desktopInstance, this.loginSession, this.directoryConversations)) return 'unknown';
    const identity = await this.refreshBoundIdentity(generation, self);
    guard();
    if (!identity?.sendReceipts) return 'unknown';
    const keys = this.scopedBody({self_id: self, task_id: id});
    const data = this.personal ? await this.socket.request('receipt', keys, signal)
      : await sendRequest(this.config, '/weal/v1/outbox/receipt', keys, signal);
    guard();
    const current = await this.refreshBoundIdentity(generation, self);
    guard();
    if (!current?.sendReceipts || !data?.receipt) return 'unknown';
    return this.receipts.accept(account, id, self, data.receipt, this.desktopInstance, this.loginSession);
  }
  enqueue(kind, message, generation, account, self) {
    if (this.queued >= 32) return Promise.reject(Error('bridgeQueueFull'));
    this.queued++;
    const send = async () => {
      const guard = () => {
        message.signal.throwIfAborted();
        if (!this.binding || generation !== this.generation || this.expected !== self ||
            message.account !== account || !this.sender) throw Error('bridgeDisconnected');
      };
      guard();
      if ((!person(message.username) && !room(message.username)) || message.username === self || !this.allowsConversation(message.username) ||
          typeof message.text !== 'string' || !message.text.trim() || message.text.length > 16000 || message.text.includes('\0'))
        throw Error('bridgeMessage');
      if (kind === 'quote' && !validMessageId(message.serverId)) throw Error('bridgeMessage');
      const fromMessage = this.personal && Object.hasOwn(message, 'replyOrigin');
      const originId = fromMessage ? message.replyOrigin?.server_id : undefined;
      const originSender = fromMessage ? message.replyOrigin?.sender_id : undefined;
      if (fromMessage && (!validMessageId(originId) || !person(originSender) || originSender === self ||
          (person(message.username) && originSender !== message.username) || (kind === 'quote' && originId !== message.serverId)))
        throw Error('bridgeMessage');
      const identity = await this.identity();
      guard();
      if (identity.self !== self) { this.fail('bridgeAccountChanged'); throw Error('bridgeAccountChanged'); }
      this.updateCapabilities(identity);
      if (kind === 'quote') {
        if (!identity.nativeQuote) this.disableQuote();
        if (!this.sender?.quote) throw Error('bridgeQuoteUnavailable');
        if (message.quotedMedia && !this.sender.canQuoteMedia?.(message.quotedMedia)) throw Error('bridgeQuoteUnavailable');
        if (message.quotedCardSubtype !== undefined && (message.quotedCardSubtype !== 57 || message.quotedMedia ||
            !fromMessage || !person(message.username) || !this.sender.privateQuoteCards?.())) throw Error('bridgeQuoteUnavailable');
      }
      if (kind === 'text' && (!this.sender.text || !identity.scopedText)) throw Error('bridgeScopedSendUnavailable');
      const body = {self_id: self, conversation_id: message.username, text: message.text};
      if (kind === 'quote') {
        body.server_id = message.serverId;
        if (message.quotedMedia) body.quoted_media_kind = message.quotedMedia.kind;
        if (message.quotedCardSubtype === 57) body.quoted_card_subtype = 57;
      }
      // The SQLite position belongs to WeAL. The source addresses the real message by its exact ID.
      if (fromMessage) {
        body.origin_server_id = originId;
        body.origin_sender_id = originSender;
      }
      const track = identity.sendReceipts && typeof this.sender.lookup === 'function';
      if (track) {
        this.receipts.register(account, message.id, kind, message, this.desktopInstance, this.loginSession);
        body.task_id = message.id;
      }
      const endpoint = kind === 'quote' ? '/weal/v1/quotes/send' : '/weal/v1/text/send';
      const scoped = this.scopedBody(body);
      const operation = fromMessage ? 'reply_' + kind : kind;
      const data = this.personal ? await this.socket.request(operation, scoped, message.signal)
        : await sendRequest(this.config, endpoint, scoped, message.signal);
      guard();
      if (this.desktopInstance) this.checkDesktop(this.desktopInstance);
      this.rememberHistoryChat(message.username);
      if (track && data && Object.hasOwn(data, 'receipt'))
        return this.receipts.accept(account, message.id, self, data.receipt, this.desktopInstance, this.loginSession);
      return 'local_accepted';
    };
    const result = this.sendTail.then(send);
    this.sendTail = result.catch(() => {});
    return result.finally(() => { this.queued--; });
  }
}
module.exports = {OneBotChannel};
