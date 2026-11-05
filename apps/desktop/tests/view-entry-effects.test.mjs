/**
 * 顶层视图进入副作用（0.64.0）：
 * 进入 folders 不再复位展开态；tokenize 仍刷新词典选项，word-stats 仍触发加载。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nextTick, ref } from 'vue';
import { useViewEntryEffects } from '../src/renderer/composables/useViewEntryEffects.ts';

test('进入 folders 无副作用；tokenize / word-stats 仍触发各自刷新', async () => {
  const currentView = ref('library');
  let tokenizeRefreshes = 0;
  let wordStatsEnters = 0;

  useViewEntryEffects({
    currentView,
    loadTokenizerPreviewOptions: () => {
      tokenizeRefreshes += 1;
    },
    enterWordStatsView: () => {
      wordStatsEnters += 1;
    }
  });

  currentView.value = 'folders';
  await nextTick();
  assert.equal(tokenizeRefreshes, 0);
  assert.equal(wordStatsEnters, 0, 'folders 进入不得触发任何副作用（展开态不再复位）');

  currentView.value = 'tokenize';
  await nextTick();
  assert.equal(tokenizeRefreshes, 1);

  currentView.value = 'word-stats';
  await nextTick();
  assert.equal(wordStatsEnters, 1);
});
