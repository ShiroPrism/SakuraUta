import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildWordStatsWorkerRequest, toWordStatsRuntimeError } from '../src/main/services/wordStatsRuntime.ts';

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

test('buildWordStatsWorkerRequest 透传 excludeRemote 并缺省归一化为 false', () => {
  const excluded = buildWordStatsWorkerRequest('req-1', {
    dbPath: '/tmp/okashi.sqlite',
    scope: 'library',
    posFilter: 'content',
    sort: 'songCount',
    excludeRemote: true,
    songIds: [' a ', 'a', '']
  });
  assert.equal(excluded.excludeRemote, true);
  assert.deepEqual(excluded.songIds, ['a']);

  const included = buildWordStatsWorkerRequest('req-2', {
    dbPath: '/tmp/okashi.sqlite',
    scope: 'library',
    posFilter: 'content',
    sort: 'songCount'
  });
  assert.equal(included.excludeRemote, false);
});
