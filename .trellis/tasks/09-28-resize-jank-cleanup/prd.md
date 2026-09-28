# 窗口缩放残余抖动收口 + 最小尺寸布局取证（合并任务）

> 2026-09-28 合并：原父任务 `09-23-window-resize-ux` 与 `09-23-min-size-layout`（planning，未启动）的全部范围并入本任务，两者已归档。
> 前置：0.35.0（commit `157f809`，任务 `archive/2026-09/09-23-resize-smooth`）已完成外壳同帧收敛、窗口主题底色、离散跳变缓动。本任务收口**残余**问题。
> 调研证据：`research/survey-2026-09-28.md`（全仓只读调研，含文件:行号）；`research/min-size-inherited.md`（继承自 min-size-layout 的取证结论与机制清单）。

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
- **R6 最小尺寸取证探针（继承自 min-size-layout，探针先行）**：交付 `scripts/probe-36-min-window-size.mjs`（根 `package.json` 入口 `probe:min-window-size`），用 `Emulation.setDeviceMetricsOverride({ width:900, height:700, dontSetVisibleSize:true })` 扫描 7 个顶层路由 × {侧栏收起, 展开}，断言四类：① 硬裁剪（最近裁剪祖先为 `hidden/clip` 且与视口相交却超出其 padding box；`auto/scroll` 可滚动看到的不算）；② 交互元素被遮挡（`elementFromPoint` 命中无关子树；播放面板打开时测量范围收窄到面板内部）；③ 页面级横向溢出 = 0；④ 被挤压（固定 px `shrink-0` 列的兄弟列 `scrollWidth` 超自身宽度）。**该探针同时也是 R1–R4 改动后最小尺寸不回归的守门员。**
- **R7 最小尺寸缺陷修复（证据门控）**：**只有 R6 探针判红的项才允许修**，按 `research/min-size-inherited.md` 的机制清单（M1–M5）对号入座；2026-09-23 的取证在 900×700 下**未复现**任何缺陷（唯一「紧」的点：`GojuuonView.vue:3` 左栏 `w-[420px] shrink-0`，侧栏展开时右栏仅 183px）。若探针全绿，则本子范围以「探针 + 诚实记录未复现」收口，**不做任何无证据的布局改动**。任何会改变既定视觉的降级手段（换行/折叠/横向滚动/隐藏次要信息/收窄固定列）必须先向用户请示裁定。

## Constraints

- **不得改动** `useWindowControls` 的收敛机制（轮数 / 最短观测窗口 / 世代守卫，0.32.2 契约）与 `useShellResizeEasing` 的语义（arm/开窗/摘类时序，0.35.0 契约）。
- **不得改动** main / preload / IPC（本任务是纯 renderer + 文档 + 探针）。
- 不引入新的状态管理、通用 resize hook 抽象、第三方动画库、Electron 原生窗口 hack。rAF 合帧就地写在各链路内部，三行相似代码好过一个过早抽象。
- 不得破坏既有行为契约：歌词首屏定位 ≤6px（apps/desktop AGENTS）、单句试听句尾边界（ADR-0032）、播放插曲暂停/恢复（ADR-0034）、`useLyricsTimeline` 的「0→有高度」ResizeObserver 跃迁重居中。
- 新增/改动动效一律走 motion token，`transition-property` 不得为 `all`（DESIGN.md §6 总则）。
- **不得**通过抬高 `minWidth`/`minHeight` 回避最小尺寸问题（根因若在布局，抬下限只是把问题推到别的尺寸）；若最终确需调整，须在 change-log 单独说明为什么布局无法自适应。
- 最小尺寸子范围（R7）只改版式（class / 容器结构），不改播放 / 队列 / 搜索的**行为**。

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
- [ ] **AC8** `pnpm probe:min-window-size` 可独立运行并给出逐项结论；判红项要么已按 R7 修复并复跑转绿，要么已把「需用户裁定的视觉降级」登记为待决项并**未擅自改布局**。
- [ ] **AC9** 最小尺寸探针经「测量脚手架假阳性」三查：① 未把「滚动出屏」当「被裁剪」；② 未把「浮层有意遮盖」当「被遮挡」；③ 未按属性名扫描过渡而漏掉 `all`（详见 `research/min-size-inherited.md` §陷阱）。

## Out of Scope

- 最小化动画（OS 原生，渲染层无事可做）。
- OS 侧发起的最大化/贴靠无缓动问题（ADR-0036 已知边界，禁止 hack）。
- 歌词行 `transition-[...,font-size]`（`LyricsDisplayPanel.vue:41` / `VideoPlaybackPanel.vue:131`）：字号随激活态而非窗口尺寸变化，暂列为观察项，不在本任务改。

## Notes

- 改的是 `.vue` 与 composable ⇒ `typecheck` / `build` 不检查 `.vue` 模板类型，**唯一可信验收是实机走查 AC3/AC4**（探针只覆盖声明层）。
- **实机测试通道（用户已指定）**：连 `playwright_electron` MCP 自行测试；CDP 直连（`127.0.0.1:9222`）作为探针通道并行可用。若两者都起不来（历史上有沙箱 GPU 崩溃记录），请用户在交互式终端跑 `pnpm dev:desktop` 后再测。
- 窗口被遮挡时 Chromium 不产帧，缓动/过渡不推进 —— 实机复核必须窗口在前台。
- 版本号：无视觉/布局变化 → `0.35.1`；R7 落地了任何版式改动或 R3 选了方案 (a) → `0.36.0`。
