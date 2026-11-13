# 播放队列抽屉移除：研究快照（2026-11-14）

## 结论

- 不是两条队列，是**同一条播放队列的两个呈现面**：左栏 `PlaybackQueueList.vue` 与抽屉 `QueuePanel.vue` 读同一个 `usePlaybackQueue` owner 的 `playbackQueue` / `queueSource` / `currentQueueIndex`。
- 抽屉 `z-30` < 全屏面板 `z-40` < 底栏 `z-50`：全屏面板打开时按钮可点但抽屉被整个覆盖（ADR-0024:9 原文），抽屉唯一有效场景是「不在全屏面板时」。
- 抽屉唯一独占能力 = 命中队列单条移除（当前项受保护）；左栏没有移除。两边都没有拖拽排序、清空、过滤。
- 左栏独有：Anki 入口、歌级 ▶、按 `songId` 分组复用 `SongHitsCard`、tracks 四列表格、定位当前曲、滚动记忆、分页。
- 用户决策（2026-11-13/14）：删抽屉；队列只读；底栏 40×40 图标按钮保留样式、改为打开全屏面板队列页签；右侧不补任何新功能/信息；面板已在队列页签时点击按钮无动作。

## 代码事实（文件:行号）

### 左栏与浮层

- `apps/desktop/src/renderer/components/NowPlayingOverlay.vue:6`：`fixed inset-0 z-40` 全屏面板。
- `NowPlayingOverlay.vue:26-40`：左栏页签 `[播放队列, 分词]`；`:42-58` 绑定 `PlaybackQueueList`。
- `apps/desktop/src/renderer/components/PlaybackQueueList.vue:3-8`：来源 `queueSource.label` + hits 分页「已加载 X / Y」；`:18-61` hits 分组；`:64-137` tracks 四列；无移除。
- `apps/desktop/src/renderer/composables/usePlaybackPanels.ts:25-31`：`openNowPlaying()` 默认左栏 = 有歌在播 ? `tokenization` : `queue`（ADR-0024 D7，不得改）。
- `usePlaybackPanels.ts:19-23,45-51`：`isQueuePanelOpen` / `toggleQueuePanel` / `closeQueuePanel`（本次删除）。

### 抽屉

- `apps/desktop/src/renderer/components/QueuePanel.vue:3`：Teleport `<aside class="ok-queue-panel">`；`:4-18` 头部计数/来源/关闭 X；`:26-58` hits 平铺；`:48-56` 单条移除按钮；`:60-70` tracks 列表；`:225-233` 样式（360px、`z-30`、`top:38px/bottom:84px`）。
- 入口：`BottomPlayerBar.vue:72-83` 队列按钮 → `App.vue:89` `toggleQueuePanel`；关闭：X + Esc（`QueuePanel.vue:209-221`）。
- 绑定：`App.vue:79` `:is-queue-panel-open`；`:197-213` `QueuePanel` 全部 props/emits；`:264` import；`:1322-1326` 状态解构。
- 同源：`App.vue:105-117`（左栏）与 `App.vue:197-213`（抽屉）绑定同一批队列状态。

### 底栏

- `apps/desktop/src/renderer/components/navigation/BottomPlayerBar.vue:1-4`：`fixed bottom-0 z-50 h-[84px] flex items-center justify-between gap-4 px-5`。
- `:19-50` 左簇（封面/徽标/标题/歌手）；`:52-70` 中簇 `PlayerControls`；`:72-83` 右簇 `flex flex-1 items-center justify-end`，唯一 40×40 队列按钮。
- `:75` `is-active` 绑 `isQueuePanelOpen`；`:78` `aria-pressed`；`:133-167` `.ok-queue-toggle` 样式（40px 全圆、ghost/hover/brand active）。
- `DESIGN.md:368-369` 定义底栏三簇与「Queue Toggle: 40px 全圆图标按钮，激活时 brand-subtle + brand-text」。

### 队列模型与移除

- `apps/desktop/src/renderer/composables/usePlaybackQueue.ts:47-75`：`activeQueue` 单一 owner；`:70-72` `playbackQueue/queueMode/queueSource` 投影；`:126-134` `hitQueueHasMore/hitQueueTotalHits`。
- `usePlaybackQueue.ts:275-291`：`removeQueueItem`（仅 hits、当前项不可删、删前项时游标减一）；`:390` 对外返回。
- 调用方：`App.vue:212` `@remove`；测试 `apps/desktop/tests/hit-queue-paging.test.mjs:228`、`apps/desktop/tests/playback-queue-modes.test.mjs:87,90,110,127`。
- 结构性测试读取 `QueuePanel.vue`：`apps/desktop/tests/song-list-play-payload.test.mjs:43-98`、`:100-120`。

### 文档触点（本次需同步）

- `CONTEXT.md:24`：全局浮层清单含「队列面板」；`:224-231` 播放队列词条（「全屏播放面板左栏与底栏队列盒子都显示它」「命中队列可移除」「_Avoid_: 队列面板」）。
- `.trellis/spec/frontend/index.md:64`：Domain Terms「两个呈现面」；`:93` 当前曲目行形制含 `QueuePanel` tracks。
- `DESIGN.md:368-369` 底栏/Queue Toggle；`:391-395` 左栏队列、首屏 200 条、底部队列面板 DOM、滚动记忆。
- `.agents/skills/project-verify/references/desktop-playback.md:4`：两个呈现面的队列回归项。
- `apps/desktop/src/renderer/router.ts:15`：注释含 `QueuePanel`。
- `docs/adr/0024-playing-queue-in-now-playing-panel.md:9`（z 序事实）、`:102`（QueuePanel 形态不变）、`:131`（否决删除抽屉）。ADR-0049:74-89、ADR-0025:84 为历史条款，不回改；由 0024 修订注记引用其失效。

## 目标行为（实现口径）

- 底栏按钮：面板关闭 → 打开面板且左栏 = queue；面板已开且左栏 ≠ queue → 切到 queue；面板已开且左栏 = queue → 无动作。
- 高亮态 = `isNowPlayingOpen && nowPlayingLeftTab === 'queue'`；移除 `aria-pressed`（不再是 toggle）；`aria-label="播放队列"` 保留；40px 样式不动。
- 封面按钮仍走 `openNowPlaying()` 默认落点（有歌在播 → 分词），不改。
- 队列为空时按钮仍可用，打开现有空态。
- 右侧不新增 DOM/文案/控件；播放控件样式不动。

## 验证

```bash
pnpm typecheck && pnpm test
pnpm check:architecture
pnpm --filter @okashi/desktop build
```

手动：启动 → 搜索 → 入队播放 → 打开面板（默认分词）→ 点队列按钮切到队列 → 再点无动作 → 关闭面板 → 点队列按钮直开队列页签；空队列打开空态；控制台无 error / Vue warning。队列回归按 `.agents/skills/project-verify/references/desktop-playback.md`（点击、分页、滚动记忆、当前项高亮）。

## 非目标

- 不补右侧功能；不迁移单条移除；不改队列模型/分页/来源/游标；不重构播放条；不动历史 ADR/change-log。
