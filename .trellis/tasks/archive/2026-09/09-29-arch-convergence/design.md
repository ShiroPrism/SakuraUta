# 架构收敛：技术设计

对应需求见 [prd.md](./prd.md)；决策依据见 [ADR-0038](../../../docs/adr/0038-architecture-convergence.md)；审计证据见 [docs/architecture-audit-2026-09-29.md](../../../docs/architecture-audit-2026-09-29.md)。

## 1. 目标架构

```
Renderer
  utils/apiClient.ts ── 唯一传输决策点（业务一律 HTTP；不可用时给显式错误）
  组件/composable ───── 只调 apiClient 或 window.okashi 的原生面
Preload ───────────── 原生面：pick-* / window-* / 事件订阅（业务方法清零）
Main
  server/apiServer.ts   路由表（数据驱动，不 new 依赖、不开库）
  handlers/*            解析 → 校验形状 → 调 usecase → 写响应；禁止业务规则/fs 遍历/状态写入
  usecases/*（3 处）    wordStats · libraryRebuild · songDuration：形状与规则的家
  services/*            编排、状态机、缓存、watcher（保留现状，仅收敛 DB 入口与状态只读）
  services/indexDb.ts   索引库唯一入口：readonly/rw 两态 + pragma + schema 收敛一次
  services/indexTaskRunner.ts（C1）  索引族任务句柄：start/cancel/status/done
  workers/indexWorker.ts（C1）       worker_thread 内 new SqliteIndexer
packages
  indexer / search / jp-nlp / dictionary / tts / lyric-parser / core（各自 Node 独立，不变）
  cli ────────────────── 开发/运维/CI 入口（桌面端不再调用）
数据
  data/okashi.sqlite（唯一写者 = worker / CLI；desktop 读 → readonly 入口）
  data/dictionaries.sqlite（DictionaryStore；导入走 worker 线程，不变）
  data/settings.json（唯一持久配置真相；env 仅为 override）
```

**分层的最小定义**（不引入 Clean/DDD 术语体系，只定职责）：

| 层 | 位置 | 允许 | 禁止 |
|---|---|---|---|
| transport | `handlers/*`、`apiServer.ts`、`preload` | 解析、形状校验、状态码、调用 | 业务规则、fs 遍历、`new Database`、改 service 内部状态 |
| application（用例） | `main/usecases/*` | 规则、响应整形、编排 service | 直接读 `req`/`res`、直接开库 |
| service | `main/services/*`、`packages/*` | 编排、状态机、缓存、IO、SQL | 依赖 Electron API（packages 侧）、把响应形状当自己的输出契约 |
| domain | `packages/core` | 跨进程契约（命名、取值域、纯函数解析） | 任何运行时依赖（含 DB） |

## 2. 子任务技术要点

### C0 立契约（`09-29-contract-and-gates`）

- 产出：ADR-0038 定稿；根 `AGENTS.md` 与 `apps/desktop/AGENTS.md` 加条目（索引执行方式 / 唯一 DB 入口 / 传输裁决 / handler 边界）；`docs/glossary.md` 的「双数据通道」「打包态 spawn 断裂」标注清偿状态并新增「任务句柄」「用例层」；新增边界门禁脚本（根 `tests/`，环境无关）。
- 门禁形态：一条 `pnpm check:architecture`（node --test），断言四项 grep：① main 内无 `pnpm`/`spawn(`；② main 内 `new Database` 仅白名单文件；③ renderer 内无 `window.okashi?.search|wordStats`；④ handlers 内无 `better-sqlite3` import。白名单注释可豁免并留痕。
- 兼容/回滚：纯文档 + 新增测试脚本，`git revert` 即回。

### C1 索引链路归位（`09-29-index-in-worker`）—— 唯一 P0

**worker 契约**（结构化消息，替换全部文本标记协议）：

```ts
// main → worker（一次任务一条消息）
type IndexWorkerRequest = {
  runId: string;
  mode: 'index' | 'rebuild' | 'enrich' | 'backfill';
  dbPath: string;
  audioDirs: string[]; lyricsDirs: string[]; videoDirs: string[];
  jaDictKind: string;              // 已由主进程解析（desired/effective 语义不变）
  commitEverySongs?: number;
  scanConcurrency?: number; processConcurrency?: number;
};
// worker → main
type IndexWorkerEvent =
  | { type: 'progress'; runId: string; phase: string; total?: number; processed?: number;
      failed?: number; currentSongId?: string; message?: string; completed?: boolean }
  | { type: 'done'; runId: string; summary: IndexSummary }   // 与现有 IndexSummaryState 同形
  | { type: 'error'; runId: string; message: string; code: 'scan' | 'write' | 'engine' | 'unknown' };
```

**任务句柄**（`services/indexTaskRunner.ts`）：`start(mode, params)` → `{ runId, kind, startedAt, cancel(), done }`；模块内保存「当前在跑的族内任务」引用；`cancel()` = `worker.terminate()` + 置 `cancelled` 终态；`rebuild` 启动前先 cancel 在跑的 `enrich`/`backfill`（A-09 的并发写窗口由此关闭）。进度事件写入 `rebuildProgress`（字段名不变，仍是 `/api/settings` 的契约；写入者从此只有 runner 与 C4 之后的编排用例）。

**删除面**：`libraryIndexer.ts` 的 4 个 spawn 函数 + 2 个 stdout 解析器（≈200 行）、`cmd.exe`/`pnpm` 分支、超时 kill 逻辑；`triggerBackfillDurations` / `triggerEnrichTokens` 改为经 runner 调用（仍保持「索引完成后自动启动」的行为与 `emitLibraryUpdated` 时机）。
**保留面**：watcher 与 debounce、`initializeServices()` 在索引完成后的调用、`clearPathCaches` / `closeReadOnlyDbs`、`emitLibraryUpdated('index'|'rebuild'|'enrich'|...)` 的事件与时机、effective 词典回填只在 rebuild 成功后。

**依赖与构建**：`apps/desktop/package.json` + `"@okashi/indexer": "workspace:*"`；`electron.vite.config.ts` 的 main rollup `input` 增加 worker 入口（与 `dictionaryImportWorker` 同形）；`apps/desktop` 的 `dev` 脚本前置构建 `@okashi/indexer`（现在只构建 `@okashi/jp-nlp`），`build` 门禁先 `pnpm build`。

**兼容策略**：CLI 子命令与 `SqliteIndexer` API 一行不改（两条路径共用同一实现）；唯一行为差异是进度来源从 stdout 变 postMessage —— 对外可见的 `/api/settings` 字段名与语义不变。
**回滚**：单批 `git revert` 即回到 CLI 链路（旧代码仍在仓库但不再被调用）。
**验证**：见 [index-in-worker/implement.md](../09-29-index-in-worker/implement.md) 的验收表；含打包态实测与取消实测。

### C2 单一数据入口（`09-29-single-db-entry`）

- 新增 `main/services/indexDb.ts`：`openIndexDb({ mode: 'read' | 'write', dbPath })` 返回连接；内部按 dbPath 缓存（读池与写连接分开）、统一 pragma（WAL / synchronous / mmap / cache）、统一在**首次打开时**执行 schema 收敛（`ensureSchema` 等 + `migrateIndexSchemaIdentifiers`）——收敛点从多处变为一处。
- 收敛调用点：`fileResolver`（含先前的 `closeReadOnlyDbs`）、`videoResolver`、`songLibraryService`（5 处）、`handlers/mediaHandlers.ts`、`apiServer.ts` 的 `PUT /api/song-duration`（该写入本身在 C4 下沉）。
- 读路径只读：`handleAllSongs` 不再以 rw 打开（schema 确保改由入口完成，查询走 read 连接）；metadata 补全保留写连接但经入口获取。
- 兼容：`resolveIndexColumn` 的双名兜底保留（ADR-0030 §3 的过渡态，等偿还后统一删）；`closeReadOnlyDbs` / `closeVideoReadOnlyDbs` 名称与调用点保留（内部转发到入口），避免 shutdown 语义变化。
- 验证：`grep -c "new Database"` 白名单化；四条读路径（曲库列表 / 歌词行 / 封面 / 时长）实机回归；旧库首开验证 schema 收敛。

### C3 业务通道收敛（`09-29-one-business-channel`）

- 新增 `renderer/utils/apiClient.ts`：`apiGet/apiPost/apiPut`（统一 base、错误形状、JSON 解析）；业务函数按域分组（search / songs / lyrics / dictionaries / tokenizer / tts / settings）。
- 删除：7+ 处 `window.okashi?.x ? … : fetch(…)` 分支（`useSearch`、`useGojuuon`×2、`useWordStats`、`useLibraryRevision`、`useAnki`×2、`useDerivedDataRefresh` 的事件分支保留 —— 事件只能走 IPC）；两处数组/对象旧形状容错。
- 删除 IPC 业务方法：`search`、`word-stats`（`main/index.ts` 的 `ipcMain.handle`、`preload.ts`、`renderer/env.d.ts` 三处同步）；`resolve-audio-path` 在 start 前核查是否已被 HTTP 取代，未使用则一并删除。
- 整形合一：`wordStats` 的 entries 映射（romaji/percentage）从 `handlers/queryHandlers.ts` 与 `services/searchRuntime.ts` 合并到一处用例（C4 建立的 `usecases/wordStats.ts`，可先后置一份再到 C4 归位）；`WORD_STATS_POS_FILTERS` 单份。
- 兼容：`dev:desktop:browser` 继续可用（它本就只走 HTTP）；Electron 下业务也走 HTTP，`window.okashi` 只剩原生面。
- 验证：四页实机（搜索/五十音/词频/Anki）；`grep renderer` 断言；`pnpm check:renderer`。

### C4 Handler 下沉与任务状态只读化（`09-29-handler-sink-task-state`）

- `workspaceConfig.validateLibraryPaths({ audioDirs, lyricsDirs, videoDirs })`：迁入「非空 / 绝对路径 / 可访问 / 歌词目录须含 `.lrc` / 视频目录只校验可访问」全部策略与逐条错误文案（文案是前端契约，逐字保留）。
- `libraryIndexer.requestRebuild(paths)`：迁入 `setRuntimePaths` → `saveSettingsJson` → 重置进度 → 置 `rebuildInProgress` → `stopLibraryWatchers` → 启动重建 → `scheduleAutoIndex('settings-save-after-rebuild')`。
- `songLibraryService.updateDurationSec(songId, durationSec)`：迁入 `PUT /api/song-duration` 的 UPDATE 与其连接管理（走 C2 入口）。
- `rebuildProgress` 只读化：导出 `getRebuildStatusSnapshot()` 返回**拷贝**（`structuredClone` 或逐字段新对象），删除 `setRebuildInProgress` 之外的直接引用暴露；handler 不再持有可变引用。
- 兼容：409 语义、错误文案、字段名全部不变；`setRebuildInProgress` 保留（重建编排内部使用）。
- 验证：设置页保存并重建全流程、非法目录四条错误文案、时长回写（播一次视频）。

### C5 配置单一解析（`09-29-config-single-truth`）

- `packages/core/src/workspace-settings.ts`：类型（`SettingsJson`）+ 纯函数 `resolveWorkspacePaths({ env, settings, runtime, defaults })` 与 `resolveTokenizerDictKind({ env, settings, prefer })`、`DEFAULT_*` 常量；无 fs、无路径解析之外的依赖（路径 `path.resolve` 由调用方传入已解析的 root 处理）。
- 桌面 `workspaceConfig.ts` 改为「读文件 → 调纯函数」；CLI 增加读 `data/settings.json` 的能力（enrich/rebuild 等构建类命令与桌面同源），env 变为 override。
- 默认值与优先级只有一份；`OKASHI_LIBRARY_DIR` legacy 别名保留在纯函数内（避免行为漂移），但标注 legacy。
- 兼容：CLI 现有 env 行为不变（env 仍优先）；桌面端行为不变（runtime → settings → env → 默认）。
- 验证：CLI 裸跑 `rebuild` 不再清索引；桌面保存路径后 CLI `search` 命中同一库；`pnpm dev:cli -- rebuild` 后 effective 词典回填语义不变。

### C6 显式错误模型（`09-29-explicit-error-model`）

- `packages/search`：`searchAny` / `wordStats` 的 `catch → []` 改为抛出带 code 的错误（或返回 `{ ok: false, error }` 判别联合 —— 选前者，改动面更小且调用点只有两处）；错误码 `db_unavailable` / `sql_failed`。
- HTTP：`/api/search` 与 `/api/word-stats` 返回 5xx + `{ error }`；IPC（若尚未删除）抛错。
- renderer：搜索页与词频/五十音页呈现错误态（复用既有空态组件，文案区分「无结果」与「查询失败」）。
- 兼容：行为变化需写 change-log（旧行为是静默空结果，对本仓是**修复**而非破坏）；回归 5 词 + 跨语言查询不变。
- 验证：临时把 dbPath 指向不存在文件 → 界面出现错误态而非「没有结果」。

## 3. 依赖变化一览

| 变化 | 位置 | 影响 |
|---|---|---|
| desktop 增 `@okashi/indexer` | `apps/desktop/package.json` | 零新增传递依赖（其依赖 ⊂ desktop 现有） |
| main rollup input 增 worker | `apps/desktop/electron.vite.config.ts` | 与 `dictionaryImportWorker` 同形 |
| `dev` 脚本前置构建 indexer | `apps/desktop/package.json` scripts | dev 启动慢一点，换来 worker 可用 |
| core 增纯函数模块（C5） | `packages/core/src/` | core 保持零运行时依赖 |
| 无新增包、无新增进程类型 | — | 不引入 `utilityProcess`、不引入新 package |

## 4. 执行顺序、门禁与回滚

```
C0（契约+门禁）──┬─→ C1（索引 worker，P0）
                 ├─→ C2（DB 入口）        ┐
                 └─→ C3（通道收敛）──→ C6 ┘
                        └─→ C4（handler 下沉）──→ C5（配置单一解析，依赖 C1）
```

- 每批必过门禁：`pnpm build` → `pnpm typecheck` → `pnpm test` → `pnpm --filter @okashi/desktop build` → `pnpm check:architecture` → 相关实机走查。
- `.vue` 与 worker 产物无类型门禁覆盖 → 改了即实机走查（沿用 AGENTS 既有纪律）。
- 回滚：逐批 `git revert`；C1 回滚后需重启 dev 应用；C2 回滚无数据影响（只涉及连接策略）；C5 回滚无数据影响（纯解析）。
- 全部子任务都不重建真实索引库；需要重建时走桌面端（或 C1 之后走新链路）。

## 5. 文档改动清单

| 文件 | 改动 |
|---|---|
| `docs/adr/0038-architecture-convergence.md` | 本轮已产出（提案）；C0 评审后改「已接受」 |
| `docs/architecture-audit-2026-09-29.md` | 本轮已产出；C0 后作为债务基线被 AGENTS 引用 |
| 根 `AGENTS.md` | 新增 4 条硬约束 + 验证要求（打包态四管线、取消实测、边界门禁） |
| `apps/desktop/AGENTS.md` | 目录结构段重写（handlers/usecases/services/server/indexDb/indexTaskRunner）+ handler 边界禁令 |
| `docs/glossary.md` | 债务册：F-02 / 双数据通道 标注清偿；新增术语「索引任务句柄」「用例层」 |
| `docs/adr/0011` | C0 时补一段「后续」：决策 3 由 ADR-0038 细化落实，F-02 由 C1 清偿 |
| `docs/adr/0030` | §3 补一句：读路径自愈点的唯一落点改由 `indexDb` 承担（C2 后） |
| `change-log/0.37.0.md`（新） | 行为变化（进度来源、错误模型）、升级注意（CLI 不再被桌面调用）、明确不做清单 |
| `packages/core/src/schema-migration.ts` / `main/services/songLibraryService.ts` 注释 | 删除已失效的「不能依赖 indexer」理由（C1 时随代码一并改） |

## 6. 风险与缓解

| 风险 | 缓解 |
|---|---|
| worker 迁移导致索引结果漂移（漏歌、漏 token、时长丢失） | 以现有库为基线断言行数/`duration_sec`；不重建真实库；enrich/backfill 的触发时机逐条对照原实现 |
| worker 入口在打包产物中缺失（rollup input 漏加 / dist 未构建） | C1 验收强制包含 `pnpm package:desktop` 后实测；`check:architecture` 加一条 dist 存在性断言 |
| 删除 IPC 业务方法后遗漏 renderer 调用点 | C3 start 前全量 grep；`pnpm check:renderer` + 四页实机 |
| 传输收敛期间出现半 IPC 半 HTTP 中间态 | C3 单批完成，不跨版本共存 |
| handler 下沉时改动前端依赖的错误文案 | 四条错误文案列入 C4 验收逐字比对 |
| 用例层重新堆回 handler（本决策失效） | `check:architecture` 的 handler 禁令 + review 时以「handlers 内是否出现 fs/SQL/规则分支」为判据 |

## 7. 明确不做（与本任务范围外的边界）

1. 不重构播放/插曲/输出设置/字幕/TTS 的行为契约（ADR-0026/0031/0032/0033/0034/0037）。
2. 不改 `songId` 身份设计、不改 schema 标识符、不收敛既有命名债（ADR-0030）。
3. 不引入通用 JobRegistry / 事件总线 / repository 抽象；词典下载、TTS 安装、metadata 补全不进统一任务抽象。
4. 不做 HTTP 鉴权、不改端口、不改 Origin 白名单策略。
5. 不处理 `packages/online-music/`（未入库孤立产物）。
6. 不在本任务内做性能优化、不做 renderer 组件重构。