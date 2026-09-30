# 执行计划：C3 搜索页视频组件与媒体类型标注

> 契约来源：父 `design.md` §4.4 / §4.6（冻结）+ C2 的 `useVideoPlayer`（冻结）。局部设计：本任务 `design.md`。
> 前置：C1（`mediaKind` + 字幕元信息分支）+ C2（播放器）已落地。开工前确认这两个信号：搜索响应里已有 `mediaKind`；`useVideoPlayer.playVideoLine` 在实机能播。

## 阶段 0：共享准备（把居中代码提取出来，行为不变）

- [ ] 从 `useLyricsTimeline.ts` 原样提取「按 rect 差值把某行滚到容器中部」为 `utils/centerRowInScroller.ts`（`(container, row, mode: 'instant' | 'smooth')`），`useLyricsTimeline` 改为调用它。
- [ ] ⚠️ **不改** `useLyricsTimeline` 的 0/140/380 重试结构、三个触发点、`cancelSmoothScroll` 用法。
- [ ] 验证：`pnpm --filter @okashi/desktop build`；**实机**走一遍音频歌词（首屏落位 + 跟随 + 手动滚动不被拽回），行为与改动前一致。
- [ ] **回滚点 A**：这一步是纯提取，若行为有差异立即回滚（它不该是本任务的风险来源）。

## 阶段 1：媒体类型徽标（U1，最小可验证切片）

- [ ] 新增一个极小的媒体类型徽标 atom（`components/MediaKindBadge.vue` 或既有 UI 原语里的等价物）：文案「音频」/「视频」，次级形制（`--ok-surface-2` 底 + `--ok-border` + 次要文字色），带 `title`/`aria-label`。
- [ ] `SongHitsCard.vue` 标题行接上（可选 prop，缺省不渲染 → 既有调用方零改动）。
- [ ] `SearchResultsPanel.vue` / 队列卡片把 `mediaKind` 透下来。
- [ ] `BottomPlayerBar.vue` 与 `NowPlayingTitleBar.vue` 各接一个（同一个 atom）。
- [ ] 验证：实机搜一个同时命中音频与视频的词 → 卡片、底栏、面板标题栏的徽标都正确。
- [ ] **回滚点 B**：纯呈现，回滚无影响。

## 阶段 2：`VideoPlaybackPanel` 组件本体（先静态，不接线）

- [ ] 按本任务 `design.md` §1 的布局契约实现：上半舞台（owner 时绑 `src`，非 owner 显示占位）、下半完整字幕列表 + 上下 spacer、状态覆盖层（加载中 / 无字幕 / 解码失败）。
- [ ] 行形制复用 `getLyricLineStyle` 与 `LyricsDisplayPanel` 的活动行 class；原文 + 译文两个 span；**不加**注音/罗马音/工具栏。
- [ ] 居中用 `centerRowInScroller`（首次落位 `'instant'`、跟随 `'smooth'`）；手动滚动抑制跟随（`@wheel` / `@pointerdown` / `@touchstart`）；点击行 → `seekVideo(time)`。
- [ ] `attach/detach` 通过模板 ref 回调调用；组件内不持播放器状态。
- [ ] 验证（用一个临时最小宿主把它挂起来，或直接进阶段 3 一并验）：视频完整显示不裁切、字幕行能滚、当前行居中、点行能 seek、把窗口拉到最小/最大化可见行数变化。

## 阶段 3：接线

- [ ] `usePlaybackQueue` 加 `setCursorToHit(hit)`。
- [ ] `App.vue`：
  - `currentPlayingHit` = `audio.currentPlayingHit ?? video.currentVideoHit`，传给 `usePlaybackQueue` 的 `getPlayingHit`；
  - `playQueueEntry(hit)` 统一分派；搜索页「全局播放」的视频分支走它；
  - 上移 `playNext` / `playPrevious`（带 `canPlayNext` / `canPlayPrevious` 守卫）；删除 `useAudioPlayer` 的同名成员（删除前再 grep 一次消费方）；
  - 标题/歌手展示前 `stripMediaPrefix`。
- [ ] `SearchView.vue`：右栏按 `hit.mediaKind` 切换（音频仍走 `LyricsMetadataPanel`）；搜索页点视频命中行 = 选中 + `playVideoLine`（**不**走 shadow）。
- [ ] `NowPlayingOverlay.vue`：当前条目是视频 → 右栏整体换成 `VideoPlaybackPanel` 且不渲染右栏页签；音频保持现状。
- [ ] `BottomPlayerBar.vue`：播放/暂停分派、进度/时长来源切换、徽标。
- [ ] `useViewBindings.ts`：补投影字段（加字段，不改既有形状）。
- [ ] 验证（实机逐条）：AC2 / AC3 / AC6 / AC7 / AC8 / AC9。
- [ ] **回滚点 C**：纯呈现与接线，回滚无数据影响。

## 阶段 4：文档与收尾

- [ ] `CONTEXT.md` 补第五词条 **视频播放面板**（定义见 C3 prd R4.1）。
- [ ] `docs/adr/0026-*` 的「已知遗留」把 prev/next 缺守卫那条更新为已修（避免失效陈述）。
- [ ] `change-log/0.29.0.md` 补「视频面板」一节与「与音频侧刻意不同的三点」。
- [ ] `DESIGN.md`：若视频面板引入了新的布局约定（上半上限 56% / 舞台底色），补进组件或布局章节（保持克制：**不新增 token**）。

## 门禁（收尾必跑）

```bash
pnpm --filter @okashi/desktop build   # 唯一能编译 .vue 的门禁
pnpm typecheck
```

⚠️ 门禁**不检查 `.vue` 类型** → 本任务的验收必须**实机走一遍** AC1–AC10（历史上有两次门禁全绿、实机才抛 TypeError）。

## 提交前自查

- [ ] 全仓只有**一个**视频呈现组件；`VideoPlaybackPanel` 被两处 import（`SearchView` 与 `NowPlayingOverlay`）。
- [ ] 全仓没有第二处 `localhost:3001/api/video-file` 拼接。
- [ ] 没有新增 token；没有渐变/发光/彩色阴影（DESIGN.md 约束）。
- [ ] 徽标带文字，不是图标-only。
- [ ] `useAudioPlayer` 的 `playNext` / `playPrevious` 已移除且无残留调用方（或已按 §3.2 退化为委托）。
- [ ] 音频侧：搜索页右栏、滚动歌词、分词面板、单句试听、多选复制零回归（实机）。
