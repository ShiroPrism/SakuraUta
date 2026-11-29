/**
 * 滚动歌词 active 行居中时机的回归。
 *
 * 背景（0.86.0）：active 行带 `font-size` 过渡（360ms），折行长行在字号变大后会多折一行；
 * 旧实现四档重试里「首个成功即取消后续」，量到的是过渡刚开始时的旧高度，长行居中偏上。
 *
 * 本测试钉住三件事：
 * 1. 重试节奏覆盖 360ms 过渡，且四档全部执行（尝试体内不再取消后续档）；
 * 2. active 行有独立的 ResizeObserver，行高变化时补一次居中；
 * 3. `centerRowInScroller` 的居中目标按行的**实际（含折行）高度**计算。
 */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const RENDERER = path.join(HERE, '..', 'src', 'renderer');
const COMPOSABLE = path.join(RENDERER, 'composables', 'useLyricsTimeline.ts');

const readComposable = () => readFile(COMPOSABLE, 'utf8');

/** 截取 `const <name> = ...` 到同缩进的 `};` 结束（内容里的更深缩进不会误截）。 */
function sliceFunctionBody(source, declaration) {
  const start = source.indexOf(declaration);
  assert.notEqual(start, -1, `未找到 ${declaration}`);
  const end = source.indexOf('\n  };\n', start);
  assert.notEqual(end, -1, `未找到 ${declaration} 的函数结尾`);
  return source.slice(start, end + '\n  };\n'.length);
}

test('居中重试节奏覆盖 360ms 过渡且四档全部执行', async () => {
  const source = await readComposable();

  assert.match(source, /const CENTER_ATTEMPT_DELAYS_MS = \[0, 140, 400, 460\];/);

  const body = sliceFunctionBody(source, 'const requestActiveLyricCenter');
  // 只允许函数开头那一次（取消上一轮）；尝试体内再取消会把 400/460 档吞掉。
  assert.equal(
    (body.match(/cancelCenterAttempts\(\)/g) ?? []).length,
    1,
    'requestActiveLyricCenter 体内不得在尝试成功时取消后续档'
  );
  // 旧尝试在 await 之后不得覆盖新一轮请求。
  assert.match(body, /const seq = centerRequestSeq;/);
  assert.match(body, /if \(seq !== centerRequestSeq\) \{/);
  assert.match(body, /await nextTick\(\);/);
  // 首档是唯一的主滚动；后续三档只做偏差修正（先测再滚，超阈值才滚），
  // 否则 smoothScrollTo 被反复替换会让用户看到"抖一下"。
  assert.match(body, /const isPrimaryAttempt = delay === 0;/);
  assert.match(body, /if \(isPrimaryAttempt\) \{\s*scrollLyricLineToCenter\(index, mode\);\s*return;\s*\}/);
  assert.match(
    body,
    /const offsetDelta = measureActiveLyricCenterDelta\(index\);[\s\S]*?if \(offsetDelta === null \|\| Math\.abs\(offsetDelta\) <= CENTER_CORRECTION_THRESHOLD_PX\) \{\s*return;\s*\}\s*scrollLyricLineToCenter\(index, 'smooth', CENTER_CORRECTION_DURATION_MS\);/
  );
  assert.match(source, /const CENTER_CORRECTION_THRESHOLD_PX = 4;/);
  assert.match(source, /const CENTER_CORRECTION_DURATION_MS = 120;/);
});

test('active 行有独立 ResizeObserver，行高变化时补居中', async () => {
  const source = await readComposable();

  assert.match(source, /let activeLineObserver: ResizeObserver \| null = null;/);
  assert.match(source, /const observeActiveLine = \(element: HTMLElement \| null\) =>/);
  assert.match(source, /const scheduleCenterOnActiveLineResize = \(\) =>/);
  assert.match(source, /activeLineObserver = new ResizeObserver\(scheduleCenterOnActiveLineResize\);/);
  assert.match(source, /activeLineObserver\?\.unobserve\(observedActiveElement\);/);
  // 手动滚动 / 自动滚动中不抢位置（与既有规则一致），否则走偏差修正（不重启动画）。
  assert.match(
    source,
    /if \(!isLyricsSurfaceMeasurable\(\) \|\| isManualLyricScrollActive\(\) \|\| isLyricScrolling\.value\) \{\s*return;\s*\}\s*correctActiveLyricCenter\(\);/
  );
  // 修正路径：先量再滚，且用短时长；量与滚共用同一份偏差公式（不造第二份真相）。
  const correctBody = sliceFunctionBody(source, 'const correctActiveLyricCenter');
  assert.match(correctBody, /measureActiveLyricCenterDelta\(index\)/);
  assert.match(correctBody, /CENTER_CORRECTION_THRESHOLD_PX/);
  assert.match(correctBody, /scrollLyricLineToCenter\(index, 'smooth', CENTER_CORRECTION_DURATION_MS\)/);
  assert.match(
    source,
    /import \{ centerRowInScroller, measureRowCenterDelta \} from '\.\.\/utils\/centerRowInScroller\.js';/
  );
  assert.doesNotMatch(
    sliceFunctionBody(source, 'const measureActiveLyricCenterDelta'),
    /getBoundingClientRect/,
    '偏差公式只能有一份：measureActiveLyricCenterDelta 必须复用 measureRowCenterDelta'
  );
  // 挂点：active 行 ref 落位 + active 索引变化。
  assert.match(
    source,
    /if \(index === activeLyricIndex\.value\) \{\s*observeActiveLine\(lyricLineRefs\.value\[index\] \?\? null\);/
  );
  assert.match(
    source,
    /observeActiveLine\(nextIndex >= 0 \? \(lyricLineRefs\.value\[nextIndex\] \?\? null\) : null\);/
  );
  // 过渡期行高逐帧变化：observer 必须尾随防抖，不能每帧重启一轮居中。
  assert.match(source, /const ACTIVE_LINE_RESIZE_DEBOUNCE_MS = 120;/);
  assert.match(source, /window\.setTimeout\(\(\) => \{[\s\S]*?\}, ACTIVE_LINE_RESIZE_DEBOUNCE_MS\);/);
  // 卸载时释放。
  assert.match(source, /activeLineObserver\?\.disconnect\(\);/);
  assert.match(source, /window\.clearTimeout\(activeLineCenterTimer\);/);
});

test('centerRowInScroller 按行实际高度（含折行）计算居中目标', async () => {
  const originalWindow = globalThis.window;
  globalThis.window = {
    matchMedia: () => ({ matches: false }),
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout
  };

  try {
    const { centerRowInScroller } = await import('../src/renderer/utils/centerRowInScroller.ts');

    const makeContainer = (clientHeight) => ({
      scrollTop: 300,
      scrollHeight: 4000,
      clientHeight,
      lastTop: null,
      getBoundingClientRect: () => ({ top: 0, height: clientHeight }),
      scrollTo({ top }) {
        this.lastTop = top;
      }
    });

    // 单行：容器 500、行 48、行顶（容器坐标）400 → 400 - (500-48)/2 = 174
    const single = makeContainer(500);
    centerRowInScroller(single, { getBoundingClientRect: () => ({ top: 100, height: 48 }) }, 'instant');
    assert.equal(single.lastTop, 174);

    // 折行成两行：同一行顶、高度 96 → 400 - (500-96)/2 = 198
    // 若实现仍按旧字号（48）测量，目标会停在 174 —— 这正是用户看到的「偏上」。
    const wrapped = makeContainer(500);
    const wrappedRow = { getBoundingClientRect: () => ({ top: 100, height: 96 }) };
    const { offsetDelta } = centerRowInScroller(wrapped, wrappedRow, 'instant');
    assert.equal(wrapped.lastTop, 198);

    // 返回的偏差 = 行中心 - 容器中心 = (100 + 48) - 250 = -102；与独立测量函数同源。
    const { measureRowCenterDelta } = await import('../src/renderer/utils/centerRowInScroller.ts');
    assert.equal(offsetDelta, -102);
    assert.equal(measureRowCenterDelta(wrapped, wrappedRow), -102);
  } finally {
    if (originalWindow === undefined) {
      delete globalThis.window;
    } else {
      globalThis.window = originalWindow;
    }
  }
});
