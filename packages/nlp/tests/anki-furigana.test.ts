/**
 * `buildAnkiSentenceReading` 单测：Anki 注音语法（`漢字[かんじ]`）+ 目标词 `<b>` 高亮。
 *
 * 这是 5mdld 制卡高亮的唯一实现（`SentFuriganaN` 的写入内容），行为变更必须在这里钉住。
 * 背景：`markWords()` 在实机上不可见，高亮只能靠写卡时预埋。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { buildAnkiSentenceReading, buildAnkiSentenceText, protectAnkiEnglishWordGaps } from '../src/index.js';

const token = (surface, base, reading) => ({ surface, base, ...(reading ? { reading } : {}) });

test('汉字词：surface[平假名读音] + 目标词 <b>', () => {
  const result = buildAnkiSentenceReading('麻婆茄子', [token('麻婆茄子', '麻婆茄子', 'マーボーナス')], '麻婆茄子');

  assert.equal(result.matched, true);
  assert.equal(result.text, '<b>麻婆茄子[まーぼーなす]</b>');
});

test('混合词（汉字 + 送假名）保留原文，注音按读音转平假名', () => {
  const tokens = [token('食べる', '食べる', 'タベル')];
  const result = buildAnkiSentenceReading('食べる', tokens, '食べる');

  assert.equal(result.matched, true);
  assert.equal(result.text, '<b>食べる[たべる]</b>');
});

test('每个注音词前加一个空格（卡组规则），其余空白去掉', () => {
  const tokens = [
    token('私', '私', 'ワタシ'),
    token('は', 'は'),
    token('茄子', '茄子', 'ナス'),
    token('が', 'が'),
    token('好き', '好き', 'スキ'),
    token('だ', 'だ'),
    token('。', '。')
  ];
  const result = buildAnkiSentenceReading('私は 茄子が好きだ。', tokens, '茄子');

  assert.equal(result.matched, true);
  assert.equal(result.text, '私[わたし]は <b>茄子[なす]</b>が 好き[すき]だ。');
});

test('活用形：表面是 食べた，base 是 食べる 时仍命中目标词', () => {
  const tokens = [token('昨日', '昨日', 'キノウ'), token('食べた', '食べる', 'タベタ')];
  const result = buildAnkiSentenceReading('昨日食べた', tokens, '食べる');

  assert.equal(result.matched, true);
  assert.equal(result.text, '昨日[きのう] <b>食べた[たべた]</b>');
});

test('混合行：英语 lemma 目标词只高亮一次，拉丁词间空格保留', () => {
  const tokens = [
    token('君', '君', 'キミ'),
    token('は', 'は'),
    token('I', 'i'),
    token('built', 'build'),
    token('a', 'a'),
    token('home', 'home')
  ];
  const result = buildAnkiSentenceReading('君は I built a home', tokens, 'build');

  assert.equal(result.matched, true);
  assert.equal(result.text, '君[きみ]は I <b>built</b> a home');
  assert.equal(result.text.match(/built/g)?.length, 1, '目标词不得重复');
});

test('英文词间空格可编码为 HTML 空隙，同时保留日文注音分隔空格', () => {
  const mixed = buildAnkiSentenceText(
    'I love 光 today',
    [token('I', 'I'), token('love', 'love'), token('光', '光', 'ヒカリ'), token('today', 'today')],
    '光',
    { syntax: 'anki-furigana', wrap: 'b', encodeEnglishWordGaps: true }
  );
  assert.equal(mixed.text, 'I&nbsp;<wbr>love&nbsp;<wbr> <b>光[ひかり]</b>&nbsp;<wbr>today');

  const japanese = buildAnkiSentenceText(
    '私は 茄子が好きだ。',
    [
      token('私', '私', 'ワタシ'),
      token('は', 'は'),
      token('茄子', '茄子', 'ナス'),
      token('が', 'が'),
      token('好き', '好き', 'スキ'),
      token('だ', 'だ'),
      token('。', '。')
    ],
    '茄子',
    { syntax: 'anki-furigana', wrap: 'b', encodeEnglishWordGaps: true }
  );
  assert.equal(japanese.text, '私[わたし]は <b>茄子[なす]</b>が 好き[すき]だ。');
});

test('行分隔符 `; ` 的可见空格：CJK 两侧也编码为 HTML 空隙，并保留日文注音分隔空格', () => {
  const tokens = [token('泣いたり', '泣く', 'ナイタリ'), token('笑ったり', '笑う', 'ワラッタリ')];

  assert.equal(protectAnkiEnglishWordGaps('泣いたり; 笑ったり'), '泣いたり;&nbsp;<wbr>笑ったり');
  assert.equal(
    buildAnkiSentenceText('泣いたり; 笑ったり', tokens, '笑う', { syntax: 'anki-furigana', wrap: 'b' }).text,
    '泣いたり[ないたり]; <b>笑ったり[わらったり]</b>'
  );
  assert.equal(
    buildAnkiSentenceText('泣いたり; 笑ったり', tokens, '笑う', {
      syntax: 'anki-furigana',
      wrap: 'b',
      encodeEnglishWordGaps: true
    }).text,
    '泣いたり[ないたり];&nbsp;<wbr> <b>笑ったり[わらったり]</b>'
  );
  assert.equal(
    buildAnkiSentenceText('泣いたり; 笑ったり', [tokens[0]], '泣く', {
      syntax: 'anki-furigana',
      wrap: 'b'
    }).text,
    '<b>泣いたり[ないたり]</b>; 笑ったり',
    '末行没有 token 时，尾部分隔符也保留 `; ` 空格'
  );
});

test('多 token 目标：连续 token 的 base 拼接命中时整段高亮（気になる）', () => {
  const tokens = [
    token('彼', '彼', 'カレ'),
    token('が', 'が'),
    token('気', '気', 'キ'),
    token('に', 'に'),
    token('なる', 'なる', 'ナル')
  ];
  const result = buildAnkiSentenceReading('彼が気になる', tokens, '気になる');

  assert.equal(result.matched, true);
  assert.equal(result.text, '彼[かれ]が <b>気[き]になる</b>');
});

test('COLORS 实测回归：歌词空格去掉，变える 的读音落在正确位置', () => {
  const tokens = [
    token('自分', '自分', 'ジブン'),
    token('を', 'を'),
    token('世界', '世界', 'セカイ'),
    token('さえ', 'さえ'),
    token('も', 'も'),
    token('変え', '変える', 'カエ'),
    token('て', 'て'),
    token('しまえ', '仕舞う', 'シマエ'),
    token('そう', 'そう'),
    token('な', 'な'),
    token('瞬間', '瞬間', 'シュンカン'),
    token('は', 'は'),
    token('いつも', 'いつも'),
    token('すぐ', 'すぐ'),
    token('そば', 'そば'),
    token('に', 'に')
  ];
  const result = buildAnkiSentenceReading(
    '自分を 世界さえも変えてしまえそうな瞬間は いつもすぐそばに',
    tokens,
    '変える'
  );

  assert.equal(result.matched, true);
  assert.equal(
    result.text,
    '自分[じぶん]を 世界[せかい]さえも <b>変え[かえ]</b>てしまえそうな 瞬間[しゅんかん]はいつもすぐそばに'
  );
});

test('未命中：matched=false 且不加 <b>（调用方据此出卡 + 警告）', () => {
  const tokens = [token('今日', '今日', 'キョウ'), token('は', 'は'), token('晴れ', '晴れ', 'ハレ')];
  const result = buildAnkiSentenceReading('今日は晴れ', tokens, '茄子');

  assert.equal(result.matched, false);
  assert.equal(result.text, '今日[きょう]は 晴れ[はれ]');
});

test('多处出现：默认全部高亮，allOccurrences=false 只高亮第一处', () => {
  const tokens = [token('猫', '猫', 'ネコ'), token('と', 'と'), token('猫', '猫', 'ネコ')];
  const raw = '猫と猫';

  assert.equal(buildAnkiSentenceReading(raw, tokens, '猫').text, '<b>猫[ねこ]</b>と <b>猫[ねこ]</b>');
  assert.equal(
    buildAnkiSentenceReading(raw, tokens, '猫', { allOccurrences: false }).text,
    '<b>猫[ねこ]</b>と 猫[ねこ]'
  );
});

test('原文含方括号：转成 HTML 实体，不产生会被 Anki 误解析的注音括号', () => {
  const tokens = [token('重要', '重要', 'ジュウヨウ')];
  const result = buildAnkiSentenceReading('[重要]', tokens, '重要');

  assert.equal(result.matched, true);
  // 正文方括号已被实体化：唯一的 `[` `]` 是注音语法本身。
  assert.equal(result.text, '&#91; <b>重要[じゅうよう]</b>&#93;');
  assert.equal((result.text.match(/\[/g) ?? []).length, 1, '只应剩注音的左括号');
  assert.equal((result.text.match(/\]/g) ?? []).length, 1, '只应剩注音的右括号');
});

test('无分词数据：整段转义 + 子串包含兜底判断', () => {
  const hit = buildAnkiSentenceReading('茄子が好き', [], '茄子');
  assert.equal(hit.matched, true);
  assert.equal(hit.text, '茄子が好き');

  const miss = buildAnkiSentenceReading('茄子が好き', [], 'トマト');
  assert.equal(miss.matched, false);
  assert.equal(miss.text, '茄子が好き');
});

test('token 定位错位（surface 不在原文里）：跳过该 token 但仍输出完整原文', () => {
  const tokens = [token('存在しない', '存在しない', 'ソンザイシナイ'), token('茄子', '茄子', 'ナス')];
  const result = buildAnkiSentenceReading('茄子', tokens, '茄子');

  assert.equal(result.matched, true);
  assert.equal(result.text, '<b>茄子[なす]</b>');
});

test('HTML 特殊字符转义（不把原文当标签注入）', () => {
  const tokens = [token('a<b>', 'a<b>', '')];
  const result = buildAnkiSentenceReading('<a>b</a>', tokens, 'x');

  assert.equal(result.matched, false);
  assert.equal(result.text, '&lt;a&gt;b&lt;/a&gt;');
});

test('html-ruby：读法渲染为 <ruby>，目标词用 <b> 包住', () => {
  const tokens = [token('私', '私', 'ワタシ'), token('は', 'は'), token('茄子', '茄子', 'ナス'), token('が', 'が')];
  const result = buildAnkiSentenceText('私は茄子が', tokens, '茄子', { syntax: 'html-ruby', wrap: 'b' });

  assert.equal(result.matched, true);
  assert.equal(result.text, '<ruby>私<rt>わたし</rt></ruby>は<b><ruby>茄子<rt>なす</rt></ruby></b>が');
});

test('plain + bold：只写原文，目标词用 <b> 包住', () => {
  const tokens = [token('私', '私', 'ワタシ'), token('は', 'は'), token('茄子', '茄子', 'ナス')];
  const result = buildAnkiSentenceText('私は茄子', tokens, '茄子', { syntax: 'plain', wrap: 'b' });

  assert.equal(result.matched, true);
  assert.equal(result.text, '私は<b>茄子</b>');
});

test('wrap=strong：标签跟随 profile 的 wrap 设置', () => {
  const tokens = [token('茄子', '茄子', 'ナス')];
  const result = buildAnkiSentenceText('茄子', tokens, '茄子', { syntax: 'plain', wrap: 'strong' });

  assert.equal(result.text, '<strong>茄子</strong>');
});

test('wrap=none / highlight=false：不加标签，但 matched 仍反映是否命中', () => {
  const tokens = [token('茄子', '茄子', 'ナス')];
  const plain = buildAnkiSentenceText('茄子', tokens, '茄子', { syntax: 'plain', wrap: 'none' });
  assert.equal(plain.text, '茄子');
  assert.equal(plain.matched, true);

  const silent = buildAnkiSentenceText('茄子', tokens, '茄子', { syntax: 'plain', wrap: 'b', highlight: false });
  assert.equal(silent.text, '茄子');
  assert.equal(silent.matched, true);
});

test('plain 无分词数据：按子串定位并高亮（allOccurrences 生效）', () => {
  const all = buildAnkiSentenceText('猫と猫', [], '猫', { syntax: 'plain', wrap: 'b' });
  assert.equal(all.text, '<b>猫</b>と<b>猫</b>');
  assert.equal(all.matched, true);

  const first = buildAnkiSentenceText('猫と猫', [], '猫', {
    syntax: 'plain',
    wrap: 'b',
    allOccurrences: false
  });
  assert.equal(first.text, '<b>猫</b>と猫');
});

test('highlight=false 且未命中：不加标签，matched=false', () => {
  const miss = buildAnkiSentenceText('茄子が好き', [token('茄子が好き', '茄子が好き', 'ナスガスキ')], 'トマト', {
    syntax: 'plain',
    highlight: false
  });
  assert.equal(miss.matched, false);
  assert.equal(miss.text, '茄子が好き');
});
