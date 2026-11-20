import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toWordStatsRuntimeError } from '../src/main/services/wordStatsRuntime.ts';

test('worker 的结构化错误码穿过线程边界后仍是 not_ready', () => {
  const error = toWordStatsRuntimeError({
    message: '词频统计尚未准备好，请先重建索引',
    code: 'not_ready'
  });
  assert.equal(error.message, '词频统计尚未准备好，请先重建索引');
  assert.equal(error.code, 'not_ready');
});

test('worker 无 code 时保持普通错误（不伪造 not_ready）', () => {
  const error = toWordStatsRuntimeError({ message: 'boom' });
  assert.equal(error.message, 'boom');
  assert.equal(error.code, undefined);
});
