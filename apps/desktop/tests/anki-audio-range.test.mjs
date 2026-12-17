import { test } from 'node:test';
import assert from 'node:assert/strict';

import { buildDisplayLyricLines } from '../src/renderer/utils/lyricLines.ts';
import { getAnkiAudioRange, getAnkiVideoStillTimeSec } from '../src/renderer/utils/ankiAudioRange.ts';

function songLine(time, rawText, endTime = null) {
  return { time, rawText, endTime };
}

function ankiLine(time, rawText) {
  return { time, rawText };
}

test('终点与影子跟读一致：有下一行时用「下一行 − 0.2s」', () => {
  const display = buildDisplayLyricLines([songLine(10, 'A'), songLine(20, 'B')]);
  assert.deepEqual(getAnkiAudioRange([ankiLine(10, 'A')], display), { startSec: 10, endSec: 19.8 });
});

test('自带结束时间优先，且不再减 0.2s', () => {
  const display = buildDisplayLyricLines([songLine(10, 'A', 12.5), songLine(20, 'B')]);
  assert.deepEqual(getAnkiAudioRange([ankiLine(10, 'A')], display), { startSec: 10, endSec: 12.5 });
});

test('末行无自带结束时间：与影子跟读一样兜底 5s', () => {
  const display = buildDisplayLyricLines([songLine(10, 'A')]);
  assert.deepEqual(getAnkiAudioRange([ankiLine(10, 'A')], display), { startSec: 10, endSec: 15 });
});

test('多选范围：起点取首行，终点取最后一条选中行的结束时间', () => {
  const display = buildDisplayLyricLines([songLine(10, 'A'), songLine(20, 'B'), songLine(30, 'C')]);
  assert.deepEqual(getAnkiAudioRange([ankiLine(20, 'B'), ankiLine(10, 'A')], display), { startSec: 10, endSec: 29.8 });
});

test('选中时间与展示行存在 5ms 容差时仍按同一行计算', () => {
  const display = buildDisplayLyricLines([songLine(10, 'A'), songLine(20, 'B')]);
  assert.deepEqual(getAnkiAudioRange([ankiLine(10.004, 'A')], display), { startSec: 10.004, endSec: 19.8 });
});

test('空选择返回 null', () => {
  const display = buildDisplayLyricLines([songLine(10, 'A')]);
  assert.equal(getAnkiAudioRange([], display), null);
  assert.equal(getAnkiVideoStillTimeSec([], display, 10), null);
});

test('视频截图时间：更早行也被选中时仍取命中行的中点', () => {
  const display = buildDisplayLyricLines([songLine(10, 'A'), songLine(20, 'B'), songLine(30, 'C')]);
  assert.equal(getAnkiVideoStillTimeSec([ankiLine(10, 'A'), ankiLine(20, 'B')], display, 20), 24.9);
});

test('视频截图时间：缺少命中行时防御性回退到最早保留行', () => {
  const display = buildDisplayLyricLines([songLine(10, 'A'), songLine(20, 'B'), songLine(30, 'C')]);
  assert.equal(getAnkiVideoStillTimeSec([ankiLine(30, 'C'), ankiLine(10, 'A')], display, 20), 14.9);
});

test('视频截图时间：命中时间沿用展示行的 5ms 匹配容差', () => {
  const display = buildDisplayLyricLines([songLine(10, 'A'), songLine(20, 'B'), songLine(30, 'C')]);
  const stillTime = getAnkiVideoStillTimeSec([ankiLine(10, 'A'), ankiLine(20.004, 'B')], display, 20);
  assert.ok(stillTime !== null && Math.abs(stillTime - 24.902) < 1e-9);
});

test('视频截图时间：优先使用字幕自带结束时间的中点', () => {
  const display = buildDisplayLyricLines([songLine(10, 'A', 12.5), songLine(20, 'B')]);
  assert.equal(getAnkiVideoStillTimeSec([ankiLine(10, 'A')], display, 10), 11.25);
});

test('视频截图时间：末行无结束时间时沿同一 5 秒兜底取中点', () => {
  const display = buildDisplayLyricLines([songLine(10, 'A')]);
  assert.equal(getAnkiVideoStillTimeSec([ankiLine(10, 'A')], display, 10), 12.5);
});
