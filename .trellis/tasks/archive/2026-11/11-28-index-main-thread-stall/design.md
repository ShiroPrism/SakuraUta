# Design: 增量索引期间主进程卡顿修复

## 边界

| 文件 | 改动 |
| --- | --- |
| `apps/desktop/src/main/services/songLibraryService.ts` | W1/W2/W3 改走 `withIndexWriteLock`；W2 读走只读 |
| `apps/desktop/src/main/services/indexDb.ts` | `openIndexWrite` 加 `timeout: 0` |
| `packages/indexer/src/writeLock.ts` | `IndexWriteMode` 新增两个值 |
| `apps/desktop/src/main/services/libraryIndexer.ts` | `initializeServices` 条件化 |

不触碰：`SqliteIndexer` 五个写入口、worker 协议、`enrichment.ts` 事务结构、
`remotePlaylistService.ts`（已正确）。

## 契约

### 写锁 try-acquire 的依据

`acquireLock`（`writeLock.ts:234-280`）不等待：`tryCreateLock` 失败后读持有者 pid，
`processIsAlive(pid)` 为真即 `throw IndexWriteLockedError`。主线程与 worker 共用
`process.pid` → worker 持锁时主线程**立即**被拒（0ms）。无需新增 `try` 变体。

`taskIsRunning()`（`remotePlaylistService.ts:32-34`）= `importService.isRunning() || getCurrentIndexTask() !== null`，
是"索引族是否有任务在跑"的权威真值；主线程写点取锁后**再判一次** `getCurrentIndexTask()`，
避免取锁窗口里刚好有任务启动。

### W1 `startMetadataBackfill`

```
rows = SELECT song_id, audio_path WHERE meta_title IS NULL AND 非外链
metas = await Promise.all(rows.map(readSongMetadata))   // 慢 I/O，锁外
try {
  await withIndexWriteLock(dbPath, 'metadata-backfill', async () => {
    if (getCurrentIndexTask() !== null) return 'busy';
    const db = openIndexWrite(dbPath);
    try { db.transaction(() => { for (m of metas) UPDATE ... }).immediate(); } finally { db.close(); }
  });
} catch (e) { if (isIndexWriteLockedError(e)) return; throw e; }
```

锁外读头：`readSongMetadata` 经 `runExclusivePerDrive` 串行，可能数秒，不能持锁。
一个事务：N 行一次写，不是 N 次 `openIndexWrite`。
单行解析失败的行仍写 fallback（与改前一致；PRD 可选项默认不做）。

### W2 `handleSongMetadata`

```
db = openIndexRead(dbPath)        // 池化只读，不 close
row = SELECT meta_* WHERE song_id = ?
if (row) return row
meta = await readSongMetadata(audioPath)   // 锁外
try {
  await withIndexWriteLock(dbPath, 'metadata-backfill', async () => {
    if (getCurrentIndexTask() !== null) return;
    const w = openIndexWrite(dbPath); try { UPDATE ... } finally { w.close(); }
  });
} catch (e) { if (isIndexWriteLockedError(e)) { /* 不写回 */ } else throw e; }
return meta ?? fallbackFromSongId
```

### W3 `updateDurationSec`

```
try {
  await withIndexWriteLock(dbPath, 'song-duration', async () => {
    if (getCurrentIndexTask() !== null) return 'busy';
    const db = openIndexWrite(dbPath); try { UPDATE ... } finally { db.close(); }
  });
} catch (e) { if (isIndexWriteLockedError(e)) return 'busy'; throw e; }
```

HTTP 层（`PUT /api/song-duration`）返回 200 + `{ ok: false, reason: 'busy' }`（不弹错误）。
renderer 侧 `updateSongDuration` 调用方不处理返回值（`useAudioPlayer.ts:347` 是 `void`）。

### `openIndexWrite` timeout

```ts
const db = new Database(dbPath, { timeout: 0 });
```

`better-sqlite3@13.0.2` 的 `timeout` = busy handler 等待毫秒数；0 = 立即 `SQLITE_BUSY`。
`withIndexWriteLock` 内部取到锁后没有并发写者，`timeout: 0` 不影响锁内写入。

### `initializeServices` 条件化

`libraryIndexer.ts:296-312`：

```ts
const summary = await runIncrementalIndexWithPaths(...);
if (hasIndexContentChange(summary)) {
  await initializeServices();
  emitLibraryUpdated('index');
}
```

`clearPathCaches()` 保持无条件（便宜且防御性）。

## 数据流

```
/api/songs ─▶ handleAllSongs ─▶ startMetadataBackfill ─锁外读头─▶ withIndexWriteLock('metadata-backfill') ─busy─▶ 跳过本轮
切歌 ─▶ /api/song-metadata ─▶ handleSongMetadata ─只读命中─▶ 返回
                                            └─miss─▶ withIndexWriteLock ─busy─▶ 返回 fallback 不写
loadedmetadata ─▶ /api/song-duration ─▶ updateDurationSec ─▶ withIndexWriteLock('song-duration') ─busy─▶ {ok:false,reason:'busy'}
```

## 取舍

为什么不在 `openIndexWrite` 里内置取锁：`SqliteIndexer` 自己的五个写入口在 worker 内
已经取锁；`openIndexWrite` 是更底层的连接工厂，被锁内代码调用——内置取锁会造成同进程
不可重入（`writeLock.test.ts:359` 明确断言同进程不可重入）。锁在调用方取。

为什么 `timeout: 0` 而不是小值：任何同步等待都是主线程冻结；try-acquire 语义下
拿不到就该立即返回。锁内写入没有并发写者，无需等待。

为什么保留 `clearPathCaches()` 无条件：便宜且防御性。

## 不做 ADR

ADR-0038 已规定"索引库写锁协议只有一份（`@okashi/indexer`）"，本设计**遵守**它而非改变它：
主线程写点从"绕过协议"改为"走协议"。不需要新 ADR；在 ADR-0038 加修订注记说明
"主线程写点也必须走 `withIndexWriteLock`"（父任务收尾时统一加）。

## 风险

| 风险 | 缓解 |
|---|---|
| `metadata-backfill` 取锁时刚好 rebuild 启动 | 取锁后再判 `getCurrentIndexTask()`；锁文件互斥兜底 |
| `timeout: 0` 误伤锁内写入 | 锁内无并发写者；AC4 `write-lock.test.ts` 全通过 |
| W2 不写回导致元信息长期缺失 | 下次切歌再补；`/api/songs` 的 W1 也会补 |
| `initializeServices` 条件化后零变化索引不刷新 effective 词典 | 词典变更走 rebuild 收尾与词典下载两个路径，不依赖增量索引收尾 |
