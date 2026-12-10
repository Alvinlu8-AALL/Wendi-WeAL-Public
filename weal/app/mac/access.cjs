'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { Worker } = require('node:worker_threads');

function createAccess() {
  const modulePath = path.resolve(__dirname, '../../bin/weal-access.node');
  if (!fs.existsSync(modulePath)) return null;
  const bridge = require(modulePath);
  function inspect(mode = 'interface', text, signal, desktop) {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) return reject(Error('cancelled'));
      const worker = new Worker(path.join(__dirname, 'access-worker.cjs'), {workerData: {modulePath, mode, text, desktop}});
      const abort = () => { void worker.terminate(); reject(Error('cancelled')); };
      signal?.addEventListener('abort', abort, {once: true});
      worker.once('exit', () => signal?.removeEventListener('abort', abort));
      const deadline = mode === 'scripting-permission' ? 120000 : mode === 'native' ? 20000 : 8000;
      const timer = setTimeout(() => { reject(Error('inspection timed out')); void worker.terminate(); }, deadline);
      worker.once('message', value => { clearTimeout(timer); resolve(value); });
      worker.once('error', error => { clearTimeout(timer); reject(error); });
      worker.once('exit', () => { clearTimeout(timer); reject(Error('inspection worker exited')); });
    });
  }
  return {verifyDesktopInstance: ({pid, started_us}) => bridge.verifyDesktopInstance(pid, started_us),
    readAccountPane: typeof bridge.readAccountPane === 'function' ? signal => inspect('read-account-pane', undefined, signal) : null,
    observeAccountPane: typeof bridge.readAccountPaneForInstance === 'function'
      ? (desktop, id, signal) => inspect('observe-account-pane', id, signal, desktop) : null,
    matchAccountPane: (desktop, id, signal) => inspect('account-pane', id, signal, desktop),
    scripting: (consent, signal, desktop) => inspect(consent ? 'scripting-permission' : 'scripting', undefined, signal, desktop),
    inspect: () => inspect(), inspectNative: () => inspect('native'),
    selectedText: (text, signal) => inspect('selection', text, signal), detect: () => JSON.parse(bridge.detect()),
    start: () => JSON.parse(bridge.start()), stop: () => JSON.parse(bridge.stop()),
    events: () => JSON.parse(bridge.events())};
}
module.exports = {createAccess};
