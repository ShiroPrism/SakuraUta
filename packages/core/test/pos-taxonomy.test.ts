/**
 * 词性口径（ADR-0013 / ADR-0020）单元测试。
 *
 * 这些用例是**跨分词词典**的守护：换词典时词性串会变（最典型是
 * な-形容词从 IPADIC 的 `名詞-形容動詞語幹` 变成 UniDic/SudachiDict 的
 * `形状詞-*`），但「它是不是实词」的答案必须不变。
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyPos, isContentPos, posHead } from '../src/index.js';

test('posHead：取首个 `-` 前的段，空值返回空串', () => {
  assert.equal(posHead('名詞-普通名詞-一般'), '名詞');
  assert.equal(posHead('形状詞-一般'), '形状詞');
  assert.equal(posHead('助詞-格助詞-一般'), '助詞');
  assert.equal(posHead('名詞'), '名詞');
  assert.equal(posHead(''), '');
  assert.equal(posHead(undefined), '');
  assert.equal(posHead(null), '');
});

test('classifyPos：实词（含 IPADIC 与 UniDic/SudachiDict 两种体系）', () => {
  // IPADIC 体系
  assert.equal(classifyPos('名詞-一般'), 'content');
  assert.equal(classifyPos('名詞-サ変接続'), 'content');
  assert.equal(classifyPos('動詞-自立'), 'content');
  assert.equal(classifyPos('形容詞-自立'), 'content');
  assert.equal(classifyPos('副詞-助詞類接続'), 'content');
  // IPADIC 的 な-形容词：首段是 名詞
  assert.equal(classifyPos('名詞-形容動詞語幹'), 'content');
  // UniDic / SudachiDict 的 な-形容词：首段是 形状詞（换词典不得漏掉）
  assert.equal(classifyPos('形状詞-一般'), 'content');
  assert.equal(classifyPos('形状詞-助動詞語幹'), 'content');
  // UniDic 的名词细分
  assert.equal(classifyPos('名詞-普通名詞-一般'), 'content');
});

test('classifyPos：语法词', () => {
  for (const pos of ['助詞-格助詞-一般', '助詞-連体化', '助動詞', '助動詞-タ']) {
    assert.equal(classifyPos(pos), 'particle', `${pos} 应判为语法词`);
  }
});

test('classifyPos：符号、空白、兜底与空值一律归「其他」，不得误判为实词', () => {
  for (const pos of [
    '補助記号-句点',
    '補助記号-括弧開',
    '記号-一般',
    '空白',
    'unknown',
    '連体詞',
    '接続詞',
    '感動詞',
    'SY',
    'word',
    ''
  ]) {
    assert.equal(classifyPos(pos), 'other', `${pos} 应归为其他`);
  }
  assert.equal(classifyPos(undefined), 'other');
  assert.equal(classifyPos(null), 'other');
});

test('isContentPos：跨词典一致性——な-形容词在两种体系下都必须为 true', () => {
  // 实测回归：这三个词在 UniDic 下为 形状詞-一般，旧口径（只认 名詞/動詞/形容詞/形容動詞/副詞）
  // 会把它们全部漏掉，同时漏出词频统计与前端三级分类。
  assert.equal(isContentPos('形状詞-一般'), true);
  assert.equal(isContentPos('名詞-形容動詞語幹'), true);
  // 反向：符号与语法词不得被吃进实词口径
  assert.equal(isContentPos('補助記号-読点'), false);
  assert.equal(isContentPos('助詞-格助詞-一般'), false);
});
