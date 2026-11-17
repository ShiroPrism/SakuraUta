/**
 * 视频字幕原文/译文展示顺序（环境无关）。
 *
 * 真实 SweetSub `.chs.ass` 的 `Text - CN` 轨整体排在 `Text - JP` 轨之前；
 * `parseSubtitle` 的 `timedCandidates` 已归一化为正文在前，展示层的
 * `buildLyricsEntries` 必须按这个展示顺序选主行 —— 否则中文字幕会占正文位、
 * 日文原文被当成译文（0.59.1 修复的回归点）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSubtitle } from '../../../packages/lyric-parser/src/subtitle/index.ts';
import { buildLyricsEntries, parseLrcMetadataContent } from '../src/main/services/fileResolver.ts';

const ASS_WITH_CN_TRACK_FIRST = [
  '[Events]',
  'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  'Dialogue: 0,0:00:01.00,0:00:02.00,Text - CN,,0,0,0,,只是确认一下…',
  'Dialogue: 0,0:00:03.00,0:00:04.00,Text - CN,,0,0,0,,哥哥早上好！',
  'Dialogue: 0,0:00:01.00,0:00:02.00,Text - JP,,0,0,0,,確認するだけ…',
  'Dialogue: 0,0:00:03.00,0:00:04.00,Text - JP,,0,0,0,,お兄ちゃん　おっはよ～！'
].join('\n');

test('ASS 译文轨在文件中先出现：entries 仍以日文正文为主行、中文作译文', () => {
  const { timedCandidates } = parseSubtitle(ASS_WITH_CN_TRACK_FIRST, 'ass');
  const entries = buildLyricsEntries(timedCandidates);

  assert.deepEqual(
    entries.map((entry) => [entry.rawText, entry.translationText]),
    [
      ['確認するだけ…', '只是确认一下…'],
      ['お兄ちゃん おっはよ～！', '哥哥早上好！']
    ]
  );
});

test('Dial-CH 双语字幕：entries 以日文正文为主行、中文作译文', () => {
  const content = [
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize',
    'Style: Dial-JP,Arial,48',
    'Style: Dial-CH,Arial,48',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    'Dialogue: 0,0:13:00.22,0:13:02.93,Dial-JP,,0,0,0,,さては私に一目ぼれしたロリコンね',
    'Dialogue: 0,0:13:00.22,0:13:02.93,Dial-CH,,0,0,0,,想必是对我一见钟情的萝莉控吧'
  ].join('\n');

  const { timedCandidates } = parseSubtitle(content, 'ass');
  const entries = buildLyricsEntries(timedCandidates);

  assert.deepEqual(
    entries.map((entry) => [entry.rawText, entry.translationText]),
    [['さては私に一目ぼれしたロリコンね', '想必是对我一见钟情的萝莉控吧']]
  );
});

test('同一事件日文\\N中文：entries 拆成正文与译文两行', () => {
  const content = [
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize',
    'Style: *Default,Arial,48',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    'Dialogue: 0,0:00:17.17,0:00:21.57,*Default,,0,0,0,,似たような毎日をどこか退屈だと思ってた\\N{\\fn方正中倩简体}{\\fs50}相似的每一天 总会感觉无聊'
  ].join('\n');

  const { timedCandidates } = parseSubtitle(content, 'ass');
  const entries = buildLyricsEntries(timedCandidates);

  assert.deepEqual(
    entries.map((entry) => [entry.rawText, entry.translationText]),
    [['似たような毎日をどこか退屈だと思ってた', '相似的每一天 总会感觉无聊']]
  );
});

test('LRC 同时间戳仍以文件第 1 条为主行（口径不被字幕修复改写）', () => {
  const { entries } = parseLrcMetadataContent('[00:01.00]確認するだけ…\n[00:01.00]只是确认一下…\n');

  assert.equal(entries.length, 1);
  assert.equal(entries[0].rawText, '確認するだけ…');
  assert.equal(entries[0].translationText, '只是确认一下…');
});
