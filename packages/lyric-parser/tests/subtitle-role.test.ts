import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSubtitle } from '../src/index.js';

const EVENT_FORMAT = 'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text';

function ass(styles: string[], events: string[]): string {
  return [
    '[Script Info]',
    'ScriptType: v4.00+',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize',
    ...styles.map((style) => `Style: ${style},Arial,48`),
    '[Events]',
    EVENT_FORMAT,
    ...events
  ].join('\n');
}

test('Dial-CH 被识别为中文译文，不再与 Dial-JP 合并', () => {
  const content = ass(
    ['Dial-JP', 'Dial-CH'],
    [
      'Dialogue: 0,0:13:00.22,0:13:02.93,Dial-JP,,0,0,0,,さては私に一目ぼれしたロリコンね',
      'Dialogue: 0,0:13:00.22,0:13:02.93,Dial-CH,,0,0,0,,想必是对我一见钟情的萝莉控吧'
    ]
  );
  const result = parseSubtitle(content, 'ass');
  const group = result.lines.filter((line) => Math.abs(line.time - 780.22) < 1e-9);
  assert.deepEqual(
    group.map((line) => [line.role, line.language, line.rawText]),
    [
      ['text', 'ja', 'さては私に一目ぼれしたロリコンね'],
      ['translation', 'zh', '想必是对我一见钟情的萝莉控吧']
    ]
  );
  assert.equal(result.counts.text, 1);
  assert.equal(result.counts.translation, 1);
});

test('CHS / CHT / SC / TC / ZW 等中文词元都能判译文', () => {
  const content = ass(
    ['Text - JP', 'Text - CHS', 'Text - CHT', 'Text - SC', 'Text - TC', 'Text - ZW'],
    [
      'Dialogue: 0,0:00:01.00,0:00:02.00,Text - JP,,0,0,0,,こんにちは',
      'Dialogue: 0,0:00:01.00,0:00:02.00,Text - CHS,,0,0,0,,你好',
      'Dialogue: 0,0:00:01.00,0:00:02.00,Text - CHT,,0,0,0,,你好',
      'Dialogue: 0,0:00:01.00,0:00:02.00,Text - SC,,0,0,0,,你好',
      'Dialogue: 0,0:00:01.00,0:00:02.00,Text - TC,,0,0,0,,你好',
      'Dialogue: 0,0:00:01.00,0:00:02.00,Text - ZW,,0,0,0,,你好'
    ]
  );
  const result = parseSubtitle(content, 'ass');
  assert.equal(result.counts.text, 1);
  assert.equal(result.counts.translation, 5);
});

test('同族 DefauJP / Defau 与 Chocola 不误命中 CH', () => {
  const content = ass(
    ['DefauJP', 'Defau', 'Chocola'],
    [
      'Dialogue: 0,0:00:01.00,0:00:02.00,DefauJP,,0,0,0,,こんにちは',
      'Dialogue: 0,0:00:01.00,0:00:02.00,Defau,,0,0,0,,你好',
      'Dialogue: 0,0:00:03.00,0:00:04.00,Chocola,,0,0,0,,ショコラ'
    ]
  );
  const result = parseSubtitle(content, 'ass');
  const atOne = result.lines.filter((line) => line.time === 1);
  assert.deepEqual(
    atOne.map((line) => [line.role, line.rawText]),
    [
      ['text', 'こんにちは'],
      ['translation', '你好']
    ]
  );
  assert.equal(result.lines.find((line) => line.styleName === 'Chocola')?.role, 'text');
});

test('同一事件日文\\N中文按字体边界拆成两条', () => {
  const content = ass(
    ['*Default'],
    [
      'Dialogue: 0,0:00:17.17,0:00:21.57,*Default,,0,0,0,,似たような毎日をどこか退屈だと思ってた\\N{\\fn方正中倩简体}{\\fs50}相似的每一天 总会感觉无聊'
    ]
  );
  const result = parseSubtitle(content, 'ass');
  assert.deepEqual(
    result.lines.map((line) => [line.role, line.language, line.rawText]),
    [
      ['text', 'ja', '似たような毎日をどこか退屈だと思ってた'],
      ['translation', 'zh', '相似的每一天 总会感觉无聊']
    ]
  );
  assert.deepEqual(
    result.timedCandidates.map((candidate) => [candidate.role, candidate.rawText]),
    [
      ['text', '似たような毎日をどこか退屈だと思ってた'],
      ['translation', '相似的每一天 总会感觉无聊']
    ]
  );
});

test('日文歌词里的英文没有字体边界时不拆成译文', () => {
  const content = ass(
    ['OPJP'],
    [
      'Dialogue: 0,0:00:06.15,0:00:06.17,OPJP,,0,0,0,,{\\3c&HA066FD&\\an1}産まれたばかり\\N{\\3c&HDDAB2F&}a sense of wonder'
    ]
  );
  const result = parseSubtitle(content, 'ass');
  assert.equal(result.counts.translation, 0);
  assert.equal(result.counts.text, 1);
  assert.ok(result.lines[0].rawText.includes('a sense of wonder'));
});

test('同一样式同时间戳的假名/纯汉字对按 script-pair 拆开', () => {
  const content = ass(
    ['Default', 'Default_JP'],
    [
      'Dialogue: 0,0:02:42.89,0:02:43.41,Default,,0,0,0,,ひぃ！',
      'Dialogue: 0,0:02:42.89,0:02:43.41,Default,,0,0,0,,呃…！',
      'Dialogue: 0,0:02:44.00,0:02:45.00,Default_JP,,0,0,0,,別の台詞'
    ]
  );
  const result = parseSubtitle(content, 'ass');
  const group = result.lines.filter((line) => Math.abs(line.time - 162.89) < 1e-9);
  assert.deepEqual(
    group.map((line) => [line.role, line.language, line.rawText]),
    [
      ['text', 'ja', 'ひぃ！'],
      ['translation', 'zh', '呃…！']
    ]
  );
  assert.ok(group.every((line) => line.roleSource === 'script-pair' && line.ambiguous));
});

test('不同未知样式同时间戳不合并，第二条降为译文并标 ambiguous', () => {
  const content = ass(
    ['A', 'B'],
    ['Dialogue: 0,0:00:01.00,0:00:02.00,A,,0,0,0,,こんにちは', 'Dialogue: 0,0:00:01.00,0:00:02.00,B,,0,0,0,,你好']
  );
  const result = parseSubtitle(content, 'ass');
  const group = result.lines.filter((line) => line.time === 1);
  assert.deepEqual(
    group.map((line) => [line.role, line.rawText]),
    [
      ['text', 'こんにちは'],
      ['translation', '你好']
    ]
  );
  assert.ok(result.counts.ambiguous >= 1);
});

test('译文偏移在唯一小容差内时吸附到正文时间', () => {
  const content = ass(
    ['Dial-JP', 'Dial-CH'],
    [
      'Dialogue: 0,0:00:01.00,0:00:02.00,Dial-JP,,0,0,0,,こんにちは',
      'Dialogue: 0,0:00:01.03,0:00:02.00,Dial-CH,,0,0,0,,你好'
    ]
  );
  const result = parseSubtitle(content, 'ass');
  const translation = result.timedCandidates.find((candidate) => candidate.role === 'translation');
  assert.equal(translation?.time, 1);
  assert.equal(result.lines.find((line) => line.role === 'translation')?.time, 1.03);
});

test('多候选时间差相等时不强行配对', () => {
  const content = ass(
    ['Dial-JP', 'Dial-CH'],
    [
      'Dialogue: 0,0:00:01.00,0:00:02.00,Dial-JP,,0,0,0,,前',
      'Dialogue: 0,0:00:01.03,0:00:02.03,Dial-JP,,0,0,0,,后',
      'Dialogue: 0,0:00:01.015,0:00:02.02,Dial-CH,,0,0,0,,中'
    ]
  );
  const result = parseSubtitle(content, 'ass');
  assert.equal(
    result.timedCandidates.some((candidate) => candidate.role === 'translation'),
    false
  );
});

test('中文单语文件仍把中文作正文；无日文对白的 the cn / the en 也可分离', () => {
  const chineseOnly = ass(['CN'], ['Dialogue: 0,0:00:01.00,0:00:02.00,CN,,0,0,0,,你好']);
  const chineseResult = parseSubtitle(chineseOnly, 'ass');
  assert.equal(chineseResult.counts.text, 1);
  assert.equal(chineseResult.counts.translation, 0);

  const noDialogue = ass(
    ['JP', 'CN', 'the cn', 'the en'],
    [
      'Dialogue: 0,0:22:47.34,0:22:51.16,JP,,0,0,0,,Hello,歌に呼ばれて',
      'Dialogue: 0,0:22:47.34,0:22:51.16,CN,,0,0,0,,Hello,被歌曲呼唤而来',
      'Dialogue: 0,0:00:57.45,0:00:59.41,the cn,,0,0,0,,好凉',
      'Dialogue: 0,0:00:57.45,0:00:59.41,the en,,0,0,0,,It is cold!'
    ]
  );
  const noDialogueResult = parseSubtitle(noDialogue, 'ass');
  const dialogueGroup = noDialogueResult.lines.filter((line) => Math.abs(line.time - 57.45) < 1e-9);
  assert.deepEqual(
    dialogueGroup.map((line) => [line.role, line.language, line.rawText]),
    [
      ['text', 'zh', '好凉'],
      ['translation', 'en', 'It is cold!']
    ]
  );
});

test('Actor=Credit 与 V4 Styles 都能正确处理', () => {
  const content = [
    '[V4 Styles]',
    'Format: Name, Fontname, Fontsize',
    'Style: Sign,Arial,48',
    'Style: Text - JP,Arial,48',
    '[Events]',
    'Format: Layer, Start, End, Style, Actor, MarginL, MarginR, MarginV, Effect, Text',
    'Dialogue: 0,0:00:01.00,0:00:02.00,Sign,Credit,0,0,0,,翻译：某人',
    'Dialogue: 0,0:00:03.00,0:00:04.00,Text - JP,,0,0,0,,こんにちは'
  ].join('\n');
  const result = parseSubtitle(content, 'ass');
  assert.equal(result.counts.invalid, 0);
  assert.equal(result.counts.text, 1);
  assert.equal(result.lines.find((line) => line.styleName === 'Sign')?.excludedReason, 'style');
});

test('sourcePath 仅回显到诊断结果，不参与角色判定', () => {
  const content = ass(
    ['Dial-JP', 'Dial-CH'],
    [
      'Dialogue: 0,0:00:01.00,0:00:02.00,Dial-JP,,0,0,0,,こんにちは',
      'Dialogue: 0,0:00:01.00,0:00:02.00,Dial-CH,,0,0,0,,你好'
    ]
  );
  const withPath = parseSubtitle(content, 'ass', { sourcePath: 'F:/Videos/example.chs.ass' });
  const withoutPath = parseSubtitle(content, 'ass');

  assert.equal(withPath.sourcePath, 'F:/Videos/example.chs.ass');
  assert.equal(withoutPath.sourcePath, undefined);
  assert.deepEqual(withPath.lines, withoutPath.lines);
  assert.deepEqual(withPath.counts, withoutPath.counts);
});

test('歌词样式判定不会把 Instagram 这类普通样式当成 OP/ED', () => {
  const content = ass(
    ['JP', 'CN', 'Instagram'],
    [
      'Dialogue: 0,0:00:01.00,0:00:02.00,JP,,0,0,0,,こんにちは',
      'Dialogue: 0,0:00:01.00,0:00:02.00,CN,,0,0,0,,你好',
      'Dialogue: 0,0:00:03.00,0:00:04.00,Instagram,,0,0,0,,インスタ'
    ]
  );
  const result = parseSubtitle(content, 'ass');
  const dialogue = result.lines.filter((line) => line.time === 1);
  assert.deepEqual(
    dialogue.map((line) => [line.role, line.rawText]),
    [
      ['text', 'こんにちは'],
      ['translation', '你好']
    ]
  );
});

test('显式中文样式里夹一行日文引用：中文仍是正文，不被 script-pair 反向降级', () => {
  const content = ass(
    ['Text - CN'],
    [
      'Dialogue: 0,0:00:01.00,0:00:02.00,Text - CN,,0,0,0,,他说「こんにちは」',
      'Dialogue: 0,0:00:01.00,0:00:02.00,Text - CN,,0,0,0,,然后就走开了'
    ]
  );
  const result = parseSubtitle(content, 'ass');
  const group = result.lines.filter((line) => line.time === 1);
  assert.ok(
    group.some((line) => line.role === 'text' && line.rawText.includes('他说')),
    '显式中文字幕样式不应被事件级假名证据改判'
  );
});

test('Rubi 注音样式按注音排除（假名 + 汉字不得进正文）', () => {
  const content = ass(
    ['Default', 'Rubi'],
    [
      'Dialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,{\\pos(820,480)}好都合｡',
      'Dialogue: 0,0:00:01.00,0:00:02.00,Rubi,,0,0,0,,こうつごう\\N好都合｡'
    ]
  );
  const result = parseSubtitle(content, 'ass');
  assert.equal(result.lines.find((line) => line.styleName === 'Rubi')?.excludedReason, 'style');
  assert.deepEqual(
    result.lines.filter((line) => line.role === 'text').map((line) => line.rawText),
    ['好都合｡']
  );
});

test('裸语言样式 zw 按对白处理：同时间戳的日文/中文不合并', () => {
  const content = ass(
    ['jp', 'zw'],
    [
      'Dialogue: 0,0:00:10.00,0:00:11.00,jp,,0,0,0,,近いの男すら',
      'Dialogue: 0,0:00:10.00,0:00:11.00,zw,,0,0,0,,男人之间的对话么'
    ]
  );
  const result = parseSubtitle(content, 'ass');
  const group = result.lines.filter((line) => line.time === 10);
  assert.deepEqual(
    group.map((line) => [line.role, line.rawText]),
    [
      ['text', '近いの男すら'],
      ['translation', '男人之间的对话么']
    ]
  );
});

test('无日文的 zw 中文字幕仍是正文，不会整条视频零文本', () => {
  const content = ass(['zw'], ['Dialogue: 0,0:00:10.00,0:00:11.00,zw,,0,0,0,,男人之间的对话么']);
  const result = parseSubtitle(content, 'ass');
  assert.equal(result.counts.text, 1);
  assert.equal(result.lines[0].rawText, '男人之间的对话么');
});

test('中文样式里写了纯日文行：按内容标成 ja，不与中文正文合并', () => {
  const content = ass(
    ['zw-up'],
    [
      'Dialogue: 0,0:00:10.00,0:00:11.00,zw-up,,0,0,0,,近いの男すら',
      'Dialogue: 0,0:00:10.00,0:00:11.00,zw-up,,0,0,0,,男人之间的对话么'
    ]
  );
  const result = parseSubtitle(content, 'ass');
  const group = result.lines.filter((line) => line.time === 10);
  assert.deepEqual(
    group.map((line) => [line.role, line.language, line.rawText]),
    [
      ['text', 'ja', '近いの男すら'],
      ['translation', 'zh', '男人之间的对话么']
    ]
  );
});
