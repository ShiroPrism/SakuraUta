/**
 * 播放进度条歌词预览的选行与文本清洗。
 *
 * 环境无关：只 import renderer 的纯函数，不启动 Electron、不读真实曲库。
 * 运行：`pnpm check:renderer`（根入口）或 `pnpm --filter @okashi/desktop test:renderer`。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findDisplayLineTextAtOrBefore } from '../src/renderer/utils/lyricLines.ts';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const RENDERER = path.join(HERE, '..', 'src', 'renderer');
const read = (relativePath) => readFile(path.join(RENDERER, relativePath), 'utf8');

const displayLine = (time, rawText, extras = {}) => ({
  time,
  rawText,
  endTime: null,
  ...extras
});

test('无展示行或时间无效时没有预览文本', () => {
  assert.equal(findDisplayLineTextAtOrBefore([], 5), null);
  assert.equal(findDisplayLineTextAtOrBefore([displayLine(1, '第一句')], Number.NaN), null);
  assert.equal(findDisplayLineTextAtOrBefore([displayLine(1, '第一句')], Number.POSITIVE_INFINITY), null);
});

test('指针早于首行时不继承播放侧的首行兜底', () => {
  const lines = [displayLine(3, '第一句'), displayLine(8, '第二句')];

  assert.equal(findDisplayLineTextAtOrBefore(lines, 2.999), null);
});

test('精确命中首行时显示该行原文', () => {
  const lines = [displayLine(3, '第一句'), displayLine(8, '第二句')];

  assert.equal(findDisplayLineTextAtOrBefore(lines, 3), '第一句');
});

test('两行之间保留最后一条已经开始的原文', () => {
  const lines = [displayLine(3, '第一句'), displayLine(8, '第二句')];

  assert.equal(findDisplayLineTextAtOrBefore(lines, 5), '第一句');
  assert.equal(findDisplayLineTextAtOrBefore(lines, 7.999), '第一句');
});

test('晚于末行时保留末行原文', () => {
  const lines = [displayLine(3, '第一句'), displayLine(8, '第二句')];

  assert.equal(findDisplayLineTextAtOrBefore(lines, 30), '第二句');
});

test('命中行的原文首尾空白会被裁掉', () => {
  const lines = [displayLine(3, '  第一句  '), displayLine(8, '第二句')];

  assert.equal(findDisplayLineTextAtOrBefore(lines, 4), '第一句');
});

test('命中行只有空白时不生成空文本行', () => {
  const lines = [displayLine(3, '   '), displayLine(8, '第二句')];

  assert.equal(findDisplayLineTextAtOrBefore(lines, 4), null);
});

test('只返回 rawText，不泄漏译文、罗马音或注音', () => {
  const lines = [
    displayLine(3, '原文', {
      translationText: '译文',
      romajiText: 'romaji',
      rubyText: '注音'
    })
  ];

  assert.equal(findDisplayLineTextAtOrBefore(lines, 4), '原文');
});

test('组合根经底栏把当前媒体展示行传给进度条，并在媒体/时长变化时重算', async () => {
  const [app, projection, bottomBar, progressBar] = await Promise.all([
    read('App.vue'),
    read('composables/usePlaybackDisplayProjection.ts'),
    read('components/navigation/BottomPlayerBar.vue'),
    read('components/PlayerProgressBar.vue')
  ]);

  assert.match(
    app,
    /const progressPreviewLines = computed\(\(\) =>\s*currentMediaIsVideo\.value\s*\?\s*currentMediaDisplayLines\.value\s*:\s*applyTemporaryOffsetToDisplayLines\(currentMediaDisplayLines\.value, lyrics\.temporaryLyricOffset\.value\)\s*\);/s
  );
  assert.match(app, /:preview-lines="progressPreviewLines"/);
  assert.match(
    app,
    /const currentMediaDisplayLines = computed\(\(\) =>\s*currentMediaIsVideo\.value \? videoDisplayLines\.value : lyricsTimeline\.displayedSongLines\.value\s*\);/s
  );
  assert.match(
    projection,
    /const videoDisplayLines = computed\(\(\) =>\s*buildDisplayLyricLines\(songLineStore\.getSongLines\(video\.currentVideoSongId\.value \?\? ''\)\)\s*\);/s
  );
  assert.match(bottomBar, /:preview-lines="previewLines"/);
  assert.match(bottomBar, /previewLines: readonly DisplayLyricLine\[\];/);
  assert.match(progressBar, /previewLines: readonly DisplayLyricLine\[\];/);
  assert.match(progressBar, /findDisplayLineTextAtOrBefore\(props\.previewLines, previewTime\)/);
  assert.match(progressBar, /watch\(\[\(\) => props\.duration, \(\) => props\.previewLines\], renderPreview\);/);
  assert.match(progressBar, /max-width: min\(420px, calc\(100vw - 32px\)\);/);
  assert.match(progressBar, /-webkit-line-clamp: 2;/);
  assert.match(progressBar, /bubble\.getBoundingClientRect\(\)\.width/);
  assert.match(progressBar, /rootWidth - bubbleWidth \/ 2 - PREVIEW_EDGE_GAP/);
});

test('提示保持单一 aria-hidden 气泡，时间和原文各自带显式主题色', async () => {
  const progressBar = await read('components/PlayerProgressBar.vue');
  const previewRule = progressBar.match(/\.ok-progress__preview \{([\s\S]*?)\}/)?.[1] ?? '';
  const dotRule = progressBar.match(/\.ok-progress__preview-dot \{([\s\S]*?)\}/)?.[1] ?? '';
  const textRule = progressBar.match(/\.ok-progress__preview-text \{([\s\S]*?)\}/)?.[1] ?? '';

  assert.equal(progressBar.match(/class="ok-progress__preview"/g)?.length, 1);
  assert.match(progressBar, /aria-hidden="true"/);
  assert.match(previewRule, /pointer-events: none;/);
  assert.match(previewRule, /background: var\(--ok-surface-2\);/);
  assert.match(previewRule, /border: 1px solid var\(--ok-border-strong\);/);
  assert.match(previewRule, /border-radius: 8px;/);
  assert.match(dotRule, /width: 5px;/);
  assert.match(dotRule, /height: 5px;/);
  assert.match(dotRule, /background: var\(--ok-brand\);/);
  assert.match(progressBar, /class="ok-progress__preview-dot"><\/span>/);
  assert.match(progressBar, /class="ok-progress__preview-time text-\[var\(--ok-text-secondary\)\]"/);
  assert.doesNotMatch(progressBar, /class="ok-progress__preview-caption/);
  assert.doesNotMatch(progressBar, />歌词<\/span>/);
  assert.match(progressBar, /class="ok-progress__preview-text text-\[var\(--ok-text-primary\)\]"/);
  assert.match(textRule, /font-size: 13px;/);
  assert.match(textRule, /font-weight: 600;/);
  assert.match(textRule, /-webkit-line-clamp: 2;/);
});

test('pointercancel 独立收口：释放捕获、退出拖动并清掉提示', async () => {
  const progressBar = await read('components/PlayerProgressBar.vue');
  const handler = progressBar.match(/const onPointerCancel = \(event: PointerEvent\) => \{([\s\S]*?)\n\};/)?.[1] ?? '';

  assert.match(progressBar, /@pointercancel="onPointerCancel"/);
  assert.match(handler, /hasPointerCapture\?\.\(event\.pointerId\)/);
  assert.match(handler, /releasePointerCapture\(event\.pointerId\)/);
  assert.match(handler, /isDragging\.value = false;/);
  assert.match(handler, /clearPreview\(\);/);
});

test('段落解析分点：经组合根与底栏透传，支持刻度绘制、段号气泡与点击吸附', async () => {
  const [app, bottomBar, progressBar] = await Promise.all([
    read('App.vue'),
    read('components/navigation/BottomPlayerBar.vue'),
    read('components/PlayerProgressBar.vue')
  ]);

  assert.match(
    app,
    /buildProgressSegmentMarkers\(grammarSidecarResult\.value, lyricsTimeline\.displayedSongLines\.value\)/
  );
  assert.match(app, /:segment-markers="progressSegmentMarkers"/);
  assert.match(bottomBar, /:segment-markers="segmentMarkers"/);
  assert.match(bottomBar, /segmentMarkers\?: readonly ProgressSegmentMarker\[\]/);

  assert.match(progressBar, /class="ok-progress__markers"/);
  assert.match(progressBar, /class="ok-progress__marker"/);
  assert.match(progressBar, /:data-segment-ordinal="marker\.ordinal"/);
  assert.match(progressBar, /class="ok-progress__preview-segment text-\[var\(--ok-brand-text\)\]"/);
  assert.match(progressBar, /const MARKER_SNAP_RADIUS_PX = 6/);
  assert.match(progressBar, /findNearestProgressMarkerWithinPx/);
  assert.match(progressBar, /findProgressSegmentAtTime/);
  assert.match(progressBar, /!isDragging\.value && rootWidth > 0/);
  assert.match(progressBar, /watch\(\(\) => props\.segmentMarkers, renderPreview\)/);
  assert.doesNotMatch(progressBar, /#[0-9a-fA-F]{3,8}\b/, '进度条分点颜色必须走 --ok-* token');
});
