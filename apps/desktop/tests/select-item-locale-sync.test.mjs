/**
 * 界面语言切换时 `<SelectValue />` 立即同步回归：
 * - reka-ui `SelectItemText` 只在 `onMounted` 时向 root 注册一次 `textContent`；
 * - 共享原语 `SelectItem.vue` 监听 `SelectItemText` 的文本变更与 `<KeepAlive>` 激活并重注册；
 * - `WordStatsView.vue` 的 4 个下拉框选项均由响应式 i18n 文案驱动。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rendererDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'renderer');
const readRenderer = (...segments) =>
  fs.readFileSync(path.join(rendererDir, ...segments), 'utf8').replace(/\r\n/g, '\n');

test('SelectItem 原语在 DOM 文本变化与 KeepAlive 激活时重新向 SelectRoot 注册选项文案', () => {
  const source = readRenderer('components', 'ui', 'select', 'SelectItem.vue');

  assert.match(source, /injectSelectRootContext\(\)/);
  assert.match(source, /<SelectItemText\s+ref="itemTextRef"/);
  assert.match(source, /new MutationObserver\(/);
  assert.match(source, /characterData:\s*true/);
  assert.match(source, /childList:\s*true/);
  assert.match(source, /subtree:\s*true/);
  assert.match(source, /onActivated\(/);
  assert.match(source, /rootContext\.onOptionAdd\(/);
  assert.match(source, /onBeforeUnmount\([\s\S]*?textObserver\?\.disconnect\(\)/);
});

test('WordStatsView 的 4 个 Select 下拉选项均使用动态多语言文案', () => {
  const source = readRenderer('views', 'WordStatsView.vue');

  assert.match(source, /t\('wordStats\.scopes\.library'\)/);
  assert.match(source, /t\('wordStats\.scopes\.playlist'\)/);
  assert.match(source, /t\('wordStats\.scopes\.media'\)/);
  assert.match(source, /languageLabel\('ja'\)/);
  assert.match(source, /languageLabel\('en'\)/);
  assert.match(source, /languageLabel\('zh'\)/);
  assert.match(source, /languageLabel\('ko'\)/);
  assert.match(source, /v-for="option in posFilterOptions"/);
  assert.match(source, /posFilterOptions = computed\(/);
  assert.match(source, /t\('wordStats\.sortOptions\.songCount'\)/);
  assert.match(source, /t\('wordStats\.sortOptions\.tokenCount'\)/);
});
