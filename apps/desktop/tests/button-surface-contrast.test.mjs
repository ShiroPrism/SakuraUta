/**
 * 按钮表面层级（DESIGN.md Control-Surface Contrast Rule / Button Quiet）。
 *
 * 设置 / 列表行里的常规文字动作必须有可见表面，不能退化成静息透明的 ghost；
 * 工具栏、面包屑、图标与菜单才使用 ghost。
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
const read = (...parts) => fs.readFileSync(path.join(renderer, ...parts), 'utf8');

const button = read('components', 'ui', 'button', 'index.ts');
const tokenizer = read('components', 'TokenizerDictionaryPanel.vue');
const webdav = read('components', 'WebDavConnectionsPanel.vue');
const netease = read('components', 'NeteaseAccountPanel.vue');
const playlist = read('views', 'PlaylistView.vue');
const directoryList = read('components', 'DirectoryRootList.vue');
const design = fs.readFileSync(path.join(here, '..', '..', '..', 'DESIGN.md'), 'utf8');
const spec = fs.readFileSync(
  path.join(here, '..', '..', '..', '.trellis', 'spec', 'frontend', 'ui-component-contract.md'),
  'utf8'
);

const variantLine = (name) => button.match(new RegExp(`${name}:\\s*\\n?\\s*'([^']+)'`))?.[1] ?? '';
const buttonBlockAt = (source, marker) => {
  const markerIndex = source.indexOf(marker);
  assert.ok(markerIndex >= 0, `找不到按钮文案：${marker}`);
  const start = source.lastIndexOf('<Button', markerIndex);
  const end = source.indexOf('</Button>', markerIndex);
  assert.ok(start >= 0 && end > start, `找不到 ${marker} 对应的 Button 块`);
  return source.slice(start, end);
};
const buttonBlockAfter = (source, marker) => {
  const markerIndex = source.indexOf(marker);
  assert.ok(markerIndex >= 0, `找不到标记：${marker}`);
  const start = source.indexOf('<Button', markerIndex);
  const end = source.indexOf('</Button>', start);
  assert.ok(start >= 0 && end > start, `找不到 ${marker} 之后的 Button 块`);
  return source.slice(start, end);
};

test('quiet 变体有可见表面、无边框，并保留禁用态由基础样式接管', () => {
  const quiet = variantLine('quiet');
  assert.ok(quiet, 'button/index.ts 必须导出 quiet 变体');
  assert.match(quiet, /bg-\[var\(--ok-surface-2\)\]/);
  assert.doesNotMatch(quiet, /\bborder\b/);
  assert.match(quiet, /text-\[var\(--ok-text-secondary\)\]/);
  assert.match(quiet, /hover:bg-\[var\(--ok-surface-3\)\]/);
  assert.match(quiet, /hover:text-\[var\(--ok-text-primary\)\]/);
  assert.match(quiet, /active:bg-\[var\(--ok-surface-active\)\]/);
  assert.match(button, /disabled:border-transparent/);
  assert.match(button, /disabled:bg-surface-3/);
  assert.match(button, /disabled:text-\[var\(--ok-text-disabled\)\]/);
});

test('分词词典行文字动作与 footer 使用可见表面', () => {
  assert.match(buttonBlockAt(tokenizer, "t('dictionary.tokenizer.selectAria'"), /variant="secondary"/);
  assert.match(buttonBlockAt(tokenizer, "t('dictionary.tokenizer.redownloadAria'"), /variant="quiet"/);
  const deleteButton = buttonBlockAt(tokenizer, "t('dictionary.tokenizer.deleteAria'");
  assert.match(deleteButton, /variant="quiet"/);
  assert.match(deleteButton, /text-\[var\(--ok-danger\)\]/);
  const footerButton = buttonBlockAfter(tokenizer, "t('dictionary.tokenizer.footerHint')");
  assert.match(footerButton, /variant="secondary"/);
  assert.doesNotMatch(footerButton, /variant="ghost"/);
  assert.equal(zhCN.dictionary.tokenizer.rebuildAllButton, '重建整个曲库索引');
  assert.equal(en.dictionary.tokenizer.rebuildAllButton, 'Rebuild Full Library Index');
});

test('WebDAV 行文字动作 quiet，浏览目录 secondary，面包屑 / 图标刷新保持 ghost', () => {
  assert.match(buttonBlockAt(webdav, "t('webdav.browseButton')"), /variant="secondary"/);
  assert.match(buttonBlockAt(webdav, "t('webdav.editButton')"), /variant="quiet"/);
  assert.match(buttonBlockAt(webdav, "t('webdav.refreshAria'"), /variant="quiet"/);
  const deleteButton = buttonBlockAt(webdav, "t('webdav.deleteAria'");
  assert.match(deleteButton, /variant="quiet"/);
  assert.match(deleteButton, /text-\[var\(--ok-danger\)\]/);
  assert.match(buttonBlockAt(webdav, "t('webdav.browse.upButton')"), /variant="ghost"/);
  assert.match(buttonBlockAt(webdav, ':aria-label="t(\'webdav.browse.refreshDirAria\')"'), /variant="ghost"/);
});

test('网易云账号的刷新 / 退出与歌单删除使用 quiet，同步保持 secondary', () => {
  assert.equal((netease.match(/variant="quiet"/g) ?? []).length, 2);
  assert.doesNotMatch(netease, /variant="ghost"/);
  assert.match(buttonBlockAt(netease, '@click="onRefreshStatus"'), /variant="quiet"/);
  assert.match(buttonBlockAt(netease, '@click="onLogout"'), /variant="quiet"/);

  assert.match(buttonBlockAt(playlist, '@click="onSync"'), /variant="secondary"/);
  const deleteButton = buttonBlockAt(playlist, '@click="openDeleteDialog"');
  assert.match(deleteButton, /variant="quiet"/);
  assert.match(deleteButton, /text-\[var\(--ok-danger\)\]/);
});

test('图标删除与工具栏动作不改成 quiet', () => {
  assert.doesNotMatch(directoryList, /variant="quiet"/);
});

test('DESIGN 与 UI 契约记录 quiet / ghost / secondary 的边界', () => {
  assert.match(design, /\*\*Quiet:\*\*/);
  assert.match(design, /`ghost` 只用于工具栏、图标动作与低强调菜单项/);
  assert.match(design, /设置 \/ 列表行里的常规文字动作使用 `quiet`/);
  assert.match(spec, /列表行常规文字动作用 `quiet`/);
  assert.match(spec, /`ghost` 仅限工具栏 \/ 图标 \/ 菜单/);
});
