# 执行计划：歌词统计三范围

## 0. 开工前

- 读取 `apps/desktop/AGENTS.md` 与 `.trellis/spec/frontend/index.md`。
- 确认工作区没有与本任务无关的未提交改动。
- 本任务不改 schema，不需要重建索引；若实现中发现需要新表，立即回到规划层。

## 1. 统计核心（packages/search）

- [ ] 扩展 `WordStatsOptions`：`sort?: 'songCount' | 'tokenCount'`；`songIds` 保持现状。
- [ ] 扩展 `WordStatEntry`：`songCount`、`tokenCount`；`count` 是否保留由调用方兼容性决定。
- [ ] SQL 增加 `sl.song_id` 维度，JS 归并时用 `Set` 计 `songCount`，累计 `tokenCount`。
- [ ] 保留 `isLyricToken` 过滤与 `WORD_STATS_POS_CONDITIONS` 单一口径。
- [ ] 实现稳定排序：主排序键降序、次排序键降序、`word` 升序。
- [ ] 新增测试：
  - 同词跨两首歌 20 + 3 次；
  - 同歌多行只计 1 首；
  - 单曲范围只返回该 `songId`；
  - `sort` 两种取值；
  - `isLyricToken` 回归。

## 2. 只读统计 worker

- [ ] 新增 `apps/desktop/src/main/workers/wordStatsWorker.ts`：
  - workerData：`dbPath`、`posFilter`、`scope`、`songIds`、`limit`、`sort`、`requestId`；
  - 结果：`{ type:'done', requestId, result }` 或 `{ type:'error', requestId, message }`；
  - 只读打开索引库，调用 `@okashi/search` 的 `wordStats`；
  - 不引入 `@okashi/indexer`、不取写锁、不访问索引族状态。
- [ ] 在 `electron.vite.config.ts` 的 main `rollupOptions.input` 注册
  `wordStatsWorker`。
- [ ] 新增 `apps/desktop/src/main/services/wordStatsRuntime.ts`：
  - 单在途请求；新请求终止旧 worker；
  - `new URL('./wordStatsWorker.js', import.meta.url)`；
  - 统一超时与错误透传；
  - 暴露 `runWordStats(request)` 与 `cancelWordStats()`；
  - 应用退出时由既有关闭链调用取消（若无法接入，至少保证 worker 自终止）。
- [ ] 保持 `indexTaskRunner` 与 `indexWorker` 不变。

## 3. 端点与用例

- [ ] `queryHandlers.ts` 增加：
  - `scope=media` + `songId` 参数校验；
  - `sort` 参数校验（非法回落范围默认值）；
  - 空 `songId` / 超长 / 控制字符拒绝；
  - 统计失败仍返回 500 + `{error}`，不静默空结果。
- [ ] `usecases/wordStats.ts` 扩展 API 整形：`songCount`、`tokenCount`、`totalSongs`。
- [ ] `apiServer.ts` 改为调用 `wordStatsRuntime`，不再调用 `searchService.wordStats`。
- [ ] `scope=media` 的 `songId` 在库中无行时返回空结果（200），由 UI 显示空态。
- [ ] `/api/song-stats` 保持原样，不改名、不复用。

## 4. Renderer

- [ ] `shared/types/wordStats.ts` 增加新字段与 `sort` / `media` 类型。
- [ ] `apiClient.wordStats` 支持 `songId`、`sort`。
- [ ] `useWordStats`：
  - 缓存签名加入 `sort` 与 `mediaSongId`；
  - `media` 无当前媒体时不发请求；
  - 当前媒体切换时清除旧结果并重取；
  - 保留请求序号与 ADR-0018 版本校验；
  - 保留分页，`media` 也复用同一分页。
- [ ] `useDerivedDataRefresh`：
  - 接受 `currentMediaSongId` 与 `wordStatsSort`；
  - `media` 范围使用当前媒体；
  - 范围 / 词性 / 排序变化统一走同一加载入口；
  - 播放队列变化只清 `playlist` 缓存。
- [ ] `App.vue` 接入 `currentMediaSongId` 与当前媒体展示信息。
- [ ] `WordStatsView.vue`：
  - 范围下拉增加「当前歌曲」；
  - 排序控件；
  - 歌曲数列；
  - 汇总文案「N 首歌 · M 次 · K 个词」；
  - `media` 的两种空态；
  - 当前媒体标题/兜底展示。
- [ ] `WordStatRow.vue` 增加歌曲数列；行点击与搜词行为不变。

## 5. 测试与回归

- [ ] `packages/search/tests/word-stats.test.ts` 扩展并通过。
- [ ] `apps/desktop/tests/corpus-revision.test.mts` 扩展当前媒体切换场景。
- [ ] 新增 `apps/desktop/tests/word-stats-media.test.mjs`：
  - 无当前媒体不发请求；
  - 当前媒体切换清空旧结果；
  - 旧响应迟到不上屏；
  - `media` 空歌词空态。
- [ ] `tests/check-app-shell.mjs` 若涉及视图 props 变化，同步更新。
- [ ] 运行：
  ```bash
  pnpm typecheck
  pnpm test
  pnpm check:architecture
  pnpm check:renderer
  pnpm --filter @okashi/desktop build
  ```
- [ ] 实机验证：
  - 进入统计页时主进程可同时响应搜索、窗口操作；
  - 曲库 / 播放队列 / 当前歌曲三种范围；
  - 当前歌曲切歌后旧数据不残留；
  - 词性筛选与排序组合；
  - 词详情、搜词、重建中提示；
  - 打包产物上重复进入页面与切范围。

## 6. 文档与收尾

- [ ] 更新 `docs/adr/0013-word-stats-content-words.md` 的后续修订注记
  （三范围、双指标、运行时边界）。
- [ ] 新增或更新 `docs/glossary.md` 的「词频统计」术语：
  - `songCount` / `tokenCount`；
  - `media` = 当前歌曲，不等于 `/api/song-stats`。
- [ ] 新建 `change-log/0.55.0.md`（若版本号按仓库规则提升）。
- [ ] 若需要，更新 `CONTEXT.md` 的「单词」「派生数据」相关定义。
- [ ] 删除临时脚本与调试产物。
- [ ] 提交前复跑全部门禁并检查工作区。

## 7. 回滚点

- 只读 worker 无法在打包态解析 → 回滚 worker 接线，端点暂回同步路径；
- `media` 范围引入新回归 → 先关闭范围入口，保留 `songCount` / worker；
- 排序或字段兼容问题 → 保留 `count` 别名，等下一版再清理。
