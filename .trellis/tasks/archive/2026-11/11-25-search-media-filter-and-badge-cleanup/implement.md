# 搜索媒体筛选与底栏媒体徽标移除 — 实施计划

> 实施前必须先获得用户对 `prd.md` / `design.md` / 本文件的明确批准，再执行 `task.py start`。本文件不是批准本身。

## 0. 实施前检查

- [ ] 确认 `git status` 只有预期的 `CONTEXT.md` 与任务目录改动；不改无关文件。
- [ ] 重读 `apps/desktop/AGENTS.md`、`.trellis/spec/frontend/index.md`、`.trellis/spec/frontend/quality-guidelines.md`。
- [ ] 确认 `pnpm` 可用，baseline：`pnpm typecheck`、`pnpm --filter @okashi/search test`、`pnpm check:renderer` 至少各跑一次或记录既有失败。
- [ ] 若当前有 dev 进程，改 `packages/*` / `main/**` 后必须重启，不能依赖 renderer HMR。

## 1. `@okashi/search`：查询层筛选

- [ ] `packages/search/src/index.ts`
  - [ ] `SearchAnyOptions` 增加 `mediaKind?: MediaKind`。
  - [ ] `SearchPageOptions` 增加 `mediaKind?: MediaKind`。
  - [ ] 新增 `SearchRawOptions`，`SearchService.searchRaw` 接受第二参数。
  - [ ] `search(baseForm, options?)` 透传 `searchAny`。
  - [ ] `searchAny` / `searchPage` / `searchRaw` / `searchRawPage` 全部接受并透传筛选。
  - [ ] `loadMatchedFacts(db, terms, mediaKind?)` 追加媒体条件；旧库常量 `'audio'` 兜底仍成立。
  - [ ] `rankMatchedLyrics()` 接受并透传 `mediaKind`。
  - [ ] `loadRawTextRows(db, needle, mediaKind?)` 在 CTE 与最终查询两处追加媒体条件。
  - [ ] 参数用数组拼接，避免 SQL 参数顺序错误。
- [ ] 新增 `packages/search/tests/media-filter.test.ts`：全部 / audio / video、分页总数、raw、旧库缺列。
- [ ] 更新 `packages/search/README.md`：两种搜索都支持 `mediaKind`；分页总数与游标按筛选后口径；旧库兼容说明。
- [ ] 运行 `pnpm --filter @okashi/search test`。

## 2. 桌面主进程与 HTTP

- [ ] `apps/desktop/src/shared/types/search.ts`
  - [ ] 新增 `SearchMediaFilter = 'all' | MediaKind`。
  - [ ] `SearchPageRequest` 增加可选 `mediaFilter`。
- [ ] `apps/desktop/src/main/services/searchEngine.ts`
  - [ ] `ExecuteSearchOptions` 增加 `mediaFilter`。
  - [ ] 只在 `audio` / `video` 时向包层传 `mediaKind`；全部时不传属性。
  - [ ] raw / vocabulary 的分页与全量路径都覆盖。
- [ ] `apps/desktop/src/main/handlers/queryHandlers.ts`
  - [ ] 解析 `media=audio|video`；缺省 / `all` / 非法值省略 `mediaFilter`。
  - [ ] 不改变 `cursor` / `limit` 钳制与错误码。
- [ ] `apps/desktop/src/renderer/utils/apiClient.ts`
  - [ ] `search()` 只在 `mediaFilter` 为 `audio` / `video` 时写 `media` 参数。
- [ ] 新增/更新 `apps/desktop/tests/search-media-filter.test.mjs`：
  - [ ] `executeSearch` raw/vocabulary 分页与全量路径。
  - [ ] `handleSearchRequest` 的 `media` 解析。
  - [ ] `apiClient.search` 的 URL 参数。

## 3. Renderer 搜索状态与命中队列

- [ ] `apps/desktop/src/renderer/composables/useSearch.ts`
  - [ ] 增加 `mediaFilter` ref 与 `setMediaFilter`。
  - [ ] `runSearch` 触发类型扩为 `manual | auto | remote-delete`；auto 不写历史、失败清结果；remote-delete 保留旧结果。
  - [ ] `setSearchMode` 改为异步：清结果后，输入非空则 `runSearch(word, 'auto')`；筛选保留。
  - [ ] `setMediaFilter`：已搜索且输入非空 → auto 重搜；输入为空且有旧结果 → 清结果并回到 idle；未搜索 → 只改筛选。
  - [ ] `runSearch` / `loadMore` / `refreshAfterRemoteDelete` 都传 `mediaFilter`。
  - [ ] `pagerSnapshot()` 增加 `mediaFilter`。
  - [ ] 所有 `await` 后写状态先校验 `searchGeneration`。
- [ ] `apps/desktop/src/shared/types/playbackQueue.ts`
  - [ ] `HitQueuePager` 增加 `mediaFilter: SearchMediaFilter`。
- [ ] `apps/desktop/src/renderer/composables/usePlaybackQueue.ts`
  - [ ] 续页 `fetchHitPage` 消费 pager 的 `mediaFilter`；`updateHitPager` 不改写筛选。
- [ ] `apps/desktop/src/renderer/utils/playbackQueue.ts`
  - [ ] `searchQueueSource(query, mediaFilter = 'all')` 追加「· 仅视频 / · 仅音频」。
- [ ] `apps/desktop/src/renderer/App.vue`
  - [ ] `fetchHitPage` 把 `pager.mediaFilter` 传给 `apiClient.search`。
  - [ ] 两处 `searchQueueSource(...)` 传 `search.mediaFilter.value`。
- [ ] 更新 `apps/desktop/tests/search-history-mode.test.mjs`：
  - [ ] 切模式自动重搜、`hasSearched` 行为、历史不新增。
- [ ] 更新 `apps/desktop/tests/hit-queue-paging.test.mjs`：
  - [ ] pager fixture 补 `mediaFilter`；续页请求带筛选。
- [ ] 更新 `apps/desktop/tests/playback-queue-modes.test.mjs`：
  - [ ] 来源 label 的全部 / 仅音频 / 仅视频。
- [ ] 新增 `apps/desktop/tests/search-media-filter.test.mjs` 的 `useSearch` / `usePlaybackQueue` 用例。

## 4. UI

- [ ] `SearchInputHistoryPanel.vue`
  - [ ] 引入 `Select` / `SelectTrigger` / `SelectContent` / `SelectItem` 与 `Funnel`。
  - [ ] 顶部行右侧加紧凑下拉；触发器文案「全部媒体 / 仅音频 / 仅视频」；菜单「全部 / 音频 / 视频」。
  - [ ] `h-7 px-2 text-[11px]`、`aria-label="媒体类型筛选"`、`data-testid="search-media-filter"`。
  - [ ] 模式说明 `min-w-0 truncate`，下拉 `shrink-0`；`isSearchLocked` 禁用。
  - [ ] 新增 `mediaFilter` / `setMediaFilter` props。
- [ ] `SearchResultsPanel.vue`
  - [ ] 新增 `mediaFilter` / `setMediaFilter` props。
  - [ ] 筛选专属零结果提示 + 「搜索全部媒体」；筛选生效时不显示「切换到原文搜索」。
- [ ] `SearchView.vue`
  - [ ] props 增加并透传给两个子面板。
- [ ] `useViewBindings.ts`
  - [ ] `search` case 投影 `mediaFilter` / `setMediaFilter`。
- [ ] `BottomPlayerBar.vue`
  - [ ] 删除 `MediaKindBadge` 模板与 import。
  - [ ] 保留 `mediaKind` 用于 `Video` / `Music` 图标与视频两行标题。
  - [ ] 更新标题行注释。
- [ ] `NowPlayingTitleBar.vue`
  - [ ] 保留 `MediaKindBadge`；更新「与底栏一致」的注释。
- [ ] 新增 `apps/desktop/tests/search-media-filter-ui.test.mjs`：
  - [ ] 下拉、文案、空态、绑定表投影。
  - [ ] 底栏无徽标、图标与两行截断仍在；全屏标题栏仍有徽标。

## 5. 文档、版本与 change-log

- [ ] `DESIGN.md`
  - [ ] Search Input & History：增加媒体筛选下拉；说明它是搜索条件、11px 辅助层、窄宽先隐藏说明。
  - [ ] Search Results：增加筛选零结果动作。
  - [ ] Bottom Player Bar Identity：删除媒体类型徽标；写明无封面图标与两行标题仍在。
- [ ] `docs/adr/0075-search-media-filter.md`：已创建；实现时核对代码与 ADR 一致。
- [ ] `packages/search/README.md`：见 §1。
- [ ] `change-log/0.81.0.md`：写用户请求、行为变化、边界、验证结果；注明不需要重建索引。
- [ ] 版本号：root `package.json` 与 `apps/desktop/package.json` 从 `0.80.6` 升到 `0.81.0`；内部包不加 `version`。
- [ ] `CONTEXT.md`：已更新；实现时复核「搜索媒体筛选」与「搜索上下文」是否仍需微调。

## 6. 验证

### 包与类型

- [ ] `pnpm typecheck`
- [ ] `pnpm test`
- [ ] `pnpm --filter @okashi/search test`
- [ ] `pnpm check:search-recall`

### 桌面

- [ ] `pnpm check:renderer`
- [ ] `pnpm check:architecture`
- [ ] `pnpm --filter @okashi/desktop build`
- [ ] 若改完 `packages/*`：先 `pnpm build`，再重启 `pnpm dev:desktop`。

### 实机（Electron 产品运行环境）

搜索基准词：`可愛い` / `かわいい`、`痛い`、`押し寄せる`、`仕込む`、`騙す` / `だます`。

- [ ] 「全部」：音频与视频命中混排；卡片徽标正常。
- [ ] 「仅音频」：视频组消失；远程结果保留；总数 / 已显示 X / Y / 显示更多一致。
- [ ] 「仅视频」：音频与远程组消失；分页不混入音频。
- [ ] 两种搜索模式都验证；切模式自动重搜且筛选保留。
- [ ] 筛选切换自动重搜；历史不新增；旧响应不覆盖新结果。
- [ ] 筛选零结果：提示正确，「搜索全部媒体」清筛选并重跑。
- [ ] 「入队播放」后队列来源显示「· 仅视频 / 仅音频」；队列末尾续页仍只追加同类媒体。
- [ ] 底栏标题前无徽标；无封面时 Video / Music 图标正确；视频标题两行 + tooltip。
- [ ] 全屏标题栏、搜索卡片、播放队列卡片仍有媒体类型徽标。
- [ ] 亮 / 暗主题、窄窗口、键盘 Tab / Shift+Tab / Escape / 方向键、焦点返回。

### 旧库夹具

- [ ] 用临时夹具库（不是真实曲库根）验证缺 `media_kind` 列：音频筛选有结果、视频筛选零结果、无 SQL 异常。

## 7. 风险文件与回滚点

| 文件 | 风险 |
| --- | --- |
| `packages/search/src/index.ts` | SQL 参数顺序、旧库缺列、分页总数口径 |
| `apps/desktop/src/renderer/composables/useSearch.ts` | 世代号、自动重搜、历史写入、`hasSearched` 状态 |
| `apps/desktop/src/renderer/composables/usePlaybackQueue.ts` | 续页 pager 漏筛选 |
| `apps/desktop/src/renderer/components/SearchInputHistoryPanel.vue` | 顶部行挤压、Select 触发器样式 |
| `apps/desktop/src/renderer/components/navigation/BottomPlayerBar.vue` | 误删 `mediaKind` 图标 / 两行标题 |
| `apps/desktop/src/renderer/components/NowPlayingTitleBar.vue` | 误删全屏徽标 |

回滚顺序：

1. 移除 UI 下拉与 `SearchResultsPanel` 筛选项，恢复 `useSearch` 旧状态。
2. 移除 `SearchPageRequest.mediaFilter` 与 HTTP `media` 参数。
3. 移除包层 `mediaKind` 选项与 SQL 条件；旧调用行为自动恢复。
4. 底栏徽标可单独重新挂回 `BottomPlayerBar`，不影响搜索回滚。

## 8. 评审门

- [ ] `prd.md` / `design.md` / `implement.md` 已给用户过目。
- [ ] 用户明确批准最新规划摘要后，才执行 `python ./.trellis/scripts/task.py start .trellis/tasks/11-25-search-media-filter-and-badge-cleanup`。
- [ ] `task.py start` 后按 §1 → §6 顺序实施；每完成一个阶段跑对应测试。
