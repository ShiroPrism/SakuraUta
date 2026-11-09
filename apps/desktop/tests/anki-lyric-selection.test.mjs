import { test } from 'node:test';
import assert from 'node:assert/strict';

import { selectRangeTimes } from '../src/renderer/utils/ankiLyricSelection.ts';

const lines = Array.from({ length: 10 }, (_, index) => ({ time: index + 1 }));

function sorted(times) {
  return [...times].sort((a, b) => a - b);
}

test('±3 后再点 ±1：返回 3 行，不保留 ±3 的 7 行', () => {
  const wide = selectRangeTimes(lines, 5, 3);
  const narrow = selectRangeTimes(lines, 5, 1);

  assert.equal(wide?.size, 7);
  assert.deepEqual(sorted(narrow), [4, 5, 6]);
});

test('首尾边界钳位', () => {
  assert.deepEqual(sorted(selectRangeTimes(lines, 1, 2)), [1, 2, 3]);
  assert.deepEqual(sorted(selectRangeTimes(lines, 10, 3)), [7, 8, 9, 10]);
});

test('命中行不存在时返回 null，调用方保持原选择', () => {
  assert.equal(selectRangeTimes(lines, 99, 1), null);
});

test('range 0 只选命中行', () => {
  assert.deepEqual(sorted(selectRangeTimes(lines, 5, 0)), [5]);
});
