import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  isContiguousHitSelection,
  selectHitLineOnly,
  toggleContiguousSelection
} from '../src/renderer/utils/ankiLyricSelection.ts';

const lines = Array.from({ length: 10 }, (_, index) => ({ time: index + 1 }));

function sorted(times) {
  return [...times].sort((a, b) => a - b);
}

test('初始选择只保留命中行，命中行点击不会被取消', () => {
  const onlyHit = selectHitLineOnly(lines, 5);
  assert.deepEqual(sorted(onlyHit), [5]);
  assert.equal(isContiguousHitSelection(lines, onlyHit, 5), true);

  const afterHitClick = toggleContiguousSelection(lines, new Set([4, 5, 6]), 5, 5);
  assert.deepEqual(sorted(afterHitClick), [4, 5, 6]);
});

test('点击外侧行自动补齐中间行，点击已选行从该侧向内收缩', () => {
  const seeded = selectHitLineOnly(lines, 5);
  const right = toggleContiguousSelection(lines, seeded, 5, 7);
  assert.deepEqual(sorted(right), [5, 6, 7]);

  const both = toggleContiguousSelection(lines, right, 5, 3);
  assert.deepEqual(sorted(both), [3, 4, 5, 6, 7]);

  const trimLeftEdge = toggleContiguousSelection(lines, both, 5, 3);
  assert.deepEqual(sorted(trimLeftEdge), [4, 5, 6, 7]);

  const trimRightInterior = toggleContiguousSelection(lines, both, 5, 6);
  assert.deepEqual(sorted(trimRightInterior), [3, 4, 5]);

  const trimLeftInterior = toggleContiguousSelection(lines, both, 5, 4);
  assert.deepEqual(sorted(trimLeftInterior), [5, 6, 7]);
});

test('任意点击序列后选择始终包含命中行且保持连续', () => {
  let selection = selectHitLineOnly(lines, 5);
  for (const target of [8, 2, 2, 7, 1, 9, 4, 4, 10, 3, 6, 5]) {
    const next = toggleContiguousSelection(lines, selection, 5, target);
    assert.ok(next);
    assert.equal(isContiguousHitSelection(lines, next, 5), true, JSON.stringify([...next]));
    selection = next;
  }
});

test('缺失命中行或目标行时返回 null，调用方保持原选择', () => {
  assert.equal(toggleContiguousSelection(lines, new Set([5]), 99, 6), null);
  assert.equal(toggleContiguousSelection(lines, new Set([5]), 5, 99), null);
  assert.equal(selectHitLineOnly(lines, 99).size, 0);
});
