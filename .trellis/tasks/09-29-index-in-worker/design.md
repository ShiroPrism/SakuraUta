# C1 技术设计：索引 worker 与任务句柄

对应需求见 [prd.md](./prd.md)；父级设计见 [../09-29-arch-convergence/design.md](../09-29-arch-convergence/design.md) §2 C1。

## 1. 文件布局

| 文件 | 性质 | 说明 |
|---|---|---|
| `apps/desktop/src/main/workers/indexWorker.ts` | 新增 | worker 入口；`new SqliteIndexer(...)` + 四种 mode 的分发；只发消息，不做业务判断 |
| `apps/desktop/src/main/services/indexTaskRunner.ts` | 新增 | 族内串行、句柄、取消、状态快照；唯一写 `rebuildProgress` 的地方 |
| `apps/desktop/src/main/services/libraryIndexer.ts` | 改造 | 保留 watcher / debounce / pending 队列 / 完成后的 initializeServices + 缓存清理 + 事件；四个 spawn 函数删除，改调 runner |
| `apps/desktop/electron.vite.config.ts` | 改造 | main rollup `input` 增加 `indexWorker`（与 `dictionaryImportWorker` 同形） |
| `apps/desktop/package.json` | 改造 | 增 `@okashi/indexer` 依赖；`dev`/`build` 脚本前置构建 indexer |
| `packages/core/src/schema-migration.ts`、`main/services/songLibraryService.ts` | 注释修正 | 删除已失效的「desktop 不能依赖 indexer」理由（R7） |

## 2. worker 协议

```ts
// main → worker（一次任务一条消息，随后只能收到该 runId 的事件）
type IndexWorkerRequest = {
  runId: string;
  mode: 'index' | 'rebuild' | 'enrich' | 'backfill';
  dbPath: string;
  audioDirs: string[];
  lyricsDirs: string[];
  videoDirs: string[];
  jaDictKind: string;            // 主进程已解析；enrich/index/rebuild 用 desired，语义同现状
  commitEverySongs: number;      // 桌面现值 50（保持；不采用 CLI 的 100 默认）
  scanConcurrency?: number;      // 来自 env，未设置 = 串行
  processConcurrency?: number;
  enrichChunkSize?: number;      // 默认 250（同 CLI）
  backfillChunkSize?: number;    // 默认 25（同 CLI）
};

// worker → main
type IndexWorkerEvent =
  | { type: 'progress'; runId: string; phase: 'scan' | 'index' | 'rebuild' | 'enrich' | 'backfill';
      total?: number; processed?: number; failed?: number;
      currentSongId?: string; message?: string; completed?: boolean }
  | { type: 'done'; runId: string; summary: IndexRunSummary }   // index 返回 IndexRunSummary；其余返回各自计数
  | { type: 'error'; runId: string; message: string; stack?: string };
```

mode → `SqliteIndexer` 调用映射（**逐条对齐 CLI 现有实现**，见 `packages/cli/src/cli.ts:322-430`）：

| mode | 构造 | 调用 | 进度来源 |
|---|---|---|---|
| `index` | `new SqliteIndexer({ dbPath, audioDirs, lyricsDirs, videoDirs, jaDictKind, scanConcurrency, processConcurrency, commitEverySongs })` | `index()` | 无历史进度回调 → 只回 `done`（与现状一致：现状也只有 summary） |
| `rebuild` | 同上 + `onRebuildProgress` | `rebuild()` | `onRebuildProgress` → `{type:'progress', phase:'rebuild'}` |
| `enrich` | `+ analyzer: new WorkerAnalyzer({ dictDir, userDictDir, jaDictKind })`，先 `analyzer.warmup()`，`finally` 中 `analyzer.terminate()` | `enrichTokens({ chunkSize, onProgress })` | `onProgress(processed, total, currentKey)` |
| `backfill` | 同上（不带 analyzer） | `backfillDurations({ concurrency, chunkSize, onProgress })` | `onProgress(filled, total, currentSongId)` |

⚠️ **嵌套 worker**：`enrich` 需要分词引擎，实现方式与 CLI 一致 —— 在索引 worker 内再建一个 `WorkerAnalyzer`（worker_thread 内起 worker_thread）。这是刻意保持「查询侧分析器（`searchRuntime`）不被触碰」的隔离；代价是富化期间多一份 lindera 词典内存。**风险与退路**：若实测内存/启动不可接受，退路是在索引 worker 内用进程内 `LinderaAnalyzer`（`quiet: true`），语义等价（`WorkerAnalyzer` 只是线程封装）。

## 3. 任务句柄与状态机

```ts
type IndexTaskHandle = {
  runId: string;
  kind: 'index' | 'rebuild' | 'backfill' | 'enrich';
  startedAt: number;
  cancel(): void;                 // worker.terminate() + 置 cancelled
  done: Promise<IndexTaskResult>; // { ok: true, summary } | { ok: false, cancelled } | { ok: false, error }
};
```

规则：

1. **族内串行**：runner 持有 `current: IndexTaskHandle | null`。`start()` 时若 `current` 非空：
   - 新任务为 `rebuild`/`index` → 先 `cancel()` 旧任务（旧任务的 token 结果必然作废），等 `done` settle 后再启动；
   - 新任务为 `enrich`/`backfill` 且旧任务也是同类 → 丢弃新请求（保持「同一时刻一轮」的既有语义，`metadataBackfillInFlight` 与 enrich 现状即此）。
2. **取消**：`cancel()` 只允许对在跑句柄调用；实现为 `worker.terminate()`，并把 `done` 置为 `{ ok: false, cancelled: true }`。`terminate()` 后不再有 progress 事件 —— 不残留 `InProgress` 状态。
3. **进度写入**：仅 `rebuild` 写 `rebuildProgress`（保持字段名与含义）；`index`/`enrich`/`backfill` 的进度只进 `getStatusSnapshot()` 的新字段（可选）或日志，**不新增对外契约**（现状它们本就不可见）。
4. **终态与善后**：`done` 的消费方在 `libraryIndexer` 里 —— 成功时 `initializeServices()` → `clearPathCaches()` → `closeReadOnlyDbs()` →（rebuild 额外：`commitTokenizerDictionaryEffective()`、重启 watcher）→ `emitLibraryUpdated(reason)` → 启动后续 enrich/backfill；失败/取消时保持既有语义（rebuild 失败保持旧 effective，`rebuildProgress.message` 写明失败/取消）。
5. **dev 应用退出**：shutdown（`apiServer.ts` 的 shutdown）增加一次 `runner.cancel()`（替代原先「什么都杀不掉」的状况）。

## 4. 与现有契约的对照表（必须逐条保持）

| 现存行为 | 位置（改造前） | 改造后落点 |
|---|---|---|
| watcher 触发 → 2s debounce → pending 标记 | `libraryIndexer.ts:396-410` | 不变（watcher 与 debounce 保留） |
| `autoIndexPending` 在 rebuild 期间只累积不启动 | `:250-251`、`:400-402` | 不变 |
| 索引成功后清路径缓存 | `:263` | 不变（done 消费方） |
| 索引成功后启动 backfill + enrich（fire-and-forget） | `:268-272` | 不变，但改为经 runner（并受族内串行约束） |
| rebuild 成功 → 回填 effective → initializeServices → 重启 watcher → fire enrich | `:567-584` | 不变（顺序不变） |
| rebuild 失败 → 保持旧 effective，进度写失败原因 | `:585-589` | 不变 |
| `emitLibraryUpdated` 的 reason：index/rebuild/enrich/时长回填/元数据 | `:267`、`:335`、`:391`、`:582`、`songLibraryService:221` | 不变 |
| `/api/settings` 的进度与状态字段 | `settingsHandlers.ts:106-128` | 不变（字段名逐字） |
| CLI 四子命令可用 | `cli.ts:322-430` | 不变（CLI 与 worker 共用 `SqliteIndexer`） |

## 5. 构建与打包

- `electron.vite.config.ts`：main 的 `rollupOptions.input` 增加 `{ indexWorker: path.resolve(__dirname, 'src/main/services/../workers/indexWorker.ts') }`（实际路径以落点为准，与 `dictionaryImportWorker` 同形）。
- worker 内 `import { SqliteIndexer } from '@okashi/indexer'` 是 **external**（`externalizeDepsPlugin`），运行时从 `node_modules` 解析 → dev 走 workspace、打包走 `.deploy-app/node_modules`（`pnpm deploy` 会带上 `@okashi/indexer` 的 dist）。因此 desktop 的 `dev` 与 `build` 脚本必须**先构建 indexer**（现只构建 `@okashi/jp-nlp`）。
- 验收断言：`.deploy-app/node_modules/@okashi/indexer/dist/index.js` 存在；`out/main/indexWorker.js` 存在。

## 6. 风险与缓解

| 风险 | 缓解 |
|---|---|
| 嵌套 worker + native lindera 内存翻倍（enrich 期间） | 实机测一次富化内存；不可接受则退到进程内 `LinderaAnalyzer`（§2 退路） |
| `worker.terminate()` 时 SQLite 事务中途中断 → WAL 未 checkpoint | terminate 前不额外处理（SQLite 崩溃恢复语义安全）；验收里加「取消后立刻再跑一次重建并比对行数」 |
| 进度事件与 `rebuildProgress` 的时序（完成事件晚于 done） | runner 在收到 `done` 后**强制**把 `completed=true` 与 `finishedAt` 打上，避免 UI 停在 99% |
| 打包态的 worker 路径（`new URL('./indexWorker.js', import.meta.url)`）在 asar 内解析 | 与 `dictionaryImportWorker` 同形态（已在本仓工作），照抄其 URL 构造方式 |
| dev 脚本增加构建步骤后启动变慢 | 只加 indexer（增量 tsc），计量后如超过阈值再议 |

## 7. 明确不做

- 不改 `SqliteIndexer` 的扫描/写入/删除判定/时长保全。
- 不为 index/enrich/backfill 新增对外进度契约（现状没有，不新增）。
- 不引入 `utilityProcess`；不做通用 JobRegistry（只做索引族）。
- 不把 `settings.json` 的读取塞进 worker（配置解析仍由主进程完成，C5 再收敛解析本身）。