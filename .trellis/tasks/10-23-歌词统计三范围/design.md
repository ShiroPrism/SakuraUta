# 技术设计：歌词统计三范围 + 只读统计 worker

## 1. 问题与目标

现状的阻塞点不是 Vue 渲染，而是主进程同步执行全库 `GROUP BY`：

- `packages/search` 的 `SqliteSearchService.wordStats` 用 `better-sqlite3` 同步 API；
- 端点通过 `main/server/apiServer.ts` 在主进程事件循环里调用；
- renderer 用 `limit=0` 拉全量，导致每次进入页面都触发。

本设计同时解决三件事：

1. 统计口径加入 `songCount`，并支持三种范围（`library` / `playlist` / `media`）。
2. 全库统计移出主进程事件循环；`media` 查询走同一条路径，不另造例外。
3. 保持现有 HTTP-first、缓存失效和词性口径边界。

## 2. 边界与职责

### 2.1 保留的边界

- renderer 唯一业务入口仍是 `renderer/utils/apiClient.ts`；不新增 IPC。
- `handlers/*` 只做参数解析、校验、状态码和写响应。
- `usecases/wordStats.ts` 继续是词性白名单与 API 整形的唯一位置。
- `packages/search` 继续是统计 SQL 与 `songCount` / `tokenCount` 聚合的唯一实现。
- 索引库连接仍只经 `main/services/indexDb.ts`；worker 也不例外（不得在主进程或 worker
  里另写 `new Database` 分支）。
- 索引族互斥、写锁、`indexTaskRunner` 的生命周期语义**不变**。

### 2.2 新增：只读统计 worker

新增 `apps/desktop/src/main/workers/wordStatsWorker.ts` 与
`apps/desktop/src/main/services/wordStatsRuntime.ts`。

职责：

- worker 接收 `{ dbPath, posFilter, scope, songIds, limit, requestId }`；
- worker 内调用 `@okashi/search` 的 `wordStats`，回传结构化结果或错误；
- 主进程只做请求转发，**不做 SQL、不做聚合、不做同步库打开**；
- 每个请求起一个短生命周期 worker，收到结果后 `terminate()`；
- 同一时刻只允许一个在途统计请求；新请求先终止旧 worker（切换范围 / 词性 /
  当前媒体时旧结果已无意义）。

为什么不复用 `indexWorker`：

- `indexWorker` 参与索引族互斥，统计查询若走它会与重建争抢「同一时刻至多一个」；
- 统计是**只读、短生命周期、可随时取消**的交互查询，索引是长任务；
- 混用会让「重建进行中不能统计」变成实现副作用，而 PRD 只要求重建期间不展示
  半量数据。

worker 入口必须注册进 `apps/desktop/electron.vite.config.ts` 的 main rollup `input`，
且运行时 URL 使用 `new URL('./wordStatsWorker.js', import.meta.url)`（与
`indexWorker` 同目录解析）。

### 2.3 媒体范围的身份校验

`scope=media` 只接收一个 `songId`。主进程必须：

1. 拒绝空值、超长值、控制字符和明显非 ID 值；
2. 在 worker 查询前或查询中确认该 `songId` 在 `song_lyrics` 中至少有一行；
3. 没有对应行时返回空结果（200）而非 500，让 UI 显示「当前歌曲没有可统计的歌词」；
4. 不信任 renderer 传来的 `songIds` 做任意集合统计；`playlist` 仍按现有上限/去重规则，
   `library` 忽略 `songIds`。

远程曲目（`remote:`）与视频条目只要在 `song_lyrics` 中有投影行，就按同一套规则统计；
不新增媒体类型分支。

## 3. 数据流

```
WordStatsView
  → App.vue（当前媒体 / 播放队列 / 曲库版本）
  → useWordStats.loadStats(scope, pos, songIds, sort)
  → apiClient.wordStats(...)
  → GET /api/word-stats
  → queryHandlers（transport 校验）
  → wordStatsRuntime（只读 worker 生命周期）
  → wordStatsWorker
  → @okashi/search SqliteSearchService.wordStats
```

### 3.1 API 契约

`GET /api/word-stats` 增加：

- `scope=media&songId=<id>`（`media` 与 `songId` 必须成对出现）；
- `sort=songCount|tokenCount`（缺省按范围决定：`library` / `playlist` 用
  `songCount`，`media` 用 `tokenCount`）。
- `playlist` 的 `songIds` 走 `POST /api/word-stats` 的 JSON 请求体：队列快照实测可超过
  16 万字符，拼入 GET query 会触发 HTTP 请求行上限。`library` / `media` 使用小参数时仍可 GET。
- 统计结果按页返回：首屏 `limit=200`，后续用 `offset` 追加；全量聚合与排序仍在 worker 内完成。

响应条目在保留现有字段的基础上增加：

```ts
interface WordStatsApiEntry {
  word: string;
  reading: string;
  romaji: string;
  pos: string;
  songCount: number;
  tokenCount: number;
  percentage: number; // 现有语义：token 次数占比
}
```

为兼容现有调用，短期可保留 `count` 作为 `tokenCount` 的别名，但 renderer 必须只读
`tokenCount`；任务完成时若全仓已无 `count` 消费者，删除别名。不在同一次改动里
同时改字段名和传输层，避免回归面叠加。

响应汇总增加：

```ts
interface WordStatsApiResponse {
  entries: WordStatsApiEntry[];
  totalSongs: number;
  totalCount: number;
  totalWords: number;
}
```

`totalSongs` 在当前范围、当前词性筛选下去重后的 `song_id` 数；`totalCount` 仍是
token 总数；`totalWords` 仍是去重词典形数。

### 3.2 排序

- SQL 不做最终排序，返回按 `(base_form, pos, reading)` 分组的行；
- JS 归并时累计 `songCount`（`Set<song_id>`）和 `tokenCount`；
- 最终按请求的 `sort` 排序：主键降序，次键另一个指标降序，最后 `word` 升序；
- `media` 范围只有一个 `song_id`，`songCount` 恒为 1，默认 `tokenCount`。

## 4. 缓存与失效

renderer `useWordStats` 的缓存签名扩展为：

```
scope|pos|sort|songIds|mediaSongId
```

缓存条目同时记录：

- `revision`（曲库版本，ADR-0018）；
- `mediaSongId`（仅 `media` 范围）；
- `queueSignature`（`playlist` 范围）。

失效规则：

- 曲库版本前进 → 清空全部统计缓存；
- 当前媒体切换 → 清空 `media` 缓存与当前显示结果；
- 播放队列变化 → 只清 `playlist` 缓存；
- 在途请求返回时，若 `revision` / `mediaSongId` / 队列签名已变，丢弃响应。

## 5. UI 结构

`WordStatsView.vue` 保持单表结构，只增加：

- 范围下拉第三项「当前歌曲」；
- 排序控件（按歌曲数 / 按次数）；`media` 范围默认次数；
- 汇总文案改为「N 首歌 · M 次 · K 个词」；
- 表格增加「歌曲数」列，保留「次数」「占比」；
- `media` 无当前媒体、无歌词时分别显示两种空态；
- 当前媒体标题显示在页面工具条或空态中，让用户知道统计的是哪首；
- 不新增代表例句、独有词、复制摘要或分享图。

现有 `WordStatRow.vue` 只加一列并继续保持行点击弹词典、行末搜词。

## 6. 兼容性与回滚

- 旧客户端仍可按 `scope=library|playlist` 请求；新字段是增量，旧字段暂留。
- `scope=media` 不改变 `/api/song-stats` 的语义；两者不得合并。
- 若只读 worker 在打包态解析失败，回滚点是：
  1. renderer 恢复到 `library` / `playlist` 双范围；
  2. 端点回退到 `searchRuntime` 同步路径（仅作为临时回滚，不作为最终形态）；
  3. 删除新 worker 入口与 runtime。
- 不涉及 schema 变更，不需要重建索引。

## 7. 风险与已否决方案

| 方案 | 结论 |
| --- | --- |
| 在 `indexWorker` 加 `word-stats` mode | 否决：会占用索引族互斥，统计被重建阻塞 |
| 主进程内用 `setImmediate` 分片 | 否决：`better-sqlite3` 单条查询不可中断，仍会阻塞 |
| 新增物化统计表 | 否决：需要 schema 与重建链路，超出轻量版 |
| 用 SQL `LIMIT` 只查前 200 | 否决：`totalWords` / `totalSongs` 仍需全量聚合，且排序要看全量 |
| 只加索引不迁移 worker | 仅缓解（实测约 5.3s → 0.5s），仍是主进程同步阻塞，不满足 R5 |

## 8. 验证要点

- `pnpm typecheck`、`pnpm test`、`pnpm check:architecture`、`pnpm check:renderer`；
- `pnpm --filter @okashi/search test`（新增 `songCount` / `media` / 排序用例）；
- 打包产物上进入歌词统计页，确认主进程可响应搜索与窗口操作；
- 用 2,000 首规模曲库实测 `library` / `playlist` / `media` 三种范围；
- 曲库版本前进、当前媒体切换、播放队列变化的缓存失效；
- `scope=media` 对不存在 / 无歌词的 `songId` 返回空态而非 500；
- worker 被新请求取消后无残留线程、无未处理 rejection。
