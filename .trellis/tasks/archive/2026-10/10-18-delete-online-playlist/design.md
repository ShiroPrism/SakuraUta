# 设计：删除在线歌单

## 目标与边界

删除在线歌单是**用户数据删除**，不是本地曲库删除。核心不变量：

1. 在线歌单与其成员关系消失；
2. 已下载为本地、或仍被其他歌单引用的远程曲目保留；
3. 只有失去所有引用且未下载的远程曲目才成为孤儿，连同其歌词投影一起删除；
4. 本地音频 / 歌词文件、`song_state`、本地搜索语料与缓存文件都不因删除歌单而被删除。

## 数据模型与现有设施

ADR-0042 的三张用户数据表（`rebuild` 不触碰）：

- `remote_playlists(id, provider, external_playlist_id, ...)`
- `remote_tracks(song_id, ..., local_song_id, ...)`
- `remote_playlist_tracks(playlist_id, song_id, position)`

歌词投影在派生表 `song_lyrics` / `lyric_tokens`（键是 `remote:` songId）。

`packages/indexer/src/remote.ts` 已有可复用行级原语：

- `findOrphanRemoteSongIds(db)`：不属于任何歌单、且 `local_song_id IS NULL`；
- `deleteLyricsForSongIds(db, ids)`：先 `lyric_tokens` 后 `song_lyrics`；
- `deleteRemoteTrackRows(db, ids)`：删远程行。

现有 `SqliteIndexer.finalizeRemotePlaylist()` 已在单事务内做「替换成员 → 找孤儿 → 删投影 → 删行」，但它不删歌单行本身。删除功能补一个同级的行级助手，而不是在 main 里另写一套 SQL。

## 后端设计

### 1. `@okashi/indexer`：新增行级删除助手（唯一 SQL 实现）

`packages/indexer/src/remote.ts` 新增纯函数（接受调用方给的 db 句柄，与既有行级助手同纪律；**不**自己开库、**不**自己取锁）：

```ts
export interface DeleteRemotePlaylistResult {
  deleted: boolean;
  removedTrackIds: string[];
  retainedTrackIds: string[];
}

export function deleteRemotePlaylistRow(db: Database.Database, playlistId: number): DeleteRemotePlaylistResult;
```

行为（调用方负责事务与锁）：

1. 读 `remote_playlists`；不存在 → `{ deleted: false, removedTrackIds: [], retainedTrackIds: [] }`；
2. 取该歌单成员 songIds（**必须在删成员关系之前取**，这是本次引用集合）；
3. `DELETE FROM remote_playlist_tracks WHERE playlist_id = ?`；
4. `DELETE FROM remote_playlists WHERE id = ?`；
5. 对第 2 步的每个 songId 重新判定：
   - 仍被其他歌单引用 → `retainedTrackIds`；
   - 无引用但 `local_song_id` 非空 → `retainedTrackIds`（已下载为本地）；
   - 无引用且未下载 → `removedTrackIds`；
6. 对 `removedTrackIds` 调 `deleteLyricsForSongIds` + `deleteRemoteTrackRows`；
7. 返回结果。

判定顺序固定为「其他歌单引用 > 已下载 > 孤儿」：先删成员关系再判定，保证「共有曲目」与「已下载曲目」都不会被误删。库内 `foreign_keys` 未启用，故显式先删成员、再删歌单，不留悬空行。

`packages/indexer/src/index.ts` 把该助手与结果类型加入公开面（**本包唯一新增的写侧导出**），理由写进导出注释：桌面端删除用例必须复用这份 SQL，不得在 main 里重写「删成员 / 判孤儿 / 删投影」；文件头「写路径不导出」的说明随之改为「写路径以 `SqliteIndexer` 方法为主，用户数据表的行级删除助手因 main 侧短写需要单独导出」。

### 2. main 侧用例：短写 + 唯一写锁

新增 `apps/desktop/src/main/services/remotePlaylistService.ts`（与 `remoteDownloadService.ts` 同形制：预校验同步返回，写入就地完成）：

```ts
export type DeleteRemotePlaylistOutcome =
  | { ok: true; removedTracks: number; retainedTracks: number }
  | { ok: false; code: 'not_found' | 'busy' | 'locked' | 'failed'; message: string };

export async function deleteRemotePlaylist(input: {
  dbPath: string;
  playlistRowId: number;
}): Promise<DeleteRemotePlaylistOutcome>;
```

实现顺序：

1. **忙判定取后端真值**（同步可读，不依赖 renderer 缓存）：`importService.isRunning()` / `remoteDownloadService.isRunning()` / `getCurrentIndexTask() !== null` 任一为真 → `busy`（覆盖 landing 与 online 导入、下载启动窗口、索引族全部七类任务）；
2. 预检歌单存在：`getRemotePlaylistDetail(dbPath, id)` 为 `null` → `not_found`（只读连接，不写库）；
3. 写入：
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
4. `IndexWriteLockedError` → `locked`（**显式上抛，不得吞成「没有变更」**，与 `@okashi/search` 的 `SearchQueryError` 同纪律）；
5. 成功且 `deleted === true` 后 `emitLibraryUpdated('remote-delete')`，让搜索 / 词频 / 五十音等派生数据失效刷新；
6. 其它异常 → `failed` 并保留原始 message。

**为什么不做成第八类 worker 任务**：删除是一次没有网络 I/O 的短事务，不需要进度、取消或抢占语义；`indexTaskRunner` 的族清单由 ADR-0042 固定为七类，新增第八类属于「无 ADR 依据的抽象」。本方案只用既有三件纪律：连接走 `indexDb.openIndexWrite`（ADR-0038 决策 2 的短写态）、跨进程互斥走 `@okashi/indexer` 的 `withIndexWriteLock`（唯一锁协议）、SQL 走 `remote.ts`（唯一实现）。阻塞窗口与既有 `song_state` 短写同级（`songLibraryService.updateDurationSec` 同样在 main 直写）。

取锁后若发现持有者是**本进程的 worker 线程**（pid 相同、线程不同），`withIndexWriteLock` 同样拒绝；因此第 1 步的忙判定与第 3 步的锁是两层互补保护，不是冗余。

### 3. HTTP 端点

`main/handlers/remoteHandlers.ts` 新增纯 transport（只做参数校验 / 状态码 / 写响应）：

```
DELETE /api/remote-playlists?id=<rowId>
```

| 状态码 | 条件 | 响应体 |
| --- | --- | --- |
| 200 | 删除成功 | `{ deleted: true, removedTracks, retainedTracks }` |
| 400 | id 缺失或非法 | `{ error }` |
| 404 | 歌单不存在 | `{ error }` |
| 409 | 导入 / 同步 / 下载 / 索引族任务在跑 | `{ error }` |
| 423 | 索引库写锁被其他进程持有 | `{ error }` |
| 500 | 未预期错误 | `{ error }` |

用 query 参数而非请求体：DELETE 语义最直接，`utils/apiClient.ts` 已有 `apiDelete`。`RemotePlaylistHandlerContext` 增 `deletePlaylist`，由 `apiServer.ts` 注入；挂载顺序放在 detail 之后、sync 之前。

`main/handlers/*` 只做 transport，用例在 service —— 不新增 `main/usecases/*` 文件（ADR-0038 决策 4 明确 usecases 只三处，不得扩成通用分层）。

### 4. Renderer 状态与交互

**`useRemotePlaylists.ts`** 新增：

```ts
const isDeleting = ref(false);
const deleteError = ref('');
async function deletePlaylist(playlistId: number): Promise<boolean>;
```

流程：

1. 记下删除前的列表下标（`playlists.findIndex(rowId === id)`）；
2. `apiDelete('/api/remote-playlists?id=...')`；
3. 成功后 `await loadList()`；
4. 列表非空 → 选相邻项（`min(下标, 新长度 - 1)`，即优先原位置后一项、否则前一项），经 `options.selectPlaylist(nextId)` 写路由 query 并 `await loadDetail(nextId)`；
5. 列表为空 → 清 `detail`，并调用 `options.selectPlaylist(null)` 清掉路由中已失效的 `?id=`（裸 `#/playlists` 仍保持裸）；
6. `okashi:playlist-selection` 记忆若指向已删 id，`resolveSelection` 自然回落，不需要特判；
7. 失败：置 `deleteError`，**不改变当前选中与详情**。

删除期间不阻塞 `loadDetail`：`isDeleting` 只用于按钮禁用与防重复提交；`busy = isDeleting || isSyncing || downloadRunning` 供同步 / 下载 / 删除三个按钮共用。

**`useOnlinePlaylistEntry.ts`** 承接确认弹窗的编排（它是既有弹窗互斥的 owner）：

- 新增 `isDeleteDialogOpen`、`openDeleteDialog()`、`closeDeleteDialog()`；
- `isAnyDialogOpen` 纳入它 —— 确认弹窗打开时右下任务浮层不出现（沿用「弹窗打开时进度只在弹窗内」的既有纪律）；
- 打开删除弹窗时关掉登录 / 导入弹窗，不做三模态叠加。

**`PlaylistView.vue`**：

- 详情头部操作区新增「删除」按钮（`detail` 存在时才渲染），低强调破坏性样式（`variant="secondary"` + `text-[var(--ok-danger)]`），不抢「添加在线歌单」这个唯一品牌 CTA；
- 点击 → `DeleteOnlinePlaylistDialog.vue`：展示歌单名、影响说明（**明确写「只移除在线歌单记录，已下载到本地的歌曲文件不会被删除」**）、取消 / 删除；确认按钮处理中显示「删除中…」并禁用；
- `aria-label` 含歌单名；`deleteError` 在详情头部下方单行展示，成功后清空。

**绑定与透传**：`useViewBindings.ts` 的 `playlists` case 增 `isDeleting` / `deleteError` / `onDelete` / 删除弹窗开关与回调；`PlaylistView.vue` 的 `Props` 与模板转发同步补齐（组件契约陷阱：绑定表 + View 透传壳 + Panel 三处缺一不可）。

### 5. 交互细节与防错

- 空态不显示删除入口。
- 删除后若正在播放被删歌单的曲目：**不主动停止播放、不清队列**（管理操作不重置播放状态的既有纪律）；远端 URL 失效由既有播放错误路径呈现。若要「删除即停播」，另立决策，本次不做。
- 确认弹窗关闭（取消 / ESC / 点遮罩）不产生任何请求；渲染层不预先乐观清空列表。
- 删除成功后列表与详情各刷新一次，不出现「已删歌单仍可点」的中间态超过一次刷新。

### 6. 与既有任务锁的关系

`getCurrentIndexTask()` 覆盖 index / rebuild / backfill / enrich / reproject / import-online / download-remote；`importService.isRunning()` 覆盖 landing 与在线导入的启动窗口；`remoteDownloadService.isRunning()` 覆盖下载启动窗口。三者都是 main 侧同步真值，因此删除的忙碌判定不依赖 renderer 缓存（与导入锁自愈同一条纪律）。

**不做「自动取消任务后再删除」**：用户可能正在下载大量曲目，隐式取消会产生难以解释的部分结果；明确拒绝、要求等待或显式取消，与既有导入锁的交互一致。

## 测试计划

### 包级（`packages/indexer/tests/remote-project.test.ts`）

直接对 `deleteRemotePlaylistRow` 建库调用（锁与事务由 main 侧取，测试只验行级语义）：

1. 删歌单 A：仅被 A 引用且未下载的曲目 → 行与投影都删；
2. 曲目同时属于 A / B：删 A 后行与投影保留，B 仍可读；
3. 曲目已下载（`local_song_id` 非空）：删 A 后行保留（投影本已退役）；
4. 删不存在的歌单 → `deleted: false`，无任何写入；
5. 删成员关系后 `remote_playlist_tracks` 无悬空行；
6. 删后 `readRemotePlaylistSummaries` 不再含该歌单，其余歌单 `trackCount` 不变。

### 桌面端（`apps/desktop/tests/`）

1. 纯函数 `pickPlaylistAfterDelete`：中间项 / 最后一项 / 唯一项 / 不存在的 id；
2. 结构回归：详情头部含删除入口；确认弹窗含歌单名与「已下载不会删除」文案；`isDeleting` 同时禁用同步 / 下载 / 删除；
3. 删除弹窗纳入 `isAnyDialogOpen` 的互斥（任务浮层不在确认弹窗上出现）。

### 实机（Electron dev + CDP）

1. 多歌单：删中间项 → 自动选后一项；删最后一项 → 选前一项；删唯一项 → 空态；
2. 含已下载曲目的歌单：删除后本地文件仍在「歌曲」页可播放，搜索仍命中本地曲目；
3. A / B 共有曲目：删 A 后 B 详情仍完整，搜索仍命中；
4. 导入 / 同步 / 下载运行中删除 → 409 提示且任务继续；
5. 删除后重启应用，列表不复活；
6. 取消确认弹窗 → 后端无请求（后端日志 / CDP 网络面板）。

## 风险与取舍

- **硬删除而非软删除**：项目未发布，用户数据可由重新导入重建；软删除会让 `deleted_at` 过滤散布到所有读路径，收益不足。
- **不删缓存文件**：缓存是体验设施（`data/cache/`，非曲库），启动维护与 LRU 已能回收；同步删文件会让删除变成潜在的慢 I/O，还可能删掉正在播放的缓存。删除后该 songId 不再是远程曲目，读取 / 播放自然失效。
- **不取消任务、不抢占**：与既有导入锁一致，避免隐式中断用户任务。
- **不做第八类 worker 任务**：短事务、无进度、无网络 I/O；新增族成员需要先修订 ADR-0042 的族清单。
- **删除当前播放曲目不停播**：见 §5。
- **删除是不可逆操作**：失败路径一律保留列表与详情，绝不静默重试。

## 文档与规范

- ADR-0042 增加修订注记：删除在线歌单的语义、孤儿清理口径、以及「main 短写 + 唯一锁」的落地形态。
- `apps/desktop/AGENTS.md` §在线歌单回归清单补一条删除回归。
- `.trellis/spec/frontend/index.md` 歌单词条补删除入口与「不删本地文件」边界。
- `change-log/0.50.0.md` 记录功能与验证。
