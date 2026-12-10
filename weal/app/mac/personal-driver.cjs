'use strict';
const {EventEmitter} = require('node:events');
const {randomUUID, createHash} = require('node:crypto');
const {spawn} = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const {attachmentFormat, nativeMediaSpec, nativeFileSpec} = require('./onebot-attachment.cjs');
const {validRecoveryDirectory} = require('./personal-recovery.cjs');

const host = path.resolve(__dirname, '../../bin/weal-session-host');
const configuration = Object.freeze({url: 'weal:personal-wechat'});
const eventLimit = 262144;
const assetLimit = 20 * 1024 * 1024;

function isBundled() {
  try {
    const manifest = JSON.parse(fs.readFileSync(host + '.json', 'utf8'));
    fs.accessSync(host, fs.constants.X_OK);
    return manifest.abi === 1 && manifest.source === 'personal-wechat';
  } catch { return false; }
}

class PersonalDriver extends EventEmitter {
  constructor(timeout, launch) {
    super();
    this.timeout = timeout;
    this.pending = new Map();
    this.child = spawn(host, launch ? ['--approved-prepared-client'] : [],
      {stdio: launch ? ['pipe', 'pipe', 'ignore', 'pipe'] : ['pipe', 'pipe', 'ignore']});
    this.child.on('error', () => this.finish());
    this.child.stdin.on('error', () => this.finish());
    this.child.stdout.on('error', () => this.finish());
    // Drain stdout through EOF so a final handshake error survives child exit.
    // Prepared startup includes code assessment, target registration and then
    // the capture handshake. It must outlive the host's 30s cold-start budget.
    this.startTimer = setTimeout(() => this.finish(), launch ? 60000 : timeout);
    void this.read(this.child.stdout);
    if (launch) {
      const body = Buffer.from(JSON.stringify(launch)), header = Buffer.alloc(4);
      const setup = this.child.stdio[3];
      setup.on('error', () => this.finish());
      if (body.length > 65536) queueMicrotask(() => this.finish());
      else { header.writeUInt32BE(body.length); setup.end(Buffer.concat([header, body])); }
    }
  }
  async read(stream) {
    const header = Buffer.alloc(4);
    let headerBytes = 0, filled = 0, frame = null;
    try {
      for await (const chunk of stream) {
        let offset = 0;
        while (offset < chunk.length && !this.closed) {
          if (!frame) {
            const count = chunk.copy(header, headerBytes, offset, offset + 4 - headerBytes);
            offset += count; headerBytes += count;
            if (headerBytes < 4) continue;
            const length = header.readUInt32BE();
            if (!length || length > assetLimit + 37) throw Error('bridgeProtocol');
            // Large allocations must match an outstanding, bounded attachment request.
            if (length > eventLimit && ![...this.pending.values()].some(p => p.size === length - 37))
              throw Error('bridgeProtocol');
            frame = Buffer.allocUnsafe(length); headerBytes = 0; filled = 0;
          }
          const count = chunk.copy(frame, filled, offset, offset + frame.length - filled);
          offset += count; filled += count;
          if (filled === frame.length) { this.packet(frame); frame = null; }
        }
      }
    } catch { /* A truncated or invalid stream closes this generation. */ }
    this.finish();
  }
  packet(frame) {
    if (frame[0] === 0) {
      const item = this.pending.get(frame.toString('ascii', 1, 37));
      if (!item || !item.size || frame.length !== item.size + 37) throw Error('bridgeAttachment');
      const bytes = frame.subarray(37);
      if (item.lookup) {
        if (createHash('sha256').update(bytes).digest('hex') !== item.descriptor.sha256) {
          item.complete(Error('bridgeAttachment'));
        } else item.complete(null, {bytes, mime:item.descriptor.mime,
          ...(item.descriptor.transport ? {transport:item.descriptor.transport, native_download:item.descriptor.native_download} : {})});
      } else item.complete(null, bytes);
      return;
    }
    if (frame.length > eventLimit) throw Error('bridgeProtocol');
    if (frame[0] === 1) {
      if (!this.ready) throw Error('bridgeProtocol');
      this.emit('message', frame.subarray(1), false);
      return;
    }
    const value = JSON.parse(frame.toString('utf8'));
    if (!this.ready) {
      clearTimeout(this.startTimer);
      if (value.state !== 'ready') {
        const reasons = {client_already_running:'bridgeNativeClientRunning',
          recovery_unavailable:'bridgeNativeRecoveryUnavailable',
          ipc_group_access_denied:'bridgeNativeGroupAccessDenied',
          ipc_group_unavailable:'bridgeNativeGroupUnavailable',
          ipc_group_endpoint_unavailable:'bridgeNativeGroupEndpointUnavailable',
          capture_endpoint_unavailable:'bridgeNativeEndpointUnavailable',
          capture_unavailable:'bridgeNativeCaptureUnavailable',
          prepared_process_unverified:'bridgeNativeProcessUnverified', launch_unavailable:'bridgeNativeLaunchUnavailable',
          prepared_companion_mismatch:'bridgeNativeCopyOutdated', architecture_unsupported:'bridgeNativeArchitecture'};
        this.emit('unavailable', reasons[value.reason] || (value.state === 'no_target' ? 'bridgeDesktopUnverified' : 'bridgeNativeUnavailable'));
        this.finish(); return;
      }
      this.desktopInstance = value.desktop_instance;
      if (value.recovery_directory !== undefined && !validRecoveryDirectory(value.recovery_directory))
        throw Error('bridgeProtocol');
      this.recoveryDirectory = value.recovery_directory || null;
      this.ready = true; this.emit('open'); return;
    }
    if (value.state === 'login_ended') {
      this.emit('loginEnded', value.scope);
      return;
    }
    const item = this.pending.get(value.id);
    if (!item) return;
    if (item.lookup && !value.error) {
      const asset = value.asset;
      const format = attachmentFormat(asset);
      if (item.size || !format || asset.kind !== item.lookup.kind || asset.size > item.lookup.max_bytes)
        throw Error('bridgeAttachment');
      if (item.lookup.kind === 'file' ? asset.name !== item.lookup.file_name : asset.name !== undefined)
        throw Error('bridgeAttachment');
      if (item.lookup.kind === 'emoticon' && !(asset.native_download === true ? asset.transport === 'native_emoticon_cache' :
          asset.native_download === false && ['public_https', 'public_http_md5'].includes(asset.transport))) throw Error('bridgeAttachment');
      item.descriptor = {sha256:asset.sha256, mime:format.mime,
        ...(item.lookup.kind === 'emoticon' ? {transport:asset.transport, native_download:asset.native_download} : {})};
      item.size = asset.size;
      return;
    }
    if (value.error || item.size || !value.data || typeof value.data !== 'object') item.complete(Error('bridgeProtocol'));
    else item.complete(null, value.data);
  }
  request(op, args = {}, signal, size = 0) {
    if (signal?.aborted || this.closed || !this.ready) return Promise.reject(Error('bridgeDisconnected'));
    if (this.pending.size >= 64) return Promise.reject(Error('bridgeQueueFull'));
    const id = randomUUID(), body = Buffer.from(JSON.stringify({id, op, args}));
    if (body.length > eventLimit) return Promise.reject(Error('bridgeProtocol'));
    const header = Buffer.alloc(4);
    header.writeUInt32BE(body.length);
    return new Promise((resolve, reject) => {
      const complete = (error, value) => {
        if (!this.pending.delete(id)) return;
        clearTimeout(timer);
        signal?.removeEventListener('abort', abort);
        if (error) reject(error); else resolve(value);
      };
      // Once submitted, a send has an unknown result if its transport closes.
      // Closing also drops queued commands and discards late binary replies.
      const directory = op === 'get_contacts';
      const interval = op === 'history_interval_page';
      const cancelSafe = op === 'history_text' || interval || op === 'history_interval_cancel' || directory;
      const cancelInterval = () => {
        if(interval&&!this.closed&&this.ready)void this.request('history_interval_cancel',{
          self_id:args.self_id,login_session_id:args.login_session_id,desktop_instance:args.desktop_instance,
          request_id:id
        }).catch(()=>{});
      };
      const abort = () => { complete(Error('bridgeDisconnected')); cancelInterval(); if (!cancelSafe) this.finish(true); };
      const lookup = op === 'native_media' ? {kind:args.kind, max_bytes:args.max_bytes, file_name:args.file_name} : null;
      const timer = setTimeout(() => { complete(Error('bridgeTimeout')); cancelInterval(); if (!cancelSafe) this.finish(true); },
        size || lookup ? 45000 : op === 'reset_connection' || (directory && !args.cursor) ? 30000 :
        op === 'history_text' || interval ? 15000 : this.timeout);
      this.pending.set(id, {complete, size, lookup});
      signal?.addEventListener('abort', abort, {once:true});
      this.child.stdin.write(Buffer.concat([header, body]), error => { if (error) this.finish(); });
    });
  }
  async readAttachment(keys, descriptor, signal) {
    const format = attachmentFormat(descriptor);
    if (!format || keys.kind !== descriptor.kind) throw Error('bridgeAttachment');
    const bytes = await this.request('attachment', keys, signal, descriptor.size);
    signal.throwIfAborted();
    if (createHash('sha256').update(bytes).digest('hex') !== descriptor.sha256) throw Error('bridgeAttachment');
    return {bytes, mime:format.mime};
  }
  async readNativeMedia(keys, signal) {
    const spec = nativeMediaSpec(keys.kind);
    const file = keys.kind === 'file' ? nativeFileSpec(keys.file_name) : null;
    if (!spec || !Number.isSafeInteger(keys.max_bytes) || keys.max_bytes < 1 || keys.max_bytes > spec.max)
      throw Error('bridgeAttachment');
    if (keys.kind === 'file' ? !file || keys.max_bytes > file.max : keys.file_name !== undefined)
      throw Error('bridgeAttachment');
    const result = await this.request('native_media', keys, signal);
    signal.throwIfAborted();
    return result;
  }
  finish(force = false) {
    if (this.closed) return;
    const interrupt = force || this.pending.size > 0;
    this.closed = true;
    clearTimeout(this.startTimer);
    for (const item of this.pending.values()) item.complete(Error('bridgeDisconnected'));
    if (interrupt) {
      this.child.stdin.destroy();
      if (this.child.exitCode === null && this.child.signalCode === null) this.child.kill('SIGKILL');
    } else {
      // EOF allows an idle source to unsubscribe. Do not wait for a stuck source.
      this.child.stdin.end();
      if (this.child.exitCode === null && this.child.signalCode === null) {
        const reap = setTimeout(() => this.child.kill('SIGKILL'), 500);
        reap.unref();
        this.child.once('exit', () => clearTimeout(reap));
      }
    }
    this.emit('close');
  }
  terminate() { this.finish(); }
}
module.exports = {PersonalDriver, isBundled, configuration};
