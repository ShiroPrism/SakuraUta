# 在线歌单删除后刷新搜索结果

## Goal

删除在线歌单后，搜索页立即移除该歌单已删除曲目的远程命中；用户不需要手动重新搜索。
播放队列与当前播放曲目**不因管理动作被重置**（ADR-0042 既有边界）。

## Background

### 已确认事实

1. 删除已正确清理后端数据：
   - `packages/indexer/src/remote.ts` 的 `deleteRemotePlaylistRow` 删除歌单行、成员关系、
     本次失去全部引用且未本地化的 `remote_tracks`，并同事务删除对应
     `song_lyrics` / `lyric_tokens` 投影；
   - 仍被其他歌单引用或已本地化的曲目保留。
2. 删除成功后 `apps/desktop/src/main/services/remotePlaylistService.ts` 调用
   `emitLibraryUpdated('remote-delete')`。
3. 搜索页没有订阅该事件：
   - `apps/desktop/src/renderer/composables/useSearch.ts` 只持有 `results` / `queryMeta`，
     不监听 `library-index-updated`；
   - `useDerivedDataRefresh` 虽然订阅 `library-updated`，但只刷新歌曲列表与词频等派生数据。
4. 因此后端投影已删，旧搜索结果仍留在 renderer 内存中，表现为“删了歌单但搜索里还有旧数据”。

## Requirements

### R1. 删除在线歌单后搜索页自动收敛

- 收到 `library-index-updated` 且 `payload.reason === 'remote-delete'` 时，若搜索页已有
  非空查询词，自动用当前查询词重新执行搜索。
- 重新执行成功后，用新响应**整体替换**旧 `results` / `queryMeta`；不得把新旧结果合并。
- 若刷新后结果为空，显示既有空态「没有找到结果」，不得保留旧卡片。
- 若用户尚未搜索（`hasSearched === false` 或查询词为空），不发起请求。
- 自动刷新失败时保留旧结果并显示既有错误提示；不得静默吞成空结果。

### R2. 不串行化 / 不误写迟到响应

- 自动刷新必须带请求世代号（generation）：旧搜索请求在自动刷新之后返回时，
  必须被丢弃，不能覆盖新结果。
- 用户手动发起新搜索时，也会作废在途的自动刷新结果。
- `isSearching` 的状态写入同样受世代守卫，避免迟到请求把加载态永久置错。

### R3. 刷新后的可见状态

- 自动刷新期间沿用既有 `isSearching` 加载态；不得同时显示旧结果与“正在搜索”。
- 刷新完成后整体替换结果；不保留旧卡片。
- 本任务**不承诺**跨重排保留滚动位置；自动刷新后允许回到结果容器顶部或由浏览器保持当前滚动值，
  但不得出现空白底部或新旧结果混排。

### R4. 播放与队列边界不变

- 删除在线歌单不清空播放队列、不停止当前播放、不改变当前曲目。
- 若正在播放的远程曲目随后取源失败，由既有播放错误路径提示；本任务不新增“删除即停播”。
- 不自动切换当前搜索选中的命中；若选中命中已不存在，右侧面板保持现状直至用户重新选择。

### R5. 范围约束

- 本任务**不做搜索结果分页 / 100 条懒加载**，也不改搜索 API 的响应形状。
- 不新增后端事件、不新增 IPC 通道；复用既有 `library-updated`。
- 不改在线歌单删除的数据库语义或 `remote_*` 表。

## Acceptance Criteria

- [ ] AC1：先搜索出一个来自在线歌单的命中，删除该歌单后无需手动搜索，该命中自动消失。
- [ ] AC2：自动刷新后若仍有其他来源的同词命中，结果正确保留；若全空，显示空态。
- [ ] AC3：自动刷新与手动搜索并发时，最后发起的请求决定最终结果；迟到响应不得回写。
- [ ] AC4：自动刷新不重置播放队列 / 当前播放曲目。
- [ ] AC5：搜索页未搜索或查询词为空时，收到删除事件不发起搜索。
- [ ] AC6：刷新失败保留旧结果并给出错误，不显示误导性的“无结果”。
- [ ] AC7：自动刷新后不出现新旧结果混排或空白底部；不要求保留精确滚动位置。
- [ ] AC8：`pnpm check:renderer`、`pnpm --filter @okashi/desktop typecheck`、
  `pnpm check:architecture` 通过；删除流程既有测试全绿。

## Out of Scope

- 搜索结果每页 100 条、触底加载、虚拟列表。
- 精确滚动位置恢复（`scrollTop` 跨重排保持）。
- 删除歌单时停止播放、清空队列、切换当前曲目或自动选择替代命中。
- 软删除 / `deleted_at` / 删除撤销。
- 新事件总线或新 IPC。

## Open Questions

无阻塞问题。
