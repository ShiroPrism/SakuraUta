# 曲目队列虚拟列表：研究快照（2026-11-14）

## 事实

### 当前截断（问题的来源）

- `apps/desktop/src/renderer/utils/queuePaging.ts:5-6`：`INITIAL_QUEUE_ENTRY_LIMIT = 200`、`QUEUE_ENTRY_PAGE = 200`，注释称“队列数据保持全量，只限制挂载 DOM”。
- `apps/desktop/src/renderer/components/PlaybackQueueList.vue:212-219`：`renderLimit` + `visibleQueue = queue.slice(0, queueVisibleCount(...))`，hits/tracks 共用；`hasMoreEntries` / `showMore`。
- `PlaybackQueueList.vue:63-73`：tracks 分支的表头位于滚动容器**内部**，随列表滚走。
- `PlaybackQueueList.vue:74-136`：tracks 行用 `<ol class="flex flex-col gap-1 py-1">`，行 72px，实际步长 76px；`index + 1` 显示编号，行内用 `index === currentIndex` 判当前项。
- `PlaybackQueueList.vue:139-149`：tracks 的「显示更多 / 已显示 X / Y 条」。
- `PlaybackQueueList.vue:152-162`：tracks 定位按钮（`Crosshair`），当前用 DOM 行 + 重试居中。
- `PlaybackQueueList.vue:312-384`：滚动记忆按 `queueRevision:mode`，快照含 `scrollTop` 与 `renderLimit`。
- `PlaybackQueueList.vue:386-491`：`rowElements` / `getIndexRow` / `getCenteredScrollTop` / `centerIndexOnce` / `scrollActiveIntoView` / `locateCurrentTrack`，基于已挂载 DOM 行。
- `PlaybackQueueList.vue:493-527`：模式/来源/首项/长度变化清空行引用；当前项变化自动居中（`currentIndex < 0` 跳过，点击抑制时跳过）。

### 歌曲库虚拟列表（目标口径）

- `apps/desktop/src/renderer/components/SongListPanel.vue:337-338`：`ROW_HEIGHT = 80`、`OVERSCAN_ROWS = 6`。
- `SongListPanel.vue:95-107`：表头在滚动容器**外**，`ml/mr 15px + px-6` 对齐。
- `SongListPanel.vue:109-115`：滚动容器 `ok-scroll min-h-0 flex-1 overflow-y-auto px-1`；内部 `relative` spacer `height = totalListHeight`；绝对内容层 `translateY(virtualOffset)`；行包装 `relative mt-1`，行按钮 `h-[72px]`。
- `SongListPanel.vue:443-458`：`firstVisible = floor(scrollTop / 80)`，`visibleRows = ceil(viewportHeight / 80)`，`start = max(0, firstVisible - 6)`，`end = min(length, firstVisible + visibleRows + 6)`；`virtualOffset = start * 80`；`totalListHeight = length * 80`。
- `SongListPanel.vue:462-479`：滚动更新 `scrollTop`；定位 `index * 80 - (clientHeight - 80)/2` + `smoothScrollTo`，结束后刷新 `scrollTop`。
- `SongListPanel.vue:493-523`：`ResizeObserver` 同步 `viewportHeight` 与 `scrollTop`（rAF 合帧）。
- `SongListPanel.vue:536-541`：`useScrollRestore(listContainerRef)`；视口回顶只由筛选/排序/contextKey 触发，数据数组引用变化不回顶（0.41.2 bug 的教训）。
- `.trellis/spec/frontend/library-list-contract.md:60-76`：明确“渐进增加挂载 DOM”是错误做法；正确做法是固定行高 + 虚拟窗口。

## 实现口径

- tracks：固定表头外置；`ROW_HEIGHT=80`、`OVERSCAN=6`；spacer + translateY；行包装 `relative mt-1` + `h-[72px]`；只挂视口 ± overscan。
- tracks 的 `visibleQueue` / `renderLimit` / `hasMoreEntries` / 「显示更多」全部移除；hits 保留原逻辑（建议把现有 `visibleQueue` 重命名为 `visibleHitsQueue`，避免两模式共享截断语义）。
- tracks 自动居中 / 定位改用 index × 80 的数学计算；hits 保留 DOM 行 + 重试居中。
- 滚动记忆沿用现有 key 与快照；tracks 恢复时只消费 `scrollTop`，忽略 `renderLimit`；hits 不变。
- 点击抑制 `suppressScrollForIndex`、当前行高亮、封面失败回退、队列来源、空态、Anki / 歌级 ▶（hits）不变。
- 不重构 `SongListPanel`；队列内联同一区间算法（8 行左右），避免在稳定列表上抽共享层。

## 验证

```bash
pnpm typecheck && pnpm test
pnpm check:renderer
pnpm check:architecture
pnpm --filter @okashi/desktop build
```

桌面 CDP：歌曲页点歌装载整库队列（1700+）→ 打开面板 → 播放队列页签 → 无「显示更多」、全量可滚到底、任意时刻 DOM 行数约 < 50；定位当前歌曲；切到分词再回来 scrollTop 恢复；点行从 0 秒播放且列表不滚；命中队列仍 200 前缀 + 「显示更多」/「已加载 X / Y」。
