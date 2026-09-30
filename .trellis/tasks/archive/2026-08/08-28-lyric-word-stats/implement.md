# implement.md — 歌词统计功能执行计划

## 执行顺序

### Step 1：packages/search 聚合查询 + 单测

- [ ] `packages/search/src/index.ts`：新增 `WordStatsPosFilter / WordStatsOptions / WordStatEntry / WordStatsResult` 类型与 `SqliteSearchService.wordStats()`（SQL 与归并逻辑见 design.md §1）。
- [ ] 单元测试：临时库验证众数读音/词性、口径过滤（助词/unknown/非 ja）、`songIds` 过滤、`totalCount` 与 `limit` 关系。
- 验证：`pnpm --filter @okashi/search test`（或 `pnpm test`）、`pnpm typecheck`。

### Step 2：后端端点

- [ ] `apps/desktop/src/services/handlers/queryHandlers.ts`：新增 `handleWordStatsRequest`（解析 scope/pos/limit/songIds，调用 `searchService.wordStats`，`toRomajiFromKana` 生成 romaji，计算 percentage）。
- [ ] `main-dev.ts` 路由链挂载 `/api/word-stats`。
- 验证：backend 启动下 `curl "http://localhost:3001/api/word-stats?pos=content&limit=10"` 核对榜首为实词、字段齐全；`scope=playlist&songIds=<存在的 songId>` 返回该歌数据；`songIds` 空返回空。

### Step 3：IPC 通道

- [ ] `main.ts`：`ipcMain.handle('word-stats', ...)` 转发 backend HTTP（参照 `'search'` handler）。
- [ ] `preload.ts`：暴露 `wordStats(query)`。
- [ ] `renderer/env.d.ts`：补 `WordStatsApiResponse` 类型。
- 验证：`pnpm --filter @okashi/desktop build` 通过（preload CJS 产物正常）。

### Step 4：前端视图与交互

- [ ] `types/ui.ts`：`WordStat` 增加 `romaji`、`pos` 字段。
- [ ] `useWordStats.ts`：重写为真实加载（IPC 优先 / fetch 回退、scope + posFilter + queueSongIds、isLoading/loadError、visibleCount/loadMore、同参缓存）。
- [ ] `WordStatsView.vue`：移除 MockBadge，新增词性筛选 select、加载/错误/空态、加载更多；表格加词性、罗马音列；行点击 emit `select-word`。
- [ ] `WordStatRow.vue`：词性徽章（`--ok-token-pos-*` token）、罗马音列、行可点击样式。
- [ ] `App.vue`：`onSelectStatWord`（`runSearchFromHistory` + `navigateTo('search')`）、`onUpdateWordStatsScope` 接入新加载入口并传入播放队列 songIds、词性筛选事件接线。
- 验证：`pnpm --filter @okashi/desktop build`、`pnpm typecheck`。

### Step 5：端到端回归（桌面端已运行，CDP :9222）

- [ ] 歌词统计页：真实数据（榜首应为 する/いる/君 一类实词）、词性/罗马音列渲染、词性筛选切换、范围切换（播放列表范围需先搜索/播放使队列非空；空队列时空态）。
- [ ] 点击单词行 → 搜词页输入框为该词且结果已加载；侧边栏返回统计页状态保留。
- [ ] 回归不破坏：搜词（可愛い/痛い）、点击命中播放、歌词联动。
- 方式：`.playwright-mcp/cdp-probe.mjs`（先 `Target.activateTarget` 再截图，`optimizeForSpeed: true`）。

### Step 6：文档

- [ ] `docs/adr/0013-word-stats-content-words.md`：词频统计口径与交互决策。
- [ ] `docs/glossary.md`：新增术语（词频统计、实词口径、统计范围）。
- [ ] `change-log/0.12.0.md`：功能变更日志。
- [ ] `.trellis` journal 记录；`task.py finish` 前跑最终检查。

## 最终检查清单（check 阶段）

- [ ] `pnpm typecheck` 全绿
- [ ] `pnpm test` 全绿（含新增 search 包测试）
- [ ] `pnpm --filter @okashi/desktop build` 成功
- [ ] 手工回归：统计页真实数据/筛选/范围/点击跳转/返回、既有搜索与播放不受影响
- [ ] 无 mock 残留（全局搜 `MOCK_WORD_STATS`、`PROTOTYPE-MOCK` 相关引用已清）

## 回滚点

- Step 1-2 完成后为第一个稳定点（后端可用、前端未动）；Step 4 前前端行为与现状一致。
- 全程无 schema 变更，git revert 即完整回滚。
