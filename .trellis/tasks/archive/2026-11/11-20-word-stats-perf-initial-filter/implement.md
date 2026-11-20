# 执行计划：词频统计物化、首字筛选与虚拟列表

> 启动门禁：先由用户复核 `prd.md` / `design.md` / 本文件；确认后执行
> `python ./.trellis/scripts/task.py start 11-20-word-stats-perf-initial-filter`。
> 本项目未发布，不做旧库兼容、不做双路径、不保留 `count` 别名。

## 0. 准备与基线

- [ ] 记录当前基线：`pnpm typecheck`、`pnpm test`、`pnpm check:architecture` 的结果。
- [ ] 在真实库上跑一次当前 `wordStats` 基准（可在 `.tmp` 临时脚本或现有调试入口），记录曲库首屏、
      第二页、500 首队列、单曲耗时；验证结束后删除临时脚本。
- [ ] 确认工作区没有与本任务无关的未提交改动；不要顺手修无关问题。
- [ ] 不创建新分支，除非用户明确要求。

## 1. Core：首字与词性谓词

- [ ] `packages/core` 新增：
  - `WORD_STATS_JA_INITIALS`（46 个基本假名）、`WORD_STATS_EN_INITIALS`（A-Z）；
  - `normalizeWordStatsInitial(lang, word, reading)`；
  - `posMatchesWordStatsFilter(lang, pos, filter)`。
- [ ] 逻辑集中在 core，不在 indexer/search/renderer 各写一份。
- [ ] 新增 `packages/core/tests/word-stats-initial.test.ts`：
  - が→か、ぱ→は、ゃ→や、っ→つ、ゔ→う、片假名→平假名、ん/を 保留；
  - 非假名/数字/拉丁 → `other`；英语 A-Z 大小写不敏感、数字/符号 → `other`；
  - `posMatchesWordStatsFilter` 覆盖 content/noun/verb/adjective/adverb/all 与英语 UPOS；
  - 46/26 常量无重复、无越界。
- [ ] 验证：`pnpm --filter @okashi/core test`。

## 2. Indexer：派生表与重建

- [ ] `packages/indexer/src/index.ts` 的 `ensureSchema` 新增
      `word_stats_by_song` / `word_stats_library` / `word_stats_totals` / `word_stats_meta`
      及索引；只建表，不读路径回填。
- [ ] 新增 `packages/indexer/src/wordStats.ts`：
  - 输入查询、`isLyricToken` 过滤、首字归一；
  - 六个 `pos_filter` 聚合、众数 pos/reading、totals 并集；
  - 单事务、失败回滚、meta 写入。
- [ ] `SqliteIndexer` 在 `rebuildFromScan` 收尾调用 `rebuildWordStats`；进度 message 报
      「正在重建词频统计」。
- [ ] `indexFromScan`：token 变化或 meta 缺失/版本不符时调用；零变化且 meta 正常时跳过。
- [ ] `enrichTokensUnlocked`：`enriched > 0` 或 meta 缺失/版本不符时调用。
- [ ] `reprojectRemoteLyrics`：`projected > 0` 或 meta 缺失/版本不符时调用。
- [ ] `backfillDurations` / `import-online` 不调用。
- [ ] 新增 `packages/indexer/tests/word-stats-build.test.ts`：
  - 从临时 `lyric_tokens` 构建三表；
  - 标点/unknown/非 ja/en/空 base_form 被排除；
  - 多读音/多词性众数正确；
  - 六个 pos_filter 的 tokenCount/songCount 正确；
  - totals 的歌曲并集正确；
  - 重复构建幂等；
  - meta 版本正确。
- [ ] 验证：`pnpm --filter @okashi/indexer test`。

## 3. Search：只读派生表

- [ ] `packages/search/src/index.ts` 重写 `SqliteSearchService.wordStats`：
  - 删除对 `lyric_tokens` 的全库 GROUP BY；
  - 先检查 `word_stats_meta`，缺失/版本不符抛 `SearchQueryError('not_ready')`；
  - library 走 totals + library；
  - playlist/media 走 by_song + worker 内聚合；
  - 新增 `initial` / `singleOnly`；
  - 返回 `matchedWords`；删除 `count`。
- [ ] `SearchQueryError` 增加 `not_ready`；`error-model.test.ts` 增补。
- [ ] 删除 SQL 内拼 `LIKE` 的词性口径，改用 core 的 `posMatchesWordStatsFilter`。
- [ ] 重写 `packages/search/tests/word-stats.test.ts`：
  - 构造派生表夹具；
  - library 默认/首字/单次词/分页/totals/matchedWords；
  - playlist 500 首聚合、media 单曲；
  - 首字筛选改变 totals；
  - `singleOnly` 不改变 totals；
  - meta 缺失 → `not_ready`。
- [ ] 验证：`pnpm --filter @okashi/search test`；`pnpm check:search-recall` 作为安全回归。

## 4. Desktop main：类型、handler、worker

- [ ] `apps/desktop/src/shared/types/wordStats.ts`：
  - `WordStatsQuery` 加 `initial` / `singleOnly` / `offset`；
  - `WordStatsApiEntry` 删除 `count`；
  - `WordStatsApiResponse` 加 `matchedWords`。
- [ ] `main/usecases/wordStats.ts`：
  - 增 `resolveWordStatsInitial(lang, raw)`、`resolveWordStatsSingleOnly(raw)`；
  - `toWordStatsApiResponse` 删除 `count`、保留 percentage。
- [ ] `main/handlers/queryHandlers.ts`：
  - `/api/word-stats` 只接受 POST；
  - 严格校验 scope/language/pos/sort/initial/singleOnly/limit/offset/songIds/songId；
  - `not_ready` → 503 + `{ code:'not_ready' }`；
  - 删除 GET 分支与旧 URL 解析。
- [ ] `main/services/wordStatsRead.ts`：请求类型加 initial/singleOnly/offset；继续只读。
- [ ] `main/services/wordStatsRuntime.ts` 改为长驻 worker：
  - 单例、只读连接、dbPath 变化重开；
  - 单在途 + 单排队（最新覆盖）、requestId 丢弃旧结果；
  - 30s 超时重启；退出终止；
  - 请求完整传递 offset/initial/singleOnly。
- [ ] `main/workers/wordStatsWorker.ts`：保持只读，处理长驻消息；不设 journal_mode。
- [ ] `main/server/apiServer.ts` / `searchRuntime.ts` 接线同步。
- [ ] `apps/desktop/tests/word-stats-handler.test.mjs` 重写：
  - GET 405；POST 正常；
  - 初始/单次词/limit/offset/scope 校验；
  - 503 not_ready；
  - 响应无 `count`、有 `matchedWords`。
- [ ] `apps/desktop/tests/word-stats-read.test.mjs` / `word-stats-media.test.mjs` 同步。
- [ ] 验证：`pnpm --filter @okashi/desktop test:renderer`（先跑 handler/read 相关）与
      `pnpm --filter @okashi/desktop typecheck`。

## 5. Renderer：状态、绑定、虚拟列表、首字弹窗

- [ ] `renderer/utils/apiClient.ts`：
  - `wordStats` 改为 `apiPost('/api/word-stats', body)`；
  - 请求类型加 initial/singleOnly；删除 GET 分支与超长 URL 分支。
- [ ] `renderer/composables/useWordStats.ts` 完整重写：
  - 新状态 initial/singleOnly/matchedWords；
  - options 对象加载；
  - 新缓存 key/revision/queue/media 字段；
  - PAGE_SIZE=500、offset 正确、追加去重、请求序号守卫。
- [ ] `renderer/composables/useDerivedDataRefresh.ts`：
  - 新增 initial/singleOnly 依赖与 handler；
  - 语言变化先重置 initial；
  - 所有 loadWordStats 调用改 options；
  - 队列/media/版本/重建逻辑保留。
- [ ] `renderer/composables/useViewBindings.ts` + `App.vue`：
  - 传 initial/singleOnly/matchedWords；
  - 接 onUpdateInitial/onUpdateSingleOnly；
  - 移除 remainingCount。
- [ ] `renderer/views/WordStatsView.vue` 重写：
  - 固定表头 + 唯一滚动体；
  - 44px 行高虚拟窗口、overscan 6、320px 预取；
  - 固定底部状态行；
  - 首字按钮 + 单次词按钮；
  - skeleton/空态/错误/重建态；
  - KeepAlive 滚动恢复与 onActivated 同步。
- [ ] `renderer/components/stats/WordStatRow.vue` 改为 role=row 的 grid 行，44px、截断 + title。
- [ ] 新增 `renderer/components/ui/popover/*` 与 `WordStatsInitialPicker.vue`：
  - ja 5×10 五十音 + 全部/其他；en A-Z + 全部；
  - 方向键/Enter/Esc/焦点返回；aria-expanded。
- [ ] 新增纯函数 `renderer/utils/wordStatsVirtual.ts`（窗口计算），便于测试。
- [ ] `renderer/router.ts` / `useAppNavigation.ts` 文案改「词频统计」。
- [ ] renderer 测试：
  - `word-stats-view-state.test.mjs`：initial/singleOnly/语言重置/offset/去重/缓存失效；
  - `word-stats-virtual.test.mjs`：窗口边界/overscan/空列表；
  - 更新 `word-stats-media.test.mjs` 与任何 `loadWordStats` mock 形状。
- [ ] 验证：`pnpm check:renderer`、`pnpm --filter @okashi/desktop typecheck`。

## 6. 文案与文档

- [ ] `tests/check-app-shell.mjs`、`tests/check-prototype-pages-removed.mjs`、
      `scripts/probe-34-landing-page.mjs` 的期望标签改为「词频统计」。
- [ ] 新增 `docs/adr/0071-word-stats-materialization-and-filters.md`（结构见 design §12）。
- [ ] `docs/adr/0013-word-stats-content-words.md` 末尾追加 2026-11-20 修订注记；旧文不改。
- [ ] `docs/glossary.md` / `CONTEXT.md` 增加「首字筛选」「单次词」并更新词频统计条目。
- [ ] `.agents/skills/project-verify/references/desktop-index.md` 增加派生表重建/not_ready；
      `packages.md` 增加首字/单次词/派生表测试；`desktop-smoke.md` 增加统计页实机项。
- [ ] `change-log/0.80.0.md` 记录改名、物化、首字、单次词、虚拟列表与不兼容删除。
- [ ] root `package.json` 与 `apps/desktop/package.json` 版本同步到 0.80.0。
- [ ] 文档改动后跑 `pnpm check:architecture`；若改三份 AGENTS 才跑 `pnpm check:agents-budget`。

## 7. 验证与证据

静态门禁：

- [ ] `pnpm typecheck`
- [ ] `pnpm test`
- [ ] `pnpm check:architecture`
- [ ] `pnpm check:renderer`
- [ ] `pnpm check:app-shell`
- [ ] `pnpm check:prototype-pages`
- [ ] `pnpm check:corpus-revision`
- [ ] `pnpm check:search-recall`（安全回归；不改召回 goldens）
- [ ] `pnpm --filter @okashi/desktop build`

真实数据与性能：

- [ ] 运行一次全量重建（桌面设置页或 `pnpm dev:cli -- rebuild`），确认三表与 meta 写入。
- [ ] 记录当前库：曲库首屏/前 5 页、500 首队列首屏、单曲首屏、DOM 行数、重建耗时。
- [ ] 确认派生表缺失时端点返回 503 not_ready；重建后恢复。

Electron 实机（必须重启 main 侧改动后）：

- [ ] 启动 `pnpm dev:desktop`，侧栏与顶栏显示「词频统计」。
- [ ] 首屏渲染、滚动到接近底部自动翻页；DOM 行数 ≤50；无重复词、无 offset 重复页。
- [ ] 日语首字：か/が、は/ぱ、や/ゃ、つ/っ、片假名、其他；英语 A-Z；语言切换重置首字。
- [ ] 单次词：每行 tokenCount=1；顶部汇总/占比分母不变；matchedWords 与底部计数正确。
- [ ] 范围：整个曲库 / 当前播放队列（先入队播放）/ 当前歌曲；空队列空态。
- [ ] 词性、排序、首字、单次词组合；离开页面返回保留筛选与滚动。
- [ ] 行点击词典弹窗、搜词按钮跳转正常；控制台无应用来源 error/warning。
- [ ] 重建中 banner、重建结束自动更新、取消重建后立即重建。

打包态（索引族/worker 改动必跑）：

- [ ] `pnpm package:desktop`。
- [ ] 打包产物上跑一次增量索引、一次重建、一次取消重建；取消后立即再发起重建。
- [ ] 打包产物上打开词频统计，首字/单次词/滚动正常。

## 8. 复查与收尾

- [ ] 用 `git diff --stat` 复查改动面；确认没有无关文件、临时脚本、截图或日志。
- [ ] 删除所有临时基准/诊断脚本；长期保留的探针放 `scripts/` 并补根入口。
- [ ] 复查没有第二套统计查询/首字归一/词性口径；grep `wordStats`、`word_stats`、`initial`。
- [ ] 复查 `new Database` 仍只命中 `main/services/indexDb.ts`。
- [ ] 复查 `count` 别名、GET 分支、旧缓存字段、remainingCount 已完全删除。
- [ ] 复查 ADR-0013 修订注记只追加、不改旧文。
- [ ] 由未参与实现的 check 子 agent 按 `project-verify` 跑一次独立回归；主 agent 复核证据。
- [ ] 全部 PASS 后更新任务状态；提交前再向用户确认提交信息与是否提交。

## 回滚点

- 每个阶段完成后可作为回滚点：core → indexer → search → desktop main → renderer → docs。
- 若物化构建性能或语义不达标：先停在此阶段，保留旧代码与旧表，不进入 renderer 改造。
- 若上线后发现派生表错误：revert 代码并 DROP 四张 `word_stats_*` 表，重建；不触碰 `lyric_tokens`。
