/**
 * 词典下载完成后的收敛判定（ADR-0020 / ADR-0057）。
 *
 * 只测纯函数：真正的重载与后台链由 `apiServer` 组合（需要 Electron 与索引族），
 * 但「什么时候**不该**补 enrich」这几条口径是最容易静默写错的地方 ——
 * 错一次就会把两套词典口径混进同一个索引库，且不会报错。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { shouldConvergeAfterDictionaryInstall } from '../src/main/services/dictionaryConvergePolicy.ts';

const decide = (installedId, overrides = {}) =>
  shouldConvergeAfterDictionaryInstall({
    installedId,
    jaRebuildRequired: false,
    zhRebuildRequired: false,
    currentJaDictKind: 'ipadic',
    currentZhDictKind: 'cc-cedict',
    ...overrides
  });

test('ko 下载：安装即生效，排收敛', () => {
  assert.equal(decide('ko-dic'), true);
});

test('当前生效的 ja / zh 词典下载：排收敛（缺失补齐后对应语言才可富化）', () => {
  assert.equal(decide('ipadic'), true);
  assert.equal(decide('unidic', { currentJaDictKind: 'unidic' }), true);
  assert.equal(decide('cc-cedict'), true);
  assert.equal(decide('jieba', { currentZhDictKind: 'jieba' }), true);
});

test('下载未生效的 ja / zh 词典：只重载，不碰索引口径', () => {
  assert.equal(decide('unidic'), false);
  assert.equal(decide('sudachidict'), false);
  assert.equal(decide('ipadic-neologd'), false);
  assert.equal(decide('jieba'), false, '未选中的中文词典不得触发收敛');
});

test('存在待重建的 ja / zh 切换：一律不排（enrich 走 desired、查询侧走 effective 会错配）', () => {
  for (const id of ['ipadic', 'unidic', 'sudachidict', 'ko-dic', 'cc-cedict', 'jieba']) {
    assert.equal(decide(id, { jaRebuildRequired: true }), false, `${id} 在日语待重建期间不得排收敛`);
    assert.equal(decide(id, { zhRebuildRequired: true }), false, `${id} 在中文待重建期间不得排收敛`);
  }
});

test('未知词典 id：不排', () => {
  assert.equal(decide('klingon'), false);
});
