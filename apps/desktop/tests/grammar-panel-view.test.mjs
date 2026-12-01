/**
 * 段落解析面板的浏览位置跨卸载保留与跨曲连续性。
 *
 * 页签切换 / 关闭播放面板会卸载面板，详情页不能被踢回一级列表；
 * 跨曲切换保留「一级列表 / 详情」视图态，详情态清除旧 `blockId` 以便目标曲目从第 1 段开始。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readGrammarPanelView, writeGrammarPanelView } from '../src/renderer/composables/useGrammarPanelView.ts';

test('初始 / 无身份时返回一级列表', () => {
  assert.deepEqual(readGrammarPanelView('song-a'), { view: 'overview', blockId: null });
  assert.deepEqual(readGrammarPanelView(null), { view: 'overview', blockId: null });
});

test('同一分析身份恢复原块；跨曲保留详情视图态并置空 blockId', () => {
  writeGrammarPanelView('song-a', 'detail', 'block-1');
  assert.deepEqual(readGrammarPanelView('song-a'), { view: 'detail', blockId: 'block-1' });
  assert.deepEqual(readGrammarPanelView('song-b'), { view: 'detail', blockId: null });
  assert.deepEqual(readGrammarPanelView(null), { view: 'overview', blockId: null });
});

test('新身份写入后覆盖旧快照，并延续当前视图态', () => {
  writeGrammarPanelView('song-b', 'detail', 'block-2');
  assert.deepEqual(readGrammarPanelView('song-b'), { view: 'detail', blockId: 'block-2' });
  assert.deepEqual(readGrammarPanelView('song-a'), { view: 'detail', blockId: null });
});

test('回到一级列表也会被记住，并在跨曲时维持一级列表', () => {
  writeGrammarPanelView('song-b', 'overview', null);
  assert.deepEqual(readGrammarPanelView('song-b'), { view: 'overview', blockId: null });
  assert.deepEqual(readGrammarPanelView('song-a'), { view: 'overview', blockId: null });
});
