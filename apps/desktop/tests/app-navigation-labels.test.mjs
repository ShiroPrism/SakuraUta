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

const HERE = path.dirname(fileURLToPath(import.meta.url));
const RENDERER = path.join(HERE, '..', 'src', 'renderer');
const read = (relativePath) => readFile(path.join(RENDERER, relativePath), 'utf8');

test('「音乐库」入口在侧栏与标题栏同名', async () => {
  const [router, navigation] = await Promise.all([read('router.ts'), read('composables/useAppNavigation.ts')]);

  assert.match(router, /\{ id: 'library', label: '音乐库', icon: Library \}/);
  assert.match(navigation, /library: '音乐库'/);
});
