'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { NativeRuntime } = require('../app/native-runtime.cjs');

function createRuntime() {
  const pending = [];
  const runtime = Object.create(NativeRuntime.prototype);
  runtime.core = {
    call(method) {
      assert.equal(method, 'discover_clients');
      return new Promise((resolve, reject) => pending.push({ resolve, reject }));
    },
    stop() {}
  };
  return { runtime, pending };
}

test('concurrent discovery shares a call and a failed attempt can be retried', async () => {
  const { runtime, pending } = createRuntime();
  const first = runtime.detect();
  assert.strictEqual(runtime.detect(), first);
  assert.equal(pending.length, 1);
  pending[0].reject(new Error('temporarily offline'));
  await assert.rejects(first, /temporarily offline/);
  const retry = runtime.detect();
  const installations = [{ id: 'local-client', process_ids: [1] }];
  pending[1].resolve({ installations });
  assert.deepEqual(await retry, installations);
  assert.deepEqual(runtime.installations, installations);
});

test('a late discovery result cannot restore state after shutdown', async () => {
  const { runtime, pending } = createRuntime();
  const request = runtime.detect();
  runtime.close();
  pending[0].resolve({ installations: [] });
  await assert.rejects(request, error => error.code === 'CORE_CLOSED');
  assert.equal(runtime.installations, undefined);
});
