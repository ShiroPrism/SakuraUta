import { test } from 'node:test';
import assert from 'node:assert/strict';
import { i18n } from '../src/renderer/i18n/index.ts';
import { formatPosLabel, isDisplayableToken, showBaseForm } from '../src/renderer/utils/tokenDisplay.ts';

const token = (surface, base, pos) => ({ surface, base, pos });

test('showBaseForm：实词且 base 不同才显示辞書形', () => {
  assert.equal(showBaseForm(token('集め', '集める', '動詞-一般')), true);
  assert.equal(showBaseForm(token('静か', '静か', '形状詞-一般')), false);
  assert.equal(showBaseForm(token('この', 'これ', '連体詞')), true);
  assert.equal(showBaseForm(token('パズル', 'パズル', '名詞-普通名詞-一般')), false);
});

test('showBaseForm：助詞/助動詞/その他不显示，即使 base 不同', () => {
  assert.equal(showBaseForm(token('て', 'た', '助詞-接続助詞')), false);
  assert.equal(showBaseForm(token('です', 'だ', '助動詞')), false);
  assert.equal(showBaseForm(token('そして', 'そうだ', '接続詞')), false);
  assert.equal(showBaseForm(token('ああ', 'ああ', '感動詞')), false);
  assert.equal(showBaseForm({ surface: '集め', base: '', pos: '動詞-一般' }), false);
});

test('showBaseForm：英语只看忽略大小写后的差异，UPOS 走展示色组', () => {
  assert.equal(showBaseForm(token('It', 'it', 'PRON')), false);
  assert.equal(showBaseForm(token('built', 'build', 'VERB')), true);
  assert.equal(showBaseForm(token('angels', 'angel', 'NOUN')), true);
  assert.equal(showBaseForm(token('better', 'good', 'ADJ')), true);
  assert.equal(showBaseForm({ ...token("n't", 'not', 'PART'), lang: 'en' }), true, 'clitic 原形必须可见');
});

test('isDisplayableToken：英语 PUNCT / SYM 与中文标点 x / w 不上词卡', () => {
  assert.equal(isDisplayableToken({ surface: '.', base: '.', pos: 'PUNCT' }), false);
  assert.equal(isDisplayableToken({ surface: '$', base: '$', pos: 'SYM' }), false);
  assert.equal(isDisplayableToken({ surface: '，', base: '，', pos: 'w' }), false);
  assert.equal(isDisplayableToken({ surface: '。', base: '。', pos: 'x' }), false);
  assert.equal(isDisplayableToken({ surface: 'angel', base: 'angel', pos: 'NOUN' }), true);
  assert.equal(isDisplayableToken({ surface: "n't", base: 'not', pos: 'PART' }), true);
});

test('showBaseForm：韩语原型与缩略代词可见，虚词与同形词不可见', () => {
  assert.equal(showBaseForm({ surface: '사랑했어요', base: '사랑하다', pos: 'VV', lang: 'ko' }), true);
  assert.equal(showBaseForm({ surface: '만난', base: '만나다', pos: 'VV+ETM', lang: 'ko' }), true);
  assert.equal(showBaseForm({ surface: '널', base: '너', pos: 'NP+JKO', lang: 'ko' }), true);
  assert.equal(showBaseForm({ surface: '은', base: '은', pos: 'JX', lang: 'ko' }), false);
});

test('formatPosLabel：四语学习面短词性标签随 UI locale 本地化', () => {
  const prevLocale = i18n.global.locale.value;
  try {
    i18n.global.locale.value = 'zh-CN';
    assert.equal(formatPosLabel('n', 'zh'), '名词');
    assert.equal(formatPosLabel('nr', 'zh'), '人名');
    assert.equal(formatPosLabel('v', 'zh'), '动词');
    assert.equal(formatPosLabel('uj', 'zh'), '助词');
    assert.equal(formatPosLabel('NNG', 'ko'), '名词');
    assert.equal(formatPosLabel('VV+EC', 'ko'), '动词');
    assert.equal(formatPosLabel('NP+JKO', 'ko'), '代词');
    assert.equal(formatPosLabel('EF', 'ko'), '终结词尾');
    assert.equal(formatPosLabel('名詞-一般', 'ja'), '名詞');
    assert.equal(formatPosLabel('VERB', 'en'), '动词');

    i18n.global.locale.value = 'en';
    assert.equal(formatPosLabel('n', 'zh'), 'N');
    assert.equal(formatPosLabel('nr', 'zh'), 'Person');
    assert.equal(formatPosLabel('NNG', 'ko'), 'N');
    assert.equal(formatPosLabel('VV+EC', 'ko'), 'V');
    assert.equal(formatPosLabel('EF', 'ko'), 'Final E');
    assert.equal(formatPosLabel('名詞-一般', 'ja'), 'N');
    assert.equal(formatPosLabel('VERB', 'en'), 'V');
  } finally {
    i18n.global.locale.value = prevLocale;
  }
});
