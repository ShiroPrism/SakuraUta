/**
 * 顶层导航文案（离线）。
 *
 * 侧栏与自定义标题栏必须共用同一个页面名，避免改名只改一半。
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import zhCN from '../src/renderer/i18n/locales/zh-CN.ts';
import en from '../src/renderer/i18n/locales/en.ts';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const RENDERER = path.join(HERE, '..', 'src', 'renderer');
const read = (relativePath) => readFile(path.join(RENDERER, relativePath), 'utf8');

test('「音乐库」入口在侧栏与标题栏同名', async () => {
  const [router, navigation] = await Promise.all([read('router.ts'), read('composables/useAppNavigation.ts')]);

  assert.match(router, /\{ id: 'library', labelKey: 'nav\.library', icon: Library \}/);
  assert.match(navigation, /SIDEBAR_ITEMS\.find\(\(item\) => item\.id === currentView\.value\)\?\.labelKey/);
  assert.doesNotMatch(navigation, /const PAGE_TITLES\b/);
  assert.equal(zhCN.nav.library, '音乐库');
  assert.equal(en.nav.library, 'Library');
});
