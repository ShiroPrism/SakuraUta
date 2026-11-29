# Implement: 滚动歌词 active 行居中时机修复

## 1. 重试节奏（R1）

- 改 `useLyricsTimeline.ts:233` `CENTER_ATTEMPT_DELAYS_MS = [0, 140, 400, 460]`。
- 删除 `:274` 尝试体内的 `cancelCenterAttempts()`。
- 验证 `smoothScroll.ts` 连续调用语义：若新调用取消旧动画则全部 `smooth`；
  否则末两档用 `instant`。写一条注释说明。
- 测试：`apps/desktop/tests/lyrics-center-timing.test.mjs`（新）——
  源码断言节奏常量、无提前取消；`centerRowInScroller` 纯函数用 mock 元素测
  单行/双行高度下的目标值。
- 验证：`pnpm --filter @okashi/desktop exec node ./node_modules/tsx/dist/cli.mjs --test tests/lyrics-center-timing.test.mjs`

## 2. 行级 ResizeObserver（R2）

- 在 `useLyricsTimeline.ts` 新增 `activeLineObserver` / `observeActiveLine`；
  `setLyricLineRef` 与 `watch(activeLyricIndex)` 处挂；容器卸载 / scope dispose 处 disconnect。
- 回调带 `isLyricsSurfaceMeasurable()` + 手动滚动守卫；`requestAnimationFrame` 合并。
- 测试：同文件新增 observer 行为断言（mock `ResizeObserver`，触发回调后断言
  `scrollTo` 被调用手动滚动中不被调）。
- 验证：同上 + `pnpm --filter @okashi/desktop typecheck`。

## 3. 实机验证（AC3）

- dev 环境播放《青春コンプレックス》，折行长行作 active 时截图对比。
- 守护：`pnpm --filter @okashi/desktop test`。

## 4. 收尾

- 向父任务报告验收项。
