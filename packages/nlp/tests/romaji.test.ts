/**
 * 句级罗马音**按分词**口径（`buildPerTokenRomajiText`，ADR-0033）。
 *
 * ⚠️ 与滚动歌词的**逐假名单位**口径（`formatKanaAsSpacedRomaji`）刻意不同源：
 * 两条口径各自服务一块面板，别为了"统一"改其中一条。本文件只锁分词面板这一条。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildJapaneseTokenRomaji,
  buildPerTokenRomajiText,
  containsJapaneseScript,
  formatKanaAsSpacedRomaji
} from '../src/romaji.js';

test('buildPerTokenRomajiText: 每个 token 整词转换，单空格连接', () => {
  assert.equal(
    buildPerTokenRomajiText([
      { surface: '心配', reading: 'シンパイ' },
      { surface: 'し', reading: 'シ' },
      { surface: 'て', reading: 'テ' }
    ]),
    'shinpai shi te'
  );
});

test('buildPerTokenRomajiText: 促音随整词口径（不是逐假名）', () => {
  assert.equal(buildPerTokenRomajiText([{ surface: 'がっこう', reading: 'ガッコウ' }]), 'gakkou');
});

/**
 * 长音符 `ー`：**不做 `toHiragana`** 才能拿到双写元音。
 *
 * wanakana 只在**片假名**阶段吃长音 —— `toRomaji('コーヒー') === 'koohii'`，
 * 而 `toRomaji('こーひー') === 'ko-hi-'`。库里读到的 reading 是**平假名**
 * （`lindera-analyzer` 做过 `katakanaToHiragana`），所以真实数据会走下面第二条断言；
 * 但两条都必须与 token 卡片那行 `toRomajiFromKana(reading)` 完全同源（那是硬要求）。
 */
test('buildPerTokenRomajiText: 长音符在片假名读音下双写元音', () => {
  assert.equal(buildPerTokenRomajiText([{ surface: 'コーヒー', reading: 'コーヒー' }]), 'koohii');
});

test('buildPerTokenRomajiText: 平假名读音的长音符输出 `-`（与 token 卡片同源，不是分叉）', () => {
  assert.equal(buildPerTokenRomajiText([{ surface: 'コーヒー', reading: 'こーひー' }]), 'ko-hi-');
});

test('buildPerTokenRomajiText: 纯标点/长音符 token 被跳过，不占位不产生空空格', () => {
  assert.equal(buildPerTokenRomajiText([{ surface: 'ー', reading: 'ー' }]), undefined);
  assert.equal(buildPerTokenRomajiText([{ surface: '、', reading: '、' }]), undefined);
  // 混在句中的标点同样不占位
  assert.equal(
    buildPerTokenRomajiText([
      { surface: 'もう', reading: 'モウ' },
      { surface: '、', reading: '、' },
      { surface: 'ひる', reading: 'ヒル' }
    ]),
    'mou hiru'
  );
});

test('buildPerTokenRomajiText: 无 reading 的拉丁词保留词形', () => {
  assert.equal(buildPerTokenRomajiText([{ surface: 'hello' }]), 'hello');
});

test('buildPerTokenRomajiText: 无 reading 的汉字/假名词走词形兜底（不为 undefined）', () => {
  assert.notEqual(buildPerTokenRomajiText([{ surface: '食べる' }]), undefined);
  assert.equal(buildPerTokenRomajiText([{ surface: 'たべる' }]), 'taberu');
});

test('buildPerTokenRomajiText: 空输入返回 undefined', () => {
  assert.equal(buildPerTokenRomajiText([]), undefined);
});

test('formatKanaAsSpacedRomaji: 仍是逐假名单位口径（滚动歌词的服务面，不得被本次改动波及）', () => {
  assert.equal(formatKanaAsSpacedRomaji('しんぱい'), 'shi n pa i');
});

test('containsJapaneseScript: 纯拉丁 / 韩文行不产生罗马音行（防原文二次显示）', () => {
  assert.equal(containsJapaneseScript('Blinding lights are fading out from the night'), false);
  assert.equal(containsJapaneseScript('안녕하세요'), false);
  assert.equal(containsJapaneseScript('Hello, world!'), false);
  assert.equal(containsJapaneseScript('Yeah そう'), true);
  assert.equal(containsJapaneseScript('閃光'), true);
  assert.equal(containsJapaneseScript('カタカナ'), true);
});

test('buildJapaneseTokenRomaji: 优先使用 reading，缺省 reading 的纯假名词直接转写词形', () => {
  assert.equal(buildJapaneseTokenRomaji({ surface: '本当', reading: 'ほんとう' }), 'hontou');
  assert.equal(buildJapaneseTokenRomaji({ surface: 'ライライラヴィンギュ', reading: null }), 'rairairavyingyu');
  assert.equal(buildJapaneseTokenRomaji({ surface: 'コーヒー' }), 'koohii');
  assert.equal(buildJapaneseTokenRomaji({ surface: 'たべる' }), 'taberu');
  assert.equal(buildJapaneseTokenRomaji({ surface: 'Yeah' }), undefined);
  assert.equal(buildJapaneseTokenRomaji({ surface: '薔薇' }), undefined);
  assert.equal(buildJapaneseTokenRomaji({ surface: 'ー' }), undefined);
  assert.equal(buildJapaneseTokenRomaji({ surface: 'っ' }), undefined);
  assert.equal(buildJapaneseTokenRomaji({ surface: 'ッ' }), undefined);
  assert.equal(buildJapaneseTokenRomaji({ surface: '・' }), undefined);
  assert.equal(buildJapaneseTokenRomaji({ surface: '、' }), undefined);
});
