import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isCreditLine, parseLrcLine, parseLrcWithStats } from '../src/index.js';

test('标准时间戳：分秒 + 两位小数', () => {
  const line = parseLrcLine('[00:01.50]歌詞', 's1');
  assert.ok(line);
  assert.equal(line.time, 1.5);
  assert.equal(line.rawText, '歌詞');
  assert.equal(line.songId, 's1');
});

test('一位小数按百倍毫秒补齐（padEnd 语义）', () => {
  const line = parseLrcLine('[00:01.5]歌詞', 's1');
  assert.ok(line);
  assert.equal(line.time, 1.5, '.5 应解析为 500ms 而非 5ms');
});

test('三位小数直接取用', () => {
  const line = parseLrcLine('[01:02.345]歌詞', 's1');
  assert.ok(line);
  assert.equal(line.time, 62.345);
});

test('无小数段时间戳', () => {
  const line = parseLrcLine('[02:03]歌詞', 's1');
  assert.ok(line);
  assert.equal(line.time, 123);
});

test('时间戳后无空格也能解析', () => {
  const line = parseLrcLine('[00:00.10]紧贴文本', 's1');
  assert.ok(line);
  assert.equal(line.rawText, '紧贴文本');
});

test('空歌词行的时间戳仍有效（间奏行）', () => {
  const line = parseLrcLine('[00:10.00]', 's1');
  assert.ok(line);
  assert.equal(line.rawText, '');
});

test('非法行返回 null', () => {
  assert.equal(parseLrcLine('没有时间戳的行', 's1'), null);
  assert.equal(parseLrcLine('[abc]坏时间戳', 's1'), null);
});

test('元数据标签不被解析为歌词行', () => {
  assert.equal(parseLrcLine('[ar:歌手名]', 's1'), null);
  assert.equal(parseLrcLine('[ti:曲名]', 's1'), null);
});

test('parseLrcWithStats：CRLF、空行、非法行计数、重复时间戳保留', () => {
  const content = [
    '[ar:歌手]', // 元数据 → 计入 invalid（当前语义：非时间戳非空行均计 invalid）
    '[00:01.00]一行目',
    '', // 空行 → 不计 invalid
    '[00:02.00]二行目',
    '[00:02.00]重复时间戳行', // 解析器保留，去重责任在索引层
    '坏行'
  ].join('\r\n');

  const result = parseLrcWithStats(content, 's1');
  assert.equal(result.lines.length, 3);
  assert.equal(result.invalidLineCount, 2, '元数据标签与坏行各计一次');
  assert.deepEqual(
    result.lines.map((line) => line.time),
    [1, 2, 2]
  );
});

test('parseLrcWithStats：纯空内容零行零错', () => {
  const result = parseLrcWithStats('', 's1');
  assert.equal(result.lines.length, 0);
  assert.equal(result.invalidLineCount, 0);
  assert.equal(result.creditLineCount, 0);
  assert.equal(result.titleLineCount, 0);
});

test('isCreditLine：词曲编曲等署名行命中（含半角冒号与空格写法）', () => {
  for (const text of [
    '词：川上洋平',
    '曲：13.3g',
    '编曲：[Alexandros]/Takashi Saze',
    '作词 : yura',
    '词 ： 青山绅一郎',
    '作曲：神前暁',
    '演唱：しぐれうい',
    '歌：園田智代子（CV.白石晴香）',
    'Lyrics by：菅野祐悟',
    'Composed by：Hiroyuki Sawano',
    'Lyrics by 菅野祐悟',
    'Producer：Yoshiki'
  ]) {
    assert.equal(isCreditLine(text), true, `${JSON.stringify(text)} 应判为署名行`);
  }
});

test('isCreditLine：真歌词不误伤', () => {
  for (const text of [
    '君のことが好き',
    '曲がり角で君を見た',
    '歌うよ朝が来るまで',
    '詞にならない想い',
    'music が止まらない夜',
    'Love ：それでも進む',
    '',
    '　'
  ]) {
    assert.equal(isCreditLine(text), false, `${JSON.stringify(text)} 不应判为署名行`);
  }
});

test('parseLrcWithStats：署名行整行排除并单独计数（真歌词行保留）', () => {
  const content = [
    '[00:00.49]閃光 - [Alexandros]',
    '[00:02.58]词：川上洋平',
    '[00:03.91]曲：川上洋平',
    '[00:05.53]编曲：[Alexandros]/Takashi Saze',
    '[00:35.92]Blinding lights are fading out from the night',
    '[00:39.36]曲がり角で君を見た'
  ].join('\n');

  const result = parseLrcWithStats(content, 's1');
  assert.equal(result.creditLineCount, 3, '词/曲/编曲 三行应被排除');
  assert.deepEqual(
    result.lines.map((line) => line.rawText),
    ['閃光 - [Alexandros]', 'Blinding lights are fading out from the night', '曲がり角で君を見た']
  );
  assert.equal(result.invalidLineCount, 0, '署名行不是非法行');
});

test('parseLrcWithStats：排除首部「标题 - 艺人」行并单独计数', () => {
  for (const [songId, header] of [
    ['LiSA - ADAMAS', '[00:00.76]ADAMAS (《刀剑神域 Ⅲ》TV动画片头曲) - LiSA (織部里沙)'],
    ['前田愛 - keep on', '[00:00.45]Keep on　－　日本ACG'],
    [
      '水木一郎; ボイジャー (voyager) - GO AHEAD~すすめ!ウルトラマンゼロ~',
      '[00:00.00]GO AHEAD~すすめ!ウルトラマンゼロ~ - ボイジャー (voyager)/水木一郎 (みずき いちろう)'
    ]
  ] as const) {
    const result = parseLrcWithStats([header, '[00:03.00]本当の歌詞'].join('\n'), songId);
    assert.equal(result.titleLineCount, 1, `${header} 应被排除`);
    assert.deepEqual(
      result.lines.map((line) => line.rawText),
      ['本当の歌詞']
    );
  }
});

test('parseLrcWithStats：语法投影可选择保留 timed 标题行', () => {
  const content = ['[00:00.00]Agitato - 初星学園', '[00:04.57]词：Ryo LEFT Y Miyata', '[00:08.46]I do not know'].join(
    '\n'
  );

  const display = parseLrcWithStats(content, 'Agitato');
  assert.equal(display.titleLineCount, 1);
  assert.equal(display.creditLineCount, 1);
  assert.deepEqual(
    display.lines.map((line) => line.rawText),
    ['I do not know']
  );

  const grammar = parseLrcWithStats(content, 'Agitato', { includeTitleLines: true });
  assert.equal(grammar.titleLineCount, 0);
  assert.equal(grammar.creditLineCount, 1);
  assert.deepEqual(
    grammar.lines.map((line) => line.rawText),
    ['Agitato - 初星学園', 'I do not know']
  );
});

test('parseLrcWithStats：标题行支持全角/en/em dash 与 songId 目录前缀', () => {
  for (const header of ['[00:00.10]ADAMAS－LiSA', '[00:00.10]ADAMAS – LiSA', '[00:00.10]ADAMAS—LiSA']) {
    const result = parseLrcWithStats([header, '[00:04.00]夜明け'].join('\n'), 'Albums/LiSA - ADAMAS');
    assert.equal(result.titleLineCount, 1, `${header} 应被排除`);
    assert.deepEqual(
      result.lines.map((line) => line.rawText),
      ['夜明け']
    );
  }
});

test('parseLrcWithStats：12 秒后的同形文本保留为歌词', () => {
  const result = parseLrcWithStats(['[00:12.00]ADAMAS - LiSA', '[00:15.00]夜明け'].join('\n'), 'LiSA - ADAMAS');
  assert.equal(result.titleLineCount, 0);
  assert.deepEqual(
    result.lines.map((line) => line.rawText),
    ['ADAMAS - LiSA', '夜明け']
  );
});

test('parseLrcWithStats：普通首句与 songId 无匹配时不误删', () => {
  const result = parseLrcWithStats(['[00:00.40]光 - 影', '[00:03.00]本当の歌詞'].join('\n'), 'LiSA - ADAMAS');
  assert.equal(result.titleLineCount, 0);
  assert.deepEqual(
    result.lines.map((line) => line.rawText),
    ['光 - 影', '本当の歌詞']
  );
});

test('parseLrcWithStats：只有标题候选行时不清空歌词', () => {
  const result = parseLrcWithStats('[00:00.20]ADAMAS - LiSA', 'LiSA - ADAMAS');
  assert.equal(result.titleLineCount, 0);
  assert.deepEqual(
    result.lines.map((line) => line.rawText),
    ['ADAMAS - LiSA']
  );
});
