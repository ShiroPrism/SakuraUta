/**
 * 歌词元信息时间戳标签的显示口径。
 *
 * 浮点尾差曾让 `35.9` 显示成 `00:35.89`（35.9 - 35 = 0.8999999999999986，floor 得 89），
 * 用户会读成「保存后又变回原时间」。这里钉住毫秒整数口径。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { buildLyricsEntries } from '../src/main/services/fileResolver.ts';

function labelFor(time) {
  return buildLyricsEntries([{ time, rawText: 'line', order: 1 }])[0].timestampLabel;
}

test('时间戳标签按毫秒整数取整，不因浮点尾差丢一百分秒', () => {
  assert.equal(labelFor(35.9), '00:35.90');
  assert.equal(labelFor(41.79), '00:41.79');
  assert.equal(labelFor(217.57), '03:37.57');
  assert.equal(labelFor(0.78), '00:00.78');
  assert.equal(labelFor(0), '00:00.00');
});

test('时间戳标签对非有限值与负数保持钳到 0', () => {
  assert.equal(labelFor(Number.NaN), '00:00.00');
  assert.equal(labelFor(-3), '00:00.00');
});

test('同一时间戳组的主行与译文共享同一个标签', () => {
  const entries = buildLyricsEntries([
    { time: 35.9, rawText: 'No matter for', order: 1 },
    { time: 35.9, rawText: '叫人无处躲藏', order: 2 }
  ]);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].timestampLabel, '00:35.90');
  assert.equal(entries[0].translationText, '叫人无处躲藏');
});
