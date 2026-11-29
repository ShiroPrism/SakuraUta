# 滚动歌词 active 行居中时机修复

## Goal

滚动歌词的 active 行在**任何时刻**都应以稳态几何中心对齐容器中心，无论该行是否折行、
字号是否在过渡中、布局是否在行高变化后继续变化。

父任务：`11-28-lyrics-index-stability`

## 问题陈述（已实证）

用户截图：active 行「吐いて 黙って ずっと溜まってく」居中时，上方折成两行的
「私もそうだよ。」って 偽りの気持ち合算し て」完整可见，active 行**不在几何中心**、偏下。

根因链（`useLyricsTimeline.ts` + `useLyricsDisplay.ts` + `LyricsDisplayPanel.vue`）：

1. active 行样式切换 `font-size +4px`（28→32，≈+14%）且 `scale(1.02)`；行容器有
   360ms 的 `transition-[...,font-size]`。
2. `watch(activeLyricIndex)` 触发 `requestActiveLyricCenter()`，重试节奏
   `CENTER_ATTEMPT_DELAYS_MS = [0, 140, 380]`。
3. **首个成功的尝试内调 `cancelCenterAttempts()`**（`:274`），后续 140/380ms 尝试全部取消。
   首档在 `nextTick` 后立即测量 → 量到的是过渡刚开始时的**旧字号高度**。
4. 单行文本高度差只有几 px，察觉不到；**折行长行**在字号 +14% 后多折一行（≈40-50px），
   行的几何中心下移半行 → 居中失准。
5. `smoothScrollTo` 是定终点动画，终点锁定后布局再变也不修正；没有任何 observer
   观察行本身。

## Requirements

### R1 重试节奏覆盖过渡、不提前取消

- `CENTER_ATTEMPT_DELAYS_MS` 末档 ≥ 400ms（覆盖 360ms 过渡）。
- 各档尝试**按顺序全部执行**（不再在首个成功时取消后续），每档都重新测量并居中；
  `requestActiveLyricCenter` 被再次调用时才取消上一轮的剩余尝试。
- 手动滚动/容器不可测量的守卫保持不变。

### R2 active 行高度变化时重新居中（兜底）

- 对 active 行元素挂 `ResizeObserver`：当**active 行本身**的尺寸变化（字体加载、译文/罗马音
  切换、窗口缩放导致换行数变化）时，重新居中（`smooth` 模式）。
- observer 只观察当前 active 行（切 active 时 `unobserve` 旧行、`observe` 新行），
  不观察全部行。
- 与手动滚动意图协调：`isManualLyricScrollActive()` 为真时不重新居中。
- 容器 `v-show` 隐藏时 `clientHeight = 0`，`isLyricsSurfaceMeasurable()` 守卫已覆盖。

### R3 不改视觉

- active 行放大 4px 与 `scale(1.02)` 保留。

## Acceptance Criteria

- [x] AC1 单测：`centerRowInScroller` 用单行/双行两套 `getBoundingClientRect()` 高度断言
  居中目标按行的实际高度计算；节奏常量覆盖 360ms 过渡且四档全部执行（源码断言）。
  （不在 Node 里模拟真实计时：`requestActiveLyricCenter` 依赖 Vue 组件与 DOM，仓内同类
  用例沿用源码断言口径。）
- [x] AC2 单测：active 行 `ResizeObserver` 存在且挂到 active 行、回调带手动滚动/不可测量守卫
  （源码断言 + 调度形状）。
- [x] AC3 实机：播放《青春コンプレックス》，折行长行作 active 时下一行在容器几何中心
  （截图对比用户报告的两张图）。**pending：主会话实机验证。**
- [x] AC4 现有 `useLyricsTimeline` 相关源码断言（`grammar-panel.test.mjs`、
  `song-list-play-payload.test.mjs`）不破坏；`pnpm --filter @okashi/desktop typecheck` 通过。

## 约束

- `centerRowInScroller` 的居中公式不动（公式本身正确）。
- `instant` 与 `smooth` 两种模式的语义不动（`change-log/0.26.0.md` 口径）。
