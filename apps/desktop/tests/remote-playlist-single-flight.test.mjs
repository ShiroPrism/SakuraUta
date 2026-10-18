import { test } from 'node:test';
import assert from 'node:assert/strict';
import { useSingleFlight } from '../src/renderer/composables/useRemotePlaylists.js';

const deferred = () => {
  let resolve;
  const promise = new Promise((done) => {
    resolve = done;
  });
  return { promise, resolve };
};

test('尾随 single-flight：飞行中再次刷新会等旧请求后补跑一拍', async () => {
  const run = useSingleFlight();
  const first = deferred();
  const calls = [];

  const firstRun = run(async () => {
    calls.push('first');
    await first.promise;
    return 'old';
  });
  const trailingRun = run(async () => {
    calls.push('trailing');
    return 'new';
  });

  assert.deepEqual(calls, ['first'], '第二个请求不得与第一个并发');
  first.resolve();

  assert.equal(await firstRun, 'old');
  assert.equal(await trailingRun, 'new');
  assert.deepEqual(calls, ['first', 'trailing'], '旧请求结束后必须再跑一拍');
});

test('尾随 single-flight：尾随请求在飞时，后续刷新复用同一拍而不是无限排队', async () => {
  const run = useSingleFlight();
  const first = deferred();
  const trailing = deferred();
  const calls = [];

  const firstRun = run(async () => {
    calls.push('first');
    await first.promise;
  });
  const trailingRun = run(async () => {
    calls.push('trailing');
    await trailing.promise;
  });
  const joinedRun = run(async () => {
    calls.push('unexpected');
  });

  first.resolve();
  await firstRun;
  await new Promise((resolve) => setTimeout(resolve, 0));

  trailing.resolve();
  const [trailingValue, joinedValue] = await Promise.all([trailingRun, joinedRun]);
  assert.equal(trailingValue, joinedValue, '尾随期间的新刷新应等待同一拍');
  assert.deepEqual(calls, ['first', 'trailing']);
});
