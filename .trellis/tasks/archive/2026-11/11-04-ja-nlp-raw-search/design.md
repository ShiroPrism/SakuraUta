# Design — 日语专用 NLP 收敛与全语言原文搜索

## 1. 目标与不变量

目标：把“官方 NLP 语种”与“原文文本”拆成两条独立链路。

1. 官方 NLP 只处理 `route === 'ja'` 的正文行；ko/zh/en/null 只保存原文，不产生 token、缓存或兜底 token。
2. 原文搜索直接对 `song_lyrics.original_text` 做字面连续子串匹配，不碰分析器、词典、语种检测或 `buildSearchCandidates()`。
3. 两种搜索在 `@okashi/search`、desktop search service、HTTP API、renderer 状态与 UI 上都显式分离。
4. 不改变 DB schema；`song_lyrics` / `lyric_tokens` 的既有分离继续复用。
5. 项目未发行、无用户：不写旧版本迁移 / 兼容代码；旧派生数据通过一次人工 rebuild 清理。

## 2. 现状事实（改动前）

| 事实 | 证据 |
| --- | --- |
| 阶段一对所有非译文行写兜底 token | `packages/indexer/src/index.ts:880-886`、`packages/jp-nlp/src/index.ts:375-402` |
| enrich 会给 ko/zh/en 真实 token 并写缓存 | `packages/indexer/src/index.ts:1327-1366`、`:1414-1436` |
| `line_token_cache` key 含路由 + 日语词典标识 | `packages/indexer/src/index.ts:105-118` |
| `rebuild` / `index` 都不清 `line_token_cache` | `packages/indexer/src/index.ts:561`、`:704` |
| 只有 `lang='ja'` 参与词频统计 | `packages/search/src/index.ts:382` |
| 词汇搜索只匹配 `base_form` / `reading` | `packages/search/src/index.ts:162-167` |
| `SearchHitItem.tokens` 必填 | `apps/desktop/src/shared/types/search.ts:11-18` |
| 搜索输入在 renderer 就做 WanaKana | `apps/desktop/src/renderer/composables/useSearch.ts:32-51` |
| 历史是无模式的 `string[]` | `apps/desktop/src/renderer/composables/useSearch.ts:14`、`:78-89`、`:125-144` |
| tokens 为空时卡片回落 rawText；Anki 依赖 tokens | `apps/desktop/src/renderer/components/SongHitsCard.vue:58-73`、`:83-91` |
| 设置 API 默认返回六套 | `apps/desktop/src/main/services/dictionaryAssets.ts:89-138` |
| 分词调试页共用同一接口 | `apps/desktop/src/renderer/composables/useTokenizer.ts:173-187` |
| `fetch:dicts` 默认装六套 | `scripts/fetch-lindera-dicts.mts:13-16`、`:90-108` |

## 3. 决策总表

| 决策 | 结论 |
| --- | --- |
| 官方 NLP 语种 | 仅 `ja`；ko/zh/en/null 只存原文 |
| 非日语 token | 不生成、不缓存、不写 `lyric_tokens`、不写兜底 `unknown` |
| 原文搜索 | 新增 `searchRaw()`；`instr(lower(...), lower(?))` 字面匹配 |
| 大小写 | ASCII 不敏感；非 ASCII 不折叠 |
| Unicode | 不做 NFC/NFD 归一化；DB 只选行，范围在 JS 用 UTF-16 算 |
| 译文行 | 原文搜索也排除；复用 core 分类口径 |
| 原文结果 | `tokens: []` + `matches?: RawMatchRange[]` |
| 词汇搜索 | 保留现有召回；SQL 增 `lt.lang='ja'` |
| API | `GET /api/search?word=&mode=vocabulary|raw` |
| 搜索 UI | 双模式切换；默认词汇；原文不做 WanaKana |
| 历史 | 新 key `okashi:search-history:v2`，`{word, mode}`；不迁移 |
| 设置 | 默认 `scope=official`（四套日语）；调试页 `scope=all` |
| 旧数据 | 不写兼容 / 迁移；旧非日语缓存永不读取；建议一次 rebuild |
| 全文引擎 | v1 不引入 FTS5 |

## 4. 索引设计

### 4.1 语种路由不变

`detectLanguage()` 与 `detectSongPrimaryLanguage()` 保持现有规则：

- 含假名 → ja；
- 含谚文 → ko；
- 含汉字且歌曲主语种为 ja → ja，否则 zh；
- 含拉丁 → en；
- 其他 → null。

`detectLanguage()` 仍返回四语路由；它描述“文本像什么语言”，不描述“官方是否提供 NLP”。新增的官方口径在路由之后单独判断。

### 4.2 官方 NLP 语种谓词

在 `packages/core` 新增单一来源（跨进程规则，符合 AGENTS“不得再造第二份真相”）：

```ts
// packages/core/src/nlp-scope.ts
export const OFFICIAL_NLP_LANGUAGE = 'ja' as const;
export type OfficialNlpLanguage = typeof OFFICIAL_NLP_LANGUAGE;

export function isOfficialNlpLanguage(lang: string | null | undefined): lang is OfficialNlpLanguage {
  return lang === OFFICIAL_NLP_LANGUAGE;
}
```

从 `packages/core/src/index.ts` 导出。`@okashi/indexer`、`@okashi/search` 与 desktop 共享类型都消费它；`@okashi/jp-nlp` 的底层多语言分析器保持不变。

### 4.3 写入闸门

三处入口都先判路由，再构造缓存 key / token：

1. `prepareBatchForCommit()`：
   - `allKeys` 只为 `isOfficialNlpLanguage(route)` 的行构造；
   - `tokensPerLine` 对非 ja 直接返回 `[]`，不读缓存、不调用 `tokenizeFallback()`。
2. `enrichTokensUnlocked()`：
   - 只为 ja 行建 `keyToOriginals` / `keyToContext`；
   - `misses` 只含 ja key；
   - `insertCache` / `insertToken` 只处理 ja。
3. `projectRemoteTrackUnlocked()`：
   - 只为 ja 行构造 key / 读缓存 / 兜底；
   - 非 ja 行 `tokens: []`。

`upsertWithDb()` 作为最后一道写入口，过滤非官方 token：

```ts
const isOfficialTokenRecord = (record: IndexRecord): boolean =>
  record.tokenIndex !== undefined &&
  isOfficialNlpLanguage(record.lang ?? OFFICIAL_NLP_LANGUAGE) &&
  record.base.trim().length > 0 &&
  record.surface.trim().length > 0;
```

这样即使外部调用方直接 `upsert(records)`，也不会把 ko/zh/en token 写入 `lyric_tokens`。

### 4.4 缓存策略

- `lineTokenKey()` 不变：`前缀 + jaDictKind + route + trim/NFC`。
- 非 ja 行不再构造 key，所以旧的非日语缓存永远不会被读取。
- 不升缓存前缀：旧日语缓存继续可复用；旧非日语缓存行物理保留但永不读取。
- 不写 `pruneNonOfficialTokens()` 迁移代码；旧非日语 `lyric_tokens` 由 `searchAny` 的 `lt.lang='ja'` 过滤不可见。需要物理清理时执行一次 `rebuild`（人工步骤，不是代码迁移）。
- 日语词典缺失时：`availableLanguages` 只影响 ja；ja 缺词典时 enrich 跳过，阶段一仍可写现有 fallback（与当前安全策略一致）。非 ja 不受词典安装状态影响。

### 4.5 译文 / 字幕

- `buildRecordsFromTokens()` 继续用 `classifyTimedLyricLines()` 判定正文/译文；译文行保留 `song_lyrics` 行、零 token。
- 字幕只取 `role='text'`；译文轨不入库；`end_sec` / 同时间戳合并规则不变。
- `pruneTranslationTokens()` 保留（历史收敛 + 当前译文零 token 的不变量）；它不承担非日语 token 清理。

### 4.6 远程投影

`projectRemoteTrackUnlocked()` 与本地索引同一策略：ja 行走缓存 / 兜底 / enrich；ko/zh/en 只写原文。远程结果的展示元数据解析不变。

### 4.7 测试要点

- zh/ko/en/未知语言：`original_text` 存在，`lyric_tokens` 零行。
- 日语歌纯汉字行：仍为 ja token。
- 日拉混排：含假名 → ja token；纯拉丁 → en，零 token。
- 译文行：零 token。
- 缺全部日语词典：ja 走现有 fallback 安全策略；非 ja 仍零 token。
- seed 旧 ko 缓存后 index：不读旧缓存、不写新缓存、不写 token。
- seed 旧 ko `lyric_tokens` 后 `searchAny`：不返回。
- 远程投影：非 ja 零 token。
- 字幕配对 / `end_sec`：现有测试全绿。

## 5. 原文搜索设计

### 5.1 服务接口

`packages/search/src/index.ts`：

```ts
export interface RawMatchRange {
  start: number;
  end: number;
}

export interface SearchHit {
  songId: string;
  time: number;
  rawText?: string;
  mediaKind: MediaKind;
  tokens: Array<{ surface: string; base: string; reading?: string; pos?: string; matched: boolean }>;
  /** 原文命中的字面范围（JS UTF-16 code unit）；词汇命中不填。 */
  matches?: RawMatchRange[];
}

export interface SearchService {
  search(baseForm: string): Promise<SearchHit[]>;
  searchAny?(terms: string[], options?: SearchAnyOptions): Promise<SearchHit[]>;
  searchRaw(query: string): Promise<SearchHit[]>;
}
```

`RawMatchRange` 也可放在 `@okashi/core` 作为跨进程契约，desktop shared 类型复用；本设计推荐落在 core，避免两份形状漂移。

### 5.2 SQL

```sql
WITH matched_groups AS (
  SELECT DISTINCT song_id, timestamp
  FROM song_lyrics
  WHERE instr(lower(original_text), lower(?)) > 0
)
SELECT
  sl.id,
  sl.song_id AS songId,
  sl.timestamp AS time,
  sl.original_text AS rawText,
  ${mediaKindColumn} AS media_kind
FROM song_lyrics sl
JOIN matched_groups m
  ON m.song_id = sl.song_id
 AND sl.timestamp >= m.timestamp - 0.001
 AND sl.timestamp <= m.timestamp + 0.001
ORDER BY sl.song_id, sl.timestamp, sl.id
```

- `mediaKindColumn` 复用现有 `hasSongLyricsMediaKind()` 兜底（旧库缺列 → `'audio'`）。
- 参数绑定；`instr()` 不把 `%` / `_` 当通配符。
- `lower()` 只折叠 ASCII；非 ASCII 大小写保持原样。
- 查询先 `trim()`；空 / 纯空白直接返回 `[]`。
- 不做 `LIKE`，避免转义与通配符语义。
- `±0.001s` 让 `(song_id, timestamp)` 索引可用，并覆盖毫秒四舍五入的边界；最终分类仍由 core 判定。

### 5.3 译文排除

1. SQL 的 `matched_groups` 只保留命中时间戳，再读取这些时间戳组内的兄弟行（±0.001s）。
2. 用 core 的 `classifyStoredLyricLines()`（由 indexer 现有 `classifyStoredLyricRows()` 逻辑上移，内部只调用 `classifyTimedLyricLines()`）分正文/译文。
3. JS 再对正文行做一次 ASCII-lower `includes` 过滤（CTE 的 ±0.001s 可能带入相邻时间戳的无关行），只保留真正包含查询的行。

不在 SQL 里复制“同时间戳第 2 条是译文”的规则；单一来源仍是 `classifyTimedLyricLines()`。

### 5.4 命中范围

DB 的 `instr()` 位置只用于选行，不用于高亮。高亮范围在 JS 侧计算：

```ts
function asciiLower(value: string): string {
  return value.replace(/[A-Z]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) + 32));
}

function buildRawMatches(text: string, query: string): RawMatchRange[] {
  if (!query) return [];
  const haystack = asciiLower(text);
  const needle = asciiLower(query);
  const matches: RawMatchRange[] = [];
  let from = 0;
  while (from <= haystack.length - needle.length) {
    const start = haystack.indexOf(needle, from);
    if (start < 0) break;
    matches.push({ start, end: start + needle.length });
    from = start + Math.max(1, needle.length);
  }
  return matches;
}
```

- `asciiLower` 与 SQLite `lower()` 的 ASCII-only 行为一致，且不改变字符串长度（避免 `İ` 等长度变化）。
- 偏移是 UTF-16 code unit，直接用于 renderer `slice()`；astral 字符（emoji）安全。
- 返回全部非重叠出现位置；`matches` 为空时 renderer 回落 `rawText`。
- 测试：ASCII 大小写、`%` / `_`、emoji、多出现、重叠边界、空查询。

### 5.5 结果组织

- 每条命中：`songId` / `time` / `rawText` / `mediaKind` / `tokens: []` / `matches`。
- 按 `song_id, timestamp, id` 稳定排序；`limit` 沿用 `SqliteSearchService` 构造参数。
- 查询失败包成 `SearchQueryError`（`db_unavailable` / `sql_failed`），不吞零结果。
- 不做相关性排序：原文搜索是字面包含，所有命中等价；分组后保持歌曲/时间顺序。

### 5.6 性能

- 10 万行内存库 `instr` / `instr+lower` 单条 SQL 约 13–15ms/次（见 `research/sqlite-instr.md`）。
- 验收门槛：10 万行夹具 `searchRaw` 全链路 p95 < 100ms。
- 实测（实现后）：10 万行夹具 p50 73.80ms / p95 87.13ms / p99 90.62ms；真实 12.9 万行库 p50 73.21ms / p95 81.51ms / p99 131.44ms（宽查询，1.4 万命中）。
- 不引入 FTS5 trigram；若未来真实曲库超过门槛，记录证据后单独决策。
- 只读取命中时间戳组，不按整首歌读取；这是把宽查询从 p95 231ms 降到 87ms 的关键。

## 6. HTTP API 与类型

### 6.1 请求

```text
GET /api/search?word=<query>&mode=vocabulary|raw
```

- `mode` 缺省或未知 → `vocabulary`。
- 空 `word`：词汇路径保持现有行为（renderer 有前置 trim 守卫）；原文路径直接返回空结果，不查库。

### 6.2 `executeSearch`

`apps/desktop/src/main/services/searchEngine.ts`：

```ts
export interface ExecuteSearchOptions {
  mode?: 'vocabulary' | 'raw';
  resolveRemoteMeta?: RemoteHitMetaResolver;
}
```

- 原文分支放在 analyzer 检查之前：

```ts
if (options?.mode === 'raw') {
  if (!searchService) throw new Error('搜索后端未就绪（searchService 未初始化）');
  const query = word.trim();
  const hits = query ? await searchService.searchRaw(query) : [];
  return {
    results: groupSearchResults(hits, options.resolveRemoteMeta),
    query: {
      mode: 'raw',
      originalWord: query,
      word: query,
      normalizedByWanakana: false,
      candidates: [],
      tokens: []
    }
  };
}
```

- 词汇分支在现有返回的 `query` 中补 `mode: 'vocabulary'`。
- `SearchServiceLike` 增加 `searchRaw?`；缺失时抛显式错误，不静默返回空。

### 6.3 类型

`apps/desktop/src/shared/types/search.ts`：

```ts
export type SearchMode = 'vocabulary' | 'raw';

export interface SearchHitItem {
  songId: string;
  time: number;
  rawText?: string;
  mediaKind: MediaKind;
  tokens: SearchTokenHit[];
  /** 原文命中的字面范围；词汇命中不填。 */
  matches?: RawMatchRange[];
}

export interface SearchQueryMeta {
  mode: SearchMode;
  originalWord: string;
  word: string;
  normalizedByWanakana: boolean;
  candidates: string[];
  tokens: QueryTokenMeta[];
}
```

`SearchHitItem.tokens` 保持必填，原文返回 `[]`，避免把“可选 tokens”扩散到播放队列 / Anki / 现有测试。`matches` 可选。

### 6.4 调用链

```text
SearchInputHistoryPanel
  → useSearch.runSearch(word)
      → apiClient.search(word, mode)
          → GET /api/search?word=&mode=
              → queryHandlers.handleSearchRequest
                  → searchRuntime.handleSearch(word, mode)
                      → executeSearch(word, analyzer, searchService, { mode })
                          → vocabulary: buildSearchCandidates + searchAny
                          → raw: searchService.searchRaw
```

`apiClient.search(word, mode = 'vocabulary')` 只拼接 query；renderer 不分析、不做 WanaKana。

## 7. 搜索页 UI

### 7.1 `useSearch` 状态

新增：

```ts
const searchMode = ref<SearchMode>('vocabulary');
const rawSearchInput = ref('');
```

- `onSearchInput`：先保存 `rawSearchInput = target.value`；词汇模式显示 `normalizeJapaneseInput` 结果，原文模式显示原样。
- `setSearchMode(mode)`：
  - 清空 `results` / `queryMeta` / `hasSearched`；
  - 用 `rawSearchInput` 恢复显示文本（原文原样；词汇模式做现有归一化）；
  - 使 in-flight 请求失效（generation++）；若正在搜索，置 `isSearching=false`；
  - 不自动重跑；不持久化模式。
- `handleSearch`：原文模式提交 `rawSearchInput.trim()`；词汇模式提交当前显示值（已归一化）。两模式都先 trim。
- `runSearch`：`apiClient.search(word, searchMode.value)`；手动搜索写历史时带 mode。
- `refreshAfterRemoteDelete`：沿用 `queryMeta.originalWord` 与当前 mode；结果集被模式切换清空后不会误触发。

### 7.2 历史 v2

```ts
type SearchHistoryEntry = { word: string; mode: SearchMode };
const SEARCH_HISTORY_KEY_V2 = 'okashi:search-history:v2';
```

- 读取：只接受 `{word, mode}` 数组；非法条目丢弃；不读旧 `okashi:search-history`。
- 展示：按当前 mode 过滤后的 `string[]` 传给 `SearchInputHistoryPanel`；UI 不需要模式徽标。
- 去重：`(mode, word)`。
- 上限：`searchHistoryLimit` 按模式分别截断。
- 清空 / 删除：只作用于当前模式。
- 历史点击：写入 `rawSearchInput` 与显示值，按当前模式重跑；条目本身属于当前模式。

### 7.3 输入面板

`SearchInputHistoryPanel.vue`：

- 输入行上方加模式切换（两个按钮，`aria-pressed`）；不重做整体布局。
- placeholder：
  - 词汇：`输入日语或罗马音... (例如：食べる, taberu)`
  - 原文：`输入任意语言的歌词原文... (支持片段，例如：君の名前 / 你好 / 사랑)`
- 历史列表仍是现有折叠 / 展开 / 删除交互，只是数据按模式过滤。
- 搜索中 / 锁定状态保持现有禁用语义；切换模式时取消在途请求（由 `setSearchMode` 负责）。

### 7.4 结果与高亮

`SongHitsCard.vue` 渲染优先级：

1. `hit.matches?.length > 0` → 用 `buildHighlightSegments(rawText, matches)` 渲染高亮片段；
2. 否则 `hit.tokens.length > 0` → 现有 token 渲染；
3. 否则 → `rawText`。

新增 `renderer/utils/searchHighlight.ts`：

```ts
export interface HighlightSegment { text: string; matched: boolean; }
export function buildHighlightSegments(text: string, matches: readonly RawMatchRange[]): HighlightSegment[];
```

- 过滤 / 裁剪越界范围；按 start 排序；跳过空段；无有效 matches 时返回整段未命中。
- 高亮样式复用现有 `token.matched` 的色与内描边，不引入新视觉语言。

### 7.5 Anki / 队列

- `SongHitsCard` 的 Anki 按钮条件改为 `openAnkiModal && hit.tokens.length > 0`；`openAnki()` 在无 token 时直接返回。
- 原文命中 `tokens: []`，所以搜索页与播放队列里的 Anki 都自动隐藏。
- `QueueEntry extends SearchHitItem`，`matches` 随 spread 进入队列；队列卡片用同一 `SongHitsCard` 高亮。
- 「入队播放」、单句试听、歌级播放、视频定位全部沿用现有逻辑；原始命中只需 `songId + time`。

### 7.6 查询信息与空态

`SearchResultsPanel.vue` / `useViewBindings.queryInfo`：

- 词汇模式：现有“原形 / 读音 / 词性”条不变。
- 原文模式：显示“原文搜索 · 字面连续匹配”与查询词；不显示 token 信息。
- 空态：
  - 词汇无结果：现有文案 + “切换到原文搜索”按钮。
  - 原文无结果：`没有找到包含该文本的歌词或字幕。`
- 搜索页右栏、结果分组、卡片布局、播放交互不改。

## 8. 设置页设计

### 8.1 Catalog 与底层能力不变

- `TOKENIZER_DICTIONARIES` 保持六项；`JA_TOKENIZER_DICTIONARIES` 保持四项。
- `dict-install.ts`、`findTokenizerDictionary()`、下载 / 校验 / 解压 / 删除能力不变。
- 不删除 ko/zh 分析代码、`en-tokenizer.ts`、词典定义。

### 8.2 API scope

`getDictionaryStatus()`：

```ts
export async function getDictionaryStatus(options?: {
  rebuilding?: boolean;
  scope?: 'official' | 'all';
}): Promise<TokenizerDictionariesResponse> {
  const scope = options?.scope === 'all' ? 'all' : 'official';
  const specs = scope === 'official' ? JA_TOKENIZER_DICTIONARIES : TOKENIZER_DICTIONARIES;
  // ...
}
```

- 默认 official：只遍历四套日语词典。
- `desired` / `effective` / `rebuildRequired` 语义不变。
- `GET /api/tokenizer-dictionaries` 解析 URL（不能用 `req.url !== LIST_PATH` 的精确比较），`scope=all` 才返回六项。
- `useTokenizerDictionaries` 默认 official；`useTokenizer.ts`（分词调试页）显式 `?scope=all`。
- 设置页只渲染官方项；删除“其他语言”分组模板。
- 帮助文案：官方只提供日语分词词典；其他语言请用原文搜索；已安装的非日语词典不会显示，也不会自动删除。

### 8.3 开发者工具

- `scripts/fetch-lindera-dicts.mts`：
  - 默认 `JA_TOKENIZER_DICTIONARIES`（四套）；
  - `--all` → `TOKENIZER_DICTIONARIES`（六套）；
  - 位置参数仍可指定任意 catalog id。
- README 注明：`--all` 是开发 / 社区工具，不是官方产品承诺。
- 设置页的 download / remove API 继续接受任意已知 id；官方 UI 不暴露非日语项。select 仍只接受日语四项。

## 9. 文档设计

### 9.1 PRODUCT.md

新增/改写：
- 定位：本地优先日语学习音乐播放器。
- 官方能力：日语词根级搜索、日语形态素分析与词形还原、假名注音 / 罗马音 / 逐词学习、**所有语言的歌词与字幕原文搜索**、所有语言的原文播放 / 定位 / 基本展示。
- 非官方：非日语 NLP 学习能力由社区扩展，不是发布承诺。
- 不声称完整韩语 / 中文学习。

### 9.2 README / search README / glossary / CONTEXT

- README：jp-nlp 描述改为“官方日语 NLP + 全语言原文搜索”；`song_lyrics` / `lyric_tokens` 表说明；`fetch:dicts` 默认四项 + `--all`。
- `packages/search/README.md`：新增两节：
  - 词汇搜索：现有 token 路径 + `lang='ja'`。
  - 原文搜索：`instr(lower(...))`、`%`/`_` 字面、ASCII 大小写、NFC/NFD、译文排除、`tokens: []` + `matches`、`SearchQueryError`、无 NLP 依赖。
- `docs/glossary.md`：新增“原文搜索 / 原文命中范围 / 官方 NLP 语种 / 非官方 NLP 能力”等架构术语；更新“语种路由”“lyric_tokens”“line_token_cache”描述。
- `CONTEXT.md`：在“搜索与命中”下新增“词汇搜索（Vocabulary Search）”“原文搜索（Raw Text Search）”“原文命中（Raw Match）”等领域术语；明确“原文搜索命中的是正文句子，不是单词”。

### 9.3 ADR-0054

`docs/adr/0054-ja-only-nlp-and-raw-search.md`，记录：

- Context：四语路由 / 两阶段索引 / 设置页六套词典 / 原文搜索需求。
- Decision：
  1. 官方 NLP 语种只有 ja；非 ja 只存原文。
  2. 原文搜索独立于词汇搜索；`instr` 字面匹配、ASCII 大小写不敏感、译文排除、JS UTF-16 ranges、v1 不上 FTS5。
  3. 官方设置页只展示四套日语词典；catalog / 安装机制保留。
  4. 无旧版本兼容层；旧派生数据靠一次 rebuild 清理。
- Alternatives：保留多语言索引（否决）、FTS5（延后）、伪 token（否决）、独立 HTTP 端点（选择 mode 参数）。
- Consequences：非日语词汇搜索消失（有意）；原文搜索全语言可用；社区多语言 NLP 仍可扩展；无 schema 变更。

### 9.4 change-log 0.62.0

- 变化：官方 NLP 收敛、原文搜索、双模式 UI、历史 v2、设置 official scope、`fetch:dicts` 默认四项。
- 验证：测试计数、golden、性能数字、手工 CDP 证据。
- 已知边界：ASCII-only 大小写；NFC/NFD 不互通；旧 DB 建议 rebuild；非日语词典不出现在设置页。
- 版本：root 与 `apps/desktop/package.json` 升 `0.62.0`。

## 10. 测试策略

| 层 | 文件 | 覆盖 |
| --- | --- | --- |
| core | `packages/core/tests/nlp-scope.test.ts` | `isOfficialNlpLanguage` |
| core | `packages/core/tests/lyric-text.test.ts` | `classifyStoredLyricLines` 分组 |
| indexer | `packages/indexer/tests/ja-only-token-policy.test.ts` | 非 ja 零 token / 零缓存；旧 ko 缓存 seed；纯汉字 ja；译文 |
| indexer | 现有 `translation-token-policy.test.ts` / `subtitle-pairing.test.ts` / `remote-project.test.ts` | 不回归 |
| search | `packages/search/tests/raw-search.test.ts` | 字面 / 大小写 / Unicode / 译文 / mediaKind / 错误模型 |
| search | 现有 `ranking.test.ts` / `reading-match.test.ts` / `error-model.test.ts` | 词汇搜索不回归 |
| desktop main | `apps/desktop/tests/search-raw-mode.test.mjs` | handler / executeSearch 分流；analyzer 缺失时 raw 可用 |
| desktop renderer | `apps/desktop/tests/search-history-mode.test.mjs` | 历史 v2 / 模式分离 / 清空当前模式 |
| desktop renderer | `apps/desktop/tests/search-highlight.test.mjs` | 高亮分段 / emoji / 越界 |
| desktop renderer | 现有 `playback-queue-modes.test.mjs` | 原文队列条目无 token 不崩 |
| desktop settings | `apps/desktop/tests/tokenizer-dictionary-official-scope.test.mjs` | 默认四项 / `scope=all` 六项 |
| desktop settings | 现有 `tokenizer-dictionary-language.test.mjs` / `refresh.test.mjs` | 调试页 / 刷新不回归 |
| golden | `pnpm check:search-recall` | 词汇候选逐位不变 |
| subtitle | `pnpm check:subtitle-pairing` | 字幕配对不回归 |

手工 CDP 验收：

1. 词汇模式搜 `食べる` / `taberu`，结果与高亮不变。
2. 原文模式搜 `你好` / `사랑` / `hello` / `君の名前`，命中对应歌词/字幕。
3. 搜 `%`、`_`、`A😀B`，行为符合字面匹配且高亮正确。
4. 点原文命中：音频试听、视频定位、入队播放均正常；Anki 按钮不出现。
5. 切换模式：结果清空、输入保留、无自动重搜；placeholder 改变。
6. 历史：两模式各一条同名查询；清空只清当前模式。
7. 设置页只见四套日语词典；分词调试页仍见六项；已有 ko/zh 目录不被删除。
8. 选一套日语词典下载 / 删除 / 重建提示正常。

性能：

- 临时脚本构造 10 万行 `song_lyrics`，测 `instr(lower(...))` p50/p95；记录到 change-log。
- 真实 7.7 万行曲库（若可用）跑同一查询；超过 100ms 记录证据，不改 FTS5。

## 11. 回滚与发布

- 无 schema 变更，代码回滚安全；旧 DB 不需要降级迁移。
- Stage 1 回滚：恢复非 ja token 生成与缓存读取；旧数据无兼容层，回滚后旧 ko/zh token 仍可被读到（如果未 rebuild）。
- Stage 2 回滚：`mode` 参数忽略 / 默认 vocabulary；原文服务可保留但 UI 不暴露。
- Stage 3 回滚：移除模式切换，恢复单输入框与旧历史（旧历史已丢失，接受）。
- Stage 4 回滚：API `scope` 默认改回 all；设置页恢复六项展示（不推荐）。
- 发布提示：升级后执行一次全量 rebuild 以物理清理旧派生 token；这是本任务唯一的人工步骤，不写自动迁移。

## 12. 文件清单

### 核心 / 包

- `packages/core/src/nlp-scope.ts`（新）
- `packages/core/src/search-contract.ts`（新，`RawMatchRange`）
- `packages/core/src/lyric-text.ts`（新增 `classifyStoredLyricLines` 或同级 helper）
- `packages/core/src/index.ts`
- `packages/indexer/src/index.ts`
- `packages/search/src/index.ts`
- `packages/jp-nlp/src/dict-catalog.ts`（仅注释/口径，如需）
- `scripts/fetch-lindera-dicts.mts`

### Desktop 主进程 / 共享

- `apps/desktop/src/shared/types/search.ts`
- `apps/desktop/src/shared/types/tokenizerDictionary.ts`
- `apps/desktop/src/main/services/searchEngine.ts`
- `apps/desktop/src/main/services/searchRuntime.ts`
- `apps/desktop/src/main/handlers/queryHandlers.ts`
- `apps/desktop/src/main/services/dictionaryAssets.ts`
- `apps/desktop/src/main/handlers/tokenizerDictionaryHandlers.ts`

### Renderer

- `apps/desktop/src/renderer/composables/useSearch.ts`
- `apps/desktop/src/renderer/composables/useViewBindings.ts`
- `apps/desktop/src/renderer/views/SearchView.vue`
- `apps/desktop/src/renderer/components/SearchInputHistoryPanel.vue`
- `apps/desktop/src/renderer/components/SearchResultsPanel.vue`
- `apps/desktop/src/renderer/components/SongHitsCard.vue`
- `apps/desktop/src/renderer/utils/searchHighlight.ts`（新）
- `apps/desktop/src/renderer/utils/apiClient.ts`
- `apps/desktop/src/renderer/composables/useTokenizerDictionaries.ts`
- `apps/desktop/src/renderer/composables/useTokenizer.ts`
- `apps/desktop/src/renderer/components/TokenizerDictionaryPanel.vue`
- `apps/desktop/src/renderer/components/SettingsPanel.vue`
- `apps/desktop/src/renderer/utils/tokenizerDictionary.ts`

### 文档

- `PRODUCT.md`
- `README.md`
- `packages/search/README.md`
- `docs/glossary.md`
- `CONTEXT.md`
- `docs/adr/0054-ja-only-nlp-and-raw-search.md`（新）
- `change-log/0.62.0.md`（新）
- root `package.json`、`apps/desktop/package.json`

### 测试

- `packages/core/tests/nlp-scope.test.ts`（新）
- `packages/core/tests/lyric-text.test.ts`（如不存在则新增）
- `packages/indexer/tests/ja-only-token-policy.test.ts`（新）
- `packages/search/tests/raw-search.test.ts`（新）
- `apps/desktop/tests/search-raw-mode.test.mjs`（新）
- `apps/desktop/tests/search-history-mode.test.mjs`（新）
- `apps/desktop/tests/search-highlight.test.mjs`（新）
- `apps/desktop/tests/tokenizer-dictionary-official-scope.test.mjs`（新）
- 现有 indexer / search / desktop 测试同步更新
