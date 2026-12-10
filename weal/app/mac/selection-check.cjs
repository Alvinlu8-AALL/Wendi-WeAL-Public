'use strict';

// Only the temporary, explicitly pressed shortcut can initiate a selection read.
const accelerator = 'Command+Option+Shift+K';
const windowMs = 120000;
const validText = value => typeof value === 'string' && value.length <= 80 && value.trim().length > 0 &&
  value.isWellFormed() && !/[\p{Cc}\p{Cf}]/u.test(value);
function createSelectionCheck({shortcut, trusted, read, now = Date.now, timers = globalThis}) {
  let current, report = {state: 'idle'};
  function release() {
    if (!current) return;
    timers.clearTimeout(current.timer);
    if (current.registered) shortcut.unregister(accelerator);
    current.registered = false;
    current.text = '';
  }
  function cancel(state = 'idle') {
    release();
    current?.controller.abort();
    current = null;
    report = {state};
  }
  function arm(text) {
    cancel();
    if (!validText(text)) { report = {state: 'invalid_text'}; return; }
    if (!trusted()) { report = {state: 'access_not_granted'}; return; }
    const task = {text, deadline: now() + windowMs, controller: new AbortController()};
    current = task;
    const invoke = async () => {
      if (current !== task || !task.registered) return;
      if (now() >= task.deadline) { cancel('expired'); return; }
      const expected = task.text;
      release();
      report = {state: 'checking'};
      try {
        const result = await read(expected, task.controller.signal);
        if (current === task) report = result;
      } catch { if (current === task) report = {state: 'unavailable'}; }
      if (current === task) current = null;
    };
    try { task.registered = shortcut.register(accelerator, invoke); }
    catch { task.registered = false; }
    if (!task.registered) { cancel('shortcut_unavailable'); return; }
    report = {state: 'armed'};
    task.timer = timers.setTimeout(() => { if (current === task) cancel('expired'); }, windowMs);
  }
  return {arm, cancel, snapshot: () => report};
}
module.exports = {createSelectionCheck, validText};
