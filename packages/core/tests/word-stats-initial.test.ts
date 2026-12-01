/**
 * 词频统计首字归一与词性筛选谓词（ADR-0071）。
 *
 * 这里的断言是跨进程的：indexer 建派生表、search 汇总队列/单曲、renderer 首字弹窗
 * 都消费同一份函数。尤其要钉住「同音归并 ≠ 同行的第一个假名」——き 不能并到 か。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  WORD_STATS_EN_INITIALS,
  WORD_STATS_JA_INITIALS,
  WORD_STATS_KO_INITIALS,
  isWordStatsWordForLanguage,
  normalizeWordStatsInitial,
  posMatchesWordStatsFilter
} from '../src/index.js';

test('WORD_STATS_JA_INITIALS：46 个基本假名，无重复', () => {
  assert.equal(WORD_STATS_JA_INITIALS.length, 46);
  assert.equal(new Set(WORD_STATS_JA_INITIALS).size, 46);
  assert.deepEqual([...WORD_STATS_JA_INITIALS].slice(0, 5), ['あ', 'い', 'う', 'え', 'お']);
  assert.ok(WORD_STATS_JA_INITIALS.includes('を'));
  assert.ok(WORD_STATS_JA_INITIALS.includes('ん'));
});

test('WORD_STATS_EN_INITIALS：A-Z，无重复', () => {
  assert.equal(WORD_STATS_EN_INITIALS.length, 26);
  assert.equal(new Set(WORD_STATS_EN_INITIALS).size, 26);
  assert.equal(WORD_STATS_EN_INITIALS[0], 'A');
  assert.equal(WORD_STATS_EN_INITIALS[25], 'Z');
});

test('normalizeWordStatsInitial：日语按读音首字，同音归并但不同音不并', () => {
  assert.equal(normalizeWordStatsInitial('ja', '愛', 'あい'), 'あ');
  assert.equal(normalizeWordStatsInitial('ja', '噛む', 'かむ'), 'か');
  assert.equal(normalizeWordStatsInitial('ja', '危ない', 'あぶない'), 'あ');
  // 同音归并
  assert.equal(normalizeWordStatsInitial('ja', '鍵', 'かぎ'), 'か');
  assert.equal(normalizeWordStatsInitial('ja', '木', 'き'), 'き', 'き不得并到 か');
  assert.equal(normalizeWordStatsInitial('ja', '銀', 'ぎん'), 'き');
  assert.equal(normalizeWordStatsInitial('ja', '靴', 'くつ'), 'く');
  assert.equal(normalizeWordStatsInitial('ja', '紅', 'くれない'), 'く');
  assert.equal(normalizeWordStatsInitial('ja', '傘', 'かさ'), 'か');
  assert.equal(normalizeWordStatsInitial('ja', 'お茶', 'おちゃ'), 'お');
  assert.equal(normalizeWordStatsInitial('ja', '写真', 'しゃしん'), 'し');
  assert.equal(normalizeWordStatsInitial('ja', '若い', 'わかい'), 'わ');
  assert.equal(normalizeWordStatsInitial('ja', 'を', 'を'), 'を');
  assert.equal(normalizeWordStatsInitial('ja', 'ん', 'ん'), 'ん');
});

test('normalizeWordStatsInitial：半浊音/浊音/小写假名', () => {
  assert.equal(normalizeWordStatsInitial('ja', 'パン', 'パン'), 'は');
  assert.equal(normalizeWordStatsInitial('ja', 'ピアノ', 'ピアノ'), 'ひ');
  assert.equal(normalizeWordStatsInitial('ja', 'ぷ', 'ぷ'), 'ふ');
  assert.equal(normalizeWordStatsInitial('ja', 'ヴァイオリン', 'ヴァイオリン'), 'う');
  assert.equal(normalizeWordStatsInitial('ja', 'ゃ', 'ゃ'), 'や');
  assert.equal(normalizeWordStatsInitial('ja', 'っ', 'っ'), 'つ');
  assert.equal(normalizeWordStatsInitial('ja', 'ゎ', 'ゎ'), 'わ');
});

test('normalizeWordStatsInitial：非假名/空值归 other', () => {
  assert.equal(normalizeWordStatsInitial('ja', '123', ''), 'other');
  assert.equal(normalizeWordStatsInitial('ja', 'LOVE', ''), 'other');
  assert.equal(normalizeWordStatsInitial('ja', 'ー', 'ー'), 'other');
  assert.equal(normalizeWordStatsInitial('ja', '', ''), 'other');
  assert.equal(normalizeWordStatsInitial('ja', '　', ''), 'other');
});

test('normalizeWordStatsInitial：英语取词典形首字母，大小写不敏感', () => {
  assert.equal(normalizeWordStatsInitial('en', 'apple', ''), 'A');
  assert.equal(normalizeWordStatsInitial('en', 'Zebra', ''), 'Z');
  assert.equal(normalizeWordStatsInitial('en', 'éclair', ''), 'other');
  assert.equal(normalizeWordStatsInitial('en', '123', ''), 'other');
  assert.equal(normalizeWordStatsInitial('en', "'cause", ''), 'other');
  assert.equal(normalizeWordStatsInitial('en', '', ''), 'other');
});

test('posMatchesWordStatsFilter：日语与英语口径', () => {
  assert.equal(posMatchesWordStatsFilter('ja', '名詞-普通名詞-一般', 'content'), true);
  assert.equal(posMatchesWordStatsFilter('ja', '名詞-普通名詞-一般', 'noun'), true);
  assert.equal(posMatchesWordStatsFilter('ja', '動詞-自立', 'verb'), true);
  // 既有 adjective 口径只认 形容詞 前缀；形状詞 属于 content 口径，但不是独立 adjective 档。
  // 本次不改统计口径，因此这里刻意保持 false（ADR-0013 / ADR-0071）。
  assert.equal(posMatchesWordStatsFilter('ja', '形状詞-一般', 'content'), true);
  assert.equal(posMatchesWordStatsFilter('ja', '形状詞-一般', 'adjective'), false);
  assert.equal(posMatchesWordStatsFilter('ja', '助詞-格助詞', 'content'), false);
  assert.equal(posMatchesWordStatsFilter('ja', '助詞-格助詞', 'all'), true);
  assert.equal(posMatchesWordStatsFilter('ja', 'unknown', 'all'), true);
  assert.equal(posMatchesWordStatsFilter('ja', '', 'all'), false);

  assert.equal(posMatchesWordStatsFilter('en', 'NOUN', 'noun'), true);
  assert.equal(posMatchesWordStatsFilter('en', 'PROPN', 'noun'), true);
  assert.equal(posMatchesWordStatsFilter('en', 'PRON', 'content'), false);
  assert.equal(posMatchesWordStatsFilter('en', 'NUM', 'content'), false);
  assert.equal(posMatchesWordStatsFilter('en', 'PRON', 'all'), true);
  assert.equal(posMatchesWordStatsFilter('en', 'VERB', 'verb'), true);
  assert.equal(posMatchesWordStatsFilter('en', 'ADJ', 'adjective'), true);
  assert.equal(posMatchesWordStatsFilter('en', 'ADV', 'adverb'), true);
  assert.equal(posMatchesWordStatsFilter('en', 'PUNCT', 'content'), false);
});

test('isWordStatsWordForLanguage：日语统计词必须含日文字符，纯数字例外', () => {
  for (const word of ['愛', 'コーヒー', '漢字', '123', '２０２４', '愛LOVE', '東京AHEAD']) {
    assert.equal(isWordStatsWordForLanguage('ja', word), true, `${word} 应进入日语统计`);
  }
  for (const word of ['ADAMAS', 'I', 'LOVE', 'ABC123', '사랑', 'ー', '・', 'ヽ', 'ヾ', '゠', '']) {
    assert.equal(isWordStatsWordForLanguage('ja', word), false, `${word} 不应进入日语统计`);
  }
});

test('isWordStatsWordForLanguage：英语统计词必须含拉丁字母且不含日/韩文字', () => {
  for (const word of ['apple', 'A to Z', 'AHEAD', 'apple123', 'café']) {
    assert.equal(isWordStatsWordForLanguage('en', word), true, `${word} 应进入英语统计`);
  }
  for (const word of ['123', '２０２４', '愛', 'かな', '사랑', '・', '']) {
    assert.equal(isWordStatsWordForLanguage('en', word), false, `${word} 不应进入英语统计`);
  }
});

test('WORD_STATS_KO_INITIALS 与中韩首字归一、词性筛选及语言归属', () => {
  assert.equal(WORD_STATS_KO_INITIALS.length, 14);
  assert.equal(normalizeWordStatsInitial('zh', '城市', 'chéng shì'), 'C');
  assert.equal(normalizeWordStatsInitial('zh', '爱', 'ài'), 'A');
  assert.equal(normalizeWordStatsInitial('zh', '最怕', ''), 'other');

  assert.equal(normalizeWordStatsInitial('ko', '사랑하다', ''), 'ㅅ');
  assert.equal(normalizeWordStatsInitial('ko', '떨리다', ''), 'ㄷ', '双辅音 ㄸ 应归入 ㄷ');
  assert.equal(normalizeWordStatsInitial('ko', '사랑', ''), 'ㅅ');
  assert.equal(normalizeWordStatsInitial('ko', '까만', ''), 'ㄱ', '双辅音 ㄲ 应归入 ㄱ');
  assert.equal(normalizeWordStatsInitial('ko', '123', ''), 'other');

  assert.equal(posMatchesWordStatsFilter('zh', 'n', 'noun'), true);
  assert.equal(posMatchesWordStatsFilter('zh', 'ns', 'noun'), true);
  assert.equal(posMatchesWordStatsFilter('zh', 'r', 'content'), false);
  assert.equal(posMatchesWordStatsFilter('zh', 'm', 'content'), false);
  assert.equal(posMatchesWordStatsFilter('zh', 'uj', 'content'), false);
  assert.equal(posMatchesWordStatsFilter('zh', 'v', 'verb'), true);

  assert.equal(posMatchesWordStatsFilter('ko', 'NNG', 'noun'), true);
  assert.equal(posMatchesWordStatsFilter('ko', 'VV+EP', 'verb'), true);
  assert.equal(posMatchesWordStatsFilter('ko', 'XSV+EC', 'verb'), true);
  assert.equal(posMatchesWordStatsFilter('ko', 'VA+EP', 'adjective'), true);
  assert.equal(posMatchesWordStatsFilter('ko', 'MAG', 'adverb'), true);
  assert.equal(posMatchesWordStatsFilter('ko', 'NP', 'content'), false);
  assert.equal(posMatchesWordStatsFilter('ko', 'VX', 'content'), false);

  assert.equal(isWordStatsWordForLanguage('zh', '城市'), true);
  assert.equal(isWordStatsWordForLanguage('zh', '愛'), true);
  assert.equal(isWordStatsWordForLanguage('zh', '東京'), true);
  assert.equal(isWordStatsWordForLanguage('zh', '食べる'), false);
  assert.equal(isWordStatsWordForLanguage('zh', 'love'), false);
  assert.equal(isWordStatsWordForLanguage('zh', '123'), false);

  assert.equal(isWordStatsWordForLanguage('ko', '사랑하다'), true);
  assert.equal(isWordStatsWordForLanguage('ko', 'logic'), false);
  assert.equal(isWordStatsWordForLanguage('ko', '123'), false);
});
