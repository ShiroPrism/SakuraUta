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
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildSelectedLineSegments } from '../src/renderer/utils/lyricLines.ts';

const here = path.dirname(fileURLToPath(import.meta.url));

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

test('多选开启时歌词元信息行显示手型，关闭时保持文本光标', () => {
  const source = fs
    .readFileSync(path.join(here, '..', 'src', 'renderer', 'components', 'LyricsMetadataPanel.vue'), 'utf8')
    .replace(/\r\n/g, '\n');

  assert.match(
    source,
    /:class="\[entryRowClass\(entry, entryIndex\), isMultiSelectEnabled \? 'cursor-pointer' : ''\]"/,
    '行手型只在多选开启时生效，关闭多选不得让行看起来可点'
  );
  const rowClickAt = source.indexOf('@click="toggleLineSelection(buildEntryKey(entry, entryIndex))"');
  assert.ok(rowClickAt > 0);
  const rowTag = source.slice(source.lastIndexOf('<div', rowClickAt), source.indexOf('>', rowClickAt));
  assert.doesNotMatch(rowTag, / class="[^"]*cursor-pointer/, '行容器不得常驻 cursor-pointer');
});

test('播放上下文当前行高亮：元信息面板使用 currentLineTime，搜索页不传', () => {
  const read = (...segments) =>
    fs.readFileSync(path.join(here, '..', 'src', 'renderer', ...segments), 'utf8').replace(/\r\n/g, '\n');
  const metadataSource = read('components', 'LyricsMetadataPanel.vue');
  const displaySource = read('components', 'LyricsDisplayPanel.vue');
  const searchSource = read('views', 'SearchView.vue');

  assert.match(metadataSource, /currentLineTime\?: number \| null/);
  assert.match(
    metadataSource,
    /const isCurrentEntry = \(entry: \{ time: number \}\): boolean =>[\s\S]*?Math\.abs\(entry\.time - props\.currentLineTime\) <= LOCATED_TIME_EPSILON/
  );
  assert.match(metadataSource, /:data-current-entry="isCurrentEntry\(entry\) \? 'true' : undefined"/);
  assert.match(metadataSource, /当前句/);
  assert.match(displaySource, /:current-line-time="displayedSongLines\[activeLyricIndex\]\?\.time \?\? null"/);
  assert.doesNotMatch(searchSource, /current-line-time/, '搜索页不得引入播放行派生状态（ADR-0023）');
});

test('歌词元信息来源：两列、本地定位、YouTube 外链，且不再显示只读备注', () => {
  const source = fs
    .readFileSync(path.join(here, '..', 'src', 'renderer', 'components', 'LyricsMetadataPanel.vue'), 'utf8')
    .replace(/\r\n/g, '\n');

  assert.doesNotMatch(source, /只读，可选择复制/);
  assert.doesNotMatch(source, /metadataHeaderNote/);
  assert.match(source, /v-if="canRevealSource"/);
  assert.match(source, /revealFileInFolder/);
  assert.match(source, /:href="tag\.href"/);
  assert.match(source, /target="_blank"/);
  assert.match(source, /rel="noopener noreferrer"/);
});

test('朗读所选与其它多选动作一样常驻，只按 disabled 置灰', () => {
  const source = fs
    .readFileSync(path.join(here, '..', 'src', 'renderer', 'components', 'LyricsMetadataPanel.vue'), 'utf8')
    .replace(/\r\n/g, '\n');

  assert.doesNotMatch(source, /v-if="selectedReadLanguage"/);
  assert.match(source, /:disabled="readingSelectedDisabled"/);
});
