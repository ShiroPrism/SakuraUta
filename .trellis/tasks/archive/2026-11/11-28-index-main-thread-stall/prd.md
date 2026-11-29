# 增量索引期间主进程卡顿修复

## Goal

自动增量索引期间，主进程的任何用户交互路径（切歌、滚动、`/api/songs`）都不得被
索引写锁同步冻结；索引族仍在 worker 内独占写库（ADR-0038 决策 1/5 不变）。

父任务：`11-28-lyrics-index-stability`

## 问题陈述（已实证）

触发链：`fs.watch` 递归监听扫描根 → 2s 防抖 → `triggerAutoIndexNow` → worker 内
`index()` → 收尾链 `reproject → backfill → enrich`（每个都持写锁）。

**索引本体确实在 worker 内，不是主因**（真实库副本实测：`index()` 23.8s 全程在 worker，
同时段主线程只读查询最大 1ms、事件循环最大阻塞 82ms）。

**主因 M1：主线程写连接不取写锁，撞上 worker 持锁时同步冻结 5s**。`indexDb.openIndexWrite`
不设 `timeout`，`better-sqlite3` 默认 `busy_timeout = 5000`。实测 worker 持锁 16s 时，
主线程每次 `openIndexWrite + UPDATE` 都**阻塞整个事件循环 5s 后抛 `SQLITE_BUSY`。

未取锁的主线程写点（`songLibraryService.ts`）：

| # | 位置 | 场景 | 爆炸半径 |
| --- | --- | --- | --- |
| W1 | `startMetadataBackfill` L229-260 | `/api/songs` 发现缺 `meta_title` 的行 → 后台**逐行**写 | **N 行 × 5s**；索引刚入库的新歌必然缺 metadata，与收尾链天然同时 |
| W2 | `handleSongMetadata` L452 | 切歌时**读**缓存行却用 rw 连接打开；miss 时 `UPDATE` 写回 | 每次 5s；catch 后静默回落 |
| W3 | `updateDurationSec` L504 | 播放器 `loadedmetadata` 回写时长 | 每次 5s |

对照：`remotePlaylistService.ts:53` 已正确走 `withIndexWriteLock` + `taskIsRunning()`，
拿不到锁返回 `busy`（0ms）。

**次因 M2：`initializeServices()` 每次增量索引后无条件执行**（`libraryIndexer.ts:297`，
在 `hasIndexContentChange` 判断之前）。探索员核实 `new WorkerAnalyzer` 与
`new SqliteSearchService` 都是惰性的（构造不开库、不 spawn worker），所以**它不是卡顿主因**；
条件化只是去掉零变化索引时一次无意义的 worker 冷启动。

## Requirements

### R1 主线程写点全部走写锁（M1，根因）

- W1/W2/W3 全部走 `withIndexWriteLock(dbPath, mode, run)`；`acquireLock` 语义天然是
  try-acquire（主线程与 worker 同 `process.pid`，worker 持锁时立即拒绝、0ms）。
- 拿不到锁（`IndexWriteLockedError`）的行为：
  - W1：跳过本轮 backfill，不报错（下次 `/api/songs` 再试；幂等）。
  - W2：返回 fallback（songId 解析的标题/艺人），**不写回**；下次切歌再补。
  - W3：返回 `busy` 给 HTTP handler（200 + `{ok:false, reason:'busy'}`），renderer 不弹错误
    （时长回写是后台性质，失败无害——下一次 `loadedmetadata` 再回写）。
- `IndexWriteMode` 新增 `'metadata-backfill'` 与 `'song-duration'`（拒绝消息要说清谁在干什么）。

### R2 `handleSongMetadata` 读路径改只读（M1）

- 缓存行的 `SELECT meta_*` 改走 `openIndexRead`（池化只读）；只有 cache miss 的 `UPDATE`
  走 R1 的 try-acquire 写锁。

### R3 `openIndexWrite` 加 `timeout` 防线

- `openIndexWrite(dbPath)` 设 `timeout: 0`：即便将来某个写点漏取锁，也不再同步冻结 5s，
  而是立即抛 `SQLITE_BUSY`。
- 必须确认 `withIndexWriteLock` 内部取锁后到写完成之间，没有第二个写者能插入
  （锁文件互斥已保证）；worker 侧的 `SqliteIndexer` 自带的连接**不动**（它持锁、不受影响）。

### R4 `startMetadataBackfill` 改为一次取锁、一个事务

- 整个 backfill 在 `withIndexWriteLock` 内按批 `db.transaction(...).immediate()` 写入，
  而不是逐行 `openIndexWrite`。
- 读音频头（`readSongMetadata`，慢 I/O）在取锁**之前**完成，锁内只写。

### R5 `initializeServices` 条件化（M2）

- `triggerAutoIndexNow` 只在 `hasIndexContentChange(summary)` 为真时调 `initializeServices()`。
- 其它调用点（rebuild 收尾、词典下载/删除、启动）不变。

## Acceptance Criteria

- [x] AC1 单测：worker 持锁（测试里先 `withIndexWriteLock` 占住）时，`updateDurationSec` /
  `handleSongMetadata` / `startMetadataBackfill` 各自在 ≤100ms 内返回 busy/fallback，不抛未捕获异常。
- [x] AC2 单测：`handleSongMetadata` 在锁空闲时行为与改前一致（命中缓存 / miss 写回）。
- [x] AC3 单测：`IndexWriteMode` 新值出现在拒绝消息里（说清任务类型）。
- [x] AC4 `packages/indexer/tests/write-lock.test.ts` 全部通过（锁协议不变）。
- [x] AC5 实机：增量索引进行中（改动一个 `.lrc` 触发），切歌 + 滚动列表不卡顿；
  事件循环延迟采样最大阻塞 <200ms。
- [x] AC6 `pnpm --filter @okashi/desktop test`、局部 `typecheck`、`pnpm check:architecture` 通过。

## 约束

- 索引库写锁仍只走 `@okashi/indexer` 的 `withIndexWriteLock`（ADR-0038 修订：协议只有一份）。
- 不改 `SqliteIndexer` 的五个写入口、不改 worker 协议。
- 不改 `enrich` 的事务结构（父任务非目标）。

## 可选项（实施时决定，不在 AC 内）

`startMetadataBackfill` 的"读不到音频头时把 fallback 值写回"语义会把解析失败的行永久
标成已补全。若顺手修，需在 `readSongMetadata` 返回值上区分"读到了"与"回落"，
回落时不写回。**默认不做**（超出卡顿范围，且会改变 backfill 的幂等语义）。
