/**
 * 歌词元信息面板的切入瞬时定位与播放平滑跟随回归契约（离线）。
 *
 * 锁定根因修复：切入 / 重进「歌词元信息」（切页签回来、重开播放面板、切歌首次上屏）
 * 在播放态下直接以 `'instant'` 落位到当前句，不再从顶部滑过去；停留在页签内换行
 * 继续走 `'smooth'`，暂停态保留浏览位置，失活与手动滚动时清理定时器与在飞滚动。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const panelPath = path.join(here, '..', 'src', 'renderer', 'components', 'LyricsMetadataPanel.vue');
const panel = fs.readFileSync(panelPath, 'utf8');

test('LyricsMetadataPanel 复用 centerRowInScroller 并支持 instant/smooth 双模式', () => {
  assert.match(
    panel,
    /import \{ centerRowInScroller, type CenterRowMode \} from '\.\.\/utils\/centerRowInScroller\.js';/
  );
  assert.match(panel, /const centerEntry = \(selector: string, mode: CenterRowMode = 'smooth'\)/);
  assert.match(panel, /if \(!scroller \|\| scroller\.clientHeight <= 0\) \{/);
  assert.match(panel, /centerRowInScroller\(scroller, target, mode\);/);
  assert.doesNotMatch(panel, /smoothScrollTo\(/);
});

test('切入或重进歌词元信息时瞬时落位，停留期间换行平滑跟随，暂停不强拉', () => {
  assert.match(
    panel,
    /const isEntry = !oldValues \|\| oldValues\[2\] === false \|\| oldValues\[3\] !== sourcePath \|\| !oldValues\[1\];/
  );
  assert.match(panel, /if \(isActive === false \|\| props\.isPlaying !== true \|\| !entryCount\) \{/);
  assert.match(panel, /playbackFollowPausedUntil = 0;\s*scheduleCenterCurrentEntry\('instant'\);/);
  assert.match(panel, /scheduleCenterCurrentEntry\('smooth'\);/);
});

test('失活与手动滚动时清理播放跟随定时器和在飞平滑滚动', () => {
  assert.match(
    panel,
    /const markManualScrollIntent = \(\) => \{[\s\S]*clearPlaybackCenteringTimers\(\);[\s\S]*cancelSmoothScroll\(scroller\);/
  );
  assert.match(
    panel,
    /watch\(\s*\(\) => props\.isActive,\s*\(active\) => \{\s*if \(active === false\) \{\s*clearPlaybackCenteringTimers\(\);[\s\S]*cancelSmoothScroll\(scrollerRef\.value\);/
  );
});
