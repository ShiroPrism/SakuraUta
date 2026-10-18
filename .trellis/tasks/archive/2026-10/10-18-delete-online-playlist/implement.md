# 执行计划：删除在线歌单

## 前置

- 工作树：当前在 `main`；**不自动创建分支**，除非用户明确要求。
- 任务状态：`task.py start` 前完成本文件与 `design.md` 评审。
- 不改动 `packages/music-import` 的 provider、导入模式与平台 UI 范围。
- 不新增 `main/usecases/*` 文件；用例放 `main/services/remotePlaylistService.ts`。

## S1. 索引层行级删除助手

- [x] `packages/indexer/src/remote.ts`
  - 新增 `DeleteRemotePlaylistResult { deleted, removedTrackIds, retainedTrackIds }`；
  - 新增 `deleteRemotePlaylistRow(db, playlistId)`：
    1. 读 `remote_playlists`，不存在返回 `deleted: false`；
    2. **先捕获该歌单成员 songIds**；
    3. 删 `remote_playlist_tracks`；
    4. 删 `remote_playlists`；
    5. 对捕获的 songIds 重新判定：仍被其他歌单引用 → 保留；`local_song_id` 非空 → 保留；否则为孤儿；
    6. 对孤儿调 `deleteLyricsForSongIds` + `deleteRemoteTrackRows`；
  - 判定顺序固定：仍被其他歌单引用 > `local_song_id` 非空 > 孤儿；
  - **不得**改用全局 `findOrphanRemoteSongIds`（避免误删与本次删除无关的历史孤儿）；
  - 不做锁、不开库、不包事务；由 main 侧负责。
- [x] `packages/indexer/src/index.ts`
  - 导出 `deleteRemotePlaylistRow` 与 `DeleteRemotePlaylistResult`；
  - 修订文件头「写路径不在本导出里」的注释：本助手是 main 侧短写复用的用户数据表行级删除助手；
  - **不**新增 `SqliteIndexer.deleteRemotePlaylist()`。
- [x] `packages/indexer/tests/remote-project.test.ts`
  - 直接对 `deleteRemotePlaylistRow` 建库调用（锁与事务由 main 侧取，测试只验行级语义）；
  - 覆盖 design.md 测试计划 1–6；
  - 复用现有 fixture / `countRemoteLyricRows` / `countRemoteTokenRows` / `readSql`。

**验证**：`pnpm --filter @okashi/indexer test`

## S2. main 用例与 HTTP

- [x] `apps/desktop/src/shared/types/library.ts`
  - `LibraryChangeReason` 补 `'remote-delete'`。
- [x] `apps/desktop/src/main/services/remotePlaylistService.ts`（新文件）
  - `DeleteRemotePlaylistOutcome` 联合类型：`ok` / `not_found` / `busy` / `locked` / `failed`；
  - `deleteRemotePlaylist({ dbPath, playlistRowId })`；
  - 忙判定（后端真值）：`importService.isRunning()` / `remoteDownloadService.isRunning()` / `getCurrentIndexTask() !== null`；
  - 预检存在：`getRemotePlaylistDetail(dbPath, id) === null` → `not_found`；
  - 写入：
    ```ts
    await withIndexWriteLock(dbPath, 'remote-sync', async () => {
      const db = openIndexWrite(dbPath);
      try {
        db.transaction(() => deleteRemotePlaylistRow(db, id)).immediate();
      } finally {
        db.close();
      }
    });
    ```
  - `IndexWriteLockedError` → `locked`（显式上抛，不得吞成删除成功）；
  - 成功且 `deleted === true` → `emitLibraryUpdated('remote-delete')`；
  - 其它异常 → `failed` 并保留原始 message；
  - 不新增第八类 worker 任务。
- [x] `apps/desktop/src/main/handlers/remoteHandlers.ts`
  - 新增 `handleRemotePlaylistDeleteRequest`，匹配 `DELETE /api/remote-playlists?id=<rowId>`；
  - 更新文件头端点表；
  - `RemotePlaylistHandlerContext` 增 `deletePlaylist`；
  - 状态码：200 成功 / 400 非法 id / 404 不存在 / 409 忙 / 423 写锁被占 / 500 未预期错误。
- [x] `apps/desktop/src/main/server/apiServer.ts`
  - 注入 `deletePlaylist`；
  - 在 remote 端点链中挂载 DELETE handler（放在 detail 之后、sync 之前）。

**验证**：`pnpm --filter @okashi/desktop typecheck`

## S3. renderer 状态与绑定

- [x] `apps/desktop/src/renderer/utils/apiClient.ts`
  - 新增 `remotePlaylistDelete(playlistId)`，走 `apiDelete('/api/remote-playlists?id=...')`；
- [x] `apps/desktop/src/renderer/composables/useRemotePlaylists.ts`
  - options 增 `selectPlaylist: (id: number | null) => void`；
  - 新增 `isDeleting`、`deleteError`；
  - 新增 `deletePlaylist(playlistId): Promise<boolean>`：记录位置 → DELETE → `loadList` → 相邻选中 → `loadDetail`；
  - 列表为空时清 `detail` 并 `selectPlaylist(null)` 清路由 query；
  - 失败保留原选中与详情；
  - 返回是否成功，供弹窗在成功后关闭。
- [x] 纯函数 `pickPlaylistAfterDelete` 放 `composables/onlinePlaylistEntry.ts`（或独立 util），便于单测；
- [x] `apps/desktop/src/renderer/App.vue`
  - `useRemotePlaylists` 传入 `selectPlaylist: (id) => nav.navigateToPlaylist(id)`。
- [x] `apps/desktop/src/renderer/composables/useOnlinePlaylistEntry.ts`
  - 新增 `isDeleteDialogOpen`、`openDeleteDialog()`、`closeDeleteDialog()`；
  - `isAnyDialogOpen` 纳入删除弹窗；
  - 打开删除弹窗时关闭登录 / 导入弹窗；
  - `resetView()` 一并关闭删除弹窗。
- [x] `apps/desktop/src/renderer/composables/useViewBindings.ts`
  - playlists case 增 `isDeleting` / `deleteError` / `onDelete` / 删除弹窗开关与回调；
  - 删除动作接到 `playlists.deletePlaylist`。
- [x] `apps/desktop/src/renderer/views/PlaylistView.vue`
  - 详情头部操作区加「删除」按钮（`detail` 存在时才渲染）；
  - 新 `DeleteOnlinePlaylistDialog.vue`（`components/playlists/`）；
  - 空态不显示删除；确认 / 取消 / 处理中状态；
  - 同步 / 下载 / 删除按钮共用 busy 判据：`isDeleting || isSyncing || downloadRunning`；
  - 错误展示与清除；
  - `Props` 与模板转发同步补齐（绑定表 + View 透传壳 + Panel 三处缺一不可）。

**验证**：`pnpm --filter @okashi/desktop typecheck` + `pnpm check:renderer`

## S4. 结构守卫与测试

- [x] `apps/desktop/tests/delete-online-playlist.test.mjs`（新）
  - `pickPlaylistAfterDelete`：中间 / 最后 / 唯一 / 不存在；
  - handler transport 的 400 / 404 / 409 / 423 / 200 状态码与响应形状（用 stub ctx 与环境无关 request/response）；
  - 删除弹窗含歌单名 + “已下载不会删除”文案；
  - `isDeleting` 禁用同步 / 下载 / 删除。
- [x] `apps/desktop/tests/online-playlist-layout.test.mjs`
  - 补删除入口与删除弹窗结构守卫，保持既有断言不回归。
- [x] 既有测试全部不回归。

**验证**：`pnpm check:renderer`

## S5. 文档

- [x] `docs/adr/0042-online-playlist-and-remote-tracks.md` 增加「删除在线歌单」修订注记（删除语义 / 孤儿清理口径 / main 短写 + 唯一锁）；
- [x] `apps/desktop/AGENTS.md` §在线歌单回归清单补删除项；
- [x] `.trellis/spec/frontend/index.md` 歌单词条补删除边界（只删在线记录，不删本地文件）；
- [x] `change-log/0.50.0.md`。

## S6. 全量验证

```powershell
pnpm --filter @okashi/indexer test
pnpm typecheck
pnpm test
pnpm check:renderer
pnpm check:architecture
pnpm --filter @okashi/desktop build
git diff --check
```

实机（Electron dev + CDP）：

1. 多歌单删除中间 / 最后 / 唯一；
2. 已下载曲目所在歌单删除后本地仍可播放；
3. 共有曲目另一歌单仍完整；
4. 导入 / 同步 / 下载运行时删除被拒；
5. 删除后搜索不再命中独有远程曲目；
6. 取消确认无请求。

## 回滚点

- S1 后只影响 indexer 测试，可单独回退；
- S2 后接口可用但 UI 未接，回退 handler 即可；
- S3 后 UI 上线，回退 View / composable 不影响库内已有数据；
- 删除是不可逆的用户数据操作，不在失败时自动重试；错误路径必须保留列表与详情。

## 完成定义

- [x] PRD 验收项全部可复现通过；
- [x] 包级 / renderer / 架构门禁全绿；
- [x] 实机四项核心场景通过；
- [x] 文档与 change-log 同步；
- [x] 任务归档并提交。
