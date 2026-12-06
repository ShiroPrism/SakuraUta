/**
 * 滚动歌词译文/罗马音开关 GSAP 锚定居中动效契约回归。
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const RENDERER = path.join(HERE, '..', 'src', 'renderer');

function readRenderer(...segments) {
  return readFileSync(path.join(RENDERER, ...segments), 'utf8').replace(/\r\n/g, '\n');
}

test('LyricsDisplayPanel 接入 useLyricsSublineMotion，行容器与内层样式过渡分离且关闭浏览器自动锚定', () => {
  const displaySource = readRenderer('components', 'LyricsDisplayPanel.vue');

  assert.match(displaySource, /\[overflow-anchor:none\]/, '滚动容器必须禁用浏览器自动滚动锚定');
  assert.match(displaySource, /@scroll="handleLyricsScroll"/, '滚动事件必须先经过锚定屏蔽守卫');
  assert.match(displaySource, /if \(isAnchoringScroll\.value\) \{\s*return;\s*\}/);
  assert.match(displaySource, /useLyricsSublineMotion\(/);
  assert.match(displaySource, /renderedShowRomaji && line\.romajiText/);
  assert.match(displaySource, /renderedShowTranslation && line\.translationText/);
  assert.match(displaySource, /data-lyric-main/);
  assert.match(displaySource, /data-lyric-subline="romaji"/);
  assert.match(displaySource, /data-lyric-subline="translation"/);
  assert.match(
    displaySource,
    /:ref="lyricLineRefFor\(index\)"\s+class="w-full min-w-0 cursor-pointer"/,
    '外层行节点只承接 ref 与 GSAP 位移，不与内层 CSS transform 过渡冲突'
  );
});

test('useLyricsSublineMotion 使用 GSAP 两阶段时间线，具备锚定居中、中断清理与减少动态效果降级', () => {
  const motionSource = readRenderer('composables', 'useLyricsSublineMotion.ts');

  assert.match(motionSource, /import gsap from 'gsap';/);
  assert.match(motionSource, /prefers-reduced-motion: reduce/);
  assert.match(motionSource, /activeTimeline\.kill\(\)/);
  assert.match(motionSource, /clearProps:\s*'transform,willChange'/);
  assert.match(motionSource, /clearProps:\s*'opacity,transform,willChange'/);
  assert.match(motionSource, /isAnchoringScroll\.value = true;/);
  assert.match(motionSource, /scroller\.scrollTop \+= delta;/);
  assert.match(motionSource, /resolvePhase1Wait/);
  assert.match(motionSource, /onBeforeUnmount\(/);
});
