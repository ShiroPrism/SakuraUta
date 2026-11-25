# 代码事实与影响面

## 搜索链路

- `packages/search/src/index.ts`
  - `SearchHit.mediaKind` 已存在，来源是 `song_lyrics.media_kind`。
  - `SearchAnyOptions` / `SearchPageOptions` 没有媒体筛选字段。
  - `loadMatchedFacts()` 已有 `hasSongLyricsMediaKind(db)` 守卫：旧库缺列时用常量 `'audio'`。
  - `searchRaw()` / `searchRawPage()` 的 `loadRawTextRows()` 同样读 `media_kind`，只用于输出，不用于过滤。
  - `searchPage()` 按 `songId` 首次出现顺序分组，页尾整组带入；`totalHits` / `totalGroups` 来自完整 `ranked`。
- `apps/desktop/src/main/services/searchEngine.ts`
  - `ExecuteSearchOptions` 只有 `mode` / `page` / `revision` / `resolveRemoteMeta`。
  - `runVocabularyQuery()` 负责把分页选项与 `primaryTerm` / `primaryBaseForms` 合并后交给 `searchPage` 或 `searchAny`。
  - `groupSearchResults()` 从每行 `mediaKind` 取组类型；组内同源。
- `apps/desktop/src/main/handlers/queryHandlers.ts`
  - `handleSearchRequest()` 解析 `word` / `mode` / `cursor` / `limit`；无 `media`。
  - `handleSearch` 的类型是 `(word, mode, page?: SearchPageRequest) => Promise<SearchApiResponse>`。
- `apps/desktop/src/renderer/utils/apiClient.ts`
  - `search()` 只设置 `word` / `mode` / `cursor` / `limit`。

## Renderer 状态

- `apps/desktop/src/renderer/composables/useSearch.ts`
  - `searchGeneration` 覆盖手动搜索、历史搜索、翻页、remote-delete 自动刷新。
  - `setSearchMode()` 当前只清结果，不自动搜索。
  - `runSearch(word, trigger: 'manual' | 'remote-delete')`；manual 写历史，remote-delete 失败保留旧结果。
  - `pagerSnapshot()` 返回 `{ word, mode, nextCursor, hasMore, totalHits, revision }`。
- `apps/desktop/src/renderer/composables/usePlaybackQueue.ts`
  - `HitQueuePager` 定义在 `apps/desktop/src/shared/types/playbackQueue.ts`。
  - `fetchHitPage` 由 `App.vue` 注入，当前只传 `cursor` / `limit`。
  - `updateHitPager()` 只更新 `nextCursor` / `hasMore` / `totalHits` / `revision`。
- `apps/desktop/src/renderer/utils/playbackQueue.ts`
  - `searchQueueSource(query)` 生成 `搜索结果 · <query>`。

## UI

- `apps/desktop/src/renderer/components/SearchInputHistoryPanel.vue`
  - 顶部行：左侧模式分段控件，右侧 `modeHelper`（`hidden sm:block`）。
  - 输入行：搜索输入 + 品牌填充「搜索」按钮。
  - 历史区在输入下方，独立于结果滚动。
- `apps/desktop/src/renderer/components/SearchResultsPanel.vue`
  - 空态按 `searchMode` 分支；词汇空态有「切换到原文搜索」。
  - 结果卡片复用 `SongHitsCard`；卡片徽标读 `hits[0].mediaKind`。
- `apps/desktop/src/renderer/components/ui/select/*`
  - 已有 `Select` / `SelectTrigger` / `SelectContent` / `SelectItem` / `SelectValue`，底层 reka-ui。
  - `SelectTrigger` 默认 h-9 / text-sm，`size="sm"` 为 h-8 / 13px；调用方可传 class 覆盖。
  - `SelectItem` 用品牌色勾号表示选中，不整行染色。
- `apps/desktop/src/renderer/components/navigation/BottomPlayerBar.vue`
  - 标题前 `MediaKindBadge`；`mediaKind` 还用于 `Video` / `Music` 占位图标和视频标题两行截断。
  - `data-testid` 断言在 `apps/desktop/tests/video-display-identity.test.mjs`。
- `apps/desktop/src/renderer/components/NowPlayingTitleBar.vue`
  - 仍使用 `MediaKindBadge`；注释写「与底栏播放条是同一个 atom，两处显示必然一致」。
- `apps/desktop/src/renderer/components/SongHitsCard.vue`
  - 搜索页与播放队列共用；不按筛选条件隐藏徽标。

## 文档与验收

- `CONTEXT.md` 已有「搜索媒体筛选」与「搜索上下文」更新。
- `docs/adr/` 最新编号 0074；本任务新增 0075。
- `.agents/skills/project-verify/references/desktop-search.md` 要求搜索 UI / 结果结构改动跑 `pnpm check:search-recall`，并给出实机回归词。
- `.agents/skills/project-verify/references/packages.md` 要求 `packages/*` 改动跑 `pnpm typecheck` + `pnpm test` + 一次 CLI 搜索。
- `.trellis/spec/frontend/quality-guidelines.md` 要求改 `App.vue` / View / 组件后必须实机验证；`.vue` 不经 `tsc` 类型检查。

## 既有测试入口

- `packages/search/tests/media-kind.test.ts`：媒体类型输出与旧库缺列。
- `packages/search/tests/paging.test.ts`：组粒度分页。
- `packages/search/tests/raw-search.test.ts`：原文搜索、译文排除、UTF-16 范围。
- `apps/desktop/tests/search-pagination.test.mjs`：`executeSearch` 分页与 handler。
- `apps/desktop/tests/search-paging-state.test.mjs`：`useSearch` 分页状态。
- `apps/desktop/tests/hit-queue-paging.test.mjs`：命中队列续页。
- `apps/desktop/tests/playback-queue-modes.test.mjs`：队列来源 label。
- `apps/desktop/tests/search-history-mode.test.mjs`：模式切换与历史 v2。
- `apps/desktop/tests/video-display-identity.test.mjs`：底栏视频身份与徽标源码断言。

## 不变量

- `MediaKind` 唯一来源是 `@okashi/core`；不得引入 `mediaType`。
- 搜索页不得读 `currentPlayTime` / `playingSongId` / `activeLyricIndex`。
- 搜索失败抛 `SearchQueryError`，不得吞成零命中。
- 分页 `cursor` 是组游标，不透明，调用方不得解析。
- 命中队列只装已加载命中，续页只更新队列，不改搜索页。
- 改 `packages/*` 后桌面端验证前先 `pnpm build` 并重启 dev。
