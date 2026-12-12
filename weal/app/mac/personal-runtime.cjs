'use strict';
const {EventEmitter} = require('node:events');
const {PersonalDriver} = require('./personal-driver.cjs');
const {person, room} = require('./onebot-message.cjs');
const {createContactRows, sameContactScope} = require('./onebot-directory.cjs');
const {validRecoveryDirectory} = require('./personal-recovery.cjs');

const same = (a, b) => !!a && !!b && a.pid === b.pid && a.started_us === b.started_us;
const validInstance = value => Number.isSafeInteger(value?.pid) && value.pid > 1 &&
  Number.isSafeInteger(value.started_us) && value.started_us > 0;

function waitForHostExit(driver) {
  const child = driver?.child;
  if (!child?.pid || child.exitCode !== null || child.signalCode !== null) return Promise.resolve(true);
  return new Promise(resolve => {
    const finish = exited => {
      clearTimeout(timer);
      child.off('exit', exitedHost);
      resolve(exited);
    };
    const exitedHost = () => finish(true);
    const timer = setTimeout(() => finish(false), 1500);
    child.once('exit', exitedHost);
  });
}

// Own the approved launch for the app lifetime. OneBot reconnects lease this
// transport instead of killing the parent of the injected loader. A stopped
// lease receives no events. Capture is reset before any subsequent lease opens.
class PersonalRuntime {
  constructor(configuration, {Driver = PersonalDriver, recoverInstance = null, recoveryDirectory = null} = {}) {
    if (recoverInstance && !validInstance(recoverInstance)) throw Error('bridgeResumeUnavailable');
    if (recoveryDirectory !== null && (!recoverInstance || !validRecoveryDirectory(recoveryDirectory)))
      throw Error('bridgeResumeUnavailable');
    this.configuration = structuredClone(configuration);
    this.Driver = Driver;
    this.barrier = Promise.resolve();
    this.needsNewApproval = false;
    this.recoveryDirectory = recoveryDirectory;
    if (recoverInstance) this.lastInstance = {pid:recoverInstance.pid,started_us:recoverInstance.started_us};
  }
  matchesRecovery(scope) {
    const chats = this.configuration.conversations;
    return same(scope.desktop_instance, this.lastInstance) &&
      (scope.recovery_directory || null) === this.recoveryDirectory && Array.isArray(chats) &&
      (scope.account_wide === true) === (this.configuration.accountWide === true) &&
      Array.isArray(scope.conversations) && chats.length === scope.conversations.length &&
      chats.every((chat,index)=>chat === scope.conversations[index]);
  }
  verifyDesktop(instance) {
    // The bundled host independently verifies the sealed copy and process
    // birth at ready, and again for every operation. No external service may
    // use this alternative to the Tencent-signature check.
    return !this.closed && this.driver?.ready && !this.driver.closed &&
      same(instance, this.lastInstance) && same(instance, this.driver.desktopInstance);
  }
  async contacts(scope, signal) {
    if (!this.verifyDesktop(scope?.desktop_instance)) throw Error('bridgeDisconnected');
    const driver = this.driver, rows = createContactRows(scope.self_id), cursors = new Set();
    let cursor, source, complete;
    do {
      const result = await driver.request('get_contacts', {...scope, ...(cursor ? {cursor} : {})}, signal);
      signal?.throwIfAborted();
      if (!result || typeof result !== 'object' || driver !== this.driver || !this.verifyDesktop(scope.desktop_instance) ||
          !sameContactScope(result.scope, scope) ||
          !(result.source === 'loaded_cache' && result.complete === false ||
            result.source === 'native_local_database' && result.complete === true) ||
          (source !== undefined && (source !== result.source || complete !== result.complete)))
        throw Error('bridgeProtocol');
      source = result.source;
      complete = result.complete;
      rows.append(result.entries, 128, source === 'native_local_database');
      cursor = result.next;
      if (cursor !== null && (typeof cursor !== 'string' || !/^[0-9a-f-]{36}$/i.test(cursor) ||
          cursors.has(cursor) || !result.entries.length)) throw Error('bridgeProtocol');
      if (cursor) cursors.add(cursor);
    } while (cursor);
    return {source, complete, entries:rows.entries};
  }
  async selectConversations(chats, scope) {
    if (!Array.isArray(chats) || !chats.length || chats.length > 512 ||
        chats.some(chat => (!person(chat) && !room(chat)) || chat === scope.self_id)) throw Error('bridgeNativeChatsRequired');
    if (!this.verifyDesktop(scope?.desktop_instance)) throw Error('bridgeDisconnected');
    const driver = this.driver, selected = [...new Set(chats)];
    const result = await driver.request('set_conversations', {...scope, conversations:selected});
    if (driver !== this.driver || result.selected !== true || !same(result.scope?.desktop_instance, scope.desktop_instance) ||
        result.scope.self_id !== scope.self_id || result.scope.login_session_id !== scope.login_session_id) throw Error('bridgeProtocol');
    this.configuration.conversations = selected;
  }
  open(timeout) {
    const lease = new EventEmitter();
    lease.closed = false;
    lease.on('error', () => {});
    const finish = (ended = lease) => {
      if (ended.closed) return;
      ended.closed = true;
      if (this.lease === ended) this.lease = null;
      ended.emit('close');
    };
    const request = (method, args) => {
      if (lease.closed || this.closed || this.lease !== lease || !this.driver?.ready)
        return Promise.reject(Error('bridgeDisconnected'));
      return this.driver[method](...args);
    };
    lease.request = (...args) => request('request', args);
    lease.readAttachment = (...args) => request('readAttachment', args);
    lease.readNativeMedia = (...args) => request('readNativeMedia', args);
    lease.terminate = () => {
      if (lease.closed) return;
      if (this.lease !== lease) { finish(); return; }
      const driver = this.driver;
      if (!driver || driver.closed) { finish(); return; }
      // Pending work cannot survive cancellation and reach a later lease.
      // Never replay uncertain sends or launch a second client automatically.
      if (!driver.ready || driver.pending.size) {
        finish();
        driver.finish(true);
        return;
      }
      this.barrier = this.barrier.then(async () => {
        if (driver.closed) throw Error('bridgeDisconnected');
        const result = await driver.request('reset_connection');
        if (result.reset !== true || !same(result.desktop_instance, driver.desktopInstance)) throw Error('bridgeProtocol');
      }).catch(() => { driver.finish(true); });
      finish();
    };
    // Promise continuation gives OneBot time to attach all event handlers.
    void (async () => {
      await this.barrier;
      if (lease.closed) return;
      if (this.closed || this.lease) {
        lease.emit('unavailable', 'bridgeNativeRestartRequired'); finish(); return;
      }
      if (this.needsNewApproval || (this.driver?.closed && !this.lastInstance)) {
        this.needsNewApproval = true;
        lease.emit('unavailable', 'bridgeNativeTryAgain'); finish(); return;
      }
      this.lease = lease;
      if (this.driver?.closed) {
        const previous = this.driver;
        // Wait for confirmed host exit before opening any replacement. A
        // timeout closes this lease, letting the channel retry with backoff.
        const exited = await waitForHostExit(previous);
        if (lease.closed || this.closed || this.lease !== lease) return;
        if (!exited) { finish(); return; }
        this.driver = null;
      }
      if (!this.driver) {
        const configuration = {...this.configuration, ...(this.lastInstance ? {recover_instance:this.lastInstance,
          ...(this.recoveryDirectory ? {recovery_directory:this.recoveryDirectory} : {})} : {})};
        const driver = this.driver = new this.Driver(timeout, configuration);
        const currentLease = () => this.driver === driver ? this.lease : null;
        const unavailable = error => {
          if (this.closed || this.driver !== driver) return;
          this.needsNewApproval = true;
          currentLease()?.emit('unavailable', error);
        };
        driver.on('message', (...args) => currentLease()?.emit('message', ...args));
        driver.on('loginEnded', scope => currentLease()?.emit('loginEnded', scope));
        driver.on('unavailable', unavailable);
        driver.once('open', () => {
          const instance = driver.desktopInstance;
          if (!validInstance(instance) || (configuration.recover_instance &&
              !same(instance, configuration.recover_instance))) {
            unavailable(configuration.recover_instance ? 'bridgeDesktopChanged' : 'bridgeDesktopUnverified');
            driver.finish(true);
            return;
          }
          // Record identity as soon as the host reports it, even if the
          // caller cancels before the lease's open continuation runs.
          this.lastInstance = {pid:instance.pid, started_us:instance.started_us};
          if (driver.recoveryDirectory && !validRecoveryDirectory(driver.recoveryDirectory) ||
              configuration.recovery_directory && driver.recoveryDirectory !== configuration.recovery_directory) {
            unavailable('bridgeProtocol'); driver.finish(true); return;
          }
          this.recoveryDirectory = driver.recoveryDirectory || null;
        });
        driver.once('close', () => {
          if (!this.lastInstance && !this.needsNewApproval) unavailable('bridgeNativeTryAgain');
          const current = currentLease();
          if (current) finish(current);
        });
        await new Promise(resolve => {
          const settle = () => {
            driver.off('open', settle); driver.off('close', settle); resolve();
          };
          driver.once('open', settle); driver.once('close', settle);
        });
      }
      if (lease.closed || this.lease !== lease) return;
      if (this.driver.closed || !this.driver.ready) { finish(); return; }
      lease.desktopInstance = this.driver.desktopInstance;
      lease.emit('open');
    })().catch(() => {
      if (lease.closed || this.lease !== lease) return;
      this.needsNewApproval = true;
      lease.emit('unavailable', 'bridgeNativeUnavailable');
      finish();
    });
    return lease;
  }
  close() {
    this.closed = true;
    this.lease?.terminate();
    this.driver?.finish();
  }
  async closeForReplacement() {
    this.close();
    if (!await waitForHostExit(this.driver)) throw Error('bridgeNativeTryAgain');
  }
}
module.exports = {PersonalRuntime};
