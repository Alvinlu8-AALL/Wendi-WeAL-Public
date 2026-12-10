'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {pbkdf2, randomBytes, randomUUID, timingSafeEqual} = require('node:crypto');
const {performance} = require('node:perf_hooks');
const {promisify} = require('node:util');

const deriveKey = promisify(pbkdf2);
const rounds = 600000;
const managementLockCommands = new Set([
  'app_lock_status', 'app_lock_hello_available', 'app_lock_activity', 'configure_app_lock',
  'lock_desktop', 'unlock_desktop', 'unlock_desktop_hello', 'remove_app_lock', 'recover_app_lock'
]);
const availableWhileLocked = new Set([
  'app_lock_status', 'app_lock_hello_available', 'unlock_desktop', 'unlock_desktop_hello', 'recover_app_lock',
  'desktop_notification', 'dismiss_desktop_notification', 'activate_desktop_notification', 'close_desktop',
  'startup_status', 'cancel_startup_migration', 'exit_failed_startup', 'weal_bridge_ready', 'weal_bridge_reply'
]);

function failure(code, message) {
  return Object.assign(Error(code + ' ' + message), {code});
}

function validSecret(value) {
  return typeof value === 'string' && value.isWellFormed() && Buffer.byteLength(value) <= 1024;
}

async function derive(value, salt) {
  const input = Buffer.from(value);
  try {
    return await deriveKey(input, Buffer.from(salt, 'hex'), rounds, 32, 'sha256');
  } finally {
    input.fill(0);
  }
}

class MacManagementLock {
  constructor(dir, {safeStorage, onChanged, now = Date.now, monotonicNow = () => performance.now()} = {}) {
    this.file = path.join(dir, 'desktop-lock.bin');
    this.storage = safeStorage;
    this.onChanged = onChanged;
    this.now = now;
    this.monotonicNow = monotonicNow;
    this.configuration = null;
    this.loaded = false;
    this.locked = false;
    this.activityAt = this.monotonicNow();
    this.busy = false;
  }

  keychain() {
    if (!this.storage?.isEncryptionAvailable()) throw failure('LOCK_KEYCHAIN_UNAVAILABLE', '无法使用当前用户的钥匙串保护应用锁');
    return this.storage;
  }

  load() {
    if (this.loaded) return;
    let bytes;
    try {
      bytes = fs.readFileSync(this.file);
    } catch (error) {
      if (error.code !== 'ENOENT') throw failure('LOCK_CONFIG_IO', '无法读取应用锁配置');
      this.loaded = true;
      return;
    }
    const storage = this.keychain();
    let data;
    try {
      if (bytes.length > 16384) throw Error('size');
      data = JSON.parse(storage.decryptString(bytes));
    } catch {
      throw failure('LOCK_CONFIG_INVALID', '无法读取受保护的应用锁配置');
    }
    if (data?.version !== 1 || data.type !== 'weal-desktop-lock' ||
        typeof data.salt !== 'string' || !/^[a-f0-9]{32}$/.test(data.salt) ||
        typeof data.password !== 'string' || !/^[a-f0-9]{64}$/.test(data.password) ||
        typeof data.recovery !== 'string' || !/^[a-f0-9]{64}$/.test(data.recovery) ||
        !Number.isInteger(data.idleMinutes) || data.idleMinutes < 0 || data.idleMinutes > 1440 ||
        !Number.isSafeInteger(data.failures) || data.failures < 0 ||
        !Number.isSafeInteger(data.blockedUntil) || data.blockedUntil < 0) {
      throw failure('LOCK_CONFIG_INVALID', '应用锁配置版本或内容无效');
    }
    this.configuration = data;
    this.locked = true;
    this.loaded = true;
  }

  save(configuration) {
    const storage = this.keychain();
    let bytes;
    try {
      bytes = storage.encryptString(JSON.stringify(configuration));
    } catch {
      throw failure('LOCK_KEYCHAIN_UNAVAILABLE', '无法加密应用锁配置');
    }
    const temp = this.file + '.' + randomUUID() + '.tmp';
    try {
      fs.mkdirSync(path.dirname(this.file), {recursive: true, mode: 0o700});
      const fd = fs.openSync(temp, 'wx', 0o600);
      try {
        fs.writeFileSync(fd, bytes);
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }
      fs.renameSync(temp, this.file);
    } catch {
      throw failure('LOCK_CONFIG_IO', '无法保存应用锁配置');
    } finally {
      try { fs.unlinkSync(temp); } catch { /* Rename consumes the temporary file on success. */ }
    }
    this.configuration = configuration;
  }

  snapshot() {
    return {configured: this.configuration !== null, locked: this.locked, hello_enabled: false,
      idle_minutes: this.configuration?.idleMinutes ?? 15,
      retry_after_seconds: Math.max(0, Math.ceil(((this.configuration?.blockedUntil ?? 0) - this.now()) / 1000))};
  }

  changed() {
    const status = this.snapshot();
    try { this.onChanged?.(status); } catch { /* A closed window cannot undo a saved change. */ }
    return status;
  }

  remainingIdle() {
    const idle = this.configuration?.idleMinutes;
    return this.locked || !idle ? Infinity : this.activityAt + idle * 60000 - this.monotonicNow();
  }

  expire() {
    if (this.remainingIdle() > 0) return false;
    this.locked = true;
    clearTimeout(this.timer);
    this.changed();
    return true;
  }

  scheduleIdle() {
    clearTimeout(this.timer);
    const remaining = this.remainingIdle();
    if (this.closed || !Number.isFinite(remaining)) return;
    this.timer = setTimeout(() => {
      if (!this.expire()) this.scheduleIdle();
    }, Math.max(1, Math.ceil(remaining)));
    this.timer.unref();
  }

  status() {
    if (this.busy) throw failure('LOCK_BUSY', '正在验证应用密码');
    this.load();
    this.expire();
    return this.snapshot();
  }

  requireOpen(command) {
    if (!availableWhileLocked.has(command) && this.status().locked)
      throw failure('APP_LOCKED', '应用已锁定，请先解锁');
  }

  async verify(secret, credential) {
    const configuration = this.configuration;
    if (!configuration) throw failure('LOCK_NOT_CONFIGURED', '尚未设置应用锁');
    if (configuration.blockedUntil > this.now()) throw failure('LOCK_WAIT', '尝试次数较多，请等待倒计时结束');
    if (!validSecret(secret)) throw failure('INVALID_ARGUMENT', '密码或恢复码格式无效或过长');
    const actual = await derive(secret, configuration.salt);
    let matches;
    try {
      matches = timingSafeEqual(actual, Buffer.from(configuration[credential], 'hex'));
    } finally {
      actual.fill(0);
    }
    if (matches) return;
    const failures = Math.min(Number.MAX_SAFE_INTEGER, configuration.failures + 1);
    const delay = failures < 3 ? 0 : Math.min(300, 5 * 2 ** Math.min(6, failures - 3));
    this.save({...configuration, failures, blockedUntil: this.now() + delay * 1000});
    throw failure('LOCK_CREDENTIAL_INVALID', '密码或恢复码不正确');
  }

  async authenticate(operation) {
    if (this.busy) throw failure('LOCK_BUSY', '正在验证应用密码');
    this.load();
    this.busy = true;
    try {
      return await operation();
    } finally {
      this.busy = false;
    }
  }

  open() {
    this.locked = false;
    this.activityAt = this.monotonicNow();
    this.scheduleIdle();
    return this.changed();
  }

  async configure({currentPassword, password, hello, idleMinutes}) {
    if (hello === true) throw failure('HELLO_UNAVAILABLE', 'Windows Hello 在 macOS 不可用，可使用应用密码');
    if (hello !== false || !validSecret(password) || [...password].length < 8 ||
        !Number.isInteger(idleMinutes) || idleMinutes < 0 || idleMinutes > 1440) {
      throw failure('INVALID_ARGUMENT', '密码至少8个字符，空闲锁定时间最多1440分钟');
    }
    return this.authenticate(async () => {
      if (this.configuration) await this.verify(currentPassword, 'password');
      const salt = randomBytes(16).toString('hex');
      const recoveryCode = randomBytes(24).toString('hex');
      const newPassword = await derive(password, salt);
      try {
        const recovery = await derive(recoveryCode, salt);
        try {
          this.save({version:1, type:'weal-desktop-lock', salt, password:newPassword.toString('hex'),
            recovery:recovery.toString('hex'), idleMinutes, failures:0, blockedUntil:0});
        } finally {
          recovery.fill(0);
        }
      } finally {
        newPassword.fill(0);
      }
      return {status: this.open(), recovery_code: recoveryCode};
    });
  }

  async remove(secret, credential) {
    return this.authenticate(async () => {
      await this.verify(secret, credential);
      try { fs.unlinkSync(this.file); }
      catch { throw failure('LOCK_CONFIG_IO', '无法移除应用锁配置'); }
      this.configuration = null;
      return this.open();
    });
  }

  async call(command, args = {}) {
    this.requireOpen(command);
    switch (command) {
      case 'app_lock_status': return this.status();
      case 'app_lock_hello_available': return 'unavailable';
      case 'app_lock_activity':
        this.activityAt = this.monotonicNow();
        this.scheduleIdle();
        return null;
      case 'lock_desktop':
        if (!this.configuration) throw failure('LOCK_NOT_CONFIGURED', '请先在设置中配置应用锁');
        this.locked = true;
        this.scheduleIdle();
        return this.changed();
      case 'configure_app_lock': return this.configure(args);
      case 'unlock_desktop':
        return this.authenticate(async () => {
          await this.verify(args.password, 'password');
          this.save({...this.configuration, failures:0, blockedUntil:0});
          return this.open();
        });
      case 'unlock_desktop_hello': throw failure('HELLO_UNAVAILABLE', 'Windows Hello 在 macOS 不可用');
      case 'remove_app_lock': return this.remove(args.password, 'password');
      case 'recover_app_lock':
        return this.remove(typeof args.recoveryCode === 'string' ? args.recoveryCode.trim().toLowerCase() : null, 'recovery');
      default: throw failure('INVALID_ARGUMENT', '未知的应用锁操作');
    }
  }

  close() {
    this.closed = true;
    this.onChanged = null;
    clearTimeout(this.timer);
  }
}

module.exports = {MacManagementLock, managementLockCommands};
