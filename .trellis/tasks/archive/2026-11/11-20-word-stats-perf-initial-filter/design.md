# 技术设计：词频统计物化、首字筛选与虚拟列表

## 1. 基线

当前每次 `/api/word-stats` 请求都在短生命周期 worker 内对全库 `lyric_tokens` 执行
`GROUP BY base_form, pos, reading, song_id`，再在 JS 内归并、排序、切片。worker 每次请求结束即
`terminate()`，页与页之间没有复用；`wordStatsRuntime` 还未把 `offset` 传进 worker，导致加载更多
重复第一页。

真实库（932,453 条 token）实测：曲库每页 1.6–2.0s；per-song 聚合约 2.7s；物化后曲库分页约
22ms（500 行）、500 首队列约 128ms、单曲约 1ms。

## 2. 架构

```
indexer worker
  lyric_tokens ──> word_stats_by_song
                   ├─> word_stats_library（按 pos_filter 预聚合）
                   └─> word_stats_totals（按 pos_filter × initial 汇总）
                   └─> word_stats_meta

search worker（长驻只读）
  library  ──> word_stats_library + word_stats_totals
  playlist ──> word_stats_by_song（按 songIds 汇总并缓存）
  media    ──> word_stats_by_song（单 songId）

renderer
  /api/word-stats ──> useWordStats ──> WordStatsView（44px 固定行高虚拟列表）
```

边界：

- `@okashi/indexer` 是派生表唯一写者，只在索引族任务内重建。
- `@okashi/search` 只读派生表，不再从 `lyric_tokens` 做全库实时聚合。
- 统计 worker 只读、不取索引库写锁、不参与索引族互斥。
- renderer 不自行推导首字、词性或统计聚合。

## 3. 数据模型

### 3.1 `word_stats_by_song`

按歌、按词形/词性/读音聚合的最小事实表。

```sql
CREATE TABLE word_stats_by_song (
  song_id TEXT NOT NULL,
  lang TEXT NOT NULL,
  base_form TEXT NOT NULL,
  pos TEXT NOT NULL,
  reading TEXT NOT NULL,
  reading_initial TEXT NOT NULL,
  token_count INTEGER NOT NULL,
  PRIMARY KEY (song_id, lang, base_form, pos, reading)
);
CREATE INDEX idx_word_stats_by_song_song ON word_stats_by_song(song_id, lang);
CREATE INDEX idx_word_stats_by_song_word ON word_stats_by_song(lang, base_form);
```

- `reading`：日语取 `COALESCE(NULLIF(lyric_tokens.reading, '*'), lyric_tokens.surface)`；英语为空串。
- `reading_initial`：`normalizeWordStatsInitial(lang, base_form, reading)` 的结果。
- 只写通过 `isLyricToken` 的 token；`pos='unknown'`、空 `base_form`、非 ja/en 不写入。
- 当前库约 33 万行，是 playlist/media 的唯一聚合来源。

### 3.2 `word_stats_library`

按 `(lang, pos_filter, base_form)` 预聚合的曲库词表。一个词在六个词性口径下各有一行。

```sql
CREATE TABLE word_stats_library (
  lang TEXT NOT NULL,
  pos_filter TEXT NOT NULL,
  base_form TEXT NOT NULL,
  pos TEXT NOT NULL,
  reading TEXT NOT NULL,
  initial TEXT NOT NULL,
  song_count INTEGER NOT NULL,
  token_count INTEGER NOT NULL,
  PRIMARY KEY (lang, pos_filter, base_form)
);
CREATE INDEX idx_word_stats_library_sort_song
  ON word_stats_library(lang, pos_filter, initial, song_count DESC, token_count DESC, base_form);
CREATE INDEX idx_word_stats_library_sort_token
  ON word_stats_library(lang, pos_filter, initial, token_count DESC, song_count DESC, base_form);
```

必须按 `pos_filter` 物化，不能只存「一个总词性」：当前口径在 token 级过滤词性，一个词可能在名词
上下文出现 2 次、动词上下文出现 3 次；`noun` 下应显示 2 次，`verb` 下应显示 3 次。

`initial` 取该口径下众数读音的首字，与列表实际展示的读音一致；`pos_filter` 参与首字筛选，因此
同一个词在不同词性口径下可以落到不同首字，这是正确行为。

### 3.3 `word_stats_totals`

按 `(lang, pos_filter, initial)` 预聚合汇总，解决「筛选后 totalSongs 是歌曲并集、不能把每词
song_count 相加」的问题。

```sql
CREATE TABLE word_stats_totals (
  lang TEXT NOT NULL,
  pos_filter TEXT NOT NULL,
  initial TEXT NOT NULL,
  total_songs INTEGER NOT NULL,
  total_count INTEGER NOT NULL,
  total_words INTEGER NOT NULL,
  PRIMARY KEY (lang, pos_filter, initial)
);
```

- `initial=''` 表示当前口径的全部词，包含 `other`。
- 约 2 × 6 × 48 行；曲库汇总不再回表算 distinct songs。

### 3.4 `word_stats_meta`

```sql
CREATE TABLE word_stats_meta (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  schema_version INTEGER NOT NULL,
  built_at INTEGER NOT NULL,
  source_token_rows INTEGER NOT NULL
);
```

- 读路径先查这一行；表/行不存在或版本不符 → `SearchQueryError('not_ready')`。
- `built_at` 同时作为 worker 内缓存版本键。
- 不做旧库回填兼容：表缺失就是「尚未重建」。

## 4. 构建

新增 `packages/indexer/src/wordStats.ts`，导出
`rebuildWordStats(db: Database.Database): void`。

输入查询：

```sql
SELECT sl.song_id, lt.lang, lt.base_form, lt.pos,
       COALESCE(NULLIF(lt.reading, '*'), lt.surface) AS reading,
       COUNT(*) AS token_count
FROM lyric_tokens lt
JOIN song_lyrics sl ON sl.id = lt.lyric_id
WHERE lt.lang IN ('ja', 'en')
  AND lt.pos != 'unknown'
  AND lt.base_form != ''
GROUP BY sl.song_id, lt.lang, lt.base_form, lt.pos, reading
```

逐行用 `isLyricToken` 过滤，再计算 `reading_initial`。

构建顺序：

1. `BEGIN IMMEDIATE`。
2. 清空三张派生表与 meta。
3. 流式遍历分组行：
   - 插入 `word_stats_by_song`；
   - 对六个 `pos_filter` 中匹配的行，更新词的 `songIds:Set`、`tokenCount`、
     `posCounts:Map`、`readingCounts:Map`。
4. 对每个 `(lang, pos_filter, base_form)`：取众数 `pos`/`reading`（平票保持首次出现），
   计算 `initial`，插入 `word_stats_library`，并更新 `word_stats_totals` 的 `initial` 行与
   `initial=''` 行（`total_songs` 用歌曲并集去重，`total_count` 累加，`total_words += 1`）。
5. 写 `word_stats_meta`（`schema_version = 1`）。
6. `COMMIT`。

实现要求：

- 用 prepared statements；SQL 不负责 `isLyricToken` 或首字归一。
- 失败整体回滚，保留上一版派生表与 meta。
- 只在索引族 worker 内调用，不能从读路径调用。
- 进度通过 `onRebuildProgress` 的 `message` 报「正在重建词频统计」；删除类短事务另用
  `word-stats` light 任务在 worker 内重建。

重建时机：

| 任务 | 是否重建 | 条件 |
| --- | --- | --- |
| `rebuild` | 总是 | 重建完成后 |
| `index` | 是 | `indexedSongs > 0 || removedSongs > 0` 或 meta 缺失/版本不符 |
| `enrich` | 是 | `enriched > 0` 或 meta 缺失/版本不符 |
| `reproject` | 是 | `projected > 0` 或 meta 缺失/版本不符 |
| `word-stats`（light） | 总是 | 在线歌单 / WebDAV 删除提交后，由后台任务在 worker 内重建 |
| `backfill` | 否 | 只改时长 |
| `import-online` | 否 | 只写 `remote_tracks`，由后续 `reproject` 补投影 |

`index` 的「meta 缺失也重建」是派生表自举，不是旧数据兼容：代码更新后的第一次增量索引就能建好新表；
若没有任何索引任务运行，统计页仍明确显示「尚未准备好」。

重建在 token 写入事务提交之后、索引写锁释放之前执行；失败时索引任务失败，不发出 `library-updated`。
在线歌单 / WebDAV 删除是主进程短事务，只删除 token 并作废 `word_stats_meta`，随后启动索引族
light 任务 `word-stats`；任务在 `indexWorker` 内取写锁重建并发出 `word-stats` 版本事件。

## 5. 首字与词性谓词

### 5.1 `normalizeWordStatsInitial`

放 `@okashi/core`（纯函数、浏览器安全、无 Node 依赖），indexer/search/renderer 共用：

```ts
function normalizeWordStatsInitial(lang: 'ja' | 'en', word: string, reading: string): string;
```

日语：

1. `reading.trim()` 为空则退回 `word.trim()`。
2. 片假名 → 平假名。
3. 取第一个码点，按五十音归入**同音的基本假名**（46 个值各自独立，不是按行归并）：
   - ぁ→あ、ぃ→い、ぅ→う、ぇ→え、ぉ→お；
   - が→か、ぎ→き、ぐ→く、げ→け、ご→こ；
   - ざ→さ、じ→し、ず→す、ぜ→せ、ぞ→そ；
   - だ→た、ぢ→ち、づ→つ、で→て、ど→と、っ→つ；
   - ば→は、び→ひ、ぶ→ふ、べ→へ、ぼ→ほ；ぱ→は、ぴ→ひ、ぷ→ふ、ぺ→へ、ぽ→ほ；
   - ゃ→や、ゅ→ゆ、ょ→よ；ゎ→わ；ゔ→う；
   - を → を；ん → ん；其余基本假名原样保留。
4. 其他 → `'other'`。

英语：取 `word.trim()` 第一个码点并 `toUpperCase()`；A-Z 保留字母，其余 → `'other'`。

`WORD_STATS_JA_INITIALS`（46 个基本假名）与 `WORD_STATS_EN_INITIALS`（A-Z）也放 core，供 API
校验与 renderer 弹窗共用。

### 5.2 `posMatchesWordStatsFilter`

放 core：`posMatchesWordStatsFilter(lang, pos, filter)`。`all` 恒 true；其他检查 `pos` 是否以
`WORD_STATS_POS_HEADS[lang][filter]` 中任一前缀开头。indexer 建表与 search 汇总 playlist/media
都用它；不再保留 SQL 内拼 `LIKE '名詞%'` 的第二份口径。

## 6. 查询契约

### 6.1 API

`POST /api/word-stats` only。请求体：

```ts
interface WordStatsRequest {
  lang?: 'ja' | 'en';
  scope: 'library' | 'playlist' | 'media';
  pos: 'content' | 'noun' | 'verb' | 'adjective' | 'adverb' | 'all';
  sort?: 'songCount' | 'tokenCount';
  initial?: string;
  singleOnly?: boolean;
  limit?: number;
  offset?: number;
  songIds?: string[];
  songId?: string;
}
```

校验：GET → 405；scope/pos/sort/lang、initial、singleOnly、limit/offset 非法 → 400；`songIds`
只允许 playlist，`songId` 只允许 media 且恰好一个；playlist 空数组返回空结果；保留现有队列长度上限。
默认 `limit=500`（1..1000），`offset=0`。

响应：

```ts
interface WordStatsApiEntry {
  lang: 'ja' | 'en';
  word: string;
  reading: string;
  romaji: string;
  pos: string;
  songCount: number;
  tokenCount: number;
  percentage: number;
}

interface WordStatsApiResponse {
  entries: WordStatsApiEntry[];
  totalSongs: number;    // 口径汇总，忽略 singleOnly
  totalCount: number;    // 口径汇总，忽略 singleOnly
  totalWords: number;    // 口径词数，忽略 singleOnly
  matchedWords: number;  // 全部筛选后的词数（含 singleOnly）
  hasMore: boolean;      // offset + entries.length < matchedWords
}
```

`count` 删除；`toWordStatsApiResponse` 不再生成别名。

### 6.2 曲库范围

1. 读 `word_stats_totals`：initial 有值用 `(lang,pos_filter,initial)`，否则用
   `(lang,pos_filter,'')`，得到 `totalSongs/totalCount/totalWords`。
2. `matchedWords`：无 singleOnly 时等于 `totalWords`；有时查
   `word_stats_library` 的 `token_count=1` 计数。
3. 分页查 `word_stats_library`：`lang/pos_filter`，可选 `initial` 与 `token_count=1`，
   `ORDER BY song_count DESC, token_count DESC, base_form ASC`（或 tokenCount 主序），
   `LIMIT/OFFSET`。
4. usecase 计算 `percentage = tokenCount / totalCount`。

### 6.3 播放队列 / 当前歌曲

1. 读 `word_stats_by_song`：playlist 用 `song_id IN (...)`，media 用单 `song_id`；按 lang 与
   `posMatchesWordStatsFilter` 过滤。
2. 在 worker 内存按 `base_form` 聚合 `songIds`、`tokenCount`、`posCounts`、`readingCounts`，
   取众数 pos/reading，算 initial。
3. 先算分母（忽略 singleOnly）：通过 initial 筛选的全部词的歌曲并集、token 总和、词数。
4. 再按 singleOnly 过滤列表，得到 `matchedWords`，排序、切片。
5. worker 内缓存 key = `(dbPath, lang, pos, initial, queueSignature|mediaSongId, built_at)`；
   缓存聚合后的词级结果，分页/排序从缓存派生；playlist 保留最近 2 个队列签名，media 保留少量。

500 首队列约 128ms，缓存后后续页接近 0ms；单曲约 1ms。

### 6.4 错误模型

`SearchQueryError` 新增 `not_ready`：meta 表/行缺失或版本不符；`db_unavailable` / `sql_failed` 不变。
handler 对 `not_ready` 返回 503 `{ error: '词频统计尚未准备好，请先重建索引', code: 'not_ready' }`；
其他 500。renderer 展示服务端文案，不静默空表。

## 7. 长驻统计 worker

替换 `main/services/wordStatsRuntime.ts` 的每请求新建 worker：

- 单例 worker；请求含 `requestId` 与 `dbPath`。
- worker 保持一个只读连接；首次请求或 dbPath 变化时
  `openIndexReadOnce(dbPath, { migrateSchema: false })`，旧连接先关闭。
- 单在途 + 单排队请求：新请求到达时只保留最新排队请求，旧排队 promise 以「已被更新请求取代」拒绝；
  当前请求完成后自动发排队请求；旧结果按 requestId 丢弃。
- 30s 超时：终止 worker，拒绝在途/排队请求；下一次请求重建 worker。
- 应用退出 `cancelWordStats()` 终止 worker。
- 统计 worker 不取索引写锁、不参与索引族互斥；只读连接不设 `journal_mode`。

这避免了每页 worker 启动 + 813MB 库打开成本，也修复 offset 传递链。

## 8. Renderer

### 8.1 `useWordStats`

状态：scope、language、posFilter、sort、initial、singleOnly、stats、totalSongs、totalCount、
totalWords、matchedWords、hasMore、isLoading、isLoadingMore、loadError、loadMoreError。

加载函数改为单一 options 对象：

```ts
interface LoadWordStatsOptions {
  scope: WordStatsScope;
  language: WordStatsLanguage;
  pos: WordStatsPosFilter;
  sort: WordStatsSort;
  initial: string | null;
  singleOnly: boolean;
  songIds?: string[];
  songId?: string;
}
```

缓存：

- key 含 `scope|language|pos|sort|initial|singleOnly|queueSignature|mediaSongId|tokenRevision`；
- 条目记录 loadedCount、payload、revision；
- token 版本变化清空全部；
- invalidatePlaylistCache / invalidateMediaCache 按条目的 scope/queue/media 字段删除，不靠字符串前缀猜；
- 语言变化时由 `useDerivedDataRefresh` 把 initial 置 null。

分页：

- `PAGE_SIZE = 500`；
- `loadMore` 用 `offset = stats.length`，请求序号 + revision + 当前 query key 三重守卫；
- 追加前按 word 去重；`hasMore` / `matchedWords` 由后端给出，不再用 remainingCount 猜。

### 8.2 `useDerivedDataRefresh`

- options 新增 `wordStatsInitial: Ref<string | null>`、`wordStatsSingleOnly: Ref<boolean>`。
- `loadWordStats` 改为 options 对象；所有调用点同步。
- 语言变化：先把 initial 置 null，再以新语言加载。
- 首字变化：用 core 合法集合校验后写入并重载。
- 单次词变化：写入 boolean 后重载。
- 范围/词性/排序沿用现有规则；scope=media 默认 sort=tokenCount。
- 进入页面、曲库版本变化、重建结束、队列变化、当前媒体变化继续触发加载。

### 8.3 `useViewBindings` / `App.vue`

word-stats case 新增 props `initial`、`singleOnly`、`matchedWords`，handlers
`onUpdateInitial`、`onUpdateSingleOnly`；移除 `remainingCount`。App.vue 解构并传入新 refs 与函数。

### 8.4 `WordStatsView`

- 工具栏：语言、范围、词性、排序、首字按钮、「只出现一次」按钮。
- 汇总：`X 首歌 · Y 次 · Z 个词`；单次词开启时追加「仅显示出现 1 次的词」。
- 表头固定在滚动容器外；列模板由语言决定（ja 9 列 / en 7 列）。
- 表体是唯一滚动容器；内部 `height = stats.length * 44` 的 spacer + `translateY(start * 44)` 内容层。
- 底部固定状态行：`已显示 X / matchedWords`、加载更多 spinner、错误重试、全部显示完。

虚拟窗口：

- `ROW_HEIGHT = 44`、`OVERSCAN_ROWS = 6`；
- `start = max(0, floor(scrollTop/44) - 6)`；
- `end = min(stats.length, ceil((scrollTop + viewportHeight)/44) + 6)`；
- 距底部 < 320px 且 `hasMore && !isLoadingMore` → `load-more`；
- scroll / ResizeObserver 直接更新 refs，不用 rAF 驱动动画；
- `useScrollRestore` 继续用；`onActivated` 后 `nextTick` 同步 scrollTop/clientHeight，保证 KeepAlive
  返回时窗口正确。

行组件：

- `WordStatRow` 改为 `role=row` 的 grid 行，内部 `role=cell`；
- 行高固定 44px；`min-w-0 truncate` + `title`；
- 词性 chip 仍用 `posCategoryChipClass`；
- 行点击打开 `WordDetailPopup`，末尾搜索按钮 `@click.stop` 跳搜词，语义不变。

首字选择器：

- 新增 `components/ui/popover/*`（reka-ui 原语封装），不引入第二 UI 库；
- `WordStatsInitialPicker.vue`：ja 5 列 × 10 行传统五十音布局，46 基本假名 +「全部」+「其他」；
  en A-Z +「全部」；`aria-expanded`、方向键 roving focus、Enter/Space 选择、Esc 关闭、关闭后焦点
  回触发器；触发器显示当前首字或「首字」。

单次词按钮：

- `Button` + `aria-pressed`，激活时用 brand-subtle 表面；文案「只出现一次」；
- 不改变汇总额；底部显示 matchedWords。

状态：

- 首屏 skeleton 用 6 行固定高度网格；
- 重建中沿用现有「曲库正在重建索引」状态；
- not_ready 503 直接显示服务端文案；
- 筛选变化回顶；同参数返回保留滚动；曲库版本推进清缓存重取。

### 8.5 文案

- `router.ts` 的 `SIDEBAR_ITEMS` label →「词频统计」；
- `useAppNavigation.ts` 的 `PAGE_TITLES['word-stats']` →「词频统计」；
- `WordStatsView` 的 caption / 空态 / 提示文案同步；
- `tests/check-app-shell.mjs`、`tests/check-prototype-pages-removed.mjs`、
  `scripts/probe-34-landing-page.mjs` 的期望标签同步；
- ADR / change-log 里的历史「歌词统计」不改写。

## 9. 删除清单

- `WordStatsApiEntry.count` 及所有生成/读取它的代码；
- `handleWordStatsRequest` 的 GET 分支与 URL 参数解析；
- `SqliteSearchService.wordStats` 的全库 GROUP BY 实现；
- `wordStatsRuntime` 的短生命周期 worker 与 offset 缺失；
- `useWordStats` 的 statsCache 前缀失效、loadedSignature、remainingCount 猜测；
- `WordStatsView` 的 remainingCount / 追加 DOM / fillViewportIfNeeded 旧逻辑；
- 旧库回填/迁移分支。表缺失就是「请先重建索引」。

不删除：`scope: 'playlist'` 内部名（指播放队列）、`/api/word-stats` 路径、`WordStats*` 类型前缀、
`word-stats` 路由、ADR-0013 的统计口径（实词、base_form、众数读音/词性、点击交互）。

## 10. 性能预算与失败模式

目标：曲库首屏 ≤500ms P95、翻页 ≤150ms、500 首队列首屏 ≤250ms、单曲 ≤100ms、DOM 行数 ≤50、
当前库重建 ≤15s（实测 12.5s）。实现后记录前 5 页每页耗时、DOM 行数、500 首队列首屏、单曲首屏、重建耗时。

失败模式：

- 派生表缺失/版本不符：503 not_ready；界面显示「请先重建索引」。
- 重建失败：事务回滚，旧表与 meta 保留；索引任务失败，不广播 library-updated；下一次索引重试。
- 索引结果为空：meta 仍写入，totals 只有空值；统计页正常空态。
- worker 超时：终止并重建 worker；当前/排队请求错误收敛；renderer 显示失败与重试。
- 曲库路径切换：worker 检测 dbPath 变化，关闭旧连接打开新库；renderer 缓存按 token revision 失效。
- 队列过长：仍走 POST JSON body；超过现有上限返回 413。

## 11. 被否决的备选

| 备选 | 否决理由 |
| --- | --- |
| 只做长驻 worker 缓存 + 索引后预热 | 首次冷加载仍 1.6–2.0s；预热不保证早于用户打开页面 |
| 客户端一次拉全量 + 虚拟滚动 | 首屏仍要全量聚合，payload 更大；分页 + 物化更稳 |
| 只物化曲库汇总，队列/单曲实时聚合 | 500 首队列实测约 1–2s，达不到队列预算 |
| 为每个播放队列建持久化物化表 | 队列变化频繁、失效规则复杂；worker 内按签名缓存足够 |
| 继续用 LIMIT/OFFSET 实时聚合，只加索引 | 现有索引下全量 GROUP BY 仍约 1.8s；加索引不能稳定达到 150ms |
| 旧库回填/双读兼容 | 未发布、无用户；双路径会重新制造第二份真相 |

## 12. 文档与回滚

- 新增 `docs/adr/0071-word-stats-materialization-and-filters.md`。
- `docs/adr/0013-word-stats-content-words.md` 末尾追加 2026-11-20 修订注记，指向 ADR-0071；旧文不改。
- `docs/glossary.md` / `CONTEXT.md` 增加「首字筛选」「单次词」，并更新词频统计条目。
- `.agents/skills/project-verify/references/desktop-index.md` 增加派生表重建与 not_ready 检查；
  `references/packages.md` 增加派生表/首字/单次词测试；`references/desktop-smoke.md` 增加统计页。
- `change-log/0.80.0.md` 记录行为变化；root 与 `apps/desktop/package.json` 版本同步到 0.80.0。
- 回滚：revert 代码后 DROP 四张 `word_stats_*` 表并重建；派生表不含用户数据，可安全重建。
