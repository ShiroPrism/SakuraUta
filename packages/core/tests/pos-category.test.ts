/**
 * 词性展示色组（`PosCategory`）单元测试。
 *
 * 这是**展示派生口径**，与 `PosClass`（实词口径）/ `isRecallContentPos`（召回口径）
 * 刻意分开：颜色只挂在词性标签上，任何断言失败都不该通过改统计 SQL 或召回谓词来"修"。
 *
 * 重点守护两条跨词典事实：
 * - IPADIC 把 な-形容词写成 `名詞-形容動詞語幹`（首段坍缩为 名詞），必须靠**完整词性串**
 *   拦截，否则「静か」「綺麗」会被染成名词色；
 * - UniDic / Sudachi 的 `形状詞-*` 与 `形容詞-*` 同属形容詞系。
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { posCategory } from '../src/index.js';

test('posCategory：名詞 → noun（含 UniDic 细分与サ変接続）', () => {
  for (const pos of ['名詞-一般', '名詞-普通名詞-一般', '名詞-固有名詞-人名-一般', '名詞-サ変接続', '名詞']) {
    assert.equal(posCategory(pos), 'noun', `${pos} 应归名詞色组`);
  }
});

test('posCategory：動詞 → verb', () => {
  for (const pos of ['動詞-自立', '動詞-非自立', '動詞']) {
    assert.equal(posCategory(pos), 'verb', `${pos} 应归動詞色组`);
  }
});

test('posCategory：形容詞系 → adjective（含 IPADIC な-形容词首段坍缩与 UniDic 形状詞）', () => {
  for (const pos of [
    '形容詞-自立',
    // IPADIC な-形容词：首段是 名詞，只能靠完整词性串拦截
    '名詞-形容動詞語幹',
    '名詞-非自立-形容動詞語幹',
    // UniDic / SudachiDict
    '形状詞-一般',
    '形状詞-助動詞語幹',
    '形容動詞-一般'
  ]) {
    assert.equal(posCategory(pos), 'adjective', `${pos} 应归形容詞系色组`);
  }
});

test('posCategory：副詞 / 連体詞 → modifier', () => {
  // 連体詞 在 PosClass 下仍是 other（不在 CONTENT_POS_HEADS）；这里只升到 modifier。
  for (const pos of ['副詞-助詞類接続', '副詞', '連体詞']) {
    assert.equal(posCategory(pos), 'modifier', `${pos} 应归修饰色组`);
  }
});

test('posCategory：助詞 / 助動詞 → function', () => {
  for (const pos of ['助詞-格助詞-一般', '助詞-連体化', '助動詞', '助動詞-タ']) {
    assert.equal(posCategory(pos), 'function', `${pos} 应归付属語色组`);
  }
});

test('posCategory：构词成分不冒充名词（名詞-接尾 / 接頭詞 / 接頭辞 / 接尾辞）', () => {
  for (const pos of ['名詞-接尾-一般', '接頭詞-名詞接続', '接頭辞-一般', '接尾辞-名詞的']) {
    assert.equal(posCategory(pos), 'other', `${pos} 应归その他色组`);
  }
});

test('posCategory：接続詞・感動詞・記号・空白・兜底与空值一律归 other（展示残差）', () => {
  for (const pos of ['接続詞', '感動詞', '記号-一般', '補助記号-句点', '空白', 'unknown', 'SY', 'word']) {
    assert.equal(posCategory(pos), 'other', `${pos} 应归その他色组`);
  }
  assert.equal(posCategory(''), 'other');
  assert.equal(posCategory('   '), 'other', '纯空白 trim 后为空串 → other');
  assert.equal(posCategory(undefined), 'other');
  assert.equal(posCategory(null), 'other');
});

test('posCategory：与 PosClass 刻意不同源（着色口径不得回灌统计/召回口径）', () => {
  // 連体詞：PosClass=other、PosCategory=modifier —— 两者不合并的直接证据。
  assert.equal(posCategory('連体詞'), 'modifier');
  // な-形容词：PosClass=content、PosCategory=adjective。
  assert.equal(posCategory('名詞-形容動詞語幹'), 'adjective');
  // 名詞-接尾：仍是实词口径里的 content，但展示上归 other（构词成分）。
  assert.equal(posCategory('名詞-接尾-一般'), 'other');
});

test('posCategory：英语 Universal POS 映射到同一 5+中性色组', () => {
  for (const pos of ['NOUN', 'PROPN', 'PRON', 'NUM']) {
    assert.equal(posCategory(pos), 'noun', `${pos} → noun`);
  }
  assert.equal(posCategory('VERB'), 'verb');
  assert.equal(posCategory('ADJ'), 'adjective');
  assert.equal(posCategory('ADV'), 'modifier');
  for (const pos of ['AUX', 'DET', 'ADP', 'CCONJ', 'SCONJ', 'PART']) {
    assert.equal(posCategory(pos), 'function', `${pos} → function`);
  }
  for (const pos of ['INTJ', 'PUNCT', 'SYM', 'X']) {
    assert.equal(posCategory(pos), 'other', `${pos} → other`);
  }
});

test('posCategory：中文 Jieba 与韩语世宗词性映射到同一 5+中性色组', () => {
  for (const pos of ['n', 'nr', 'ns', 'r', 'm', 'NNG', 'NNP', 'NP', 'NR']) {
    assert.equal(posCategory(pos), 'noun', `${pos} → noun`);
  }
  for (const pos of ['v', 'vn', 'VV', 'VV+EP', 'XSV+EC']) {
    assert.equal(posCategory(pos), 'verb', `${pos} → verb`);
  }
  for (const pos of ['a', 'an', 'VA', 'VA+EP', 'XSA+ETM']) {
    assert.equal(posCategory(pos), 'adjective', `${pos} → adjective`);
  }
  for (const pos of ['d', 'MAG', 'MAJ', 'MM']) {
    assert.equal(posCategory(pos), 'modifier', `${pos} → modifier`);
  }
  for (const pos of ['uj', 'ul', 'p', 'c', 'JKS', 'JX', 'ETM', 'EF', 'VX']) {
    assert.equal(posCategory(pos), 'function', `${pos} → function`);
  }
  for (const pos of ['x', 'w', 'SY', 'SF', 'SL']) {
    assert.equal(posCategory(pos), 'other', `${pos} → other`);
  }
});
