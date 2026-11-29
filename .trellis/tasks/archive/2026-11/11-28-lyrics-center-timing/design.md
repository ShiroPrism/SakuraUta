# Design: 滚动歌词 active 行居中时机修复

## 边界

| 文件 | 改动 |
| --- | --- |
| `apps/desktop/src/renderer/composables/useLyricsTimeline.ts` | 重试节奏 + 不提前取消 + 行级 `ResizeObserver` |

不触碰：`centerRowInScroller.ts`（公式正确）、`smoothScroll.ts`（定终点语义不变）、
`useLyricsDisplay.ts`（视觉不变）、`LyricsDisplayPanel.vue`（模板不变，`ref` 回调已有）。

## 契约

### 重试节奏

```ts
const CENTER_ATTEMPT_DELAYS_MS = [0, 140, 400, 460];
```

- 四档**全部执行**：删除尝试体内的 `cancelCenterAttempts()`。
- 每档：守卫 → `recalculateLyricEdgeSpacers()` → `await nextTick()`。
- **首档（0ms）是唯一的主滚动**：`scrollLyricLineToCenter(index, mode)`（面板上屏 `instant` /
  跟随播放 `smooth` 320ms）。
- **后续三档（140/400/460）只做偏差修正，不重启动画**：先 `measureActiveLyricCenterDelta(index)`
  只测不滚；`|偏差| ≤ CENTER_CORRECTION_THRESHOLD_PX (4)` 直接跳过；超过才
  `scrollLyricLineToCenter(index, 'smooth', CENTER_CORRECTION_DURATION_MS (120))`。
  400/460 跨过 360ms 过渡终点，量到稳态高度后若残余偏差 >4px 才修正。

**为什么不能四档都 `smooth`（0.86.0 开发期实测，用户报告"先抖一下才居中"）**：
`smoothScrollTo` 每次调用都从**当前** `scrollTop` 重新 ease-out 320ms 并替换旧动画。
四档连发 = 动画被替换 4 次，每次速度归零再起步，视觉上"快-停-快-停"。
首档已把行送到目标附近（过渡中高度差最多 ~28px），后续只需微调，且 120ms 短动画的
重启停顿不可感知。

### 行级 ResizeObserver

```ts
let activeLineObserver: ResizeObserver | null = null;
let observedActiveElement: HTMLElement | null = null;

const observeActiveLine = (el: HTMLElement | null) => {
  if (observedActiveElement === el) return;
  if (observedActiveElement) activeLineObserver?.unobserve(observedActiveElement);
  observedActiveElement = el;
  if (el) activeLineObserver?.observe(el);
};
```

- observer 在 `watch(lyricsContainer)` 建容器时一起创建（`typeof ResizeObserver !== 'undefined'`）。
- 回调：`if (!isLyricsSurfaceMeasurable() || isManualLyricScrollActive() || isLyricScrolling.value) return;`
  否则走 **`correctActiveLyricCenter()`**（偏差修正路径，与后续档同一套：只测 → 超阈值才 120ms 短滚），
  **不是** `requestActiveLyricCenter`——否则每次行高变化都重跑四档、重启动画。
  **尾随防抖 120ms**（`ACTIVE_LINE_RESIZE_DEBOUNCE_MS`），不是 rAF 合帧：`font-size`
  过渡 360ms 期间行高逐帧变化，rAF 只合并同帧，仍会每帧重启一轮「4 档居中 + 留白重算 +
  平滑动画」；高度稳定后再补一次才是 observer 的正确语义（过渡结束的落位由 400/460ms 档负责）。
- 挂点：`setLyricLineRef` 写入后与 `watch(activeLyricIndex)` 都调 `observeActiveLine(lyricLineRefs.value[activeLyricIndex])`。
- 容器卸载 / `onScopeDispose` 时 `disconnect()`。
- 行被 `v-for` 重建（`displayedSongLines` 变化）时旧元素脱离 DOM，`ResizeObserver`
  不会再回调；下一次 active 变化会 `unobserve` 旧引用（对已 detach 元素 `unobserve` 是 no-op）。

### 与现有容器 observer 的关系

容器 observer 只认「0→有高度」跃迁（面板打开/页签切换），保留不动。行级 observer
是新增的第二类触发源，语义是「active 行自己的几何变了」。

### 偏差公式只有一份

`utils/centerRowInScroller.ts` 导出 `measureRowCenterDelta(container, row)`（行中心 − 容器中心）。
`centerRowInScroller` 内部与 `useLyricsTimeline.measureActiveLyricCenterDelta` 都调它——
"量出来的偏差"与"滚过去的落点"若用两份公式会错位。

## 数据流

```
activeLyricIndex 变化 ──▶ requestActiveLyricCenter()  ── 首档主滚动（smooth 320ms / instant）
        │                          │
        │                          └── 140/400/460ms：只测偏差，>4px 才 120ms 短修正
        └──▶ observeActiveLine(el) ── ResizeObserver(el) ── 行高稳定 120ms ──▶ correctActiveLyricCenter()
```

## 取舍

- **为什么不改视觉（方案 B）**：active 放大是现有设计意图（`DESIGN.md` 口径），
  bug 修复不应改视觉。
- **为什么不用 `transitionend`**：行容器的 transition 属性列表含 `transform`/`color`/
  `opacity` 等，`transitionend` 会对每个属性各发一次，且 `prefers-reduced-motion`
  下 transition 时长不同；定时档位更可预测、可测。
- **为什么四档都跑而不是只保留末档**：首档让用户立刻看到响应（不卡 400ms），
  末档修正；中间档覆盖短过渡。

## 不做 ADR

纯 bug 修复 + 局部防御，不满足三条件。记入 change-log。

## 风险

| 风险 | 缓解 |
|---|---|
| 四档连发导致滚动抖动 | 首档主滚、后续只做超阈值 120ms 短修正；实机验证两段切换 0 中途平台、0 反向 |
| 行级 observer 在快速切行时泄漏 | 切 active 时 `unobserve` 旧元素；容器卸载 `disconnect` |
| 字体加载后所有行高度变化但 active 行不变 | 不在范围；active 行变化时已覆盖 |
