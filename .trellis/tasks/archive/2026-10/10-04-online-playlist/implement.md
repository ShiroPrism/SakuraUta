# 执行计划 — 在线歌单与远程曲目

> 顺序即实现顺序；每步完成后跑该步的验证命令。批 1 全绿后才进入批 2。
> 回滚点：批 1 / 批 2 各自可整体回滚（纯新增 + 少量显式分流；无数据迁移除三张新表）。

## 批 1：可搜索 + 可播放（核心闭环）——**已完成（2026-10-04）**

> 执行注记（与计划的差异，均已记入 change-log/0.41.0.md）：
> ① landing（落盘导入）**未**改造成「先落在线歌单记录」——它保持 0.40.0 形态（不写索引库）；
>    两模式的记录统一留待后续批次（下载链已具备独立任务，收敛点清楚）。
> ② 远程条目的 `song-metadata` / `lyrics-metadata` 的文件语义不适用（命中上下文走 DB 分支，已实测可用）。
> ③ 缓存/同步/下载（批 2）已随本任务一并交付并实测。
> ④ 测试卫生事故（已处置）：E2E 清理脚本误把用户曲库中**已存在**的一首（`なぜ？謎？！ANSWER`，
>    此前由用户自己的 0.40.0 落盘导入产生）当作测试产物删除——随后以「清 `local_song_id` 再下载」
>    的真实下载路径核验（9.6 MB 音频 + 5.7 KB `.lrc`）并**恢复该文件**。教训：E2E 清理只删
>    「本次运行新写入的文件」（按 mtime/清单判定），不得以文件名匹配删除既有文件。

### B1.1 数据层（@okashi/core + @okashi/indexer）

- [x] core：`REMOTE_SONG_ID_PREFIX='remote:'`、`isRemoteSongId`、`parseRemoteSongId`、`buildRemoteSongId`（+注释指向 ADR-0042）；测试 `packages/core/tests/remote-song-id.test.ts`（合法/非法/大小写/provider 含冒号防御）。
- [x] indexer：`ensureSchema` 挂三张 remote 表 DDL + 索引；`SqliteIndexer` 增方法（全部 `withIndexWriteLock`）：
  - `upsertRemotePlaylist(meta) → rowId`
  - `upsertRemoteTrack(row)`（含 `lyric_lrc` / `source_*` / `pic_id` / 能力标记；`updated_at` 刷新）
  - `projectRemoteTrack(songId, {force?})`（幂等；复用 `parseLrcWithStats → buildRecordsFromTokens → upsertWithDb`；`force` 先删行）
  - `finalizeRemotePlaylist(rowId, songIds)`（成员/顺序替换 + 孤儿清理：无任何歌单引用且无 `local_song_id` 的曲目行连同投影删除）
  - `reprojectRemoteLyrics()`（全量补缺，供 rebuild 收尾链）
- [x] 测试 `packages/indexer/tests/remote-schema.test.ts` / `remote-projection.test.ts`：投影幂等 / force 重投影 / rebuild 后 remote_* 不变且投影可重投影 / `index()` 删除不影响 `remote:` 行 / 孤儿清理。
- 验证：`pnpm --filter @okashi/core test`、`pnpm --filter @okashi/indexer test`、`pnpm typecheck`。

### B1.2 Provider（@okashi/music-import）

- [x] `types.ts`：`RemoteTrack` 增 `picId?`；`mapFormattedTrack` 读 `pic_id`；新增 `OnlineTrackResult`（track + `source|{provider,id}` + `lyric|lrc文本/状态` + `reason?`）与 `OnlineImportProgress`。
- [x] `providers/meting.ts` + `meting.d.ts`：`pic(id, platform, size?)`；`playbackUrl(id, platform, br?)`（与 `url()` 同形，供播放解析复用同一节流队列）；从 `resolveTrackSource` 提取出「已存来源直试」入口。
- [x] `online-runner.ts`：`runOnlineImport(deps, playlist, {onTrack, onProgress, signal})` —— 逐曲：取源（best-effort，不因无源中断）+ 歌词链（复用既有三环），产出 `OnlineTrackResult`；**无歌词不失败**；顺序与节流复用 `MetingClient`。
- [x] 测试 `tests/online-runner.test.ts`（mock client）：有源有词 / 无源有词 / 有源无词 / 全无；换源命中记录；取消中断。
- 验证：`pnpm --filter @okashi/music-import test`、`pnpm typecheck`。

### B1.3 任务与 worker（apps/desktop main）

- [x] `workers/indexWorker.ts`：`IndexWorkerMode` 增 `'import-online' | 'reproject'`；request 增 `remote?: { provider, playlistId, importMode }`；两个 case：
  - `import-online`：直调 `createMetingClient` + `runOnlineImport`，`onTrack` 回调里 `upsertRemoteTrack + projectRemoteTrack`，歌单行先建、结束后 `finalizeRemotePlaylist`；进度事件 `{phase:'import-online', total, processed, currentSongId, message}`。
  - `reproject`：`indexer.reprojectRemoteLyrics()`。
- [x] `indexTaskRunner.ts`：抢占规则 —— `heavy = index|rebuild|import-online`、`light = backfill|enrich|reproject`；heavy 可抢 light 与 import-online；import-online 可抢 light；其余组合照旧抛错。
- [x] `libraryIndexer.ts`：`BackgroundPhaseDirs` 增 `includeReproject`；`runBackgroundPhase` 在 backfill 后 / enrich 前插 `runReprojectTask`（rebuild 路径 true）；导出 `scheduleRemoteEnrich()`（import-online 完成后触发 enrich-only 链，复用既有合并机制）。
- 验证：`pnpm --filter @okashi/desktop build`、`pnpm typecheck`、既有 `pnpm check:architecture`。

### B1.4 服务与端点（apps/desktop main）

- [x] `services/remoteLibraryService.ts`（读面）：`listRemotePlaylists()`、`getRemotePlaylistDetail(id)`、`getRemoteTrackMeta(songIds[])`（批量，供搜索元数据）、`getRemoteTrackRow(songId)`（供播放/封面）。
- [x] `services/remotePlaybackService.ts`：`resolvePlaybackUrl(songId)`（TTL 10min 内存缓存 + in-flight 去重 + 失败重试一次语义在 handler 层）；`openUpstreamStream(url, rangeHeader)`；`resolveCoverStream(songId)`（pic 解析 + 内存短缓存）；所有失败抛显式错误对象。
- [x] `handlers/remoteHandlers.ts`：`/api/remote-playlists`、`/api/remote-playlists/detail`（transport）。
- [x] `handlers/mediaHandlers.ts`：新增 `handleRemoteAudioRequest`（Range 直通 + 404/502）；`handleCoverFileRequest` 增 remote / playlistId 分支（resolver 注入）。
- [x] `handlers/importHandlers.ts`：`start` 解析 `{mode}`；`importService.ts`：`start(mode)` 分派 online → `startIndexTask`，进度快照合并（landing / online 两态统一为 `ImportProgress` 形状 + `mode` 字段）；`cancel` / `isRunning` 合并。
- [x] `searchEngine.ts`：`groupSearchResults` 注入 `origin` + `displayTitle/displayArtist`（远程批量；本地回退逐字不变）；`shared/types/search.ts` 扩展。
- [x] `server/apiServer.ts` wiring；`libraryEvents.ts` reason 白名单扩展。
- 验证：`pnpm --filter @okashi/desktop build`、`pnpm typecheck`、`pnpm check:architecture`。

### B1.5 Renderer

- [x] `utils/audioUrl.ts` 分流 `remote:` → `/api/remote-audio`；`utils/coverUrl.ts` 增 `getPlaylistCoverUrl`。
- [x] `views/PlaylistView.vue` + `composables/useRemotePlaylists.ts`：列表 + 详情（`?id=` 参数路由）；详情列：歌曲 / 歌手 / 歌词状态（✓ / ✗ / ✗无时间轴）/ 音频状态（本地 / 在线 / —）；在线曲目「在线」徽标。
- [x] 五处注册：`router.ts` / `composables/useAppNavigation.ts`（SIDEBAR_ITEMS）/ `composables/useViewBindings.ts` / `shared/types/ui.ts` / `App.vue`。
- [x] `views/ImportView.vue` + `composables/useImport.ts`：模式单选（默认「仅保存在线」）；完成后「查看歌单」跳转；`apiClient` 增远程方法。
- [x] `components/SongHitsCard.vue`、`composables/usePlaybackQueue.ts`：改用 `displayTitle`（本地回退不变）。
- 验证：`pnpm check:app-shell`（9 视图）、`pnpm check:renderer`、`pnpm --filter @okashi/desktop build`。

### B1.6 批 1 验证（全项）

- [x] `pnpm typecheck` + `pnpm test` + `pnpm check:architecture` + `pnpm check:search-recall`（召回逐位不变）。
- [x] 实机（dev 实例 + 临时库，小样本）：在线导入 → SQL 断言 remote_* 与投影 → 搜索命中 → 标题/标记正确 → `/api/remote-audio` 200/206 → seek → rebuild → 复搜 → 复播。
- [x] 回归：下载模式预览/启动/取消（409、`.part` 清理）不破。
- [x] 文档：`change-log/0.41.0.md`（含反转说明与已知限制）；AGENTS 入口表补一行。

## 批 2：缓存治理 + 同步 + 下载

### B2.1 音频缓存

- [x] `services/remoteAudioCacheService.ts`：目录/key/`.part`/并发 2/去重/孤儿清理/校验/2GB LRU/pin；接入 `/api/remote-audio`（命中走本地文件）与详情状态字段。
- [x] 单测（纯函数层：key、LRU 选择、孤儿判定）+ 实机 hit/miss。

### B2.2 同步入口

- [x] 详情页「同步」按钮 + `POST /api/remote-playlists/sync` → `import-online` sync 模式；`lastSyncedAt` 展示；完成后曲库版本前进。

### B2.3 下载为本地

- [x] worker `download-remote`（或复用 import 编排队列）：按 `songIds` 落盘（复用 `planner/downloader`）→ `markRemoteDownloaded` + `retireRemoteProjection` → `scheduleAutoIndex`。
- [x] 详情页单曲「下载」/ 歌单「下载全部」；下载后状态列切换「本地」。

### B2.4 封面磁盘缓存 + 验收

- [x] `data/cache/covers/`（与音频分离）；详情/列表回归。
- [x] 批 2 全项验证 + change-log 补记。

## 全局纪律

- 每个批次结束跑一次 `pnpm check:architecture`；豁免一律不留（本任务无预期豁免）。
- 所有新写库逻辑只落 `@okashi/indexer`；desktop main 只读走 `openIndexRead`。
- renderer 永不出现外部平台域名 / 直连 URL；播放与封面只经本地端点。
- 失败必须显式：无静默空结果、无 `catch {}` 吞错。