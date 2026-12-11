/**
 * 全局重建任务 toast（DESIGN.md Global Task Toast）。
 *
 * 顶部居中、单行、最大 420px；使用 surface-2 + border-strong + Popover Lift，
 * 不再是全宽、毛玻璃的横幅。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zhCN from '../src/renderer/i18n/locales/zh-CN.ts';
import en from '../src/renderer/i18n/locales/en.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const renderer = path.join(here, '..', 'src', 'renderer');
const banner = fs.readFileSync(path.join(renderer, 'components', 'navigation', 'RebuildBanner.vue'), 'utf8');
const app = fs.readFileSync(path.join(renderer, 'App.vue'), 'utf8');
const design = fs.readFileSync(path.join(here, '..', '..', '..', 'DESIGN.md'), 'utf8');

test('全局任务 toast 顶部居中、最大 420px，不再全宽', () => {
  assert.doesNotMatch(banner, /left-4 right-4/);
  assert.match(banner, /absolute inset-x-0 top-12 z-50 mx-auto w-\[calc\(100vw-2rem\)\] max-w-\[420px\]/);
});

test('toast 表面、边框与 Popover Lift 阴影；无模糊、无旧 alias', () => {
  assert.match(banner, /rounded-\[10px\] border border-\[var\(--ok-border-strong\)\] bg-\[var\(--ok-surface-2\)\]/);
  assert.match(banner, /shadow-\[0_10px_30px_rgba\(0,0,0,0\.45\)\]/);
  assert.doesNotMatch(banner, /backdrop-blur/);
  assert.doesNotMatch(banner, /ok-rebuild-card/);
  assert.doesNotMatch(app, /ok-rebuild-card/);
});

test('单行结构、状态语义与失败计数 danger', () => {
  assert.match(banner, /role="status"/);
  assert.match(banner, /aria-live="polite"/);
  assert.match(banner, /pointer-events-none/);
  assert.match(banner, /whitespace-nowrap/);
  assert.match(banner, /w-px/);
  assert.match(banner, /truncate text-xs text-\[var\(--ok-text-secondary\)\]/);
  assert.match(banner, /text-\[11px\] tabular-nums/);
  assert.match(banner, /v-if="failedSongs > 0" class="text-\[var\(--ok-danger\)\]"/);
  assert.match(banner, /t\('nav\.rebuildTitle'\)/);
  assert.match(banner, /t\('nav\.indexTitle'\)/);
  assert.match(banner, /t\('nav\.enrichTitle'\)/);
  assert.match(app, /v-if="isRebuilding \|\| isIndexing \|\| showEnrichBanner"/);
  assert.equal(zhCN.nav.rebuildTitle, '索引重建中');
  assert.equal(zhCN.nav.indexTitle, '媒体库索引中');
  assert.equal(zhCN.nav.enrichTitle, '后台分词中');
  assert.equal(en.nav.rebuildTitle, 'Rebuilding Index');
  assert.equal(en.nav.indexTitle, 'Indexing Library');
  assert.equal(en.nav.enrichTitle, 'Tokenizing Lyrics');
});

test('DESIGN 记录 Global Task Toast 并移除 --ok-rebuild-card alias', () => {
  assert.match(design, /### Global Task Toast/);
  assert.match(design, /max-w-\[420px\]/);
  assert.match(design, /Popover Lift/);
  assert.doesNotMatch(design, /--ok-rebuild-card/);
});
