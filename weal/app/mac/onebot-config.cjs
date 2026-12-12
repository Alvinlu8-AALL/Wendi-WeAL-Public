'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {randomUUID, createHash} = require('node:crypto');
const {person, room} = require('./onebot-message.cjs');
const {nativeMediaSpec} = require('./onebot-attachment.cjs');
const {desktopStamp, loginPattern} = require('./onebot-directory.cjs');
const {validRecoveryDirectory} = require('./personal-recovery.cjs');

const resumeLimit = 96 * 1024;

function validateConfig(value) {
  // Literal IPv4 loopback only: no DNS, proxy path, userinfo or redirects.
  if (!value || typeof value.url !== 'string' || !/^http:\/\/127\.0\.0\.1:([1-9]\d{3,4})\/?$/.test(value.url))
    throw Error('bridgeAddress');
  const url = new URL(value.url);
  if (+url.port < 1024 || +url.port > 65535) throw Error('bridgeAddress');
  if (typeof value.token !== 'string' || !/^[\x21-\x7e]{16,256}$/.test(value.token))
    throw Error('bridgeToken');
  return {version: 1, url: url.origin, token: value.token};
}

function validateResumeScope(scope) {
  const self = scope?.self_id, login = scope?.login_session_id, desktop = scope?.desktop_instance;
  if (!person(self) || typeof login !== 'string' || login.length !== 36 || !loginPattern.test(login) ||
      !desktopStamp(desktop)) throw Error('bridgeConfirm');
  if (scope.recovery_directory !== undefined && !validRecoveryDirectory(scope.recovery_directory))
    throw Error('bridgeConfirm');

  if (scope.account_wide !== undefined && typeof scope.account_wide !== 'boolean') throw Error('bridgeConfirm');
  const accountWide = scope.account_wide === true;
  let conversations = null;
  if (scope.conversations !== null) {
    const chats = scope.conversations;
    if (!Array.isArray(chats) || (!chats.length && !accountWide) || chats.length > 512) throw Error('bridgeConfirm');
    for (const chat of chats) {
      if (chat === self || (!person(chat) && !room(chat))) throw Error('bridgeConfirm');
    }
    conversations = [...new Set(chats)];
  }

  const permissions = scope.permissions;
  if (!permissions || Array.isArray(permissions) || typeof permissions.text !== 'boolean' ||
      typeof permissions.quote !== 'boolean' || typeof permissions.recover_history !== 'boolean' ||
      (permissions.native_history !== undefined && typeof permissions.native_history !== 'boolean') ||
      typeof permissions.sync_sent_text !== 'boolean' || !Array.isArray(permissions.kinds) ||
      (permissions.sync_sent_messages !== undefined && typeof permissions.sync_sent_messages !== 'boolean') ||
      (permissions.recover_messages !== undefined && typeof permissions.recover_messages !== 'boolean') ||
      !Array.isArray(permissions.quote_media_kinds)) throw Error('bridgeConfirm');
  const kinds = new Set(permissions.kinds);
  for (const kind of kinds) if (!nativeMediaSpec(kind)) throw Error('bridgeConfirm');
  const quoteKinds = new Set(permissions.quote_media_kinds);
  for (const kind of quoteKinds) if (!kinds.has(kind)) throw Error('bridgeConfirm');

  const selected = scope.selected_account;
  if (selected !== null && !person(selected?.display_wechat_id)) throw Error('bridgeConfirm');
  return {
    self_id: self, login_session_id: login,
    desktop_instance: {pid:desktop.pid, started_us:desktop.started_us},
    ...(scope.recovery_directory ? {recovery_directory:scope.recovery_directory} : {}),
    conversations,
    ...(accountWide ? {account_wide:true} : {}),
    permissions: {
      text: permissions.text, quote: permissions.quote, kinds: [...kinds], quote_media_kinds: [...quoteKinds],
      recover_history: permissions.recover_history, sync_sent_text: permissions.sync_sent_text,
      ...(permissions.recover_messages === true ? {recover_messages:true} : {}),
      ...(permissions.native_history === true ? {native_history:true} : {}),
      ...(permissions.sync_sent_messages === true ? {sync_sent_messages:true} : {})
    },
    selected_account: selected === null ? null : {display_wechat_id:selected.display_wechat_id}
  };
}

function resumeBinding(config) {
  const {url, token} = validateConfig(config);
  return createHash('sha256').update(JSON.stringify([url, token])).digest('hex');
}

class BridgeConfig {
  constructor(dir, storage, {personal = false} = {}) {
    this.file = path.join(dir, 'mac-message-connection.enc');
    this.resumeFile = path.join(dir, personal ? 'mac-personal-resume.enc' : 'mac-message-resume.enc');
    this.storage = storage;
    this.personal = personal;
  }
  keychain() {
    if (!this.storage?.isEncryptionAvailable()) throw Error('bridgeKeychain');
    return this.storage;
  }
  read() {
    if (!fs.existsSync(this.file)) return null;
    try {
      const bytes = fs.readFileSync(this.file);
      if (bytes.length > 16384) throw Error('size');
      const data = JSON.parse(this.keychain().decryptString(bytes));
      if (data.version !== 1) throw Error('version');
      return validateConfig(data);
    } catch { throw Error('bridgeConfigRead'); }
  }
  save(value) {
    const config = validateConfig(value);
    this.writeEncrypted(this.file, config);
    return config;
  }
  readResume(config) {
    if (!fs.existsSync(this.resumeFile)) return null;
    const binding = this.resumeBinding(config);
    try {
      const bytes = fs.readFileSync(this.resumeFile);
      if (bytes.length > resumeLimit) throw Error('size');
      const data = JSON.parse(this.keychain().decryptString(bytes));
      if (data?.version !== 1 || typeof data.binding !== 'string') throw Error('version');
      return data.binding === binding ? validateResumeScope(data.scope) : null;
    } catch { throw Error('bridgeConfigRead'); }
  }
  saveResume(config, scope) {
    const binding = this.resumeBinding(config);
    const resume = validateResumeScope(scope);
    if (this.personal && (!resume.conversations || resume.selected_account)) throw Error('bridgeConfirm');
    this.writeEncrypted(this.resumeFile, {version:1, binding, scope:resume});
    return resume;
  }
  resumeBinding(config) {
    if (!this.personal) return resumeBinding(config);
    if (typeof config !== 'string' || !/^[a-f0-9]{64}$/.test(config)) throw Error('bridgeResumeUnavailable');
    return config;
  }
  forgetResume() { fs.rmSync(this.resumeFile, {force: true}); }
  writeEncrypted(file, value) {
    let bytes;
    try { bytes = this.keychain().encryptString(JSON.stringify(value)); }
    catch { throw Error('bridgeKeychain'); }
    fs.mkdirSync(path.dirname(file), {recursive: true, mode: 0o700});
    const temp = file + '.' + randomUUID();
    try {
      fs.writeFileSync(temp, bytes, {mode: 0o600, flag: 'wx'});
      fs.renameSync(temp, file);
    } catch { throw Error('bridgeConfigWrite'); }
    finally { fs.rmSync(temp, {force: true}); }
  }
  forget() {
    this.forgetResume();
    fs.rmSync(this.file, {force: true});
  }
}
module.exports = {BridgeConfig, validateConfig, validateResumeScope};
