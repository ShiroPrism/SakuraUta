# Research — 搜索后端、调用链与 API 现状

## 结论摘要

- 当前只有 token 搜索：`searchAny()` 对 `lyric_tokens.base_form` / `reading` 做 `IN` 匹配；没有原文路径。
- 搜索结果强制带整行 tokens；没有 token 就没有“命中成立”的独立表达。
- 新增 `searchRaw()` 是独立 SQL 路径，不能进入 `buildSearchCandidates()`，也不能靠补 token 实现。
- 原文搜索应在 `executeSearch()` 中分流，且在 analyzer 检查之前，保证分析器不可用时仍能工作。

## 证据

### packages/search

- `packages/search/src/index.ts:4-22`：
  - `SearchHit { songId, time, rawText?, mediaKind, tokens[] }`；
  - `SearchService { search(baseForm); searchAny?(terms, options) }`。
- `packages/search/src/index.ts:118-315` `searchAny()`：
  - `:122-127` 去重 / 去空；
  - `:129-130` `primaryTerm` NFC；
  - `:132-139` 打开 DB，失败抛 `SearchQueryError('db_unavailable')`；
  - `:144-177` SQL：`lt.base_form IN (...) OR lt.reading IN (...)`，JOIN `song_lyrics`；
  - `:149` `media_kind` 缺列时退回 `'audio'`；
  - `:179-203` 收集命中歌词行元信息；
  - `:205-254` 回查整行 tokens 并标 `matched`；
  - `:256-301` 相关性排序（整词强度 / 匹配词数 / 命中 token 数 / songId / time）；
  - `:304-309` SQL 失败抛 `SearchQueryError('sql_failed')`；
  - `:310-314` 自有连接才 close。
- `packages/search/src/index.ts:382` `wordStats` 已只统计 `lt.lang='ja'`。
- `packages/search/src/index.ts:50-58` `SearchQueryError` 两个 code。
- `packages/search/tests/error-model.test.ts`：失败必须抛错，不吞零结果。
- `packages/search/tests/media-kind.test.ts`：`media_kind` 音频/视频。
- `packages/search/tests/ranking.test.ts`、`reading-match.test.ts`：词汇排序 / 跨形召回。

### desktop 搜索编排

- `apps/desktop/src/main/services/searchEngine.ts:123-207` `executeSearch()`：
  - `:129-134` analyzer / searchService 任一缺失 → 显式抛错；
  - `:140-147` `buildSearchCandidates()` + `SEARCH_CANDIDATE_PRESETS.desktop`；
  - `:152-168` 整词优先早退（wordLayer 不截断、不带 primaryTerm）；
  - `:172-189` 窄候选首轮；
  - `:191-206` 完整候选 + `primaryTerm`；
  - 返回 `{ results, query }`。
- `apps/desktop/src/main/services/searchEngine.ts:77-121` `groupSearchResults()`：按 songId 聚合、媒体类型、远程元数据。
- `apps/desktop/src/main/services/searchRuntime.ts:114-120` `handleSearch(word)` → `executeSearch()`。
- `apps/desktop/src/main/handlers/queryHandlers.ts:189-212` `handleSearchRequest()`：`GET /api/search`，只读 `word`；失败 500 `{error:'Search failed'}`。
- `apps/desktop/src/renderer/utils/apiClient.ts:167-169` `apiClient.search(word)`：`/api/search?word=`。
- `apps/desktop/src/shared/types/search.ts:11-18` `SearchHitItem.tokens` 必填；`:60-66` `SearchQueryMeta` 无 mode。
- `apps/desktop/src/main/services/searchEngine.ts:32-52` `SearchServiceLike` 只声明 `searchAny?`。
- `apps/desktop/tests/search-remote-delete-refresh.test.mjs`、`search-narrow-candidates.test.mjs`、`playback-queue-modes.test.mjs` 构造带 tokens 的命中。

## 设计含义

1. `SearchService` 增加 `searchRaw(query)`；`SearchHit` 增加 `matches?`；`tokens` 保持必填、原文返回 `[]`。
2. `searchAny()` WHERE 增加 `lt.lang='ja'`（词汇搜索的官方口径），不改变排序与候选。
3. `executeSearch()` 增加 `mode`：
   - raw 分支在 analyzer 检查之前，只要求 `searchService`；
   - raw 返回 `SearchQueryMeta.mode='raw'`、空 candidates/tokens；
   - vocabulary 返回 `mode='vocabulary'`。
4. HTTP：`/api/search?word=&mode=vocabulary|raw`；缺省/未知 → vocabulary。
5. 原文搜索不得调用 `buildSearchCandidates()` 或 `analyzeForSearch()`；`@okashi/search` 不新增 `@okashi/jp-nlp` 依赖。
6. 译文排除复用 core 分类 helper，不在 SQL 复制第二份规则。
