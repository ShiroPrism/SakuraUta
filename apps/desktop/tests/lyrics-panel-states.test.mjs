/**
 * 滚动歌词面板空态静态接线回归。
 *
 * 钉住「加载中 / 加载失败可重试 / 无歌词」三态及 App → Overlay → Panel 的透传链，
 * 避免失败再次退化成无法与「这首歌没有歌词」区分的静默空白。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zhCN from '../src/renderer/i18n/locales/zh-CN.ts';
import en from '../src/renderer/i18n/locales/en.ts';

const renderer = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'renderer');

function readRendererSource(...segments) {
  return fs.readFileSync(path.join(renderer, ...segments), 'utf8').replace(/\r\n/g, '\n');
}

test('LyricsDisplayPanel：空行时渲染三态，且仅空行时渲染', () => {
  const source = readRendererSource('components', 'LyricsDisplayPanel.vue');
  assert.match(source, /v-if="displayedSongLines\.length === 0"/);
  assert.match(source, /<p v-if="isSongLinesLoading">\{\{\s*t\('lyrics\.display\.loading'\)\s*\}\}<\/p>/);
  assert.match(source, /v-else-if="songLinesError"[\s\S]*@click="onRetrySongLines"/);
  assert.match(source, /t\('lyrics\.display\.retryWithReason', \{ error: songLinesError \}\)/);
  assert.match(source, /<p v-else>\{\{\s*t\('lyrics\.display\.empty'\)\s*\}\}<\/p>/);
  assert.equal(zhCN.lyrics.display.loading, '歌词加载中…');
  assert.equal(zhCN.lyrics.display.retryWithReason, '{error} · 点击重试');
  assert.equal(zhCN.lyrics.display.empty, '当前歌曲暂无歌词');
  assert.ok(en.lyrics.display.loading && en.lyrics.display.retryWithReason && en.lyrics.display.empty);
  // 有行时走原来的列表（v-else），空态不得与列表同时渲染。
  assert.match(source, /\n {8}<div\n {10}v-else\n {10}class="flex flex-col gap-3"/);
  // props 契约。
  assert.match(source, /isSongLinesLoading: boolean;/);
  assert.match(source, /songLinesError: string;/);
  assert.match(source, /onRetrySongLines: \(\) => void;/);
});

test('NowPlayingOverlay：三态 prop 原样透传给歌词面板', () => {
  const source = readRendererSource('components', 'NowPlayingOverlay.vue');
  assert.match(source, /:is-song-lines-loading="isSongLinesLoading"/);
  assert.match(source, /:song-lines-error="songLinesError"/);
  assert.match(source, /:on-retry-song-lines="onRetrySongLines"/);
  assert.match(source, /isSongLinesLoading: boolean;/);
  assert.match(source, /songLinesError: string;/);
  assert.match(source, /onRetrySongLines: \(\) => void;/);
});

test('App.vue：按 playingSongId 投影加载/失败态并提供重试入口', () => {
  const source = readRendererSource('App.vue');
  assert.match(
    source,
    /const isSongLinesLoading = computed\(\(\) => songLineStore\.isLoadingSongLines\(audio\.playingSongId\.value\)\)/
  );
  assert.match(
    source,
    /const songLinesError = computed\(\(\) => songLineStore\.getSongLinesError\(audio\.playingSongId\.value\)\)/
  );
  assert.match(source, /void songLineStore\.ensureSongLines\(audio\.playingSongId\.value\)/);
  assert.match(source, /:is-song-lines-loading="isSongLinesLoading"/);
  assert.match(source, /:song-lines-error="songLinesError"/);
  assert.match(source, /:on-retry-song-lines="retrySongLines"/);
});

test('useSongLyrics：暴露加载/失败读取器，且与元信息同形', () => {
  const source = readRendererSource('composables', 'useSongLyrics.ts');
  assert.match(source, /const isLoadingSongLines = \(songId: string\): boolean =>/);
  assert.match(source, /const getSongLinesError = \(songId: string\): string =>/);
  assert.match(source, /isLoadingSongLines,/);
  assert.match(source, /getSongLinesError/);
  assert.match(source, /LYRICS_REQUEST_TIMEOUT_MS = 10_000/);
});
