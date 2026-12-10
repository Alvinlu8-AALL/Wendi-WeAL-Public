'use strict';
const { parentPort, workerData } = require('node:worker_threads');
const access = require(workerData.modulePath);
if (workerData.mode === 'native') {
  const {execFileSync} = require('node:child_process');
  const path = require('node:path');
  let report;
  try {
    const {application} = JSON.parse(access.locate());
    if (typeof application !== 'string' || !path.isAbsolute(application)) throw Error('missing app');
    const output = execFileSync(path.resolve(__dirname, '../../python/bin/python3'),
      ['-I', '-B', path.join(__dirname, 'native_image.py'), '--app', application, '--arch', process.arch,
        '--with-bundled-decoder'],
      {timeout: 16000, maxBuffer: 16384, encoding: 'utf8', windowsHide: true});
    report = JSON.parse(output);
  } catch {
    report = {ok: false, error: 'nativeImageUnavailable', messaging_verified: false};
  }
  parentPort.postMessage(report);
} else if (workerData.mode === 'scripting' || workerData.mode === 'scripting-permission') {
  parentPort.postMessage(JSON.parse(access.scriptingCommands(workerData.mode === 'scripting-permission',
    workerData.desktop?.pid ?? 0, workerData.desktop?.started_us ?? 0)));
} else if (workerData.mode === 'read-account-pane') {
  parentPort.postMessage(JSON.parse(access.readAccountPane()));
} else if (workerData.mode === 'observe-account-pane') {
  const {person} = require('./onebot-message.cjs');
  const {pid, started_us} = workerData.desktop;
  const pane = JSON.parse(access.readAccountPaneForInstance(pid, started_us));
  const readable = pane.desktop_instance?.pid === pid && pane.desktop_instance.started_us === started_us &&
    person(pane.display_wechat_id);
  // A missing pane is normal while another WeChat window is open. Keep any new ID in this worker.
  parentPort.postMessage(!readable ? 'unavailable' : pane.display_wechat_id === workerData.text ? 'match' : 'different');
} else if (workerData.mode === 'account-pane') {
  parentPort.postMessage(access.matchAccountPane(workerData.desktop.pid, workerData.desktop.started_us, workerData.text));
} else if (workerData.mode === 'selection') {
  parentPort.postMessage(JSON.parse(access.selectedText(workerData.text)));
} else parentPort.postMessage(JSON.parse(access.inspect()));
