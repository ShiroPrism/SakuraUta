# Implement: 在线歌单停止永久下载与产品定位收口

## 执行顺序

### 0. 开工前

- [ ] 确认任务已通过最终规划审阅并执行 `task.py start`。
- [ ] 新建分支 `codex/online-playlist-no-permanent-downloads`。
- [ ] 记录基线：`git status --short`、`pnpm check:architecture`、`pnpm --filter @okashi/desktop build`、`pnpm check:renderer`、`pnpm test`。

### 1. 文档与决策先行

- [ ] 新建 `docs/adr/0050-online-playlist-no-permanent-downloads.md`，记录：
  - 产品定位：本地日语歌词学习工具；
  - 永久下载退出、播放缓存保留；
  - gdstudio 残余风险；
  - 未发布、无迁移；
  - 被否决的「只藏 UI」「删缓存」「删 local_song_id」「删 landing」。
- [ ] 修订 `docs/adr/0042-online-playlist-and-remote-tracks.md`：
  - 决策 1 的「下载全部到本地」改为历史 / 已退出；
  - 决策 7 的索引族七类改回六类；
  - 决策 10 的批 2 去掉下载；
  - 2026-10-18「删除在线歌单」修订注记中的「索引族仍为七类」改为六类；
  - 保留缓存与投影决策。
- [ ] 修订 `docs/adr/0045-netease-account-connection.md`：
  - 删除下载用途；
  - worker cookie 传递只列 `import-online`；
  - 登录态取源只服务播放 / 导入。
- [ ] 修订 `docs/adr/0046-online-playlist-unified-entry.md`：
  - 详情动作只留同步 / 删除；
  - 删除「下载全部 / 逐曲下载」；
  - landing 保留说明不变。
- [ ] 更新 `CONTEXT.md`：
  - 远程曲目四状态去掉「已下载为本地」；
  - 导入只保留「仅保存在线」；
  - 删除「下载为本地」词条或改为历史注记；
  - 保留播放缓存、播放直链、远程投影。
- [ ] 更新 `docs/glossary.md`：
  - 索引族六类；
  - 删除 `download-remote` / 下载为本地词条；
  - 缓存词条明确不可导出；
  - 登录态通道删除下载用途。
- [ ] 更新 `apps/desktop/AGENTS.md`：
  - 在线歌单回归项删除下载；
  - 新增「无下载入口 / 无下载 API / 缓存仍工作」；
  - 索引族七类改六类。

### 2. Renderer 退出

- [ ] `apps/desktop/src/renderer/views/PlaylistView.vue`
  - 删除 `Download` 图标 import；
  - 删除「下载全部」按钮、下载进度条、行尾下载按钮；
  - 删除 `downloadStatus` / `downloadRunning` / `actionBusy` 中的下载部分；
  - 删除 `isDownloadDisabled` / `downloadTitle` / `trackBySongId`（若只服务下载）；
  - 删除 props / events：`downloadStatus`、`onDownloadAll`、`onDownloadSong`。
- [ ] `apps/desktop/src/renderer/composables/useRemotePlaylists.ts`
  - 删除 `RemoteDownloadStatus` import；
  - 删除 `downloadStatus` / `downloadPollTimer` / `pollDownload` / `startDownload` / `downloadAll` / `downloadTrack`；
  - 删除卸载清理中的下载 timer；
  - 删除 return 中的下载成员；
  - 保留 sync / delete / refresh。
- [ ] `apps/desktop/src/renderer/composables/useViewBindings.ts`
  - 删除 `onDownloadAll` / `onDownloadSong` 绑定。
- [ ] `apps/desktop/src/renderer/utils/apiClient.ts`
  - 删除 `remotePlaylistDownload` / `remoteDownloadStatus`；
  - 删除 `RemoteDownloadStatus` import。
- [ ] 检查 `SongListPanel.vue` 的 remote 行操作插槽：无下载按钮后是否仍需要 `#row-action`；若不需要，删除空插槽与相关列宽规则。

### 3. Main / Worker 退出

- [ ] `apps/desktop/src/main/server/apiServer.ts`
  - 删除 `remoteDownloadService` import；
  - 删除 `startDownload` / `getDownloadStatus` / `cancelDownload` 上下文；
  - 删除三个 download handler 调用。
- [ ] `apps/desktop/src/main/handlers/remoteHandlers.ts`
  - 删除 `RemoteDownloadStatus` import；
  - 删除 `handleRemotePlaylistDownloadRequest`、`handleRemoteDownloadStatusRequest`、`handleRemoteDownloadCancelRequest`；
  - 删除 `RemotePlaylistHandlerContext` 中下载成员。
- [ ] 删除 `apps/desktop/src/main/services/remoteDownloadService.ts`。
- [ ] `apps/desktop/src/main/services/remotePlaylistService.ts`
  - 删除 `remoteDownloadService` import 与 busy 判据中的下载项。
- [ ] `apps/desktop/src/main/services/libraryIndexer.ts`
  - 删除 `RemoteDownloadPayload`、`startRemoteDownloadTask`；
  - 删除 `download-remote` 相关注释 / 类型引用。
- [ ] `apps/desktop/src/main/workers/indexWorker.ts`
  - `IndexWorkerMode` 删除 `'download-remote'`；
  - 删除 `RemoteDownloadSummary`、`remoteDownload` 请求字段、`download-remote` case；
  - 删除 `SUPPORTED_PLATFORMS` / `createMetingClient` / `createGdstudioClient` / `createMetingSessionSource` / `planImport` / `resolvePlaybackUrl` / `downloadFile` 等仅被下载分支使用的 import（逐个确认）。
- [ ] `apps/desktop/src/main/services/indexTaskRunner.ts`
  - `REMOTE_HEAVY_KINDS` 删除 `download-remote`；
  - 注释同步。
- [ ] `apps/desktop/src/shared/types/remote.ts`
  - 删除 `RemoteDownloadStatus`；
  - 保留 `localSongId` 字段（兼容读取）。
- [ ] `apps/desktop/src/shared/types/library.ts`
  - 删除 `'remote-download'` reason（确认无其他生产使用）。

### 4. Indexer 兼容处理

- [ ] `packages/indexer/src/index.ts`
  - 保留 `markRemoteDownloaded` 方法；
  - 注释改为「历史兼容 / 产品不再产生新值」；
  - 确认投影退役守卫仍读 `local_song_id`。
- [ ] `packages/indexer/tests/remote-project.test.ts`
  - 保留投影退役 / 不复活测试（它们是守卫回归）；
  - 测试命名与注释从「下载成功」改为「历史已本地化」；
  - 不删除 `local_song_id` 相关断言。
- [ ] 确认 `getRemoteDownloadTracks` 与 `RemoteDownloadTrackPayload` 删除；若无其他调用，删除。

### 5. 测试与门禁

- [ ] 删除或改写 `apps/desktop/tests` 中在线歌单下载相关测试；新增静态断言：
  - `PlaylistView.vue` 不含下载按钮 / 下载文案；
  - `apiClient.ts` 不含 `remotePlaylistDownload` / `remoteDownloadStatus`；
  - `apiServer.ts` 不含 `/api/remote-playlists/download`。
- [ ] 确认 `apps/desktop/tests` 中没有空壳测试或只测已删除功能。
- [ ] 运行：
  - `pnpm check:architecture`
  - `pnpm --filter @okashi/desktop build`
  - `pnpm check:renderer`
  - `pnpm test`
  - `pnpm --filter @okashi/indexer test`
- [ ] 用 `rg` 做残留扫描：
  - `remotePlaylistDownload|remoteDownloadStatus|downloadAll|downloadTrack|onDownloadAll|onDownloadSong|isDownloadDisabled`
  - `download-remote|RemoteDownloadStatus|remoteDownloadService|startRemoteDownloadTask|RemoteDownloadSummary|RemoteDownloadTrackPayload`
  - `/api/remote-playlists/download`
  - 允许命中：ADR 历史修订、change-log、`markRemoteDownloaded` 历史兼容注释、`packages/music-import` 底层下载原语。

### 6. 实机验证

- [ ] 启动 `pnpm dev:desktop`（改 main 后必须重启）。
- [ ] 在线歌单页：选择歌单 → 同步 → 无下载按钮 / 无下载进度。
- [ ] 点击在线曲目 → `/api/remote-audio` 200/206 → 可 seek。
- [ ] 首次播放后详情缓存列变「已缓存」；再次播放命中缓存。
- [ ] 直接请求旧下载端点 → 404 / 未匹配；索引族状态不变。
- [ ] 删除歌单 → 只删歌单 / 成员 / 孤儿远程曲目与投影；缓存与本地文件不受影响。
- [ ] 搜索仍能命中远程歌词投影；重建后 reproject 仍恢复。

### 7. 文档收尾

- [ ] 新增 `change-log/<version>.md`，说明行为变化、迁移影响（无，未发布）、验证结果。
- [ ] 更新 `apps/desktop/AGENTS.md` 与 `packages/AGENTS.md` 中索引族数量。
- [ ] 运行 `git diff --check`。
- [ ] 人工审阅 diff，确认没有误删播放缓存 / landing / gdstudio 在线取源。

## 风险文件

- `apps/desktop/src/main/workers/indexWorker.ts`：下载分支与在线导入共用多个 import，删除时逐个确认。
- `apps/desktop/src/main/services/libraryIndexer.ts`：任务启动函数与后台链相邻，避免误删 reproject / enrich。
- `apps/desktop/src/renderer/views/PlaylistView.vue`：下载按钮与同步 / 删除共用 `actionBusy`，避免同步 / 删除被连带禁用。
- `packages/indexer/src/index.ts`：`markRemoteDownloaded` 与投影退役守卫相邻，保留守卫。
- `apps/desktop/src/main/services/remoteAudioCacheService.ts`：本任务不改；任何改动都应视为越界。

## 回滚点

1. 文档提交后：可单独 revert 文档，不影响代码。
2. renderer 删除后：构建 + 实机确认无下载入口。
3. main / worker 删除后：构建 + API 负向 + 在线播放回归。
4. 全量完成后：统一 revert 本任务提交即可回滚；无 schema 迁移、无数据删除。
