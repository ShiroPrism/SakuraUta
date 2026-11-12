/**
 * 多选歌词播放的段构造回归。
 *
 * 段终点必须是「下一行开始时间」，相邻段才能在 `useShadowReading` 里无 seek 合并；
 * 旧口径（下一行 − 0.2s）导致每句都 pause/seek/play 一次，听感就是一卡一卡。
 *
 * 环境无关：只 import renderer 的纯函数，不启动 Electron、不读真实曲库。
 * 运行：`pnpm check:renderer`（根入口）或 `pnpm --filter @okashi/desktop test:renderer`。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSelectedLineSegments } from '../src/renderer/utils/lyricLines.ts';

const lines = (times) => times.map((time) => ({ time }));

test('连续选中合并为单段：终点是末句的下一句开始', () => {
  assert.deepEqual(buildSelectedLineSegments(lines([10, 13, 16, 20]), [0, 1, 2]), [{ start: 10, end: 20 }]);
});

test('非连续选中仍按段跳过未选句', () => {
  assert.deepEqual(buildSelectedLineSegments(lines([10, 13, 16, 20]), [0, 2]), [
    { start: 10, end: 13 },
    { start: 16, end: 20 }
  ]);
});

test('末尾连续选中：末段终点为 null，交给播放侧 5s 兜底', () => {
  assert.deepEqual(buildSelectedLineSegments(lines([10, 13, 16, 20]), [2, 3]), [{ start: 16, end: null }]);
});

test('选中下标乱序时仍按歌词行序输出段', () => {
  assert.deepEqual(buildSelectedLineSegments(lines([10, 13, 16, 20]), [3, 1, 0]), [
    { start: 10, end: 16 },
    { start: 20, end: null }
  ]);
});

test('空选择或空歌词行返回空段列表', () => {
  assert.deepEqual(buildSelectedLineSegments(lines([10, 13]), []), []);
  assert.deepEqual(buildSelectedLineSegments([], [0, 1]), []);
  assert.deepEqual(buildSelectedLineSegments([], []), []);
});
