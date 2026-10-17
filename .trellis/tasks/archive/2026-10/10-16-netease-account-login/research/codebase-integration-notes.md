# 本仓接线点调研（网易云账号登录的落点与回归面）

> 调研日期：2026-10-16，基线提交 `6b3a30c`（feat: 新增酷狗音乐匿名歌单读取功能及相关工具）
> 内容 = 现有链路事实 + 新功能的插入点 + 回归面。供 design.md / implement.md 引用。

## 1. 三条现有链路（不可改语义，只可加旁路）

### 1.1 取源链 `resolveTrackSource`（`packages/music-import/src/import-runner.ts`）

```
① 原平台直试（仅 playable=true；通道 platform）
② gdstudio（仅 netease；通道 gdstudio；用已有 external_id，无搜索）
③ 换源撞库（SOURCE_FAILOVER_ORDER=['kuwo','kugou']；通道 platform）
失败 → ImportError('no_source', failure.reason = platform_marked > no_match > no_url)
```
- `playable=false`（fee=1/4）时**跳过 ① 直接进 ②**；「试听片段不算成功」靠门禁而非校验。
- 该函数是**导入期与播放期共用**的唯一取源实现（`playback.ts` 头注纪律：「能导入 ⇒ 能播放」不得漂移）。
- 新功能插入点：**在 ① 之前加「登录态通道」段**（仅 netease 且会话可用时）；不删改既有三段。

### 1.2 播放解析链 `resolvePlaybackUrl`（`packages/music-import/src/playback.ts`）

```
① 已存来源直试（sourceProvider+sourceId+channel；gdstudio 必须认 channel）
② 全链 resolveTrackSource
```
- `SourceChannel = 'platform' | 'gdstudio'`（`types.ts`）。落库 `remote_tracks.source_channel TEXT`。
- desktop 侧映射 `asSourceChannel()`（`remotePlaybackService.ts:106`）把未知值收敛为 `null`（旧库兼容）。
- **新通道值 `'netease-session'` 需要三处消费**：`resolvePlaybackUrl` ① 段分支、`asSourceChannel`、`SOURCE_CHANNEL_LABELS`。无 schema 变更（TEXT 列）。

### 1.3 在线播放代理 `/api/remote-audio`（`remotePlaybackService.ts`）

```
缓存命中 → 本地文件流；未命中 → resolvePlaybackCached（TTL 10min + 单飞）→ 上游 Range 直通
 → 403/404 失效重解析一次；播放开始后台入队缓存（ensureCachedAudio）
```
- 客户端单例 `getClient()`（MetingClient，内部 SerialGate 串行）+ `getGdstudio()`。
- **登录态改造点**：`getClient()` 需能取到当前会话（cookie 注入）；`resolvePlaybackCached` 传入 session deps。密码同源：会话失效时必须让 TTL 缓存与单一飞行在途请求也重算——**实现期注意**（如 cookie 变化时清 playbackUrlCache，或把会话版本号并入缓存键）。

## 2. 在线导入链（R3 的复用对象）

```
ImportView → /api/import/*（importService.ts）
  online: startOnlineRun → libraryIndexer.startRemoteImportTask
        → indexTaskRunner → workers/indexWorker.ts [import-online]
             client = createMetingClient(); playlist = await client.playlist(remote.playlistId)
             runOnlineImport(deps, playlist, { onTrack: 落库, knownLyrics })
        → 结束：scheduleRemotePostImportConverge（reproject → enrich 收敛链）
```

关键接线点（全部已核实）：
- `IndexWorkerRequest.remote`（`indexWorker.ts:87-96`）：`{ provider:'netease', playlistId, importMode:'create'|'sync', knownLyrics? }` —— **扩展点**：加 `sessionCookie?` / `playlistKind?`（'public'|'user'|'liked'）。
- worker 内 `case 'import-online'`（`indexWorker.ts:306-`）：`client.playlist(remote.playlistId)` —— 按 kind 分派取歌单。
- `startRemoteImportTask`（`libraryIndexer.ts:629-641`）—— main 侧传参点。
- `startSync(playlistRowId, dbPath)`（`importService.ts:389-410`）—— 读 detail → `startOnlineRun`；**likelist 的 kind 判定与 cookie 亦在此接线**。
- `startOnlineRun`（`importService.ts:299`）：`importMode: 'create'|'sync'`、knownLyrics（同步只补缺）、结束后 `emitLibraryUpdated` + 收敛链。
- 逐曲落库 `onTrack`：`@okashi/indexer` 的 remote 写助手（`remote.ts`）；投影由收敛链统一补（ADR-0042 修订注记）。
- `download-remote`（`libraryIndexer.startRemoteDownloadTask`）：载荷由 main 组装（`remoteLibraryService.getRemoteDownloadTracks`），worker 内**同样**用 `resolveTrackSource`（`indexWorker.ts:424`）——**会话 deps 也要传到这里**，否则「下载为本地」退回匿名链，可能只拿到试听片段（违反 source_channel 纪律）。

## 3. 数据模型（无 schema 变更的设计空间）

`remote_playlists`：`id / provider / external_playlist_id / name / cover_url / description / source_url / last_synced_at / created_at`，`UNIQUE(provider, external_playlist_id)`。
- ⇒ 「我喜欢的音乐」可用合成 id：**`likelist:<uid>`**（TEXT 列，天然容纳；无迁移）。
- ⇒ 用户歌单 = 普通数字 id；**不需要**新增「来源」列（同步时统一「登录则带 cookie、未登录走匿名」，public 歌单两者皆可读）。

`remote_tracks`：`song_id / provider / external_id / title / artists_json / album / duration_ms / pic_id / playable / unplayable_reason / source_provider / source_id / source_channel / lyric_lrc / lyric_state / local_song_id / ...`
- `duration_ms` 可用于完整性判定（size×8 / duration 反推码率）。
- `source_channel TEXT` 容纳 `'netease-session'`（旧读者收敛为 null → 按 platform 行为，**注意**：null→platform 对旧行 OK；但**新写 session 行**必须被新读者识别，旧版本软件读新库会退回 platform 直试——只播 30 秒。升级注意写 change-log）。

投影/播放/缓存：`remote:` songId、`/api/remote-audio`、`data/cache/remote-audio`（2GB LRU、pin）——全部无感知，无需改动。

## 4. 门禁与纪律（新代码必须过）

`pnpm check:architecture`（`tests/check-architecture.mjs` GATES）：
1. `no-child-process`（main 不 spawn）——不新增；
2. `single-db-entry`（索引库连接只从 `indexDb.ts`）——**会话存储不是索引库**（独立文件），OK；
3. `ipc-native-surface-only`——全部走 HTTP，不动 `window.okashi`；
4. `handler-no-db`——新 handler 不碰 better-sqlite3；
5. `single-recall-orchestration`——不涉及；
6. `import-provider-single-implementation`——新 `netease-session.ts` **不得 import @meting/core**（经接口注入，不直接 import）；
7. `renderer-no-external-music-domains`——**⚠️ 关键**：QR 内容含 `music.163.com` ⇒ **QR 图像在 main 生成**，renderer 只收 SVG 字符串（若把 content 交 renderer 拼装，会命中该门禁，并把外部域名带进 renderer）。

其他纪律：
- 「packages/* 不依赖 Electron」：session 客户端必须是纯 Node（cookie 以参数注入，safeStorage 只在 desktop main）。
- 「不新建 package」：能力落 `@okashi/music-import`（provider 层唯一实现的位置）+ `apps/desktop/src/main/services`。
- 产物放置：一次性探针 → `scripts/`（用完删除或转正为 `pnpm probe:*`）；长期断言 → 根 `tests/` 或包内 tests。
- change-log：当前最新 **0.47.0**；本任务预计 **0.48.0**（实现时用数值排序复核）。

## 5. 会话存储候选（desktop 现状）

- `safeStorage`（Electron ^42.4.0）在 main **尚无使用先例**——本任务为首用；`isEncryptionAvailable()` 在 Windows 走 DPAPI。
- `data/` 目录是运行时数据区（`data/settings.json`、`data/okashi.sqlite`、`data/cache/`）；会话文件建议 `data/netease-session.bin`（safeStorage 加密的 JSON），**绝不进 settings.json / localStorage / 日志**。
- workspaceConfig（`services/workspaceConfig.ts`）是路径解析唯一来源——新增数据文件路径解析应落这里（或从其取 data 目录），不要散落。

## 6. UI 接线点

- `ImportView.vue`（365 行）：现有「导入方式」radio（online/landing）+ 链接输入 + 预览/开始；歌单卡片 + 逐曲结果。**账号区块加在这里**（输入卡片之上或独立 section）。
- `useImport.ts`（295 行）：preview/start/cancel/status 轮询；新增账号态 composable（`useNeteaseAccount.ts`？）与它并列，经 `apiClient` 打 `/api/netease-auth/*`。
- `PlaylistView.vue`（230 行）：已有「同步」按钮（`onSync`）+ `isSyncing` —— likelist/用户歌单的同步走既有按钮（无新 UI 或仅提示文案）。
- `apiClient.ts`：新增 netease-auth 系列方法的唯一落点（types 放 `@shared/types/`）。

## 7. 回归面（登录未启用时逐字不变）

- `resolveTrackSource` / `resolvePlaybackUrl` 的**无 session deps 路径**必须与今天行为逐位一致（runner.test.ts / online-runner.test.ts 现有用例即回归锚）。
- `import-online` / `sync` / `download-remote` 的 `remote` 参数缺省（无 sessionCookie/kind）时行为不变。
- renderer 不新增外部域名、不新增 IPC、不新增媒体字节例外。
- 未登录时 `/api/netease-auth/status` 返回 `{loggedIn:false}`，所有账号相关动作返回显式 4xx + 文案，不产生任何副作用。
