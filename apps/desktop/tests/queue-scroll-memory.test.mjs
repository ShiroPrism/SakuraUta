/**
 * 全局播放面板队列滚动记忆（0.64.0 / 0.69.2）：
 * 按队列世代 + 模式保存 scrollTop / renderLimit；新队列使用新 key，旧 key 被淘汰。
 * `resolveQueueInitialScroll` 是「快照恢复 / 定位当前项 / 回顶」的唯一决策点（0.69.2 首开居中修复）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  readQueueScroll,
  resolveQueueInitialScroll,
  writeQueueScroll
} from '../src/renderer/utils/queueScrollMemory.ts';

test('writeQueueScroll / readQueueScroll：保存滚动与渲染上限并夹紧负值', () => {
  writeQueueScroll('7:hits', { scrollTop: 620.5, renderLimit: 400 });
  assert.deepEqual(readQueueScroll('7:hits'), { scrollTop: 620.5, renderLimit: 400 });
  assert.equal(readQueueScroll('7:tracks'), null);
  writeQueueScroll('7:tracks', { scrollTop: -10, renderLimit: -5 });
  assert.deepEqual(readQueueScroll('7:tracks'), { scrollTop: 0, renderLimit: 0 });
});

test('writeQueueScroll：最多保留 20 个键', () => {
  for (let index = 0; index < 25; index += 1) {
    writeQueueScroll(`rev-${index}:hits`, { scrollTop: index, renderLimit: 200 });
  }
  assert.equal(readQueueScroll('rev-0:hits'), null, '最旧键被淘汰');
  assert.notEqual(readQueueScroll('rev-24:hits'), null, '最新键保留');
});

test('resolveQueueInitialScroll：无快照 + 有当前项 → 定位当前项，不回顶', () => {
  assert.deepEqual(resolveQueueInitialScroll({ snapshot: null, currentIndex: 2 }), {
    kind: 'center',
    index: 2
  });
});

test('resolveQueueInitialScroll：无快照 + 无当前项 → 回顶', () => {
  assert.deepEqual(resolveQueueInitialScroll({ snapshot: null, currentIndex: -1 }), { kind: 'top' });
});

test('resolveQueueInitialScroll：有快照 → 恢复快照（优先于当前项居中）', () => {
  assert.deepEqual(resolveQueueInitialScroll({ snapshot: { scrollTop: 620.5, renderLimit: 400 }, currentIndex: 3 }), {
    kind: 'snapshot',
    scrollTop: 620.5,
    renderLimit: 400
  });
});

test('resolveQueueInitialScroll：非法 currentIndex → 回顶', () => {
  for (const currentIndex of [Number.NaN, -2, Number.POSITIVE_INFINITY]) {
    assert.deepEqual(
      resolveQueueInitialScroll({ snapshot: null, currentIndex }),
      { kind: 'top' },
      `currentIndex=${currentIndex} 不是有效非负整数`
    );
  }
});
