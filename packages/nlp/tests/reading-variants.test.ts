/**
 * 查询候选读音扩展测试（跨形搜索：可愛い ↔ かわいい ↔ カワイイ）。
 * 纯函数，无词典依赖。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  expandKanaVariants,
  expandReadingCandidates,
  hiraganaToKatakana,
  katakanaToHiragana
} from '../src/reading-variants.js';

test('expandKanaVariants: 纯假名串返回另一脚本形', () => {
  assert.deepEqual(expandKanaVariants('かわいい'), ['カワイイ']);
  assert.deepEqual(expandKanaVariants('カワイイ'), ['かわいい']);
  assert.deepEqual(expandKanaVariants('いたい'), ['イタイ']);
  // 长音符保留
  assert.deepEqual(expandKanaVariants('コーヒー'), ['こーひー']);
});

test('expandKanaVariants: 非纯假名输入返回空（含汉字不做脚本转换）', () => {
  assert.deepEqual(expandKanaVariants('可愛い'), []);
  assert.deepEqual(expandKanaVariants('愛'), []);
  assert.deepEqual(expandKanaVariants('love'), []);
  assert.deepEqual(expandKanaVariants(''), []);
  assert.deepEqual(expandKanaVariants('  '), []);
});

test('hiraganaToKatakana / katakanaToHiragana: 逐字符脚本转换', () => {
  assert.equal(hiraganaToKatakana('わらう'), 'ワラウ');
  assert.equal(katakanaToHiragana('ワラウ'), 'わらう');
  // 非假名字符原样保留
  assert.equal(hiraganaToKatakana('愛してる'), '愛シテル');
  assert.equal(katakanaToHiragana('嗤ウ'), '嗤う');
});

test('expandReadingCandidates: ja token 的 reading + 假名变体', () => {
  const candidates = expandReadingCandidates([
    { surface: '可愛い', base: '可愛い', pos: '形容詞-自立', reading: 'かわいい', lang: 'ja' }
  ]);
  assert.deepEqual(candidates, ['かわいい', 'カワイイ']);
});

test('expandReadingCandidates: zh/ko 读音与无读音 token 不入候选', () => {
  const candidates = expandReadingCandidates([
    { surface: '梦', base: '梦', pos: '名詞', reading: 'meng4', lang: 'zh' },
    { surface: '사랑', base: '사랑', pos: 'NNG', reading: '사랑', lang: 'ko' },
    { surface: '嗤', base: '嗤', pos: '名詞-一般', lang: 'ja' }
  ]);
  assert.deepEqual(candidates, []);
});

test('expandReadingCandidates: 去重', () => {
  const candidates = expandReadingCandidates([
    { surface: 'かわいい', base: 'かわいい', pos: '形容詞-自立', reading: 'かわいい', lang: 'ja' },
    { surface: '可愛い', base: '可愛い', pos: '形容詞-自立', reading: 'かわいい', lang: 'ja' }
  ]);
  assert.deepEqual(candidates, ['かわいい', 'カワイイ']);
});
