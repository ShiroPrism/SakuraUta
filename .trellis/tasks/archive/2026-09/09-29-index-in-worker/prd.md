# C1 索引链路归位：worker_thread 执行 @okashi/indexer

## Goal

把桌面端的索引族（增量索引 / 重建 / 时长回填 / token 富化）从「spawn `pnpm --filter @okashi/cli` + 解析 stdout」改为「worker_thread 内直调 `@okashi/indexer` + 结构化消息」，一次消除四个问题：打包态断裂（A-01）、文本协议与无超时（A-02）、配置跨进程手抄（A-04 的机制部分）、任务不可取消与并发写窗口（A-09）。CLI 保留为开发/运维入口，但不再被桌面端调用。

## Background

- 审计证据：`docs/architecture-audit-2026-09-29.md` 的 A-01 / A-02 / A-04 / A-09；四个 spawn 点 `main/services/libraryIndexer.ts:150-173`、`:296-314`、`:349-368`、`:467-489`；stdout 标记解析 `:184-210`、`:519-543`。
- 决策：`docs/adr/0038-architecture-convergence.md` 决策 1（worker）与决策 5（任务句柄）。
- 前置事实（已核）：desktop 已直接依赖 `@okashi/jp-nlp` / `better-sqlite3` / `music-metadata`，加 `@okashi/indexer` **零新增传递依赖**；仓库已有两个 worker_thread 先例（`main/services/dictionaryImportWorker.ts`、`@okashi/jp-nlp` 的 `WorkerAnalyzer`）。
- 父级技术设计：[../09-29-arch-convergence/design.md](../09-29-arch-convergence/design.md) §2 C1。

## Requirements

- R1 新增索引 worker 入口（worker_thread），内部 `new SqliteIndexer(...)`，支持四种 mode；进度与结果走结构化 postMessage（消息形状见 design.md）。
- R2 新增索引族任务运行器：同一时刻至多一个族内任务；`start / cancel / status / done` 齐备；`rebuild` 启动前先 cancel 在跑的 `enrich` / `backfill`。
- R3 删除 `libraryIndexer.ts` 内 4 处 `pnpm` spawn、`cmd.exe` 分支、stdout 标记解析、`REBUILD_TIMEOUT_MS` 的 kill 逻辑；改用运行器。
- R4 **行为契约逐条保留**：watcher 与 2s debounce、autoIndexPending 队列、索引成功后 `initializeServices()`、`clearPathCaches()`、`closeReadOnlyDbs()`、`emitLibraryUpdated('<reason>')` 的 reason 与时机、rebuild 成功后才 `commitTokenizerDictionaryEffective()`、失败时保持旧 effective。
- R5 `/api/settings` 与 `/api/settings/rebuild-status` 的字段名与语义逐字不变（进度仍来自 `rebuildProgress`，只是唯一写入者变为运行器）。
- R6 依赖与构建：desktop 增 `@okashi/indexer`；`electron.vite.config.ts` 的 main rollup `input` 增加 worker 入口；`apps/desktop` 的 dev/build 前置构建 indexer 的 `dist`。
- R7 删除已失效的注释理由（`packages/core/src/schema-migration.ts:13-15`、`main/services/songLibraryService.ts:353-356` 里「desktop 不能依赖 indexer」的表述），改为真实理由（索引写在 worker 内）。
- R8 CLI 与 `SqliteIndexer` 公共 API 一行不改；`@okashi/cli` 的四个子命令仍可独立运行（开发/运维）。

## Acceptance Criteria

- [ ] `grep -rn "pnpm" apps/desktop/src/main` = 0；`grep -rn "child_process" apps/desktop/src/main` = 0。
- [ ] 增量索引：改动一个 `.lrc` 触发自动索引 → 进度/摘要经运行器回传，`emitLibraryUpdated('index')` 触发、revision 前进、renderer 列表刷新（与改动前逐项一致）。
- [ ] 重建：走设置页「保存并重建」→ 进度字段（totalSongs/processedSongs/failedSongs/currentSongId/message/completed/startedAt/finishedAt）与改动前逐字段同形；成功后才回填 effective 词典。
- [ ] **取消**：重建进行中点取消 → worker 终止、`rebuildInProgress` 归 false、进度置明确终态（不残留 InProgress）、watchdog 不报孤儿；随后可立即再启动一次重建。
- [ ] **并发窗口关闭**：先触发增量索引（其尾部的 enrich 在跑），立即启动重建 → 在跑的 enrich 被 cancel，重建结果中 `lyric_tokens` 无「半新半旧」；断言 `pos='unknown'` 占比与一次干净重建后一致。
- [ ] **打包态**：`pnpm package:desktop` 产物（或 `pnpm deploy` 后的 `.deploy-app`）内存在 `node_modules/@okashi/indexer/dist`；在产物中完成一次增量索引与一次重建。
- [ ] 数据基线不变：以副本库演练，`song_state` / `song_lyrics` / `lyric_tokens` 行数与重建前一致（允许 rebuild 语义内的既有差异，如时长保全规则不变）。
- [ ] 搜索回归：`可愛い / かわいい`、`痛い`、`押し寄せる`、`仕込む`、`騙す / だます` 与跨语言 `梦 → 夢`、`铁 / 鐵 → 鉄` 不变。
- [ ] `pnpm dev:cli -- search <词>`、`pnpm dev:cli -- rebuild`（在副本库上）仍可用（CLI 未被破坏）。

## 明确不做

- 不改 `SqliteIndexer` 的扫描/入库/删除判定/时长保全逻辑（ADR-0016 的两阶段扫描与 `rebuild_protected_ids` 原样）。
- 不改分词词典 desired/effective 语义（ADR-0020）；不引入 env→settings 的配置收敛（那是 C5）。
- 不把 enrich/backfill 改成「重建后同步执行」—— 仍保持索引完成后自动启动的既有行为。
- 不引入 `utilityProcess`、不引入通用 JobRegistry（只做索引族句柄）。
- 不改 watcher 的扩展名白名单、debounce 时长与文件过滤规则。

## Notes

- 技术设计见 [design.md](./design.md)；执行计划与验收步骤见 [implement.md](./implement.md)。
- 本批是**唯一 P0**；建议在 C0 之后立即 start。改 `main/**` 或 worker 后必须重启 dev 应用（既有纪律）。