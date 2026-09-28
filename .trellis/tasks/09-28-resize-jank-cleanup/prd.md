# 窗口缩放残余抖动：resize 高频读写合帧 + 内层布局过渡收口

> 父任务：`.trellis/tasks/09-23-window-resize-ux`。前置：0.35.0（commit `157f809`，任务 `archive/2026-09/09-23-resize-smooth`）已完成外壳同帧收敛、窗口主题底色、离散跳变缓动。本任务收口**残余**问题。
> 调研证据：`research/survey-2026-09-28.md`（本次全仓只读调研，含文件:行号）。

## Goal

消除窗口拖拽缩放 / 最大化 / 还原时页面内部**残留**的卡顿与拖泥带水：

1. **卡顿**（A 类）：resize 期间 4 条 JS 链路每帧做「读几何 → 写响应式 → 再读几何」，触发强制同步布局（layout thrash）。
2. **拖泥带水**（B 类）：`AccordionTrigger` 带 `transition-all` 且自身 `flex-1`（宽度随视口），窗口缩放时宽度被 150ms 缓动拖尾——外壳已同帧、内层却在追赶。
3. **契约脱节**（C 类）：`AccordionContent` 的 height 动画用 0.2s 内联时长，不走 motion token、不吃 `prefers-reduced-motion` 归零、未登记 `DESIGN.md §6` 例外。

## 已确认的事实（调研结论，非推断）

- 主布局是**连续流式**（flex + `min-w-0 flex-1`，`minWidth:900` 兜底），全仓仅 3 处 `sm:` 断点且都在次级组件 ⇒ 窗口缩放时几乎全部 UI 属于「连续布局变化」，必须**立即跟随**，不存在需要缓动的「跨断点状态切换」。
- 最小化是纯原生路径（`mainWindow.ts:119-122` → `minimize()`，渲染层零参与），**无问题可修**，不在范围内。
- OS 侧发起的最大化（Win+↑、贴靠、双击标题栏）无法提前 `armShellEasing`、大概率无缓动 —— ADR-0036 已如实登记为已知边界，**本任务不得为它引入任何 hack**。

## Requirements

- **R1 合帧与读写分离**：以下 4 条链路在 resize / ResizeObserver 回调中的几何读写收敛为「rAF 合帧 + 先集中读、后集中写」；**行为语义不变**（虚拟列表窗口、spacer 高度、历史可见条数、居中结果的最终值与现状一致），只消除每帧多次强制重排：
  - `useLyricsTimeline.ts:384` → `recalculateLyricEdgeSpacers`（无节流，读 `clientHeight` + 2×`getBoundingClientRect` 后写响应式 spacer）；
  - `SearchInputHistoryPanel.vue:211-217` → `recalculateCollapsedHistory`（读-写-读交替）；
  - `SongListPanel.vue:375-381`（ResizeObserver 每帧写 `viewportHeight`/`scrollTop`）；
  - `VideoPlaybackPanel.vue:454-460` → `measureSpacer` + `centerRow`（每帧读几何写 `scrollTop`）。
- **R2 收窄内层布局过渡**：`ui/accordion/AccordionTrigger.vue:21` 与 `ui/button/index.ts:7` 的 `transition-all` 收窄为显式安全属性列表（颜色 / background / box-shadow / opacity 等，不含任何布局属性）；收窄后颜色类视觉过渡必须与现状一致。
- **R3 手风琴内容动画入契约**：`ui/accordion/AccordionContent.vue:17` 的 height 动画二选一：
  (a) 改走 §6 例外 2 的 `grid-template-rows: 1fr↔0fr` 模式；或
  (b) 保留 height keyframes 但接入 `--ok-motion-*` token，并在 `prefers-reduced-motion: reduce` 下归零。
  无论哪种，必须在 `DESIGN.md §6` 登记（新例外或并入例外 2 的使用点清单）。
- **R4 文档漂移收口**：`PlayerProgressBar.vue:287-291` thumb 的 `width`/`height` 过渡、`TokenizerDictionaryPanel.vue:63` 下载进度的 `width` 过渡 —— 各自「补登记 §6 例外」或「改造为合规」，二选一，不留未登记项。
- **R5 回归网扩展**：`scripts/probe-35-window-resize.mjs` 的 AC2 外壳链路判据扩展至覆盖 `AccordionTrigger`（resize 时不得存在非 0 duration 的视口驱动宽度过渡）；新增断言沿用「实测 computed style / 几何」判据，不看截图。

## Constraints

- **不得改动** `useWindowControls` 的收敛机制（轮数 / 最短观测窗口 / 世代守卫，0.32.2 契约）与 `useShellResizeEasing` 的语义（arm/开窗/摘类时序，0.35.0 契约）。
- **不得改动** main / preload / IPC（本任务是纯 renderer + 文档 + 探针）。
- 不引入新的状态管理、通用 resize hook 抽象、第三方动画库、Electron 原生窗口 hack。rAF 合帧就地写在各链路内部，三行相似代码好过一个过早抽象。
- 不得破坏既有行为契约：歌词首屏定位 ≤6px（apps/desktop AGENTS）、单句试听句尾边界（ADR-0032）、播放插曲暂停/恢复（ADR-0034）、`useLyricsTimeline` 的「0→有高度」ResizeObserver 跃迁重居中。
- 新增/改动动效一律走 motion token，`transition-property` 不得为 `all`（DESIGN.md §6 总则）。

## Acceptance Criteria

- [ ] **AC1** 全仓 `apps/desktop/src` 内 `transition-all` 仅剩 0 处（`grep -rn "transition-all"` 为空）；`.ok-shell-easing`（例外 4）与 `SidebarNav` 的 `transition-[width]`（例外 3）不受影响。
- [ ] **AC2** 上述 4 条 resize 链路的回调体内不再有「几何读 → 响应式写 → 几何读」的同帧交替；每条链路给出改后代码走查记录（读全部前置、写全部后置、单次 rAF 内完成）。
- [ ] **AC3** 行为等价实机验证（dev 实例 `127.0.0.1:9222`，判据取实测 DOM/几何）：
  ① 播放面板开着拖拽缩放窗口，歌词 spacer 高度在停止缩放后与改动前一致，首屏定位偏差 ≤6px；
  ② 歌曲列表拖拽缩放后虚拟列表可视窗口正确、滚动位置不跳变、封面正常加载；
  ③ 视频字幕列表缩放后当前行仍居中（`centerRow` 结果一致）；
  ④ 搜索历史面板在窗口变窄后可见条数正确（无溢出、无空行）。
- [ ] **AC4** 五十音页：窗口连续变宽/变窄时，`AccordionTrigger` 的 `getBoundingClientRect().width` 与父容器宽度**同帧**一致（差 ≤1px），不再缓动追尾；展开/收起动画仍在且走 token；系统开启「减少动态效果」时展开/收起无动画。
- [ ] **AC5** `DESIGN.md §6` 无未登记的布局属性过渡（R3/R4 的登记或改造全部落盘）；例外编号与判据延续现有格式。
- [ ] **AC6** 扩展后的 `pnpm probe:window-resize` 全绿；且新断言经「旧行为对拍」（把 `AccordionTrigger` 的 `transition-all` 放回 → 断言变红 → 撤除）。
- [ ] **AC7** `pnpm --filter @okashi/desktop build` 通过；`pnpm lint` 0 problem；控制台零错误。

## Out of Scope

- 最小化动画（OS 原生，渲染层无事可做）。
- OS 侧发起的最大化/贴靠无缓动问题（ADR-0036 已知边界，禁止 hack）。
- 最小尺寸（900×700）下的布局溢出 / 裁剪 —— 见 sibling `09-23-min-size-layout`。
- 歌词行 `transition-[...,font-size]`（`LyricsDisplayPanel.vue:41` / `VideoPlaybackPanel.vue:131`）：字号随激活态而非窗口尺寸变化，暂列为观察项，不在本任务改。

## Notes

- 改的是 `.vue` 与 composable ⇒ `typecheck` / `build` 不检查 `.vue` 模板类型，**唯一可信验收是实机走查 AC3/AC4**（探针只覆盖声明层）。
- 窗口被遮挡时 Chromium 不产帧，缓动/过渡不推进 —— 实机复核必须窗口在前台。
- 版本号：小问题修复档，`0.35.0 → 0.35.1`（若 R3 选了改造方案 (a) 涉及视觉变化，评估是否升 `0.36.0`）。
