# Design — 搜索结果后端分页与命中队列按需续页

## 1. 现状与约束

当前链路：`packages/search.SqliteSearchService.searchAny/searchRaw` 返回全量 `SearchHit[]`；`apps/desktop/src/main/services/searchEngine.ts` 按歌曲分组并解析远程展示元数据；HTTP `/api/search` 一次把全部 `GroupedSearchResult[]` 发给 renderer；renderer 的 `useSearch` 持有全量结果，`SearchResultsPanel` 只挂载前 200 条。

实测（真实库 `data/okashi.sqlite`，包级查询）：

| 查询 | 命中 | tokens | JSON | 热查询 |
| --- | ---: | ---: | ---: | ---: |
| の（词汇） | 21,782 | 150,586 | 13.1MB | 632–705ms |
| 君 | 3,814 | 27,092 | 2.31MB | 138ms |
| の（原文） | 24,214 | 0 | 3.43MB | 306ms |
| 可愛い | 138 | 733 | 0.1MB | 8–11ms |

关键事实：当前 `formStrength` 使用每条命中整句的全量 tokens；`groupSearchResults` 按 songId 分组，而同一首歌的命中在全局相关性排序里可能分散（强度 / 匹配词数 / 次数不同）。因此 flat 切页会让一首歌落在非相邻的多页上；组粒度分页必须先分组再切页。

约束：ADR-0038 四条边界；`packages/*` 不依赖 Electron；HTTP 是唯一业务通道；handler 只做 transport；不引入无 ADR 依据的抽象。当前工作区有未提交的 0.62.0 改动：`queuePaging` 与 `shallowRef` 保留；搜索结果本地切片由本任务取代。

## 2. 决策

- **组粒度分页**：排序后按 `songId` 首次出现顺序分组，按组切页；目标 200 条命中，页尾整组带入，单页可能略多。
- **查询级分页**：`packages/search` 在排序阶段只处理轻量 id / matched 行；tokens 只为当前页 lyric id 水合。
- **无状态游标**：游标是后端返回的组游标，前端原样回传；不引入 queryId / 会话缓存。
- **队列按需增长**：命中队列只装已加载命中；队列自持搜索游标，`下一条` 到末尾时取下一页；不修改搜词页结果。
- **SearchView KeepAlive**：只缓存搜词页，返回时滚动 / 选中 / 已加载页不变。
- **版本失效**：分页响应携带 `revision`；翻页发现版本变化重置到第 1 页。

## 3. `@okashi/search` 设计

### 3.1 类型

```ts
export interface SearchPageOptions {
  /** 组游标；undefined / null = 第 1 页。前端不得解析其内容。 */
  cursor?: string | null;
  /** 目标命中数；默认 200，页尾整组可超出。 */
  targetHits?: number;
  primaryTerm?: string;
  primaryBaseForms?: string[];
}

export interface SearchPageResult {
  hits: SearchHit[];
  totalHits: number;
  totalGroups: number;
  nextCursor: string | null;
  hasMore: boolean;
}

export interface SearchService {
  search(baseForm: string): Promise<SearchHit[]>;
  searchAny?(terms: string[], options?: SearchAnyOptions): Promise<SearchHit[]>;
  searchPage?(terms: string[], options?: SearchPageOptions): Promise<SearchPageResult>;
  searchRaw(query: string): Promise<SearchHit[]>;
  searchRawPage?(query: string, options?: SearchPageOptions): Promise<SearchPageResult>;
}
```

`searchAny` / `searchRaw` 保持全量行为，CLI 不变。`SqliteSearchService` 的构造参数 `limit` 只作用于全量方法；分页方法使用 `targetHits`。`StubSearchService` 补空实现。

### 3.2 轻量排序（词汇）

复用现有 `matchedRows` 查询，得到每个匹配行的 `lyric_id / song_id / timestamp / original_text / media_kind / base_form / surface / reading`，聚合：

- `matchedTermsByLyricId`：命中的去重词典形集合。
- `matchedCountByLyricId`：匹配 token 行数。
- `lyricMetaById`：songId / time / rawText / mediaKind。

排序强度不能依赖全量 token 对象。新增一次**流式**轻量 token 扫描：

```sql
SELECT lyric_id, surface, base_form, reading
FROM lyric_tokens
WHERE lyric_id IN (<candidate ids>)
ORDER BY lyric_id, token_index
```

用 `better-sqlite3` 的 `.iterate()` 逐行消费，按 lyric_id 累积以下布尔值后丢弃行：

- `exactSurface`：`surface.normalize('NFC') === primaryTerm`
- `dictionaryForm`：`surface.normalize('NFC') === base.normalize('NFC') && baseForms.has(base.normalize('NFC'))`
- `otherInflection`：`baseForms.has(base.normalize('NFC'))`
- `exactText`：`rawText.normalize('NFC').includes(primaryTerm)`

强度与现有一致：4 exactSurface / 3 exactText / 2 dictionaryForm / 1 otherInflection / 0 仅读音或变体。同强度按匹配词数、命中次数、songId、time 排序。`primaryTerm` 为空时全部为 0，退回匹配词数 / 次数 / songId / time。

注意：candidate ids 很多时 `IN (...)` 可能触达 SQLite 变量上限；沿用现有代码已经使用同一规模的 `IN (...)`。若后续曲库增长触限，按固定批次分块查询，不能静默改变排序。

### 3.3 分组与切页

1. 对全部候选 lyric id 排序，得到 `rankedLyricIds`。
2. 按首次出现顺序分组：`groups = [{ songId, lyricIds }]`；每个 lyric 只属于一个组。
3. `totalHits = rankedLyricIds.length`；`totalGroups = groups.length`。
4. 游标：`cursor` 解析为组下标；非法 / 越界按 0 / 末尾处理。
5. 从 `startGroup` 开始累加整组命中，直到 `addedHits >= targetHits`；包含最后一个完整组。`nextGroup = endGroup`，`nextCursor = hasMore ? String(nextGroup) : null`。
6. 页面命中按 `rankedLyricIds` 的全局顺序过滤出选中组的 lyric id，保持页内排序稳定。
7. 只为页面 lyric id 水合完整 tokens（现有 `SELECT lyric_id, token_index, surface, base_form, reading, pos` 查询），构建 `SearchHit[]`。

组粒度保证一个 songId 只出现在一页，desktop 的 `groupSearchResults` 得到的卡片是完整的；renderer 不需要为跨页歌组合并，但保留一个去重防御工具（见 6.3）。

### 3.4 原文分页

`searchRawPage(query, options)`：

1. 复用现有 CTE / `classifyStoredLyricLines` 得到正文字行，过滤 `matches` 前先保留按 songId / time 排序的 `textRows`。
2. `totalHits = textRows.length`；按 songId 分组（原文 SQL 已按 songId / time 排序，组是连续的）。
3. 按组切页，游标语义同上。
4. 只为当前页行计算 `matches`（JS UTF-16 非重叠区间）并构建 `SearchHit[]`；`tokens` 恒为 `[]`。
5. `searchRaw` 全量路径保持不变。

### 3.5 错误模型

打开库失败 / SQL 失败继续抛 `SearchQueryError`；零命中返回空结果、`totalHits=0`、`hasMore=false`。分页不得把失败吞成空页。

## 4. HTTP API 契约

`GET /api/search?word=<query>&mode=vocabulary|raw&cursor=<opaque>&limit=<n>`

- `cursor` 缺省 = 第 1 页；前端不解析，只回传。
- `limit` 是目标命中数；缺省 200，服务端钳制到 `1..2000`。常规翻页固定 200；remote-delete 刷新已加载前缀时允许更大值。
- 响应：

```ts
export interface SearchPageMeta {
  totalHits: number;
  totalGroups: number;
  nextCursor: string | null;
  hasMore: boolean;
  revision: number;
}

export interface SearchApiResponse {
  results: GroupedSearchResult[];
  query: SearchQueryMeta;
  page: SearchPageMeta;
}
```

- `revision` 来自主进程 `getLibraryRevision()`（`apps/desktop/src/main/services/libraryEvents.ts`）。
- 失败仍返回 500 + `{ error: 'Search failed' }`；不得返回半页伪装成成功。
- 现有 `word` / `mode` 校验与错误语义不变；`limit` 非数字按缺省处理，`cursor` 非字符串按缺省处理。

## 5. desktop main 设计

### 5.1 `executeSearch`

`ExecuteSearchOptions` 增加 `page?: { cursor?: string | null; limit?: number }`。

- 词汇路径：
  - 整词优先早退：调用 `searchPage(wordLayer, pageOptions)`；用 `totalHits > 0` 判断是否早退。不能因为当前页为空（游标越界）就回退到窄候选。
  - 窄候选：同上；`totalHits > 0` 时返回该页，否则回退。
  - 最终候选：分页调用。
  - `pageOptions` 携带 `primaryTerm` / `primaryBaseForms`，保证排序与早退口径不变。
- 原文路径：`searchRawPage(query, pageOptions)`。
- 未提供 `page` 时走全量方法，并用分组结果补齐 `page` 元数据（`totalHits` / `totalGroups`，`nextCursor=null`，`hasMore=false`），供测试与内部调用。
- 分页结果仍用 `groupSearchResults` 分组；远程元数据只解析当前页的 songId。
- `page.revision` 由 `searchRuntime` / handler 注入 `getLibraryRevision()`。
- 保持 `SearchQueryError` 向上抛，不新增吞错。

### 5.2 HTTP handler / runtime

- `queryHandlers.handleSearchRequest` 解析 `cursor` / `limit`，透传给 `handleSearch`；不写业务规则。
- `searchRuntime.handleSearch(word, mode, page?)` 透传分页参数与远程元数据解析，返回 `SearchApiResponse`。
- 依赖方向不变：`searchEngine` 不直接依赖 Electron；`libraryEvents` 只提供 revision 数值。

## 6. renderer 设计

### 6.1 API client 与类型

`apiClient.search(word, mode, page?: { cursor?: string | null; limit?: number })`；响应类型使用 `SearchApiResponse + SearchPageMeta`。renderer 不拼 URL 参数，不解析游标。

### 6.2 `useSearch` 状态

```ts
const results = shallowRef<GroupedSearchResult[]>([]);
const totalHits = ref(0);
const totalGroups = ref(0);
const nextCursor = ref<string | null>(null);
const hasMore = ref(false);
const revision = ref<number | null>(null);
const isLoadingMore = ref(false);
const loadMoreError = ref('');
```

- `runSearch`：请求第 1 页（`limit=200`），重置上述状态；`results = payload.results`；`queryMeta`；写入搜索历史（仅 manual）；`searchGeneration` 失效旧请求。
- `loadMore`：`hasMore && !isLoadingMore && !isSearching` 才发请求；捕获 generation；响应到达后若 generation 过期丢弃；追加结果并更新 page 元数据。
- `revision` 不一致：停止追加，调用第 1 页重载并提示「曲库已更新，已回到第 1 页」；不在旧游标上继续。
- 分页失败：保留 `results`，设置 `loadMoreError`；不触发全局 `error`（避免把已有结果替换成错误态）。
- 新查询 / 切模式：重置分页状态与 `loadMoreError`，滚动回顶部。
- `pagerSnapshot()`：返回 `{ word, mode, nextCursor, hasMore, totalHits, revision }` 给队列；word 取 `queryMeta.word`（与后端实际使用的词一致）。
- `refreshAfterRemoteDelete`：已加载命中数 `loadedHitCount`；若 `<= 2000`，请求 `cursor=null&limit=loadedHitCount`，替换结果并更新 page 元数据；否则重置第 1 页。保持 `hasSearched`，不写搜索历史。

### 6.3 追加与去重工具

`searchResultsPaging.ts` 改为结果追加工具（保留 `countSearchHits`）：

```ts
appendResultGroups(existing, incoming): GroupedSearchResult[]
```

- 按 songId 合并；组位置保持首次出现。
- 组内按 `songId + time` 去重；新命中追加到已有命中之后。
- 若已有组缺 `displayTitle` / `displayArtist` 而新组有，补齐。
- 组粒度分页正常情况下不会命中合并分支；该工具是版本漂移 / 防御性兜底，不作为分页主逻辑。

`takeSearchHits` / `INITIAL_RESULT_HIT_LIMIT` / `RESULT_HIT_PAGE` 从搜索结果展示路径删除；删除对应 `search-results-paging.test.mjs` 并新增追加工具测试。

### 6.4 `SearchResultsPanel`

- props 增加 `totalHits`、`hasMore`、`isLoadingMore`、`loadMoreError`，增加 `loadMore` 事件/回调。
- `visibleResults = props.results`；`visibleHitCount = countSearchHits(props.results)`；`totalSearchHits = props.totalHits`。
- 「显示更多」按钮：`v-if="!isSearching && hasMore"`；`disabled=isLoadingMore`；文案在加载中为「加载中…」，否则「显示更多」；点击调用 `loadMore`。
- `loadMoreError` 在按钮上方以现有 muted/danger 文本呈现；不新增弹窗。
- 既有滚动位置重置 watch 保留（新查询 / 切模式 / 词形变化时 `scrollTop=0`）。
- 视觉层级、按钮样式、计数文案保持现有设计。

### 6.5 KeepAlive

`App.vue` 的 `RouterView` 外层加 `KeepAlive`，只缓存 SearchView：

```vue
<RouterView v-slot="{ Component }">
  <KeepAlive :include="['SearchView']">
    <component :is="Component" v-bind="viewBindings" />
  </KeepAlive>
</RouterView>
```

`SearchView.vue` 加 `defineOptions({ name: 'SearchView' })`，避免依赖文件名推断。其它视图不缓存；`useViewEntryEffects` 不涉及 search。缓存期间 props 仍随 `viewBindings` 更新；返回时不触发 `onMounted`、不重发第 1 页。

## 7. 命中队列按需续页

### 7.1 类型

`apps/desktop/src/shared/types/playbackQueue.ts`：

```ts
import type { SearchMode } from './search.js';

export interface HitQueuePager {
  word: string;
  mode: SearchMode;
  nextCursor: string | null;
  hasMore: boolean;
  totalHits: number;
  revision: number | null;
}

export type PlaybackQueue =
  | { mode: 'hits'; source: PlaybackQueueSource; entries: HitQueueEntry[]; pager: HitQueuePager | null }
  | { mode: 'tracks'; source: PlaybackQueueSource; entries: TrackQueueEntry[] };
```

### 7.2 `usePlaybackQueue`

- `replaceFromResults(searchResults, source, pager)`：装载已加载命中；`pager` 是队列自有游标快照；`currentQueueIndex` 逻辑不变。
- `appendHitGroups(groups)`：`buildQueueFromResults(groups)` 后追加；按 `songId + time` 防御性去重；返回 `firstNewIndex`。组粒度分页保证只追加完整新组。
- `updateHitPager(page)`：更新 `nextCursor / hasMore / totalHits / revision`。
- `canPlayNext`：`currentIndex < entries.length - 1` 或 `mode === 'hits' && currentIndex === entries.length - 1 && pager?.hasMore`。
- `loadNextHitPage()`：`isLoadingNextPage` 守卫；调用 `options.fetchHitPage(pager)`；失败抛给调用方；成功追加并更新 pager；返回第一条新条目的下标或 `null`。
- `removeQueueItem`：pager 不受影响；当前下标调整沿用现有规则。
- 曲目队列的 `pager` 为 `null`，语义不变。

### 7.3 App 编排

- `usePlaybackQueue` options 增加 `fetchHitPage(pager)`；由 App 注入 `apiClient.search(pager.word, pager.mode, { cursor: pager.nextCursor, limit: 200 })`，只返回结果，不写 search 状态。
- `playSearchHitGlobally` 与歌曲卡片 ▶：`replaceFromResults(search.results.value, source, search.pagerSnapshot())`。
- `playNext`：有下一条则照旧；没有且 `queue.canLoadMoreHits` 为真时，`await queue.loadNextHitPage()`，取旧长度处的新条目播放；加载中重复点击直接返回；失败显示错误并保留当前位置；`null` 表示没有新命中，停止。
- `onAudioEnded` 不变：命中队列播完不自动前进。

### 7.4 队列计数

- `usePlaybackQueue` 暴露 `hitQueueTotalHits`、`hitQueueHasMore`（来自 pager）。
- 当前项越过 200 条 DOM 渲染前缀时，`revealQueuePage` 一次揭示一整页已加载条目（不逐条补当前项）；数据仍按页加载，不新增网络请求。
- 队列底部「显示更多」统一入口：`hasMoreEntries` 时只增 DOM 前缀；否则 `hitQueueHasMore` 时调用 `loadMoreHits()` 请求完整下一页，成功后揭示一页；加载中禁用，错误落在 `hitQueueLoadError`。
- `QueuePanel` 与 `PlaybackQueueList` 共用 `revealQueuePage`，队列整体替换时按当前项重新计算初始前缀。
- `QueuePanel` 头部：`hasMore` 时显示 `已加载 X / Y 条`，否则 `X 条`。
- `PlaybackQueueList` 的来源行在 `hasMore` 时追加 `· 已加载 X / Y`；现有「显示更多」仍是队列 DOM 渲染上限，不触发网络请求。
- 队列取页不改变搜词页的 `已显示 X / Y`；两个计数各自独立。

## 8. 刷新、版本与失效

- 主进程在每次搜索响应注入 `revision`（`getLibraryRevision()`）。
- renderer `runSearch` 记录 revision；`loadMore` 响应 revision 不一致时丢弃该页并重载第 1 页，提示已回第 1 页。
- remote delete 自动刷新：重取已加载前缀（≤ 2000 命中），保持当前可见范围；超过上限重置第 1 页。
- 队列 pager 记录 revision；续页响应 revision 不一致时仍追加并去重，更新 pager revision；若没有新命中则本次返回 `null`（不移动游标），pager 仍以响应为准——后端仍报 `hasMore` 时保留续页能力，不阻塞当前播放。
- 队列与搜索页各自独立请求，同一页可能被两边各取一次；接受该重复请求，不引入共享缓存 / 会话。

## 9. 验证与性能

### 9.1 自动化

- `packages/search`：
  - 分页与全量 parity：fixture 覆盖多首歌、不同强度、同分 tie；分页拼接后的歌组顺序、组内命中顺序、命中集合与全量一致。
  - 组完整性：每首歌只出现在一页；页尾整组带入；`totalHits/totalGroups/nextCursor/hasMore` 精确。
  - 原文分页 parity；空查询、零命中、非法游标。
  - `searchAny` / `searchRaw` 全量回归。
- desktop main：`executeSearch` 分页路径（整词早退 / 窄候选 / 最终 / 原文）、remote 元数据、revision、错误模型。
- renderer：`appendResultGroups` 合并去重；`useSearch` 翻页追加 / 竞态 / 错误保留；队列 pager 纯函数（`canPlayNext` 边界、去重、计数）。
- 门禁：`pnpm typecheck`、`pnpm test`、`pnpm check:renderer`、`pnpm check:architecture`、`pnpm check:search-recall`、`pnpm --filter @okashi/desktop build`。

### 9.2 手工

- 搜索 `君`：第 1 页完整、显示更多追加、计数正确、无重复。
- 搜索 `の`：首屏只加载一页，Network / 内存不再出现 13MB；翻页可继续。
- 从歌曲 / 文件夹 / 设置切回搜词：滚动位置、已加载页、选中命中不变，无第 1 页请求。
- 入队后在第 1 页末尾点「下一条」：自动取第 2 页并播放第一条新命中；队列计数显示已加载 / 总数；失败可重试。
- 原文搜索分页、入队续页。
- remote delete 后刷新已加载前缀。
- 曲目队列回归：自动前进、定位当前项不受影响。

### 9.3 性能目标

以 `の` 为压力样本，第 1 页目标：payload < 0.5MB、renderer 结果内存 < 5MB；查询耗时允许与全量相近（排序仍需全量扫描），不把「查询时间显著下降」作为验收条件。正常词（君 / こと / 好き）第 1 页不慢于现状。实测记录：`の` 第 1 页 252 命中 / 183.3KB / 0.76–0.89s，全量 21,782 命中 / 13.1MB / 0.87–1.48s；`君` 第 1 页 209 命中 / 137.9KB / 195ms，全量 195–234ms。结果回填 change-log。

## 10. 风险与权衡

- **排序漂移**：轻量流式排序必须逐位复刻现有强度；用 parity fixture 钉住。任何差异先修算法，不改 golden。
- **游标稳定性**：组游标依赖全量排序；曲库变化时可能漂移，用 revision 重置。队列按去重追加兜底。
- **页超目标**：一首歌命中数超过目标时整组带入，单页可能较大；这是组完整性的代价，记录并观察。
- **重复请求**：搜索页与队列各自取页，可能重复查询同一页；接受，不引入缓存。
- **KeepAlive 内存**：搜词页 DOM 常驻，包含用户已加载的页；换取的滚动 / 选中保持是明确需求。其它视图不缓存。
- **队列计数语义**：`X 条` 不再是搜索结果总数；用「已加载 X / Y」消除误解。
- **无会话缓存**：深页每页重跑全量排序；正常词 10–140ms 可接受，`の` 约 0.5s 属离群值。

## 11. 发布与回滚

- 新增分页方法是增量能力；`searchAny` / `searchRaw` 全量路径保留，CLI 行为不变。
- 无数据库 schema / 迁移改动；回滚只需恢复 renderer / HTTP 调用与本地切片，package 新方法可保留未用。
- 版本按仓库规则更新 root 与 `apps/desktop/package.json`；新增 change-log 0.63.0；修正 0.62.0 未发布的搜索本地切片条目。

## 12. 文档

- 新增 `docs/adr/0055-search-pagination-and-lazy-hit-queue.md`。
- `docs/adr/0049-playback-queue-modes-and-source-snapshots.md` 加 2026-11-05 修订注记。
- `CONTEXT.md`「播放队列」改为已加载命中 + 下一条续页；补充「结果渲染上限」不再用于搜索展示的说明。
- `DESIGN.md` 搜索与队列章节同步；`packages/search/README.md` 补分页方法与游标契约。
