# design.md — 歌词统计功能技术设计

## 数据流总览

```
lyric_tokens (SQLite, 只读)
  └─ packages/search: SqliteSearchService.wordStats(options)   ← 新增聚合查询
       └─ main-dev.ts: GET /api/word-stats                     ← 新增 HTTP 端点（罗马音在此生成）
            ├─ Electron: preload wordStats IPC（main.ts 转发 HTTP，同 search 通道模式）
            └─ Browser: renderer 直连 fetch :3001
                 └─ useWordStats.ts（真实数据 + loading/error）
                      └─ WordStatsView.vue（表格 + 筛选 + 点击）
                           └─ App.vue onSelectStatWord → runSearchFromHistory + navigateTo('search')
```

## 1. packages/search：聚合查询

在 `SqliteSearchService` 上新增方法（文件 `packages/search/src/index.ts`）：

```ts
export type WordStatsPosFilter = 'content' | 'noun' | 'verb' | 'adjective' | 'adverb' | 'all';

export interface WordStatsOptions {
  posFilter?: WordStatsPosFilter; // 默认 'content'
  songIds?: string[];             // 提供时只统计这些歌（播放列表范围）
  limit?: number;                 // 默认 200，0/负数 = 不限
}

export interface WordStatEntry {
  word: string;      // base_form（词典形）
  reading: string;   // 众数读音（平假名；缺失回退 surface）
  pos: string;       // 众数词性（原始 IPADIC 串，如 名詞-一般）
  count: number;
}

export interface WordStatsResult {
  entries: WordStatEntry[];
  totalCount: number;   // 当前口径下全部计入 token 数（占比分母，不受 limit 影响）
  totalWords: number;   // 去重词典形总数（同口径）
}

wordStats(options?: WordStatsOptions): Promise<WordStatsResult>
```

### SQL 与口径

- 一条聚合语句：
  ```sql
  SELECT lt.base_form, lt.pos, COALESCE(NULLIF(lt.reading, '*'), '') AS reading, COUNT(*) AS c
  FROM lyric_tokens lt
  JOIN song_lyrics sl ON sl.id = lt.lyric_id
  WHERE lt.lang = 'ja' AND lt.pos != 'unknown' AND lt.base_form != ''
    [AND <posFilter 前缀条件>]
    [AND sl.song_id IN (?, ...)]
  GROUP BY lt.base_form, lt.pos, reading
  ```
  返回（词典形 × 词性 × 读音）组合行（实测量级约 2~3 万行），在 JS 内归并：
  - 按 `base_form` 累加 `count`；
  - 每个词典形取出现次数最多的 `pos` 与 `reading`（众数，平票时任取其一，稳定即可）；
  - 按 `count` 降序、`base_form` 排序；截断 `limit`。
- `totalCount` = 同 WHERE 条件下的 `SUM(c)`（组合行求和即可，不额外查库）。
- **不计入**：`lang != 'ja'`、`pos = 'unknown'`（兜底 token）、空 `base_form`。
- `posFilter` 前缀映射：
  | 值 | 条件 |
  |---|---|
  | content（默认） | `pos LIKE '名詞%' OR pos LIKE '動詞%' OR pos LIKE '形容詞%' OR pos LIKE '副詞%'` |
  | noun / verb / adjective / adverb | `pos LIKE '名詞%'` / `'動詞%'` / `'形容詞%'` / `'副詞%'` |
  | all | 无词性条件（仍保留 lang/unknown 过滤） |
- `songIds` 用占位符参数化（播放队列去重后通常 < 500，无需分批）。
- 不新建索引、不改 schema：全表扫 46 万行聚合在 better-sqlite3 同步执行 < 200ms，可接受；避免「rebuild 即迁移」类负担。
- `catch` 返回 `{ entries: [], totalCount: 0, totalWords: 0 }`（与 `searchAny` 的静默降级一致，由调用方呈现错误态）。
- 注意：方法用 `new Database(this.dbPath, { readonly: true })` + finally close，与既有风格一致。

### 单元测试（packages/search 已有测试基建）

- 用临时 better-sqlite3 库造最小 `song_lyrics` + `lyric_tokens` 数据：
  - 同一词典形多读音/多词性 → 众数取胜；
  - 助词/unknown/非 ja 不计入；
  - `songIds` 过滤生效；
  - `totalCount` 不受 `limit` 影响。

## 2. 后端端点（apps/desktop/src/main-dev.ts）

- 新增 `GET /api/word-stats?scope=library|playlist&pos=content|noun|verb|adjective|adverb|all&limit=200&songIds=a,b,c`
  - `scope=playlist` 时前端必须附 `songIds`（逗号分隔）；`songIds` 为空 → 直接返回空结果。
  - 响应：`{ entries: Array<{ word, reading, romaji, pos, count, percentage }>, totalCount, totalWords }`
  - `romaji`：`toRomajiFromKana(reading)`（main-dev.ts:595-611 已有同款用法）；`reading` 为空则 `romaji = ''`。
  - `percentage = count / totalCount`（totalCount = 0 时给 0），保留原始浮点，前端格式化。
  - 复用 `searchService`（已实例化）：`searchService.wordStats({ posFilter, songIds, limit })`。
- handler 落位 `services/handlers/queryHandlers.ts`（新增 `handleWordStatsRequest`，返回 boolean 的既有约定），main-dev 路由链在 `handleSearchRequest` 附近挂载。

## 3. IPC 通道（Electron）

沿用 `search` 的既有模式（main 转发 backend HTTP，renderer IPC 优先、浏览器模式 fetch 回退）：

- `main.ts`：`ipcMain.handle('word-stats', (_e, query) => fetch backend /api/word-stats?... )` —— 参照 `'search'` handler（main.ts:156-165）的实现方式。
- `preload.ts`：`wordStats(query): Promise<WordStatsApiResponse>`。
- `renderer/env.d.ts`：补 `wordStats` 类型声明（响应结构体与 main-dev 保持一致）。
- `useWordStats` 调用顺序：`window.okashi?.wordStats` 存在则用之，否则 `fetch('http://localhost:3001/api/word-stats?...')`。

## 4. Renderer

### types/ui.ts

```ts
export interface WordStat {
  word: string;
  reading: string;
  romaji: string;    // 新增
  pos: string;       // 新增
  count: number;
  percentage: number;
}
```

### useWordStats.ts（重写）

- 状态：`scope`、`posFilter`、`stats`、`totalCount`、`totalWords`、`visibleCount`（前端展示截断）、`isLoading`、`loadError`。
- `loadStats(scope, posFilter, queueSongIds?)`：
  - `scope === 'playlist'` 且 `queueSongIds` 为空 → 不发请求，`stats = []`（空态由视图呈现）。
  - 请求带 `limit=0`（全量拉取，14k 行量级约 1.5MB，一次性拿到后前端切片展示，避免反复请求；如实测过大再改分页）。
  - 同一 (scope, posFilter, songIds 签名) 已有数据则跳过重复请求（view 重挂载不重拉）。
- `loadMore()`：`visibleCount += 200`。
- App.vue 侧传参：`setScope(scope)` 处改走新的加载入口，并传入 `playbackQueue` 去重 songIds。

### WordStatsView.vue / WordStatRow.vue

- 列顺序：# / 单词 / 读音 / 词性 / 罗马音 / 次数 / 占比（词性与罗马音插在读音之后）。
- 词性直接显示原始 `pos`（如 `名詞-一般`），样式用现有 `--ok-token-pos-bg/--ok-token-pos-text` 徽章 token，与分词面板一致。
- 整行可点击：`cursor-pointer` + hover 高亮（现有 `hover:bg-[var(--ok-chip-hover)]`），emit `select-word`。
- 顶部控件区：`MockBadge` 移除；保留范围 select，新增词性筛选 select（实词/名词/动词/形容词/副词/全部）。
- 状态呈现：`isLoading` → 占位文案；`loadError` → 错误文案；空数据 → 空态文案（播放列表范围为空时提示「当前播放列表为空」）。
- 列表底部：`还有 N 个单词` + 「加载更多」按钮（`visibleCount < stats.length` 时）。
- 样式遵循 ADR-0012：现有 `--ok-*` token、无渐变、无阴影、Lucide 图标。

### App.vue 接线

```ts
const onSelectStatWord = (word: string) => {
  void runSearchFromHistory(word);
  navigateTo('search');
};
```

- `runSearchFromHistory` 内部先判 `isSearchLocked`（重建中不搜索），会把词写入搜索框并触发搜索，且计入搜索历史——与用户手动搜词行为一致，接受。
- 返回路径：侧边栏「歌词统计」。`useWordStats` 状态挂在 App.vue（视图卸载不丢），返回后保留筛选与已加载数据。不为此引入导航历史栈（避免扩大 useNavigation 改动面）。

## 边界与风险

- **重建中数据抖动**：rebuild 会清表重建，期间统计可能为空/部分。全局重建横幅已提示；统计页空态兜底即可，不额外锁定。
- **占比语义**：分母为「当前范围 + 当前词性筛选」下计入的 token 总数。切到「动词」时各百分比是动词内部占比——自洽且在 UI 上由筛选控件明示。
- **众数读音歧义**（1983 个多音词）：接受「最常用的读音」这一简化；点击跳搜词后，搜词页查询信息条会给出该词的规范分析，形成互补。
- **播放队列语义**：「当前播放列表」= 当前播放队列（QueuePanel 所见），非歌单（playlist，仍为 mock）。文案沿用控件已有的「当前播放列表」，不改词（与 ADR-0012 术语约定：队列/歌单不混用——此处控件语义自始即指队列，保持现状）。
- **回滚**：纯新增端点与前端改造；git revert 即可，无数据迁移。
