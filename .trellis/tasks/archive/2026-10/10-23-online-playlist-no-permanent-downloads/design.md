# Design: 在线歌单停止永久下载与产品定位收口

## 1. 设计结论

保留在线歌单的「元数据 + 歌词投影 + 在线播放 + 自动播放缓存」，删除「永久下载为本地媒体条目」这一产品能力及其全部后端入口。`remote_tracks.local_song_id` 作为兼容字段保留，但不产生新值；索引族回到六类；播放缓存继续作为不可导出的体验设施存在。

## 2. 边界与所有权

### 保留

| 能力 | 所有者 | 说明 |
| --- | --- | --- |
| 在线歌单列表 / 详情 / 同步 / 删除 | `remotePlaylistService` + `/api/remote-playlists*` | 不触碰本地曲库文件 |
| 在线导入 | `importService` + worker `import-online` | 写 `remote_*` 与歌词投影 |
| 在线播放 | `remotePlaybackService` + `/api/remote-audio` | 动态解析直链、Range 直通 |
| 播放缓存 | `remoteAudioCacheService` | `data/cache/remote-audio/`，2 GB LRU，不可导出 |
| 歌词投影 / 重投影 | `packages/indexer` | `remote:` 行是派生数据 |
| 本地落盘导入（landing） | `importService` + `packages/music-import` | 仍可由 API 使用；不属在线歌单详情下载 |

### 删除

| 能力 | 位置 | 处置 |
| --- | --- | --- |
| 在线歌单详情下载按钮 / 进度 | `PlaylistView.vue`、`useRemotePlaylists.ts`、`useViewBindings.ts` | 删除模板、props、事件、状态 |
| renderer 下载 API | `renderer/utils/apiClient.ts` | 删除两个方法 |
| 下载任务生命周期 | `main/services/remoteDownloadService.ts` | 删除文件与引用 |
| 下载 HTTP 路由 | `main/handlers/remoteHandlers.ts`、`apiServer.ts` | 删除 handler 与接线 |
| 下载 worker 分支 | `main/workers/indexWorker.ts`、`libraryIndexer.ts`、`indexTaskRunner.ts` | 删除 mode、参数、摘要、启动函数 |
| 下载共享类型 | `shared/types/remote.ts`、`shared/types/library.ts` | 删除 `RemoteDownloadStatus` / `remote-download` reason；若 reason 被本地事件使用，保留本地语义并只移除远程来源 |
| 下载测试 / 回归项 | `apps/desktop/tests`、`apps/desktop/AGENTS.md` | 删除或改写 |

## 3. 数据流

### 保留：在线播放 + 缓存

```text
PlaylistView
  → SongListPanel(remote)
  → useAudioPlayer / playbackQueue
  → /api/remote-audio?songId=remote:...
  → remotePlaybackService
      → cache hit: openCachedAudio (Range)
      → cache miss: resolvePlaybackUrl → upstream Range
                     + ensureCachedAudio (fire-and-forget)
  → 缓存状态回读：remoteLibraryService.getRemotePlaylistDetail → getCacheStates
```

### 删除：永久下载

```text
（删除前）
PlaylistView
  → /api/remote-playlists/download
  → remoteDownloadService
  → libraryIndexer.startRemoteDownloadTask
  → worker download-remote
  → packages/music-import downloadFile
  → 曲库目录 + .lrc
  → markRemoteDownloaded(local_song_id)
  → 退役 remote: 投影
  → 增量索引

（删除后：链路不存在）
```

## 4. 契约变化

### HTTP

删除：

- `POST /api/remote-playlists/download`
- `GET /api/remote-playlists/download-status`
- `POST /api/remote-playlists/download-cancel`

保留：

- `GET /api/remote-playlists`
- `GET /api/remote-playlists/detail`
- `POST /api/remote-playlists/sync`
- `DELETE /api/remote-playlists`
- `GET /api/remote-audio`
- `GET /api/cover-file`（远程封面分支）

### Worker

`IndexWorkerMode` 删除 `'download-remote'`。`IndexWorkerRequest` 删除 `remoteDownload`。`IndexWorkerSummary` 删除 `RemoteDownloadSummary`。

### Shared types

- 删除 `RemoteDownloadStatus`。
- 删除 `LibraryUpdateReason` 的 `'remote-download'`；若本地导入 / 其他链路仍需要该 reason，改为已有 reason 或新增与本任务无关的本地语义（本任务优先直接删除未使用值）。
- `RemotePlaylistDetailTrack.localSongId` 是否保留：**保留类型字段与读取路径**，避免 schema / API 兼容性返工；UI 不再据此显示「已下载」或下载按钮。

### 数据库

- 不删除 `remote_tracks.local_song_id`。
- 不新增迁移。
- `markRemoteDownloaded` 方法：本任务停止调用；是否删除方法取决于是否有测试 / 历史 API 依赖。建议保留 indexer 方法作为历史兼容，但删除其生产调用与测试中的「下载成功」语义；若保留，注释明确「仅为兼容旧开发库，产品不再产生新值」。
- `remote_tracks` / `remote_playlist_tracks` / `remote_playlists` 表结构不变。

## 5. 取舍

### 选「删能力 + 留缓存」而不是「只藏入口」

只藏 UI 会让 `POST /api/remote-playlists/download` 仍可被脚本、旧前端或未来误接线调用；这不是产品退出，而是入口伪装。删能力才能让“产品不再提供永久下载”成为可验证事实。

### 选「留 `local_song_id`」而不是「同批删列」

项目未发布、理论上可以直接删列；但该列牵涉 `remote.ts`、`remoteLibraryService`、详情类型、投影退役守卫与既有测试。删除它会把「产品能力退出」扩大成「schema 迁移」，增加回归面，却不增加用户价值。保留列、停止写入，是更低风险的最小变更。

### 选「保留 gdstudio 在线取源」而不是「同批清掉」

gdstudio 的「严禁下载」声明与在线播放 / 取源之间仍有残余风险；但本任务的目标是移除永久下载，不是重做在线取源。若同批清掉 gdstudio，VIP / 受限曲的可用率会显著下降，且需要新的 ADR 与产品决策。按推荐方案，先切断永久落盘，并把残余风险显式记录。

### 选「保留 landing API」而不是「一起删」

`landing` 是既有外部歌单落盘导入链路，不属于在线歌单详情的永久下载入口；ADR-0046 已明确保留它。它仍可能被未来入口使用，且其存在不影响“在线歌单不再提供下载”的产品边界。若后续也要移除，另立任务。

## 6. 风险与回滚

| 风险 | 影响 | 缓解 |
| --- | --- | --- |
| 漏删隐藏下载 API | 产品仍可被当作下载器 | 用 `rg` + 直接请求旧端点验收 |
| 误删播放缓存 | 在线播放退化、seek 变慢 | 缓存链路零改动；实机验证缓存列与 Range |
| 误删 `packages/music-import.downloadFile` | 落盘导入断裂 | 只删 `download-remote` 调用，不删包级原语 |
| 误删 `local_song_id` 列 | 旧开发库 / 投影守卫回归 | 不做 schema 删除；保留读取与守卫 |
| 删除下载测试后留下空壳 | 质量门禁假绿 | 同步删除测试文件或改写为“下载不存在”断言 |
| gdstudio 残余风险被误读为已合规 | 未来决策失真 | ADR 明确写“已知残余风险，不宣称合规” |

回滚策略：本任务以删除为主，回滚 = revert 本任务提交。由于不做 schema 迁移、不删用户数据、不删缓存，回滚不涉及数据恢复。

## 7. 验证矩阵

| 层 | 命令 / 方法 | 通过判据 |
| --- | --- | --- |
| 静态架构 | `pnpm check:architecture` | 七条门禁全绿 |
| 类型 / 构建 | `pnpm --filter @okashi/desktop build` | 无类型 / 构建错误 |
| renderer 回归 | `pnpm check:renderer` | 通过；下载相关测试已同步 |
| 包测试 | `pnpm test` | 全绿 |
| 索引远程回归 | `pnpm --filter @okashi/indexer test` | 投影 / 重投影 / 删除边界全绿 |
| API 负向 | 直接请求旧下载端点 | 404 / 未匹配，不启动任务 |
| 实机正向 | 在线歌单播放 + 缓存 | 可播放、可 seek、缓存列变化 |
| 实机负向 | 在线歌单详情 | 无下载按钮 / 无下载进度 |
