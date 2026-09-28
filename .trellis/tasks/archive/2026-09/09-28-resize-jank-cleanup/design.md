# 技术设计 — 残余抖动收口 + 最小尺寸取证

> 依据：`research/survey-2026-09-28.md`（全仓盘点）、`research/min-size-inherited.md`（继承取证）。
> 基线：commit `157f809`（0.35.0）。

## 1. 边界与不变量

**不可触碰**（既有契约）：

- `useWindowControls` 的 `reconcileWindowState`（轮数 / 最短观测窗 / 世代守卫，0.32.2）；`armShellEasing` 的三个前置调用点时序（0.35.0）。
- `useShellResizeEasing` 的语义：写入口只有离散事件 + arm；开窗 = token + 80ms；退订清定时器。
- main / preload / IPC：本任务零改动。
- `useLyricsTimeline.ts:318-325` 的「0→有高度」ResizeObserver 跃迁重居中（首屏定位 ≤6px 契约）——只许改**调度**，不许改**语义**。
- `VideoPlaybackPanel` 的 `centerRow` 与句尾边界行为（ADR-0032）、播放插曲暂停/恢复（ADR-0034）。

**改动模式约束**：rAF 合帧就地写在各链路内部（模块级 `let rafId` + `cancelAnimationFrame`），**不抽公共 hook**——四条链路语义各异，抽象是过早的。

## 2. R1 · 四条链路的合帧与读写分离

统一模式：回调只**调度**，几何读全部前置、响应式/DOM 写全部后置，单次 rAF 内完成；连续触发时后一次调度覆盖前一次（`cancelAnimationFrame` 或 dirty 标记）；卸载时取消挂起的 rAF。

| 链路 | 现状 | 改法 | 行为等价判据 |
|---|---|---|---|
| `useLyricsTimeline.ts:384` → `recalculateLyricEdgeSpacers:89-115` | resize 事件直调：读 `clientHeight` + 2×rect → 写 2 个 ref | resize 处理器改为调度 rAF；`recalculateLyricEdgeSpacers` 内部保持「先读完 3 项、再写 2 个 ref」顺序（现状已是先读后写，重点是**合帧**，避免每个 resize 事件各跑一轮） | 停止缩放后 spacer 高度与改前一致；打开面板首帧定位 ≤6px 不回归 |
| `SearchInputHistoryPanel.vue:211-217` → `recalculateCollapsedHistory:147-191` | nextTick 内读-写-读交替（写 `collapsedVisibleCount` → DOM 更新 → 再测量） | 改为**一次测量、纯计算、一次写**：先一次性读容器 `clientWidth` 与全部条目 `offsetWidth`（或首帧缓存条目宽度），在 JS 里累加求可容纳条数，最后只写一次 count；整体再套 rAF 合帧 | 同一窗口宽度下 `collapsedVisibleCount` 终值与改前一致（含「展开/收起」切换后） |
| `SongListPanel.vue:375-381` | ResizeObserver 每帧写 `viewportHeight`/`scrollTop` | RO 回调改为调度 rAF；rAF 内先读 `clientHeight`，**值未变则不写**（避免冗余 Vue 更新）；虚拟列表窗口计算保持原逻辑 | 缩放停止后列表可视窗口、滚动位置、封面加载与改前一致 |
| `VideoPlaybackPanel.vue:454-460` → `measureSpacer:322-325` | RO 每帧读 `clientHeight` 写 ref + nextTick `centerRow` 写 `scrollTop` | 同上合帧；`centerRow` 的 nextTick 保留（它依赖 DOM 更新后测量），但同一帧内多次 RO 只触发一次 | 缩放停止后当前行仍居中；单句试听/句尾边界行为零变化 |

**为什么合帧有效**：拖拽缩放时 Chromium 每个 resize 步都派发事件/RO 回调，现状是「每步各跑一轮读→写→（Vue flush）→再读」，读写交替 = 每帧多次强制同步布局；合帧后每帧至多一轮「批量读 → 批量写」。

## 3. R2 · transition-all 收窄（全仓仅剩 2 处）

- `ui/button/index.ts:7`：`transition-all` → `transition-[color,background-color,border-color,box-shadow]`（覆盖现有 variant 的全部可视反馈；不含 opacity/transform 的现状行为不变——扫描确认 button variant 未过渡它们）。
- `ui/accordion/AccordionTrigger.vue:21`：`transition-all` → `transition-colors`（trigger 只有 hover 颜色/下划线反馈；下划线本就不参与过渡）。同文件 `:29` chevron 的内联 `duration-200` → `duration-[var(--ok-motion-base)]`（收口「禁内联 transition-duration」）。

效果：`AccordionTrigger` 是 `flex-1`，宽度随视口——去掉 `all` 后宽度变化不再被 150ms 缓动拖尾，与外壳同帧。

## 4. R3 · AccordionContent 动画入契约（选方案 b）

**决策：保留 tw-animate-css 的 height keyframes，接入 token + reduced-motion，登记为新例外。**
不选方案 (a)（改 `grid-template-rows: 1fr↔0fr`）：reka-ui 的 AccordionContent 依赖 `--reka-accordion-content-height` 测量值，改 grid 模式需重构 DOM 结构并脱离 shadcn-vue 组件契约，代价与风险都高于收益；例外 2 的「重排锁在滚动容器内」边界对五十音页 46 项列表也不成立。

做法：在 `App.vue` 全局 style（或 accordion 组件 scoped style，优先全局——与 token 同处）覆写：

```css
.okashi-theme [data-slot="accordion-content"] {
  animation-duration: var(--ok-motion-base);
}
@media (prefers-reduced-motion: reduce) {
  .okashi-theme [data-slot="accordion-content"] { animation: none; }
}
```

（选择器以实际 DOM 的 `data-slot`/class 为准，实现时核对。）`DESIGN.md §6` 登记**例外 5：手风琴内容开合**——判据：disclosure 语义、时长走 token、reduced-motion 归零；与例外 2 分开写（实现机制不同：height keyframes vs grid-template-rows）。

## 5. R4 · 文档漂移收口

- `PlayerProgressBar.vue:287-291` thumb 的 `width`/`height`：**补登记**进例外 1（原文只写了 track 的 height）——thumb 同为 `position:absolute` 无内容元素，判据一致，扩写例外 1 原文为「track 的 height + margin-top、thumb 的 width + height」。
- `TokenizerDictionaryPanel.vue:63` 下载进度 `width`：进度条填充是 `ok-progress` 同族语义（值驱动、非窗口驱动），**补登记**为例外 1 的第三个使用点；不改代码。

## 6. R5 · probe-35 扩展

AC2 的外壳链路扫描外，新增一项**全页扫描**：在 `#/gojuuon` 路由下（探针需 `location.hash` 导航 + 等待渲染），断言页面内不存在 `transition-property` 含 `all` 或含「非 0 duration 的 width/height 且元素宽度依赖视口」的元素。判据照旧取 computed style。对拍：把 `AccordionTrigger` 的 `transition-all` 放回 → 新断言变红 → 撤除。

## 7. R6/R7 · probe-36（最小尺寸）

设计全部继承 `research/min-size-inherited.md` §3：`dontSetVisibleSize:true`、7 路由 × 2 侧栏态 ×（空态 + 有数据态）、四类断言、假阳性三陷阱。**先跑后修**：全绿 ⇒ 记录「未复现」并交付探针作回归网；判红 ⇒ 按 M1–M5 对号入座，视觉降级手段先请示。有数据态依赖用户曲库，探针须容忍空库（空态跳过并如实标注，不判失败）。

## 8. 数据流 / 兼容性 / 回滚

- 无 schema、无 IPC、无数据结构变化；`song_lyrics` 等一律不碰 ⇒ 不需要 rebuild。
- 兼容 `dev:desktop:browser`（无 `window.okashi` 的路径不受影响——本任务不改 preload 桥）。
- 回滚粒度：R1 四个文件各自独立 `git checkout --`；R2/R3 是组件类名与全局样式，单 commit 可 revert；R6 探针是新增文件，删除即回滚。
- 风险最高点：`SearchInputHistoryPanel` 的「一次测量、纯计算」重写改变了算法形态（不再是迭代 DOM 测量），必须用 AC3-④ 实测等价；`SongListPanel` 的「值未变则不写」若判断口径错会漏更新，对拍时故意拖拽窗口验证列表跟手。

## 9. 验证通道

1. 静态：`pnpm lint`、`pnpm --filter @okashi/desktop build`、`grep -rn "transition-all" apps/desktop/src` = 空。
2. 探针：`pnpm probe:window-resize`（扩展后）+ `pnpm probe:min-window-size`，均需 dev 实例。
3. 实机走查（AC3/AC4）：**playwright_electron MCP**（用户指定）连上运行中的桌面端做交互与几何断言；CDP `127.0.0.1:9222`（`scripts/cdp-eval.mjs`）为备用通道。
