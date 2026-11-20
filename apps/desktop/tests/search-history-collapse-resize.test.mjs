/**
 * 「最近搜索」折叠条数必须跟随容器实际宽度。
 *
 * window.resize 在最大化 / 还原的外壳缓动开始时只发一次；之后容器继续变宽。
 * 只用 window.resize 重算会停在中间宽度，必须同时观察折叠行的 ResizeObserver。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const sourcePath = path.join(here, '..', 'src', 'renderer', 'components', 'SearchInputHistoryPanel.vue');
const source = fs.readFileSync(sourcePath, 'utf8').replace(/\r\n/g, '\n');

test('最近搜索折叠条数观察容器宽度而非只监听 window.resize', () => {
  assert.match(source, /new ResizeObserver/);
  assert.match(source, /historyResizeObserver\.observe\(element\)/);
  assert.match(source, /watch\(collapsedContainerRef,\s*observeHistoryContainer,\s*\{\s*immediate:\s*true\s*\}\)/);
  assert.match(source, /scheduleRecalculateCollapsedHistory\(\)/);
  assert.match(source, /historyResizeObserver\?\.disconnect\(\)/);
  assert.match(source, /window\.addEventListener\('resize',\s*handleWindowResize\)/);
});
