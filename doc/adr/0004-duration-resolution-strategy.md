# ADR-0004: duration 延迟解析策略

- **Status:** Accepted
- **Date:** 2026-08-03

## Context

`song_state.duration_sec` 被 `SongListPanel.vue` 用于歌曲列表的**时长排序和显示**（`SongListPanel.vue:283,346-347,191`）。

最新 commit `b611841` 在 `getSongStates()` 中对**每首歌**调用 `parseFile(audio, { duration: true })`（`indexer/index.ts:155,439`），强制全文件解码算精确时长。这导致：

- 1000 首歌曲 = 50-200 秒同步阻塞（无进度回调）
- `index()`（增量）也走全量 `getSongStates()`，改 5 首也扫 1000 首音频
- `/api/song-stats`（`mediaHandlers.ts:391`）同样同步 `parseFile(duration: true)` 在 HTTP 事件循环

这是"千首入库卡死"的主要回归原因——前一版本 `c9c6bf6` 无此问题。

## Decision

**回退索引期同步 duration 解析，改用三级延迟策略：**

1. **索引期不算 duration**：`getSongStates()` 返回 `durationSec: 0`，`readAudioDurationSeconds` 函数删除。索引速度回归到 mtime stat 级别。

2. **后台回填**（主策略）：新增 `SqliteIndexer.backfillDurations()`，查 `WHERE duration_sec = 0 OR IS NULL`，分块 `parseFile` + `setImmediate` 让出 + `UPDATE`。CLI 新增 `backfill-durations` 命令，桌面端在 index 完成后 fire-and-forget 派生子进程。

3. **DB 优先读**：`/api/song-stats` 先查 DB `duration_sec`，>0 直接返回，=0 才 `parseFile`（单首，非热路径）。

4. **播放器回写**（加速）：`useAudioPlayer.handleLoadedMetadata` 发 `PUT /api/song-duration` 将 `<audio>` 的 `loadedmetadata` 时长写回 DB，后续列表排序直接命中缓存。

## Consequences

**优点：**
- 索引入库不再阻塞——1000 首从 50-200 秒降到秒级（仅 stat + 分词）
- 增量索引只处理变更歌曲，未变歌曲保留 DB 中的 duration
- 后台回填有进度回调，不冻结 UI
- 播放器回写使时长逐步缓存，无需额外扫描

**代价：**
- 首次索引后歌曲列表的 duration 排序短暂为 0（回填完成后恢复）——可接受
- 回填子进程占用一定 CPU/IO（但在后台，不阻塞交互）
- `music-metadata` 依赖仍保留（回填和 song-stats 慢路径使用）
