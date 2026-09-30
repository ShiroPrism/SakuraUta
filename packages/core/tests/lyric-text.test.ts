/**
 * 歌词文字判定（ADR-0017）单元测试。
 *
 * 判定是入库与词频统计共用的单一口径，用例即口径的守护：
 *   - 标点/符号/空格/长音符/叠字符 → 非歌词文字
 *   - 词性记号类 → 非歌词内容（含 Lindera 把 ASCII 符号标成 名詞-サ変接続 的漏网形态）
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isLyricText, isLyricToken, isSymbolPos } from '../src/index.js';

test('isLyricText：假名/汉字/拉丁/数字均算歌词文字', () => {
  for (const text of ['愛', 'かわいい', 'コーヒー', 'LOVE', 'Ｂｕｂｅｅ', '１', '2025', '日々', '아일릿']) {
    assert.equal(isLyricText(text), true, `${JSON.stringify(text)} 应算歌词文字`);
  }
});

test('isLyricText：标点/符号/空格/纯长音符与叠字符不算', () => {
  for (const text of [
    '',
    ' ',
    '　',
    '。',
    '、',
    '：',
    '？',
    '！',
    '(',
    ')',
    '/',
    '♪',
    '☆',
    '…',
    '・',
    '＆',
    '→',
    'ー',
    'ーー',
    '々',
    'ーーー',
    ')/',
    '(《',
    '“',
    '】'
  ]) {
    assert.equal(isLyricText(text), false, `${JSON.stringify(text)} 不应算歌词文字`);
  }
});

test('isSymbolPos：记号/空白/symbol/ko-dic 符号 tag 命中，其他词性不命中', () => {
  for (const pos of [
    '記号',
    '記号-一般',
    '記号-括弧開',
    '記号-アルファベット',
    '補助記号-読点',
    '空白',
    'symbol',
    'SY',
    'SF',
    'SSO',
    'SSC',
    'SP'
  ]) {
    assert.equal(isSymbolPos(pos), true, `${pos} 应判为记号类`);
  }
  for (const pos of [
    '名詞-一般',
    '名詞-サ変接続',
    '動詞-自立',
    '助詞-格助詞-一般',
    'word',
    'SL',
    'NNG',
    'unknown',
    '',
    '  '
  ]) {
    assert.equal(isSymbolPos(pos), false, `${pos} 不应判为记号类`);
  }
  assert.equal(isSymbolPos(undefined), false);
  assert.equal(isSymbolPos(null), false);
});

test('isLyricToken：Lindera 给 ASCII 符号的 名詞-サ変接続 兜底词性必须被挡下', () => {
  // 实测回归：这几种 token 曾占据实词榜前列（「(」第 2 / 「)」第 4 / 「-」第 11）
  assert.equal(isLyricToken({ base: '(', pos: '名詞-サ変接続' }), false);
  assert.equal(isLyricToken({ base: ')', pos: '名詞-サ変接続' }), false);
  assert.equal(isLyricToken({ base: '-', pos: '名詞-サ変接続' }), false);
  assert.equal(isLyricToken({ base: '?', pos: '名詞-サ変接続' }), false);
  assert.equal(isLyricToken({ base: '♪', pos: '名詞-サ変接続' }), false);
  assert.equal(isLyricToken({ base: ')/', pos: '名詞-サ変接続' }), false);
  // 孤立长音符与叠字符：词性不是记号类，由字符层挡下
  assert.equal(isLyricToken({ base: 'ー', pos: '名詞-一般' }), false);
  assert.equal(isLyricToken({ base: '々', pos: '記号-一般' }), false);
  // 记号类词性下的字母：仍按记号口径排除
  assert.equal(isLyricToken({ base: 'A', pos: '記号-アルファベット' }), false);
  assert.equal(isLyricToken({ base: '。', pos: '記号-句点' }), false);
});

test('isLyricToken：真实歌词词条保留（含多语言与无词性占位）', () => {
  assert.equal(isLyricToken({ base: '愛', pos: '名詞-一般' }), true);
  assert.equal(isLyricToken({ base: 'コーヒー', pos: '名詞-一般' }), true);
  assert.equal(isLyricToken({ base: '日々', pos: '名詞-副詞可能' }), true);
  assert.equal(isLyricToken({ base: 'LOVE', pos: '名詞-固有名詞-組織' }), true);
  assert.equal(isLyricToken({ base: 'love', pos: 'word' }), true);
  assert.equal(isLyricToken({ base: '아일릿', pos: 'NNG' }), true);
  assert.equal(isLyricToken({ base: 'Bubee', pos: 'SL' }), true);
  // 两阶段入库的占位 token（pos=unknown）由调用方口径另行排除，不在此判定
  assert.equal(isLyricToken({ base: '嗤', pos: 'unknown' }), true);
});
