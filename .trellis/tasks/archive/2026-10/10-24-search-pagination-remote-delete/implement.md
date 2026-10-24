# 实施计划：在线歌单删除后刷新搜索结果

## 前置

- [ ] 复核 `prd.md` 与 `design.md`。
- [ ] 跑基线：`pnpm --filter @okashi/desktop test:renderer`、`pnpm check:architecture`。

## 步骤 1：useSearch 世代与自动刷新

- [ ] 引入 `searchGeneration`，所有搜索入口在请求前取新世代。
- [ ] 抽出共用执行函数，支持 `trigger: 'manual' | 'remote-delete'`。
- [ ] 每个 `await` 后写状态前校验世代。
- [ ] 新增 `refreshAfterRemoteDelete()`：无查询/未搜索直接返回；失败保留旧结果；
  成功整体替换；不写搜索历史。
- [ ] 返回 `refreshAfterRemoteDelete` 供组合根注入。

## 步骤 2：事件接线

- [ ] `useDerivedDataRefresh` 的 options 增加 `refreshSearchAfterRemoteDelete`。
- [ ] 在既有 `onLibraryUpdated` 回调中，仅当 `payload.reason === 'remote-delete'`
  调用该刷新回调。
- [ ] `App.vue` 注入 `search.refreshAfterRemoteDelete`。
- [ ] 不新增 IPC / preload / HTTP。

## 步骤 3：测试

- [ ] 新增 `apps/desktop/tests/search-remote-delete-refresh.test.mjs`：
  - 自动刷新替换旧结果；
  - 空结果清空并进入空态；
  - 失败保留旧结果；
  - 迟到响应不覆盖；
  - 不写搜索历史；
  - 无查询不发请求。
- [ ] 事件接线断言：仅 `remote-delete` 触发刷新。
- [ ] `apps/desktop/tests/delete-online-playlist.test.mjs` 全绿。

## 步骤 4：文档

- [ ] 在 `docs/adr/0042-online-playlist-and-remote-tracks.md` 增加修订注记：
  删除后搜索页自动收敛；播放队列/当前播放不重置。
- [ ] 新增 `change-log/0.55.3.md`，记录用户可见变化与验证。
- [ ] 若术语表已有“在线歌单删除”，补充“删除后搜索自动收敛”，不新造术语。

## 步骤 5：全量验证

- [ ] `pnpm --filter @okashi/desktop test:renderer`
- [ ] `pnpm --filter @okashi/desktop typecheck`
- [ ] `pnpm check:architecture`
- [ ] `pnpm --filter @okashi/indexer test`
- [ ] `pnpm --filter @okashi/desktop build`
- [ ] 实机：搜索远程命中 → 删除歌单 → 自动刷新 → 旧命中消失；播放不中断；
  不出现新旧混排；手动搜索与删除事件并发时最后结果正确。

## 回滚点

- 步骤 1–2 可独立回滚；
- 数据库删除语义未改，无迁移回滚。
