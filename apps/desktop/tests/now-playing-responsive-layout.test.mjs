/**
 * 全屏播放面板的竖屏布局契约。
 *
 * 面板固定 inset-0，viewport 的宽高比就是面板比例；竖屏继续左右并排会把两栏压到不可读。
 * 这里钉住 CSS 的默认双栏与竖屏上下两行，防止以后把 `grid-cols-2` 写回模板。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const overlayPath = path.join(here, '..', 'src', 'renderer', 'components', 'NowPlayingOverlay.vue');
const source = fs.readFileSync(overlayPath, 'utf8').replace(/\r\n/g, '\n');

test('全屏播放面板默认保持左右双栏', () => {
  assert.match(source, /class="np-content grid min-h-0 flex-1[^"]*"/);
  assert.doesNotMatch(source, /grid-cols-2/);
  assert.match(source, /\.np-content\s*\{[\s\S]*?grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/);
});

test('竖屏按实际宽高比切换为上下两行', () => {
  assert.match(
    source,
    /@media\s*\(max-aspect-ratio:\s*1\/1\)\s*\{[\s\S]*?\.np-content\s*\{[\s\S]*?grid-template-columns:\s*minmax\(0,\s*1fr\)[\s\S]*?grid-template-rows:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)[\s\S]*?gap:\s*12px;[\s\S]*?padding:\s*12px 12px 100px;[\s\S]*?\.np-tabs\s*>\s*button\s*\{[\s\S]*?flex:\s*0 0 auto;[\s\S]*?min-width:\s*120px;/
  );
});
