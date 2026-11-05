# Implement — 搜索结果后端分页与命中队列按需续页

## 0. 开工前检查

- [ ] 阅读 `prd.md` / `design.md`；确认当前任务 `python ./.trellis/scripts/task.py current` 为 `11-05-search-backend-pagination`。
- [ ] `git status` 确认未提交的 0.62.0 改动；不要覆盖用户改动。保留 `queuePaging.ts`、`queue-paging.test.mjs`、`useSearch` 的 `shallowRef`、`DESIGN.md` / `change-log/0.62.0.md` 中队列渲染上限条目。
- [ ] 标出将被取代的文件：`apps/desktop/src/renderer/utils/searchResultsPaging.ts` 的本地切片、`apps/desktop/tests/search-results-paging.test.mjs` 的切片测试；不要直接删除，先在步骤 3 用追加工具替换。
- [ ] 记录基线：`の` / `君` / `可愛い` 的包级命中、tokens、JSON、耗时（见 `design.md` §1）；实现后复测。

## 1. `@okashi/search` 分页核心

- [ ] 在 `packages/search/src/index.ts` 新增 `SearchPageOptions` / `SearchPageResult`，给 `SearchService` 增加可选 `searchPage` / `searchRawPage`。
- [ ] 把 `searchAny` 的取数拆成可复用步骤：matchedRows 聚合、轻量 token 流式强度、排序、分组、页面 token 水合。
- [ ] 实现词汇分页：
  - 轻量排序不建立全量 token 对象；`exactSurface` / `dictionaryForm` / `otherInflection` / `exactText` 与现有强度逐位一致。
  - 按 songId 首次出现顺序分组；组游标切页；页尾整组带入；`nextCursor` / `hasMore` / `totalHits` / `totalGroups` 正确。
  - 只为页面 lyric id 水合完整 tokens。
- [ ] 实现原文分页 `searchRawPage`：复用 `classifyStoredLyricLines`，按组切页，只为页面行计算 `matches`；`tokens` 恒为空。
- [ ] `searchAny` / `searchRaw` 全量路径行为不变；CLI 不需要改。
- [ ] 新增包测试：分页 vs 全量 parity、组完整性、页超目标、非法游标、零命中、原文分页、全量回归。
- [ ] 验证：`pnpm --filter @okashi/search test`（或仓库 `pnpm test` 中的 search 套件）+ `pnpm typecheck`。

**Review gate A**：分页拼接的歌组顺序 / 组内命中顺序 / 命中集合与全量逐位一致，才进入 desktop 层。

## 2. desktop main / HTTP

- [ ] `apps/desktop/src/shared/types/search.ts` 增加 `SearchPageMeta`；`searchEngine.ts` 的 `SearchApiResponse` 增加 `page`。
- [ ] `searchEngine.executeSearch` 增加 `page` 选项，词汇三条路径（整词早退 / 窄候选 / 最终）与原文路径都接入分页；早退判断用 `totalHits > 0`，不能因当前页为空误回退。
- [ ] 分页结果仍由 `groupSearchResults` 分组；远程元数据只解析当前页。
- [ ] `queryHandlers.handleSearchRequest` 解析 `cursor` / `limit`（默认 200，钳制 1..2000），透传；不写业务规则。
- [ ] `searchRuntime.handleSearch` 接受分页参数，并在响应中注入 `getLibraryRevision()`。
- [ ] 补 main 测试：分页路径、早退 / 窄候选、revision、错误模型、未分页调用的兼容。
- [ ] 验证：`pnpm typecheck` + desktop main 测试；用 CLI / HTTP 手工请求第 1 / 2 页，确认 `page` 元数据。

**Review gate B**：HTTP 第 1 页 / 第 2 页契约稳定，`nextCursor` 可回传，才改 renderer。

## 3. renderer 搜索结果

- [ ] `apiClient.search` 增加分页参数与响应类型；renderer 不拼 URL、不解析游标。
- [ ] `useSearch` 增加 `totalHits / totalGroups / nextCursor / hasMore / revision / isLoadingMore / loadMoreError`；实现 `loadMore`、`pagerSnapshot`、revision 重置、分页错误保留。
- [ ] `searchResultsPaging.ts` 改为 `countSearchHits` + `appendResultGroups`（按 songId 合并、`songId + time` 去重、组顺序稳定）；删除本地切片常量与 `takeSearchHits`。
- [ ] `SearchResultsPanel` 使用后端 pages：删除 `renderLimit` / `visiblePage`；「显示更多」触发 `loadMore`；计数用 `totalHits`；加载中禁用按钮；`loadMoreError` 就地显示。
- [ ] 保留新查询 / 切模式回顶 watch；不改变搜索结果视觉与按钮样式。
- [ ] `App.vue` 的 `RouterView` 加 `KeepAlive :include="['SearchView']"`；`SearchView.vue` 加 `defineOptions({ name: 'SearchView' })`；确认其它视图仍正常销毁。
- [ ] `useViewBindings` 补 `totalHits / hasMore / isLoadingMore / loadMoreError / loadMore` 绑定。
- [ ] 替换 `apps/desktop/tests/search-results-paging.test.mjs`：删除本地切片断言，新增 `appendResultGroups` 合并 / 去重 / 组顺序测试；补 `useSearch` 翻页追加 / 竞态 / 错误保留测试（按现有 renderer 测试方式）。
- [ ] 验证：`pnpm check:renderer` + `pnpm typecheck`；桌面端搜索 `君` / `の`，显示更多、切页返回滚动位置。

**Review gate C**：搜词页只持有已加载页、计数精确、返回状态保持，才改队列。

## 4. 命中队列按需续页

- [ ] `playbackQueue.ts` 增加 `HitQueuePager`，命中队列变体增加 `pager`。
- [ ] `usePlaybackQueue`：
  - `replaceFromResults` 接受 pager 快照。
  - `appendHitGroups` 追加去重并返回首个新下标。
  - `updateHitPager`、`canLoadMoreHits`、`loadNextHitPage`、`isLoadingNextPage`。
  - `canPlayNext` 在末尾且 `hasMore` 时为真；曲目队列不变。
  - `removeQueueItem` 不破坏 pager。
- [ ] `App.vue`：
  - 两个入队入口传入 `search.pagerSnapshot()`。
  - 注入 `fetchHitPage`（`apiClient.search`，不写 search 状态）。
  - `playNext` 在无下一条且 `canLoadMoreHits` 时取下一页、播放第一条新命中；重复点击守卫；失败提示并保留当前位置。
- [ ] `QueuePanel` / `PlaybackQueueList` 显示 `已加载 X / Y`（`hasMore` 时）；`usePlaybackQueue` 暴露 `hitQueueTotalHits / hitQueueHasMore / hitQueueLoadError / loadMoreHits`；队列底部「显示更多」在已加载全部可见且 `hasMore` 时请求完整下一页；现有队列「显示更多」仍是 DOM 上限。
- [ ] 补队列测试：`canPlayNext` 边界、追加去重、pager 更新、移除后游标不变。
- [ ] 验证：`pnpm check:renderer`；手工第 1 页入队 → 末尾下一条 → 第 2 页播放；原文模式同理；曲目队列回归。

**Review gate D**：队列续页与搜索页互不影响，计数与失败路径正确，才做刷新 / 文档。

## 5. 刷新、版本与失效

- [ ] `useSearch.refreshAfterRemoteDelete`：已加载前缀 ≤ 2000 时用 `limit=loadedHitCount` 重取；超过则重置第 1 页。
- [ ] `loadMore` 响应 revision 不一致：重置第 1 页并提示；避免在旧游标继续。
- [ ] 队列续页 revision 不一致：追加去重、更新 pager；没有新命中则结束续页。
- [ ] 手工验证 remote delete / 重建 / enrich 期间的翻页行为；记录可接受的边界。

## 6. 文档、版本与收尾

- [ ] 新增 `docs/adr/0055-search-pagination-and-lazy-hit-queue.md`（决策、契约、实测、重审条件）。
- [ ] ADR-0049 加 2026-11-05 修订注记：命中队列由「点击装全部」改为「已加载 + 下一条续页」。
- [ ] `CONTEXT.md`「播放队列」更新；补充搜索展示不再使用本地渲染切片。
- [ ] `DESIGN.md` 搜索 / 队列章节更新：后端组粒度分页、已加载计数、KeepAlive 搜索页。
- [ ] `packages/search/README.md` 补分页方法、游标、组完整性契约。
- [ ] 新增 `change-log/0.63.0.md`；修正 `change-log/0.62.0.md` 中未发布的搜索结果本地切片条目（队列渲染上限保留）。
- [ ] 更新 root 与 `apps/desktop/package.json` 版本（按仓库规则）。
- [ ] 清理不再使用的本地切片代码 / 测试引用；确认 `queuePaging` 仍被使用。

## 7. 全量验证

按顺序执行：

```bash
pnpm typecheck
pnpm test
pnpm check:renderer
pnpm check:architecture
pnpm check:search-recall
pnpm --filter @okashi/desktop build
```

手工冒烟（打包产物 / `pnpm dev:desktop`）：

- [ ] 搜索 `君`：第 1 页、显示更多、计数、无重复。
- [ ] 搜索 `の`：首屏只一页、payload 显著下降；继续翻页。
- [ ] 切到歌曲 / 文件夹 / 设置再返回搜词：滚动、已加载页、选中命中不变，无第 1 页重发。
- [ ] 第 1 页入队 → 队列末尾「下一条」→ 自动取第 2 页并播放第一条新命中；失败可重试；无更多时禁用。
- [ ] 队列计数「已加载 X / Y」；移除条目后游标与当前项正确。
- [ ] 原文搜索分页 + 续页；无 tokens 时 Anki 隐藏。
- [ ] remote delete 自动刷新已加载前缀；revision 变化重置提示。
- [ ] 曲目队列自动前进 / 定位当前项回归。
- [ ] 记录实测：`の` / `君` 第 1 页 payload、包级耗时、renderer 结果内存。

## 8. 回滚点

- 包层分页方法是增量能力；desktop / renderer 出问题时保留 `searchAny` / `searchRaw` 全量路径，回滚调用方即可。
- 无数据库迁移；回滚不需要重建索引。
- 若 KeepAlive 引发视图生命周期问题，先回退 KeepAlive，再保留分页；滚动恢复改为后续独立任务。
- 若排序 parity 无法逐位保证，停止继续改 renderer，回到步骤 1 修算法；不得改 golden 迁就。

## 9. 提交前

- [ ] `git status` 只包含本任务相关文件；不提交日志 / 截图 / 临时夹具。
- [ ] 变更日志 / ADR / 版本与代码一致。
- [ ] 按 Trellis 检查步骤运行 `trellis-check`（或人工全量门禁）并记录结果。
