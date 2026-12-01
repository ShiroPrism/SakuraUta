/**
 * 词性口径（ADR-0013 / ADR-0020）单元测试。
 *
 * 这些用例是**跨分词词典**的守护：换词典时词性串会变（最典型是
 * な-形容词从 IPADIC 的 `名詞-形容動詞語幹` 变成 UniDic/SudachiDict 的
 * `形状詞-*`），但「它是不是实词」的答案必须不变。
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ENGLISH_CONTENT_POS_HEADS,
  ENGLISH_NOUN_POS_HEADS,
  WORD_STATS_POS_HEADS,
  classifyPos,
  isContentPos,
  isRecallContentPos,
  isSymbolPos,
  posHead
} from '../src/index.js';

test('posHead：取首个 `-` 或 `+` 前的段，空值返回空串', () => {
  assert.equal(posHead('名詞-普通名詞-一般'), '名詞');
  assert.equal(posHead('形状詞-一般'), '形状詞');
  assert.equal(posHead('助詞-格助詞-一般'), '助詞');
  assert.equal(posHead('VV+EP'), 'VV');
  assert.equal(posHead('XSV+EP+EC'), 'XSV');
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
  // Universal POS（英语）：默认实词口径不含 PRON / NUM
  for (const pos of ['NOUN', 'PROPN', 'VERB', 'ADJ', 'ADV']) {
    assert.equal(classifyPos(pos), 'content', `${pos} 应判为实词`);
  }
  for (const pos of ['PRON', 'NUM']) {
    assert.equal(classifyPos(pos), 'other', `${pos} 不属于默认实词口径`);
  }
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
    'AUX',
    'DET',
    'ADP',
    'CCONJ',
    'SCONJ',
    'PART',
    'PUNCT',
    'SYM',
    'INTJ',
    'X',
    'PRON',
    'NUM',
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
  assert.equal(isContentPos('NOUN'), true);
  assert.equal(isContentPos('PROPN'), true);
  assert.equal(isContentPos('PRON'), false);
  assert.equal(isContentPos('NUM'), false);
  assert.equal(isContentPos('AUX'), false);
});

test('WORD_STATS_POS_HEADS：英语默认实词排除 PRON/NUM，名词含专有名词', () => {
  assert.deepEqual([...ENGLISH_CONTENT_POS_HEADS], ['NOUN', 'PROPN', 'VERB', 'ADJ', 'ADV']);
  assert.deepEqual([...ENGLISH_NOUN_POS_HEADS], ['NOUN', 'PROPN']);
  assert.deepEqual([...WORD_STATS_POS_HEADS.en.content], ['NOUN', 'PROPN', 'VERB', 'ADJ', 'ADV']);
  assert.deepEqual([...WORD_STATS_POS_HEADS.en.noun], ['NOUN', 'PROPN']);
  assert.deepEqual([...WORD_STATS_POS_HEADS.en.verb], ['VERB']);
  assert.deepEqual([...WORD_STATS_POS_HEADS.en.adjective], ['ADJ']);
  assert.deepEqual([...WORD_STATS_POS_HEADS.en.adverb], ['ADV']);
  assert.ok(!WORD_STATS_POS_HEADS.en.content.includes('PRON'));
  assert.ok(!WORD_STATS_POS_HEADS.en.content.includes('NUM'));
});

// ---------------------------------------------------------------------------
// isRecallContentPos —— 召回口径（ADR-0039）
//
// 与 isContentPos（词频统计口径）是**两条刻意并存的规则**：排除式 vs 包含式。
// 本组用例钉住「desktop 本地 isContentTokenPos 原样搬入 core」的零行为改变，
// 以及三步语义（trim → 空串 false → 排除 助詞/助動詞/記号 前缀）。
// ---------------------------------------------------------------------------

test('isRecallContentPos：排除 助詞 / 助動詞 / 記号（前缀匹配，含子类型）', () => {
  for (const pos of ['助詞-格助詞-一般', '助詞-接続助詞', '助詞-連体化', '助動詞', '助動詞-タ', '記号-一般', '記号']) {
    assert.equal(isRecallContentPos(pos), false, `${pos} 应被排除`);
  }
});

test('isRecallContentPos：放行实词与「其他」类（与 isContentPos 的包含式口径刻意不同）', () => {
  for (const pos of [
    '名詞-一般',
    '名詞-サ変接続',
    '動詞-自立',
    '動詞-非自立',
    '形容詞-自立',
    '形状詞-一般',
    '副詞-助詞類接続',
    // 排除式规则放行、而 isContentPos 会排除的三类 —— 合并两个谓词会静默改变召回：
    'unknown',
    '接続詞',
    '感動詞'
  ]) {
    assert.equal(isRecallContentPos(pos), true, `${pos} 应放行`);
  }
  for (const pos of ['NOUN', 'PROPN', 'PRON', 'NUM', 'VERB', 'ADJ', 'ADV']) {
    assert.equal(isRecallContentPos(pos), true, `${pos} 英语实词应放行`);
  }
  // 对照：同一输入在词频统计口径下的答案不同（两个谓词不可合并的直接证据）
  assert.equal(isContentPos('unknown'), false);
  assert.equal(isContentPos('接続詞'), false);
  assert.equal(isContentPos('感動詞'), false);
});

test('isRecallContentPos：空/缺失词性返回 false（搬迁三步中的第②步，丢了会放行 pos 缺失 token）', () => {
  assert.equal(isRecallContentPos(''), false);
  assert.equal(isRecallContentPos('   '), false, '纯空白 trim 后为空串 → false');
  assert.equal(isRecallContentPos(undefined), false);
  assert.equal(isRecallContentPos(null), false);
});

test('isRecallContentPos：已知债务 Q27 —— UniDic 标点/symbol 类当前**不被排除**（有意为之，勿"顺手修"）', () => {
  // 排除式规则只认 記号 前缀，因此 UniDic 的 補助記号 / 空白 与引擎 symbol 类会漏进候选。
  // 修它 = 改变 UniDic 下的召回，落在「不改变搜索行为」禁区（09-30-arch-closure Q27 记债）。
  // 本用例把现状钉成「有意为之」：若未来裁决要修，必须连同 golden（tests/check-search-recall.mjs）一起显式变更。
  for (const pos of ['補助記号-句点', '補助記号-読点', '空白', 'symbol']) {
    assert.equal(isRecallContentPos(pos), true, `${pos} 当前放行（已知债务 Q27）`);
  }
  // 对照：core 的符号口径 isSymbolPos 覆盖了这些（召回口径刻意不采用它）
  assert.equal(isSymbolPos('補助記号-句点'), true);
});

test('isRecallContentPos：英语 UPOS 功能词与标点不进入候选', () => {
  for (const pos of ['AUX', 'DET', 'ADP', 'CCONJ', 'SCONJ', 'PART', 'PUNCT', 'SYM']) {
    assert.equal(isRecallContentPos(pos), false, `${pos} 应被排除`);
  }
});

test('isRecallContentPos：中文虚词/标点与韩语纯助词/词尾/标点不进入候选', () => {
  for (const pos of ['uj', 'ul', 'y', 'p', 'c', 'x', 'w', 'JKS', 'EF', 'EP+EF', 'VX+EC', 'SY', 'SF']) {
    assert.equal(isRecallContentPos(pos), false, `${pos} 应被排除`);
  }
  for (const pos of ['n', 'v', 'a', 'd', 'ns', 'NNG', 'VV', 'VV+EP', 'VV+ETM', 'XSV+EC', 'VA+EP', 'MAG', 'NP+JKO']) {
    assert.equal(isRecallContentPos(pos), true, `${pos} 应放行`);
  }
});
