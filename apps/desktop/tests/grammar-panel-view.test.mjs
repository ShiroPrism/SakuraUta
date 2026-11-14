/**
 * 段落解析面板的浏览位置跨卸载保留（同一次分析内）。
 *
 * 页签切换 / 关闭播放面板会卸载面板，详情页不能被踢回一级列表；
 * 换歌（分析身份变化）必须回到一级列表。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readGrammarPanelView, writeGrammarPanelView } from '../src/renderer/composables/useGrammarPanelView.ts';

test('初始 / 无身份时返回一级列表', () => {
  assert.deepEqual(readGrammarPanelView('song-a'), { view: 'overview', blockId: null });
  assert.deepEqual(readGrammarPanelView(null), { view: 'overview', blockId: null });
});

test('同一分析身份恢复详情；换身份回到一级列表', () => {
  writeGrammarPanelView('song-a', 'detail', 'block-1');
  assert.deepEqual(readGrammarPanelView('song-a'), { view: 'detail', blockId: 'block-1' });
  assert.deepEqual(readGrammarPanelView('song-b'), { view: 'overview', blockId: null });
  assert.deepEqual(readGrammarPanelView(null), { view: 'overview', blockId: null });
});

test('新身份写入后覆盖旧快照', () => {
  writeGrammarPanelView('song-b', 'detail', 'block-2');
  assert.deepEqual(readGrammarPanelView('song-b'), { view: 'detail', blockId: 'block-2' });
  assert.deepEqual(readGrammarPanelView('song-a'), { view: 'overview', blockId: null });
});

test('回到一级列表也会被记住', () => {
  writeGrammarPanelView('song-b', 'overview', null);
  assert.deepEqual(readGrammarPanelView('song-b'), { view: 'overview', blockId: null });
});
