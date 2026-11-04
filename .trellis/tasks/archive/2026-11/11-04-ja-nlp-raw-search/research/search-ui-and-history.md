# Research — 搜索页 UI、历史与命中呈现

## 结论摘要

- 输入归一化发生在 renderer 的 `useSearch.ts`，不是 main；原文模式必须在同一层绕过 WanaKana。
- 历史是单个 `string[]`，无模式；需要新 key + `{word, mode}`，不迁移旧数据。
- `SongHitsCard` 已能在 tokens 为空时回落 `rawText`，但没有“部分原文高亮”能力；Anki 依赖 tokens。
- 搜索结果按歌曲聚合发生在 main；renderer 只渲染 `results`，分组/布局不需要重做。

## 证据

### 输入 / 搜索状态

- `apps/desktop/src/renderer/composables/useSearch.ts:1-2` 引入 `wanakana` 的 `isJapanese` / `toKana`。
- `:32-38` `normalizeSearchInputForDisplay()`：`isJapanese(text) ? text : toKana(text, { IMEMode: true })`。
- `:40-51` `setDisplayedSearchQuery()` / `onSearchInput()`：输入时立即写回归一化文本。
- `:146-197` `runSearch()`：`apiClient.search(word)`；延迟响应用 `searchGeneration` 丢弃。
- `:187-197` `handleSearch()`：trim 空守卫。
- `:204-213` `refreshAfterRemoteDelete()`：用 `queryMeta.originalWord` 重跑，不写历史。
- `:215-235` 导出列表。

### 历史

- `apps/desktop/src/renderer/composables/useSearch.ts:14` `SEARCH_HISTORY_KEY = 'okashi:search-history'`。
- `:21` `searchHistory = ref<string[]>([])`。
- `:57-63` `persistSearchHistory()`：JSON `string[]`。
- `:78-89` `pushSearchHistory()`：trim、去重、按上限切片。
- `:91-109` `clearSearchHistory()` / `removeSearchHistoryItem()`。
- `:125-144` `loadSearchHistoryFromStorage()`：只保留 string。
- `apps/desktop/src/renderer/components/SearchInputHistoryPanel.vue:30-101` 历史展示 / 折叠 / 删除 / 测量。
- `:116-127` Props 目前是 `searchHistory: string[]`。

### 结果呈现

- `apps/desktop/src/renderer/views/SearchView.vue:3-32` 左栏输入 + 结果，右栏命中上下文；布局不需要改。
- `apps/desktop/src/renderer/components/SearchResultsPanel.vue:1-23` 查询信息条（原形/读音/词性）。
- `:25-43` 错误 / 搜索中 / 空态 / 初始态。
- `:50-80` 按歌曲渲染 `SongHitsCard`；`playHit` / `playHitGlobally` / `onPlaySong` / `openAnkiModal`。
- `apps/desktop/src/renderer/components/SongHitsCard.vue:57-73`：`tokens.length > 0` 用 token 渲染，否则 `rawText`。
- `:83-91` Anki 按钮始终在 `openAnkiModal` 存在时渲染。
- `:158-166` `openAnki()` 用 `hit.tokens.find(matched) ?? hit.tokens[0]`，无 token 会得到空 base/reading。
- `apps/desktop/src/renderer/composables/useSearchHitContext.ts:26-31` 选中命中带 `tokens`；`:70-90` 只读 songId/time 做定位。
- `apps/desktop/src/renderer/composables/usePlaybackQueue.ts:30-42` 搜索命中展开进队列，携带 tokens；队列卡片复用 `SongHitsCard`。
- `apps/desktop/src/renderer/composables/useViewBindings.ts:150-163` `queryInfo` 取 `queryMeta.tokens[0]`。
- `:220-240` 搜索页 props 投影。

## 设计含义

1. `useSearch` 增加 `searchMode` 与 `rawSearchInput`；原文模式输入原样、提交原样；词汇模式保持现有 WanaKana。
2. 历史 v2：新 key、`{word, mode}`、按当前模式过滤、按 `(mode, word)` 去重、清空/删除只作用当前模式；旧 `string[]` 不迁移。
3. 切换模式：清结果 / meta / hasSearched、保留原始输入、不自动重跑、不持久化模式；generation++ 丢弃在途响应。
4. `SongHitsCard` 增加 matches 优先渲染；高亮分段纯函数放 `renderer/utils/searchHighlight.ts`。
5. Anki 在 `hit.tokens.length === 0` 时隐藏；队列条目复用同一组件自动获得该行为。
6. `queryInfo` 增加 `mode`；原文模式显示“原文搜索 · 字面连续匹配”，不显示 token 信息。
7. 结果分组、卡片布局、右栏歌词定位、单句试听、入队播放、歌级播放、视频面板全部复用现有实现。
