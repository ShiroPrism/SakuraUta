/**
 * 播放队列首屏前缀长度（0.62.0 性能修复）：
 * 保持全量队列语义，只限制挂载数量，并保证当前播放项不被截掉。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { queueVisibleCount, revealQueuePage } from '../src/renderer/utils/queuePaging.ts';

test('默认限制与当前项包含', () => {
  assert.equal(queueVisibleCount(10_000, -1, 200), 200);
  assert.equal(queueVisibleCount(10_000, 0, 200), 200);
  assert.equal(queueVisibleCount(10_000, 199, 200), 200);
  assert.equal(queueVisibleCount(10_000, 200, 200), 201, '当前项在下一条时必须补进可见前缀');
  assert.equal(queueVisibleCount(10_000, 2_500, 200), 2501);
});

test('不超过总数 / 空队列 / 非法输入', () => {
  assert.equal(queueVisibleCount(50, 80, 200), 50);
  assert.equal(queueVisibleCount(0, 0, 200), 0);
  assert.equal(queueVisibleCount(10, -5, 0), 0);
  assert.equal(queueVisibleCount(10, -1, Number.NaN), 0);
});

test('revealQueuePage：越过可见前缀时一次揭示整页，而不是只多一行', () => {
  assert.equal(revealQueuePage(458, 261, 200), 400);
  assert.equal(revealQueuePage(458, 400, 400), 458);
  assert.equal(revealQueuePage(458, 457, 200), 458);
  assert.equal(revealQueuePage(458, 199, 200), 200, '未越过前缀不改变上限');
  assert.equal(revealQueuePage(100, 80, 200), 200);
  assert.equal(revealQueuePage(0, 0, 200), 200);
});
