'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {execFile} = require('node:child_process');
const {promisify} = require('node:util');
const {createHash, randomUUID} = require('node:crypto');
const {person, room} = require('./onebot-message.cjs');
const {profiles} = require('./native-profiles.json');
const run = promisify(execFile);
const sha = /^[0-9a-f]{64}$/;
const appPath = value => typeof value === 'string' && value.length <= 4096 &&
  path.isAbsolute(value) && value.endsWith('.app') && !/[\0\r\n]/.test(value);
const conversationList = value => Array.isArray(value) && value.length <= 512 &&
  value.every(chat => person(chat) || room(chat));
const preparedKey = (source, prepared) => prepared && createHash('sha256')
  .update(JSON.stringify([source, prepared.bundle, prepared.mainSHA256, prepared.companionSHA256, prepared.sourceBuild]))
  .digest('hex');

// Application-owned configuration. Paths are never shell commands and a saved
// preference is never authorization to prepare, launch, subscribe or send.
class NativeSetup {
  constructor(dir, storage) {
    this.file = path.join(dir, 'mac-native-client.json');
    this.storage = storage;
    this.selection = null;
    this.prepared = null;
    this.plan = null;
    this.error = null;
    this.chatDraft = null;
    this.chatDraftError = null;
    try {
      if (!fs.existsSync(this.file)) return;
      if (fs.statSync(this.file).size > 128 * 1024) throw Error();
      const data = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (data.version !== 1 || !appPath(data.source)) throw Error();
      this.selection = data.source;
      if (data.prepared) {
        const p = data.prepared;
        if (!appPath(p.bundle) || !sha.test(p.mainSHA256) || !sha.test(p.companionSHA256)) throw Error();
        if (p.sourceBuild !== undefined && !profiles.some(profile => profile.build === p.sourceBuild)) throw Error();
        this.prepared = {bundle:p.bundle, mainSHA256:p.mainSHA256, companionSHA256:p.companionSHA256,
          ...(p.sourceBuild ? {sourceBuild:p.sourceBuild} : {})};
      }
      if (this.prepared && typeof data.chatDraft === 'string') {
        this.chatDraft = {encrypted:data.chatDraft};
        try {
          const record = JSON.parse(this.keychain().decryptString(Buffer.from(data.chatDraft, 'base64')));
          if (record.copy !== preparedKey(this.selection, this.prepared) || !person(record.account) ||
              !conversationList(record.conversations) || record.conversations.includes(record.account)) throw Error();
          this.chatDraft.record = record;
        } catch (error) {
          this.chatDraftError = error.message === 'bridgeKeychain' ? error.message : 'bridgeNativeSettingsRead';
        }
      }
    } catch { this.selection = null; this.prepared = null; this.error = 'bridgeNativeSettingsRead'; }
  }
  snapshot() {
    return {source: this.selection, prepared: this.prepared?.bundle ?? null,
      reviewed: !!this.plan, build: this.plan?.source_build ?? this.prepared?.sourceBuild ?? null,
      supportedBuilds: profiles.map(profile => profile.build), architecture: 'arm64', minimumMacOS: '13.0',
      minimumMacOSVerified: false,
      loginReuseVerified: false, messagingVerified: false, error: this.error,
      draftContext:preparedKey(this.selection, this.prepared), chatDraftSaved:!!this.chatDraft,
      chatDraftError:this.chatDraftError};
  }
  save(source, prepared, draft = preparedKey(source, prepared) === preparedKey(this.selection, this.prepared) ? this.chatDraft : null) {
    fs.mkdirSync(path.dirname(this.file), {recursive:true, mode:0o700});
    const temp = this.file + '.' + randomUUID();
    try {
      fs.writeFileSync(temp, JSON.stringify({version:1, source, prepared,
        ...(draft ? {chatDraft:draft.encrypted} : {})}) + '\n', {flag:'wx', mode:0o600});
      fs.renameSync(temp, this.file);
    } catch { throw Error('bridgeNativeSettingsWrite'); }
    finally { fs.rmSync(temp, {force:true}); }
    this.selection = source; this.prepared = prepared; this.error = null;
    if (draft !== this.chatDraft || !draft) this.chatDraftError = null;
    this.chatDraft = draft;
  }
  keychain() {
    if (!this.storage?.isEncryptionAvailable()) throw Error('bridgeKeychain');
    return this.storage;
  }
  draftFor(account) {
    const record = this.chatDraft?.record;
    return account && record?.account === account ? [...record.conversations] : [];
  }
  rememberSelectedChats(account, conversations) {
    if (!this.prepared || !person(account) || !conversationList(conversations) ||
        !conversations.length || conversations.includes(account)) throw Error('bridgeNativeChatsRequired');
    const record = {copy:preparedKey(this.selection, this.prepared), account, conversations:[...new Set(conversations)]};
    try {
      const encrypted = this.keychain().encryptString(JSON.stringify(record)).toString('base64');
      this.save(this.selection, this.prepared, {encrypted, record});
    } catch (error) {
      this.chatDraftError = error.message === 'bridgeKeychain' ? error.message : 'bridgeNativeSettingsWrite';
    }
  }
  clearChatDraft() {
    if (this.chatDraft) this.save(this.selection, this.prepared, null);
    this.chatDraftError = null;
  }
  async command(operation, source, destination) {
    if (process.platform !== 'darwin' || process.arch !== 'arm64') throw Error('bridgeNativeArchitecture');
    if (!appPath(source) || (destination && !appPath(destination))) throw Error('bridgeNativeAppPath');
    const runtime = path.resolve(__dirname, '../../python/bin/python3');
    const components = path.resolve(__dirname, '../../../Frameworks');
    // Isolated Python intentionally omits the script directory. Add ONLY the
    // bundled module directory; no PYTHONPATH or user site packages are used.
    const entry = "import sys,runpy;sys.path.insert(0,sys.argv.pop(1));runpy.run_module('prepare_client',run_name='__main__')";
    try {
      const {stdout} = await run(runtime, ['-I', '-B', '-c', entry, __dirname, operation,
        '--source', source, '--components', components, ...(destination ? ['--destination', destination] : [])],
      {timeout:600000, maxBuffer:65536, encoding:'utf8', windowsHide:true});
      const report = JSON.parse(stdout);
      const profile = profiles.find(profile => profile.build === report.source_build &&
        profile.uuid === report.core_uuid && profile.sha256 === report.core_arm64_sha256 &&
        profile.version === report.source_version);
      if (report.schema !== 1 || !profile || report.architecture !== 'arm64' ||
          report.loading_policy !== 'main-only-with-helper-library-validation-v1' ||
          report.kind !== 'weal-local-development-copy' || report.starts_client !== false ||
          report.reads_login_or_messages !== false || !sha.test(report.companion_code?.file_sha256)) throw Error();
      if (operation === 'prepare-copy' && !sha.test(report.prepared_main_sha256)) throw Error();
      return report;
    } catch { throw Error(operation === 'plan' ? 'bridgeNativePlanFailed' : 'bridgeNativePrepareFailed'); }
  }
  async review(source) {
    this.plan = null;
    const plan = await this.command('plan', source);
    this.save(source, source === this.selection ? this.prepared : null);
    this.plan = plan;
    return this.snapshot();
  }
  async prepare(destination) {
    if (!this.plan || !this.selection) throw Error('bridgeNativeReviewRequired');
    // The prepare script independently revalidates the selected original,
    // current components and copied bundle before making any modifications.
    const result = await this.command('prepare-copy', this.selection, destination);
    this.plan = null;
    const prepared = {bundle:destination, mainSHA256:result.prepared_main_sha256,
      companionSHA256:result.companion_code.file_sha256, sourceBuild:result.source_build};
    this.save(this.selection, prepared);
    return this.snapshot();
  }
  launchConfiguration(conversations, accountWide = false) {
    if (!this.prepared) throw Error('bridgeNativeReviewRequired');
    if (process.platform !== 'darwin' || process.arch !== 'arm64') throw Error('bridgeNativeArchitecture');
    if (!conversationList(conversations)) throw Error('bridgeNativeChatsRequired');
    return {version:1, bundle:this.prepared.bundle, main_sha256:this.prepared.mainSHA256,
      conversations:[...new Set(conversations)], ...(accountWide === true ? {accountWide:true} : {})};
  }
  forget() {
    try { fs.rmSync(this.file, {force:true}); } catch { throw Error('bridgeNativeSettingsWrite'); }
    this.selection = null; this.prepared = null; this.plan = null; this.error = null;
    this.chatDraft = null; this.chatDraftError = null;
  }
}
module.exports = {NativeSetup};
