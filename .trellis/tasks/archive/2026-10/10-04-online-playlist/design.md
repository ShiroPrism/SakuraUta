# 技术设计 — 在线歌单与远程曲目（ADR-0042）

## 1. 当前相关模块结构（审计结论）

| 层 | 事实 | 位置 |
| --- | --- | --- |
| 索引库 schema | 仅 5 表：`song_lyrics` / `lyric_tokens` / `line_token_cache` / `song_state` / `song_subtitles`；`ensureSchema` 幂等 `CREATE IF NOT EXISTS` + 幂等 ALTER | `packages/indexer/src/index.ts:1258-1406` |
| rebuild | **枚举式 DELETE** 四表（有保护名单分支）；不清 `line_token_cache`；新表天然存活 | `packages/indexer/src/index.ts:300-347` |
| 写路径 | 两阶段入库：`parseLrcWithStats → readLineTokenCache → tokenizeFallback → buildRecordsFromTokens → upsertWithDb`；`media_kind` 由 songId 前缀推出 | `index.ts:653-877` |
| enrich | 扫 `song_lyrics` 全表、无文件依赖、可重复调用（只处理未缓存文本） | `index.ts:1107-1247` |
| 查询面 | `searchAny` / `wordStats` 只 JOIN `lyric_tokens + song_lyrics`；`/api/songs` 走 `song_state`（本地语义 + 文件夹树消费） | `packages/search/src/index.ts:126-151, 359-375`；`mediaHandlers.ts:325-370` |
| 播放 | 单点 URL 规则 `getSongAudioUrl`（全局 / 影子 / 五十音共用）；`/api/audio-file` 有 Range/206 模板；队列从搜索结果摊平、标题由 songId 反解析 | `renderer/utils/audioUrl.ts:10-11`；`mediaHandlers.ts:32-94`；`usePlaybackQueue.ts:21-29` |
| 搜索响应 | `GroupedSearchResult` 只有 songId/mediaKind/hits（**无标题**） | `shared/types/search.ts:29-34` |
| 任务模型 | `indexTaskRunner` 单飞 + 抢占（仅 index/rebuild 可抢 backfill/enrich）；worker 四类 mode；主进程与 worker 同 pid、取消走 terminate + 强制释放自有锁 | `indexTaskRunner.ts:64-163`；`workers/indexWorker.ts:22,97-160` |
| 导入（0.40.0） | `music-import`（Meting 唯一引用点）+ `importService`（单飞/预览缓存/取消）+ `/api/import/*` + `ImportView`；Meting 已证实有 `pic()`，格式化曲目含 `pic_id` | `packages/music-import/src/*`；`importService.ts` |
| 曲库版本 | `libraryEvents.emitLibraryUpdated(reason)` → IPC 事件 + `/api/library-revision` 双通道；renderer 派生缓存按版本失效 | `libraryEvents.ts:29-43`；`apiServer.ts:397-402` |

## 2. 现有 SQLite 数据模型是否足够 —— 结论：**需要最小必要扩展**

- 足够的部分：`song_lyrics / lyric_tokens` 是**全部查询面的唯一依赖**，且 `enrichTokens`/`searchAny`/`wordStats` 对「行的来源」零假设 ⇒ 远程歌词只要成为这两张表里的行，搜索/词频/上下文/五十音全部零改动可用。
- 不足的部分（必须扩展，且只扩展这三处）：
  1. **没有远程目录承载**：新增 `remote_playlists` / `remote_tracks` / `remote_playlist_tracks` 三张**用户数据表**（ADR-0011 分层债的兑现点）。
  2. **`song_state` 不能承载远程行**（`text_path/media_path NOT NULL` + 语义是磁盘文件 + `/api/songs` 与文件夹树消费它）⇒ 远程元数据一律由 `remote_tracks` 回答，`/api/songs` 不改。
  3. **rebuild 会清 `song_lyrics`** ⇒ 远程歌词投影必须可幂等再生（`reproject` 任务，收尾链先于 enrich）。
- 明确**不做**的扩展：不改 `song_state` 列、不加 `media_kind` 新值、不动 `song_lyrics/lyric_tokens` 结构、不建第二个数据库。

### 新增 DDL（落 `@okashi/indexer` 的 `ensureSchema`，与既有表同点收敛）

```sql
CREATE TABLE IF NOT EXISTS remote_playlists (
  id INTEGER PRIMARY KEY,
  provider TEXT NOT NULL,                 -- 'netease'
  external_playlist_id TEXT NOT NULL,
  name TEXT NOT NULL,
  cover_url TEXT,
  description TEXT,
  source_url TEXT,
  last_synced_at INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  UNIQUE (provider, external_playlist_id)
);

CREATE TABLE IF NOT EXISTS remote_tracks (
  song_id TEXT PRIMARY KEY,               -- remote:<provider>:<externalId>
  provider TEXT NOT NULL,
  external_id TEXT NOT NULL,
  title TEXT NOT NULL,
  artists_json TEXT NOT NULL DEFAULT '[]',
  album TEXT,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  pic_id TEXT,                            -- 封面身份（运行时解析，不存图片 URL）
  playable INTEGER NOT NULL DEFAULT 1,    -- 平台侧可取源标记
  unplayable_reason TEXT,
  source_provider TEXT,                   -- 实际取源命中平台（换源后与 provider 不同）
  source_id TEXT,                         -- 取源命中的平台曲目 id
  lyric_lrc TEXT,                         -- 权威歌词文本（合并译文后的 LRC）
  lyric_state TEXT NOT NULL DEFAULT 'missing',  -- 'ok' | 'missing' | 'untimed'
  local_song_id TEXT,                     -- 下载为本地后的本地 songId（相对路径）
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_remote_tracks_provider_external ON remote_tracks(provider, external_id);

CREATE TABLE IF NOT EXISTS remote_playlist_tracks (
  playlist_id INTEGER NOT NULL,
  song_id TEXT NOT NULL,
  position INTEGER NOT NULL,
  PRIMARY KEY (playlist_id, song_id)
);
```

**rebuild 行为**：不动这三张表（枚举式 DELETE 的天然性质，加相测试钉住）。**投影退役/重建**走显式删除 / `reproject`，不依赖前缀豁免。

## 3. LocalTrack / RemoteTrack 统一模型

- **songId 命名空间**（`@okashi/core` 单一来源）：`remote:<provider>:<externalId>`；`REMOTE_SONG_ID_PREFIX` / `isRemoteSongId` / `parseRemoteSongId`。`mediaKindOfSongId` 对 `remote:` 天然返回 `'audio'`（`upsertWithDb` 的 `media_kind` 推导无需改）；`stripMediaPrefix` 语义不动。
- **统一发生在「歌词/搜索数据模型」层，不发生在「曲库条目」层**：本地条目 = `song_state` 行（路径身份），远程条目 = `remote_tracks` 行（provider 身份）；两者在 `song_lyrics/lyric_tokens`（搜索语料）与播放器（`getSongAudioUrl` 分流）两处汇合。这就是「不建平行 Song/Lyrics/Search 真相」的落点。
- **四状态共存**（同一 `remote_tracks` 行）：① 有本地歌词（`lyric_lrc` 投影存在）；② 在线可播（`playable` + 取源可解析）；③ 有播放缓存（批 2，缓存文件存在）；④ 已下载为本地（`local_song_id` 非空）。状态由「投影是否存在 / 缓存文件是否存在 / local_song_id 是否存在」**推导**，不新增状态列。
- **展示元数据**：`GroupedSearchResult` 增 `origin: 'local' | 'remote'`、`displayTitle?`、`displayArtist?`（本地条目由主进程沿用 `stripMediaPrefix + parseSongIdFallback` 派生，行为逐字不变；远程条目从 `remote_tracks` 批量解析）。队列 `QueueEntry.songTitle` 改从 `displayTitle` 取（本地回退不变）。

## 4. 在线歌词如何接入现有搜索体系

单一路径，零第二实现：

```
在线导入任务（worker）
  ├─ music-import 拉歌单 + 逐曲：resolveTrackSource（取源/换源）+ 歌词链（平台→换源平台→LRCLIB）
  ├─ indexer.upsertRemotePlaylist / upsertRemoteTrack（逐曲落库：含 lyric_lrc / 取源结果 / 能力标记）
  ├─ indexer.projectRemoteTrack(songId)（逐曲投影：立即可搜 —— 兜底 token）
  └─ finalize（成员与顺序落库 + 孤儿清理）
        ↓ 完成后触发既有后台链 enrich（换真 token，词频/注音口径生效）
重建（rebuild 收尾链）: rebuild → reproject（indexer.reprojectRemoteLyrics）→ enrich
下载为本地（批 2）: 落盘成功后 retireRemoteProjection(songId)（避免双身份）
```

- **投影实现**（`@okashi/indexer` 内，复用私有管线）：`parseLrcWithStats(lrc, songId)` → 逐行 `lineTokenKey` + `readLineTokenCache` 命中复用 / 未命中 `tokenizeFallback`（`detectSongPrimaryLanguage` 决定行级路由）→ `buildRecordsFromTokens` → `upsertWithDb`。与阶段一入库**同一份代码路径**。
- **幂等**：投影前检查该 songId 是否已有 `song_lyrics` 行；`force`（歌词更新 / 重投影）先删该 songId 的 `lyric_tokens`（按 lyric_id）与 `song_lyrics` 再写。
- **纯文本歌词**：`lyric_state='untimed'`、不投影、UI 显式「✗（无时间轴）」。
- **歌词更新**：同步发现歌词由缺失变可用 → upsert 文本 + `force` 重投影；已有歌词**不自动覆盖**（Q11）。

## 5. 数据流

- **播放**：`useAudioPlayer.playResult(hit)` → `getSongAudioUrl(songId)` 分流 → `/api/remote-audio?songId=`（main）→ ① 缓存命中（批 2）本地文件 Range 流式；② 未命中 → `remotePlaybackService.resolve(songId)`：进程内 `Map<songId, {url, at}>`（TTL 10min）→ 未命中/过期 → `music-import` 的取源解析（存储的 `source_provider/source_id` 优先 → 原平台 → 换源撞库一次）→ 上游 `fetch(url, {headers: Range})` → 200/206 直通（`Readable.fromWeb` → pipe）；③ 上游 403/404 → 失效缓存 + 重解析一次 → 仍失败 502 显式。请求关闭时 abort 上游。
- **封面**：`coverUrl.ts` 分流 `remote:` → 同端点；`resolveCoverSource` 对 remote 返回 `{kind:'remote', picId}` → handler 调 `remotePlaybackService.resolveCover`（`meting.pic(picId)` + 内存短缓存）→ 代理字节 + `Cache-Control`；`?playlistId=` → `remote_playlists.cover_url` 直通。批 2 落 `data/cache/covers/`。
- **缓存（批 2）**：`remoteAudioCacheService`：key `sha1(songId)`；`data/cache/remote-audio/<hash>.bin` + `<hash>.part`；播放开始后 enqueue（in-flight Map 去重、并发 2）；启动 `cleanupOrphans`（`.part` / 无主文件 / 无文件行）；上限 2 GB、按最后访问 LRU 批删（跳过 pinned = 正在播放的 songId 集合）；有效性校验（Content-Type 白名单 / 首字节 / 大小）；状态经详情响应暴露。与曲库的隔离：目录在扫描根外 + 无 `.lrc` 不满足配对（双保险）。
- **同步（批 2）**：`POST /api/remote-playlists/sync` → `import-online`（sync 模式）→ 成员替换 + 孤儿清理 + 歌词补缺。

## 6. 需要新增 / 修改的文件

### 新增

- `packages/music-import/src/online-runner.ts`：`runOnlineImport(deps, playlist, { onTrack, onProgress, signal })`；导出 `ResolvedOnlineTrack`（track + source 结果 + lyric 文本/状态）。**纯 Node、零 DB**，落库经回调注入。
- `packages/indexer/src/remote.ts`：远程表 DDL、类型、`SqliteIndexer` 的远程方法（实现可内联 class，模块函数被 class 调用）。
- `apps/desktop/src/main/services/remoteLibraryService.ts`：远程目录**读**面（列表 / 详情 / 单曲元数据批量 / 封面引用），SQL 直读 `openIndexRead`。
- `apps/desktop/src/main/services/remotePlaybackService.ts`：直链解析（TTL 缓存 + 单飞）、`/api/remote-audio` 代理数据源、封面解析、（批 2）缓存编排接入。
- `apps/desktop/src/main/handlers/remoteHandlers.ts`：`/api/remote-playlists*`（transport）。
- `apps/desktop/src/renderer/views/PlaylistView.vue` + `composables/useRemotePlaylists.ts`。
- 测试：`packages/indexer/tests/remote-*.test.ts`、`packages/music-import/tests/online-runner.test.ts`、`packages/core/tests/remote-song-id.test.ts`、（desktop）`apps/desktop/tests/remote-handlers.test.mjs`。

### 修改

- `packages/core/src/index.ts`：`remote:` 命名空间常量与解析函数（+注释指向 ADR-0042）。
- `packages/indexer/src/index.ts`：`ensureSchema` 挂远程 DDL；导出远程方法；`rebuild` 不动（加测试钉）。
- `packages/music-import`：`types.ts`（`picId`、`OnlineImportProgress`）、`providers/meting.ts`（`pic()` + 播放直链解析方法 + d.ts 增补）。
- `apps/desktop/src/main/workers/indexWorker.ts`：`IndexWorkerMode` + `import-online` / `reproject` 两个 case（worker 内直调 music-import 与 indexer 远程方法）。
- `apps/desktop/src/main/services/indexTaskRunner.ts`：抢占规则扩展（heavy = index/rebuild/import-online；light = backfill/enrich/reproject；heavy 可抢 light + import-online；import-online 可抢 light）。
- `apps/desktop/src/main/services/libraryIndexer.ts`：`runBackgroundPhase` 增 `includeReproject`（rebuild 路径 true，位于 enrich 前）；导出远程导入完成后的 enrich 触发口。
- `apps/desktop/src/main/services/importService.ts`：`start(mode)` 分派（landing 现状 / online → `startIndexTask('import-online')` + 进度适配）；`isRunning/cancel/status` 合并两态。
- `apps/desktop/src/main/handlers/importHandlers.ts`：`start` 解析 `{mode}`。
- `apps/desktop/src/main/handlers/mediaHandlers.ts`：`/api/cover-file` 增 `remote:` 与 `?playlistId=` 分支（解析器经 wiring 注入）。
- `apps/desktop/src/main/services/searchEngine.ts`：组结果注入 `origin/displayTitle/displayArtist`（远程批量解析）。
- `apps/desktop/src/main/server/apiServer.ts`：挂 `/api/remote-playlists*`、`/api/remote-audio`，wiring 两个新服务。
- `apps/desktop/src/main/services/libraryEvents.ts`：reason 增 `remote-import` / `remote-sync` / `remote-reproject` / `remote-download`。
- `apps/desktop/src/shared/types/search.ts`：`GroupedSearchResult` 扩展；`QueueEntry.songTitle` 来源改注释。
- renderer：`utils/audioUrl.ts`（分流）、`utils/coverUrl.ts`（`playlistId` 变体）、`views/ImportView.vue` + `composables/useImport.ts`（模式单选）、`components/SongHitsCard.vue`、`composables/usePlaybackQueue.ts`、`router.ts` / `types/ui.ts` / `useAppNavigation.ts` / `useViewBindings.ts` / `App.vue`（第 9 视图五处注册）、`utils/apiClient.ts`（远程列表/详情方法）。
- 门禁/脚本：`tests/check-app-shell.mjs`（8→9 视图）；`tests/check-prototype-pages-removed.mjs` 同步；（批 2）缓存相关门禁评估。

## 7. 可直接复用（不重写）

`parseLrcWithStats` · `tokenizeFallback` · `lineTokenKey` · `readLineTokenCache` · `buildRecordsFromTokens` · `upsertWithDb` · `enrichTokens` 全链 · `searchAny` / `wordStats` / 命中上下文查询 · `solveAudioExtension`/`downloadFile`/`planImport`（批 2 下载）· `resolveTrackSource` / 歌词链函数（提取为 online-runner 共用）· `importService` 的预览缓存 / 单飞 / 取消形态 · `ImportView` 外壳 · `/api/audio-file` 的 Range 实现模板 · `libraryEvents` / `/api/library-revision` / `useLibraryRevision` 失效链 · `indexTaskRunner` 句柄（取消 / 进度 / 强制释放锁）· `check:architecture` 既有两条导入门禁。

## 8. 契约细节

- `POST /api/import/start` 请求体 `{ mode?: 'landing' | 'online' }`（缺省 `landing`，0.40.0 行为不变）；409/400 语义不变。
- `GET /api/remote-playlists` → `{ playlists: RemotePlaylistSummary[] }`；`GET /api/remote-playlists/detail?id=<rowId>` → `{ playlist, tracks: RemoteTrackItem[] }`（tracks 含 `lyricState` / `playable` / `localSongId` / `origin:'remote'`）。
- `GET /api/remote-audio?songId=`：200/206 字节流；404（未知曲目）；502（解析失败，含原因文本）；支持 Range；`Accept-Ranges: bytes`。
- `GET /api/cover-file?songId=|playlistId=`：远程分支 200（图片字节 + `Cache-Control`）；未命中 404。
- 搜索响应新增字段均为**可选补充字段**（旧消费方不读即无感；本地行为逐字不变）。
- 错误纪律：远程解析/播放/封面的失败一律显式（404/502 + 文案），禁止静默空转（ADR-0011）。

## 9. 测试与验证计划

- 单测（离线、临时库）：remote DDL + 投影/重投影/退役/幂等；rebuild 后 remote_* 行逐行不变 + 投影重建；`remote:` songId 解析；online-runner 的取源/歌词顺序与「无歌词仍入库」；searchEngine 的 displayTitle/origin（本地回退不变）。
- 门禁：`pnpm check:architecture`（含 provider 单一实现 / renderer 零平台域名）；`pnpm check:renderer`；`pnpm check:app-shell -- --cdp`（9 视图 + 控制台零 error）。
- 实机闭环（dev 实例 + 临时库/临时曲库）：导入在线歌单（小样本）→ 搜索命中 → 卡片标题与「在线」标记 → 播放出声（含 seek）→ rebuild 后仍可搜可播；回归：下载模式落盘链路不被破坏。
- 已知限制（写进 change-log）：远程条目无本地 `song-metadata`/`lyrics-metadata`（无文件）；duration 依赖播放流；批 1 无缓存状态列。

## 10. 风险与已定取舍

- 逆向接口腐烂 → 失败显式 + 重解析一次 + 退出即弃的 URL 缓存（不持久化）。
- worker 承担网络 I/O（新增领域）→ 取消语义按 terminate + 逐曲落库；music-import 纯 Node 保证可测。
- 投影与本地行的「双身份」风险 → 下载完成即退役投影（显式删除，不依赖 FK 级联；`PRAGMA foreign_keys` 未启用）。
- `index()` 增量删除只作用于扫描派生 songId → `remote:` 行天然不受影响（加测试钉住）。