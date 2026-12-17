/**
 * 歌词文字判定（ADR-0017）单元测试。
 *
 * 判定是入库与词频统计共用的单一口径，用例即口径的守护：
 *   - 标点/符号/空格/长音符/叠字符 → 非歌词文字
 *   - 词性记号类 → 非歌词内容（含 Lindera 把 ASCII 符号标成 名詞-サ変接続 的漏网形态）
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyTimedLyricLines,
  findTokenTargetRanges,
  isLyricText,
  isLyricToken,
  isSymbolPos
} from '../src/index.js';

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
    'PUNCT',
    'SYM',
    'SY',
    'SF',
    'SSO',
    'SSC',
    'SP',
    'x',
    'w'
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
  assert.equal(isLyricToken({ base: 'love', pos: 'VERB' }), true);
  assert.equal(isLyricToken({ base: '.', pos: 'PUNCT' }), false);
  assert.equal(isLyricToken({ base: '$', pos: 'SYM' }), false);
  assert.equal(isLyricToken({ base: '아일릿', pos: 'NNG' }), true);
  assert.equal(isLyricToken({ base: 'Bubee', pos: 'SL' }), true);
  // 两阶段入库的占位 token（pos=unknown）由调用方口径另行排除，不在此判定
  assert.equal(isLyricToken({ base: '嗤', pos: 'unknown' }), true);
});

test('findTokenTargetRanges：词典形命中活用形 token', () => {
  const tokens = [
    { surface: '彼', base: '彼' },
    { surface: 'が', base: 'が' },
    { surface: '掻き鳴らせ', base: '掻き鳴らす' }
  ];

  assert.deepEqual(findTokenTargetRanges(tokens, '掻き鳴らす'), [{ from: 2, to: 2 }]);
});

test('findTokenTargetRanges：连续多 token 的词典形拼接命中整段', () => {
  const tokens = [
    { surface: '彼', base: '彼' },
    { surface: 'が', base: 'が' },
    { surface: '気', base: '気' },
    { surface: 'に', base: 'に' },
    { surface: 'なる', base: 'なる' }
  ];

  assert.deepEqual(findTokenTargetRanges(tokens, '気になる'), [{ from: 2, to: 4 }]);
});

test('findTokenTargetRanges：词典形全部未命中时按表面形拼接兜底', () => {
  const tokens = [
    { surface: '走った', base: '走る' },
    { surface: '。', base: '。' }
  ];

  assert.deepEqual(findTokenTargetRanges(tokens, '走った'), [{ from: 0, to: 0 }]);

  const multiToken = [
    { surface: '気', base: '別語' },
    { surface: 'になる', base: '別語' }
  ];
  assert.deepEqual(findTokenTargetRanges(multiToken, '気になる'), [{ from: 0, to: 1 }]);
});

test('findTokenTargetRanges：重复出现全部返回，空目标与未命中返回空数组', () => {
  const tokens = [
    { surface: '猫', base: '猫' },
    { surface: 'と', base: 'と' },
    { surface: '猫', base: '猫' }
  ];

  assert.deepEqual(findTokenTargetRanges(tokens, '猫'), [
    { from: 0, to: 0 },
    { from: 2, to: 2 }
  ]);
  assert.deepEqual(findTokenTargetRanges(tokens, ''), []);
  assert.deepEqual(findTokenTargetRanges(tokens, '犬'), []);
  assert.deepEqual(findTokenTargetRanges([], '猫'), []);
});

test('classifyTimedLyricLines：日文正文与中文译文按时间戳分组', () => {
  const japanese = { time: 70.37, rawText: '指の混ざり 頬の香り' };
  const chinese = { time: 70.37, rawText: '指尖的交缠 脸颊的清香' };
  const next = { time: 74.1, rawText: '次の行' };

  const result = classifyTimedLyricLines([japanese, chinese, next]);

  assert.deepEqual(result.text, [japanese, next]);
  assert.deepEqual(result.translation, [chinese]);
});

test('classifyTimedLyricLines：第 1 条正文、其余译文（毫秒键合并浮点尾差）', () => {
  const first = { time: 1, rawText: '汉字正文' };
  const second = { time: 1, rawText: '中文翻译' };
  const third = { time: 1.0004, rawText: '另一条同组行' };

  const result = classifyTimedLyricLines([first, second, third]);

  assert.deepEqual(result.text, [first]);
  assert.deepEqual(result.translation, [second, third]);
});

test('classifyTimedLyricLines：硬性口径 —— 第 1 条正文、其余译文（含假名也按位置）', () => {
  const noKana = { time: 2, rawText: '译文' };
  const firstKana = { time: 2, rawText: 'かなの行' };
  const secondKana = { time: 2, rawText: 'もう一つのかな' };

  // 第 1 条即使在字面上不像“日语正文”，仍是正文；第 2 条起一律译文。
  const result = classifyTimedLyricLines([noKana, firstKana, secondKana]);

  assert.deepEqual(result.text, [noKana]);
  assert.deepEqual(result.translation, [firstKana, secondKana]);
});

test('classifyTimedLyricLines：含假名的中文译文仍判为译文（网易云真实形态）', () => {
  const japanese = { time: 45.482, rawText: '希代の鬼才の素敵なこの大・天・才！' };
  const chinese = { time: 45.482, rawText: '绝代的鬼才的极好的我这个大・天・才！Get on!' };

  const result = classifyTimedLyricLines([japanese, chinese]);

  assert.deepEqual(result.text, [japanese]);
  assert.deepEqual(result.translation, [chinese], '中文译文含 の/この 也不能被当作正文');
});

test('classifyTimedLyricLines：空输入与单行纯汉字日文保持正文', () => {
  const pureKanji = { time: 3, rawText: '蟻!? 梨!?' };

  assert.deepEqual(classifyTimedLyricLines([]), { text: [], translation: [] });
  assert.deepEqual(classifyTimedLyricLines([pureKanji]), { text: [pureKanji], translation: [] });
});

test('classifyTimedLyricLines：跨时间戳乱序不影响组内判定，输出保持输入顺序', () => {
  const later = { time: 9, rawText: '後の行' };
  const translation = { time: 5, rawText: '译文' };
  const japanese = { time: 5, rawText: '日本語' };

  // 组内顺序由调用方按时间/入库 id 排好；本函数只负责同组角色判定。
  const result = classifyTimedLyricLines([later, japanese, translation]);

  assert.deepEqual(result.text, [later, japanese]);
  assert.deepEqual(result.translation, [translation]);
});
