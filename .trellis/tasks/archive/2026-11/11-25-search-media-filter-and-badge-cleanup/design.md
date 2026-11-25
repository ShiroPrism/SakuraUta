# 搜索媒体筛选与底栏媒体徽标移除 — 技术设计

## 1. 边界与所有权

- **搜索条件归主进程与 `@okashi/search`**：renderer 只保存并提交筛选，不在已加载结果上做二次过滤。
- **筛选是查询条件，不是播放状态**：不放进 `useAudioPlayer` / `useVideoPlayer`，也不由 `currentPlayTime` 派生。
- **底栏移除只是呈现变更**：`BottomPlayerBar` 不再渲染 `MediaKindBadge`，但继续消费 `mediaKind` 做无封面图标与视频标题两行截断；不改变「当前媒体」投影。
- **唯一真相**：`MediaKind` 仍来自 `@okashi/core`；筛选值域是 `'all' | MediaKind`，不在 renderer 另造 `mediaType` 词汇。

## 2. 当前事实

- `packages/search/src/index.ts`
  - `SearchAnyOptions` / `SearchPageOptions` 没有媒体筛选。
  - `searchAny` / `searchPage` 通过 `loadMatchedFacts()` 读 `song_lyrics.media_kind`，但只用于输出 `SearchHit.mediaKind`。
  - `searchRaw` / `searchRawPage` 通过 `loadRawTextRows()` 读原文行，同样只输出 `mediaKind`。
  - 列存在性守卫已在 `hasSongLyricsMediaKind(db)`：旧库没有该列时退回常量 `'audio'`。
- `apps/desktop/src/main/services/searchEngine.ts`
  - `ExecuteSearchOptions` 只有 `mode` / `page` / `revision` / `resolveRemoteMeta`。
  - `runVocabularyQuery()` 把 `cursor` / `targetHits` / `primaryTerm` / `primaryBaseForms` 透传给 `searchPage` 或 `searchAny`。
- `apps/desktop/src/main/handlers/queryHandlers.ts`
  - `handleSearchRequest()` 只解析 `word` / `mode` / `cursor` / `limit`，然后把 `SearchPageRequest` 交给 `searchRuntime.handleSearch`。
- `apps/desktop/src/renderer/composables/useSearch.ts`
  - `searchMode`、`results`、分页元数据与 `searchGeneration` 都在这里；`setSearchMode` 当前只清结果、不自动搜索。
  - `pagerSnapshot()` 是命中队列唯一的分页快照来源。
- `apps/desktop/src/renderer/composables/usePlaybackQueue.ts`
  - `HitQueuePager` 自持 `word` / `mode` / `nextCursor` / `hasMore` / `totalHits` / `revision`；续页只更新队列。
- `apps/desktop/src/renderer/components/SearchInputHistoryPanel.vue`
  - 顶部行是「模式分段控件 + 右侧模式说明」；输入框是唯一主焦点。
- `apps/desktop/src/renderer/components/SearchResultsPanel.vue`
  - 零结果空态按 `searchMode` 分支；词汇模式提供「切换到原文搜索」。
- `apps/desktop/src/renderer/components/navigation/BottomPlayerBar.vue`
  - 标题前渲染 `MediaKindBadge`；`mediaKind` 还用于 `Video` / `Music` 占位图标与视频标题两行截断。
- `apps/desktop/src/renderer/components/NowPlayingTitleBar.vue`
  - 仍渲染同一个 `MediaKindBadge`；注释声称与底栏「两处显示必然一致」。
- `apps/desktop/src/renderer/components/SongHitsCard.vue`
  - 搜索卡片与播放队列卡片共用，读取命中数据的 `mediaKind` 显示徽标。

## 3. 契约变化

### 3.1 共享类型（`apps/desktop/src/shared/types/search.ts`）

```ts
import type { MediaKind } from '@okashi/core';

/** 搜索媒体筛选：all = 全部；audio / video = 只看该媒体类型。 */
export type SearchMediaFilter = 'all' | MediaKind;

export interface SearchPageRequest {
  cursor?: string | null;
  limit?: number;
  /** 缺省 / 'all' = 全部；服务端与 renderer 共用这一个值域。 */
  mediaFilter?: SearchMediaFilter;
}
```

- `SearchApiResponse` 与 `SearchQueryMeta` **不新增**筛选回显字段；renderer 自己持有筛选，服务端以请求为准。
- `SearchPageRequest.mediaFilter` 不传时等价于 `'all'`，保持旧调用方逐字兼容。

### 3.2 `@okashi/search`（`packages/search/src/index.ts`）

新增可选 `mediaKind?: MediaKind`（`undefined` = 全部）：

```ts
export interface SearchAnyOptions {
  primaryTerm?: string;
  primaryBaseForms?: string[];
  mediaKind?: MediaKind;
}

export interface SearchPageOptions {
  cursor?: string | null;
  targetHits?: number;
  primaryTerm?: string;
  primaryBaseForms?: string[];
  mediaKind?: MediaKind;
}

export interface SearchRawOptions {
  mediaKind?: MediaKind;
}

export interface SearchService {
  search(baseForm: string, options?: SearchAnyOptions): Promise<SearchHit[]>;
  searchAny?(terms: string[], options?: SearchAnyOptions): Promise<SearchHit[]>;
  searchPage?(terms: string[], options?: SearchPageOptions): Promise<SearchPageResult>;
  searchRaw(query: string, options?: SearchRawOptions): Promise<SearchHit[]>;
  searchRawPage?(query: string, options?: SearchPageOptions): Promise<SearchPageResult>;
}
```

- `search()` 委托 `searchAny([baseForm], options)`，保留旧行为。
- 全量路径与分页路径共用同一筛选口径；不得只给 `searchPage` 加而漏 `searchAny` / `searchRaw`。

### 3.3 SQL

#### 词汇路径

`loadMatchedFacts(db, normalizedTerms, mediaKind?)` 在既有 WHERE 后面追加：

```sql
AND ${mediaKindColumn} = ?
```

- `mediaKindColumn` 继续使用 `hasSongLyricsMediaKind(db) ? 'sl.media_kind' : "'audio'"`。
- 旧库没有列时：音频筛选命中，视频筛选返回零条；不得把 SQL 错误吞成零命中。
- `rankMatchedLyrics()` 把 `mediaKind` 透传给 `loadMatchedFacts()`；`searchPage()` 的分组、总数、游标因此都基于筛选后的 `ranked`。

#### 原文路径

`loadRawTextRows(db, needle, mediaKind?)` 同时在 `matched_groups` CTE 与最终 `song_lyrics sl` 上加媒体条件：

```sql
WITH matched_groups AS (
  SELECT DISTINCT song_id, timestamp
  FROM song_lyrics
  WHERE instr(lower(original_text), lower(?)) > 0
    AND ${mediaKindColumnCte} = ?
)
SELECT ...
FROM song_lyrics sl
JOIN matched_groups m ...
WHERE ${mediaKindColumnOuter} = ?
ORDER BY sl.song_id, sl.timestamp, sl.id
```

- 两处都加，避免同一 `songId` 下出现非预期兄弟行；正常情况下视频 / 音频按 `songId` 命名空间本来就不混。
- 参数顺序必须是 `needle → mediaKind → mediaKind`；实现时用数组拼接，禁止手写位置猜测。
- 译文排除仍由 `classifyStoredLyricLines()` 完成，不在 SQL 复制分类规则。

### 3.4 `searchEngine` 与 HTTP

`ExecuteSearchOptions` 新增：

```ts
mediaFilter?: SearchMediaFilter;
```

内部只在 `mediaFilter === 'audio' | 'video'` 时转成 `mediaKind`；`'all'` / `undefined` 不向包层传属性，保持旧测试与旧调用的对象形状。

`runVocabularyQuery()` 合并选项：

```ts
const mediaKind = mediaFilter && mediaFilter !== 'all' ? mediaFilter : undefined;
const queryOptions = { ...fullOptions, ...(mediaKind ? { mediaKind } : {}) };
```

- 分页路径：`searchPage(terms, { ...pageOptions, ...queryOptions })`。
- 全量路径：`searchAny(terms, queryOptions)`。
- 原文路径：`searchRawPage(query, { cursor, targetHits, ...(mediaKind ? { mediaKind } : {}) })` 或 `searchRaw(query, { mediaKind })`。

HTTP：

```text
GET /api/search?word=<query>&mode=vocabulary|raw&cursor=<opaque>&limit=<n>&media=audio|video
```

- `media` 可选；缺省 / `all` / 非法值 = 全部。非法值静默回落是内部接口的容错，不新增 400 分支。
- `handleSearchRequest()` 只在 `media` 为 `audio` / `video` 时把 `mediaFilter` 放进 `SearchPageRequest`；全部时省略，保持既有 `calls` 对象形状。
- `apiClient.search()` 只在 `page.mediaFilter` 为 `audio` / `video` 时设置 `media` 参数；全部时不写。

### 3.5 `useSearch`

新增状态与动作：

```ts
const mediaFilter = ref<SearchMediaFilter>('all');
const setMediaFilter = async (filter: SearchMediaFilter) => { ... };
```

`runSearch()` 的触发类型扩展为：

```ts
type SearchTrigger = 'manual' | 'auto' | 'remote-delete';
```

| 触发 | 写历史 | 失败时清结果 |
| --- | --- | --- |
| `manual` | 是 | 是 |
| `auto` | 否 | 是 |
| `remote-delete` | 否 | 否（保留旧结果） |

行为矩阵：

| 动作 | 输入非空 + 已搜索过 | 输入非空 + 未搜索过 | 输入为空 + 有旧结果 |
| --- | --- | --- | --- |
| 切筛选 | 自动重搜（auto） | 只改筛选 | 清结果、`hasSearched=false` |
| 切模式 | 自动重搜（auto） | 自动重搜（auto） | 清结果（既有行为） |

- 切模式仍先清 `results / queryMeta / hasSearched / 分页元数据`，再按新原文输入自动重搜；筛选保留。
- 切筛选先写 `mediaFilter`，再按矩阵决定是否 `runSearch`。
- 自动重搜使用输入框当前文本 `searchQuery`；不读 `queryMeta.word`，避免输入框内容与请求词不一致。
- 自动重搜不写历史；手动搜索与点历史仍写。
- 所有 `await` 后的写入继续由 `searchGeneration` 守卫；切模式 / 切筛选会先让旧请求失效。
- `pagerSnapshot()` 增加 `mediaFilter`：

```ts
{ word, mode, mediaFilter, nextCursor, hasMore, totalHits, revision }
```

- `loadMore()`、`refreshAfterRemoteDelete()`、`runSearch()` 都传当前 `mediaFilter`。

### 3.6 命中队列

`apps/desktop/src/shared/types/playbackQueue.ts`：

```ts
export interface HitQueuePager {
  word: string;
  mode: SearchMode;
  mediaFilter: SearchMediaFilter;
  nextCursor: string | null;
  hasMore: boolean;
  totalHits: number;
  revision: number | null;
}
```

- `pagerSnapshot()` 写入筛选；`fetchHitPage`（`App.vue`）把 `pager.mediaFilter` 传给 `apiClient.search`。
- 队列续页只使用自持 pager，不读搜索页当前筛选；开始新搜索不会改变旧队列。
- `searchQueueSource(query, mediaFilter = 'all')`：筛选非全部时 label 追加 `· 仅视频` / `· 仅音频`；全部时逐字保持 `搜索结果 · <word>`。
- `App.vue` 两处 `searchQueueSource(...)` 调用传入 `search.mediaFilter.value`。

### 3.7 UI

#### `SearchInputHistoryPanel.vue`

顶部行改为：

```text
[词汇搜索 | 原文搜索]              [模式说明] [Funnel 全部媒体 ▾]
```

- 复用 `components/ui/select` 的 `Select` / `SelectTrigger` / `SelectContent` / `SelectItem`，不新建下拉。
- 触发器：`size="sm"`，class 覆盖为 `h-7 px-2 text-[11px]`，`aria-label="媒体类型筛选"`，`data-testid="search-media-filter"`；左侧 `Funnel` 图标。
- 触发器文案：`全部媒体` / `仅音频` / `仅视频`；菜单项：`全部` / `音频` / `视频`。
- 模式说明保持 `hidden sm:block`；右侧容器 `min-w-0`，说明可截断，下拉 `shrink-0`。
- `isSearchLocked` 时禁用下拉；搜索进行中仍可切换，由 `searchGeneration` 丢弃旧响应。
- 新增 props：`mediaFilter: SearchMediaFilter`、`setMediaFilter: (filter) => void | Promise<void>`。

#### `SearchResultsPanel.vue`

- 新增 props：`mediaFilter`、`setMediaFilter`。
- 空态分支顺序：`isSearching` → 筛选专属零结果 → 既有模式空态 → 未搜索。
- 筛选专属零结果：`当前仅搜索视频，没有找到结果。`（或音频）+ `搜索全部媒体` 按钮；不渲染「切换到原文搜索」。
- 既有模式空态与「切换到原文搜索」逐字保留。

#### `SearchView.vue` / `useViewBindings.ts`

- `SearchView` props 增加 `mediaFilter` / `setMediaFilter`，透传给两个子面板。
- `useViewBindings.ts` 的 `search` case 投影 `search.mediaFilter.value` 与 `search.setMediaFilter`。

#### 搜索卡片

- 不新增 prop、不按筛选隐藏 `MediaKindBadge`；`SongHitsCard` 保持数据驱动。

### 3.8 底栏

- `BottomPlayerBar.vue`：
  - 删除 `MediaKindBadge` 的模板与 import；
  - 保留 `mediaKind` prop、`Video` / `Music` 占位图标、视频标题两行截断与 `title`；
  - 更新标题行注释，不再声称与全屏标题栏「两处显示必然一致」。
- `NowPlayingTitleBar.vue`：
  - 保留 `MediaKindBadge`；
  - 注释改为「徽标与搜索 / 队列卡片共用；底栏按设计不显示」。
- `MediaKindBadge.vue` 与 `SongHitsCard.vue` 不改。

## 4. 数据流

```text
SearchInputHistoryPanel (Select)
  → SearchView props
  → useSearch.mediaFilter
  → apiClient.search(..., { mediaFilter })
  → GET /api/search?...&media=video
  → handleSearchRequest → searchRuntime.handleSearch
  → executeSearch (mediaFilter → mediaKind)
  → @okashi/search.searchPage / searchRawPage
  → SQL song_lyrics.media_kind 过滤
  → 分组 / 总数 / 游标 / 队列 pager 均带同一筛选
```

## 5. 测试设计

### 包层（`packages/search/tests/media-filter.test.ts`）

- `searchAny`：全部 / audio / video 三种；命中集合与 `mediaKind` 断言。
- `searchPage`：筛选后 `totalHits` / `totalGroups` / 分页拼接；视频筛选不混入音频组。
- `searchRaw` / `searchRawPage`：字面命中、译文排除、`matches` 与筛选同时成立。
- 旧库缺 `media_kind` 列：audio 筛选命中、video 筛选零条、不抛 `SearchQueryError`。

### 桌面主进程（`apps/desktop/tests/search-media-filter.test.mjs`）

- `executeSearch` 的 raw / vocabulary 分页与全量路径都把 `mediaFilter` 转成 `mediaKind`；全部时不传属性。
- `handleSearchRequest` 解析 `media=audio|video`；缺省 / 非法值省略 `mediaFilter`。
- `apiClient.search` 只在非全部时写 `media` 参数。

### Renderer 状态（`apps/desktop/tests/search-media-filter.test.mjs` + 既有测试更新）

- `useSearch`：
  - 首次搜索与 `loadMore` 带 `media=video`；
  - `pagerSnapshot` 带筛选；
  - 切筛选在已搜索时自动重搜、不写历史；
  - 切模式在输入非空时自动重搜、不写历史；
  - 输入为空 + 切筛选清旧结果；
  - 迟到响应被世代号丢弃。
- `usePlaybackQueue`：pager 带筛选，续页请求收到同一筛选；队列来源 label 带「· 仅视频」。

### UI 源码断言（`apps/desktop/tests/search-media-filter-ui.test.mjs`）

- `SearchInputHistoryPanel` 使用 `Select`、`Funnel`、`data-testid="search-media-filter"` 与三项文案。
- `SearchResultsPanel` 有筛选专属空态与「搜索全部媒体」。
- `BottomPlayerBar` 不含 `MediaKindBadge`，仍含 `mediaKind === 'video' ? Video : Music` 与两行截断。
- `NowPlayingTitleBar` 仍含 `MediaKindBadge`。
- `useViewBindings` 投影 `mediaFilter` / `setMediaFilter`。

### 既有测试更新

- `apps/desktop/tests/search-history-mode.test.mjs`：切换模式现在自动重搜；断言 `hasSearched` / 请求 / 历史不写。
- `apps/desktop/tests/hit-queue-paging.test.mjs`：pager fixture 补 `mediaFilter`；续页断言透传。
- `apps/desktop/tests/playback-queue-modes.test.mjs`：来源 label 的筛选变体。
- `apps/desktop/tests/video-display-identity.test.mjs`：底栏徽标不存在、图标与两行截断仍在。

## 6. 兼容与迁移

- **无索引 schema 变更**：`media_kind` 已存在；本功能只加读时 WHERE，不要求重建索引。
- **旧库缺列**：沿用 `hasSongLyricsMediaKind()` 守卫；音频筛选可用，视频筛选零结果。
- **旧调用方**：`mediaFilter` / `mediaKind` 都是可选；不传时行为逐字不变。
- **旧播放队列**：已经装载的队列不读取新筛选；只有新 `pagerSnapshot` 带筛选。
- **远程曲目**：`mediaKindOfSongId('remote:...')` 仍返回 `audio`；不需要新判定。

## 7. 被否决的方案

| 方案 | 否决理由 |
| --- | --- |
| renderer 只过滤已加载页 | `totalHits` / `hasMore` / 游标 / 队列续页全部失真；视频组可能被分页切走 |
| 为视频另开搜索端点 | 与「一次搜索混排音频 / 视频」的既有模型冲突，且要复制分组 / 分页 / 队列契约 |
| 两个独立复选框 | 允许「都不选」的无意义状态；与现有分段控件形制不一致 |
| 筛选持久化到 localStorage | 重启后隐形筛选会让用户误以为曲库没有结果 |
| 自动重搜写历史 | 切模式 / 切筛选会污染「最近搜索」；历史仍只记显式搜索 |
| 底栏保留视觉隐藏徽标 | 用户明确不需要无障碍替代；保留会与「移除前缀」目标冲突 |
| 所有位置都移除徽标 | 混合列表仍需类型线索；用户只点名底栏 |

## 8. 风险与回滚

- **SQL 参数顺序**：词汇路径与原文路径分别有 1 / 2 个媒体参数；用数组构建参数，测试覆盖 audio / video / 旧库。
- **遗漏队列筛选**：以 `HitQueuePager` 必填字段 + 续页测试钉住。
- **自动重搜竞态**：所有写状态点校验 `searchGeneration`；切模式 / 切筛选先失效旧请求。
- **UI 布局挤压**：右侧说明 `min-w-0 truncate`，下拉 `shrink-0`；窄宽度先隐藏说明。
- **回滚**：筛选参数可选，默认全部；移除 UI 下拉与 pager 字段即可回滚搜索部分；底栏徽标可从 `MediaKindBadge` 重新挂回，单文件可逆。
