/**
 * 桌面原生交互护栏契约（离线）：
 *   1. 全局默认不可框选（`body` `select-none`），仅输入控件与阅读/诊断区域开放 `select-text`；
 *   2. 图片与链接禁止被原生拖出窗口（CSS `-webkit-user-drag: none` + `dragstart` 拦截）。
 */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const RENDERER = path.join(HERE, '..', 'src', 'renderer');
const read = (relativePath) => readFile(path.join(RENDERER, relativePath), 'utf8');

test('globals.css 默认全局不可选中，恢复输入控件选择并禁止图片/链接拖拽', async () => {
  const globals = await read('styles/globals.css');

  assert.match(globals, /body\s*\{\s*@apply text-foreground select-none;\s*\}/);
  assert.match(globals, /input,\s*textarea,\s*\[contenteditable='true'\]\s*\{\s*user-select:\s*text;\s*\}/);
  assert.match(globals, /img,\s*a\s*\{\s*-webkit-user-drag:\s*none;\s*\}/);
});

test('useWebDefaultsGuard 拦截 img/a 的 dragstart 并在卸载时清理监听', async () => {
  const guard = await read('composables/useWebDefaultsGuard.ts');

  assert.match(guard, /document\.addEventListener\('dragstart', blockNativeDrag, true\)/);
  assert.match(guard, /document\.removeEventListener\('dragstart', blockNativeDrag, true\)/);
  assert.match(guard, /target instanceof HTMLImageElement \|\| target instanceof HTMLAnchorElement/);
  assert.match(guard, /target\.closest\('img, a'\)/);
});

test('阅读学习与诊断报错区域显式保留 select-text', async () => {
  const files = [
    'components/GrammarBlockDetailPanel.vue',
    'components/LyricsMetadataPanel.vue',
    'components/TokenizationPanel.vue',
    'components/ParagraphTokenizationView.vue',
    'components/WordDetailPopup.vue',
    'components/VideoPlaybackPanel.vue',
    'components/settings/SettingsAnkiSection.vue'
  ];

  for (const file of files) {
    const content = await read(file);
    assert.match(content, /\bselect-text\b/, `${file} 必须显式标记 select-text`);
  }
});
