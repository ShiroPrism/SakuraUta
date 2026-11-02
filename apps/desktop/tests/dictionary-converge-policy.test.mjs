/**
 * 词典下载完成后的收敛判定（11-02 Stage 4 / ADR-0020）。
 *
 * 只测纯函数：真正的重载与后台链由 `apiServer` 组合（需要 Electron 与索引族），
 * 但「什么时候**不该**补 enrich」这三条口径是本次最容易静默写错的地方 ——
 * 错一次就会把两套词典口径混进同一个索引库，且不会报错。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { shouldConvergeAfterDictionaryInstall } from '../src/main/services/dictionaryConvergePolicy.ts';

const decide = (installedId, rebuildRequired, currentJaDictKind) =>
  shouldConvergeAfterDictionaryInstall({ installedId, rebuildRequired, currentJaDictKind });

test('ko / zh 下载：无待重建时排收敛（此前被跳过的韩/中行才拿得到真 token）', () => {
  assert.equal(decide('ko-dic', false, 'ipadic'), true);
  assert.equal(decide('cc-cedict', false, 'unidic'), true);
});

test('当前生效的日语词典下载：排收敛（缺失补齐后日文行才可富化）', () => {
  assert.equal(decide('ipadic', false, 'ipadic'), true);
  assert.equal(decide('unidic', false, 'unidic'), true);
});

test('下载未生效的日语词典：只重载，不碰索引口径', () => {
  assert.equal(decide('unidic', false, 'ipadic'), false);
  assert.equal(decide('ipadic', false, 'unidic'), false);
  assert.equal(decide('sudachidict', false, 'ipadic'), false);
  assert.equal(decide('ipadic-neologd', false, 'ipadic'), false);
});

test('存在待重建的日语切换：一律不排（enrich 走 desired、查询侧走 effective 会错配）', () => {
  for (const id of ['ipadic', 'unidic', 'sudachidict', 'ko-dic', 'cc-cedict']) {
    assert.equal(decide(id, true, 'ipadic'), false, `${id} 在待重建期间不得排收敛`);
  }
  // effective 仍是 ipadic、desired 已是 unidic：连下载目标词典本身也不排。
  assert.equal(decide('unidic', true, 'ipadic'), false);
});
