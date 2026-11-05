/**
 * 全局播放面板队列滚动记忆（0.64.0）：
 * 按队列世代 + 模式保存 scrollTop / renderLimit；新队列使用新 key，旧 key 被淘汰。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readQueueScroll, writeQueueScroll } from '../src/renderer/utils/queueScrollMemory.ts';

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
