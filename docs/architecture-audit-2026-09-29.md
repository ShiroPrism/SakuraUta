# 架构审计：进程边界 / 数据入口 / 业务通道（2026-09-29）

> **历史结案横幅（2026-11-27）**：本报告记录的 P0/P1/P2 问题已通过 ADR-0038（C0–C6）、ADR-0039（架构收口）及 0.85.0 治理批次全部清偿并由 `pnpm check:architecture` 强制守护；本文仅作历史审计档案保留，现行边界以 `AGENTS.md` 与 `tests/check-architecture.mjs` 为准。

- **性质**：只读架构审计（未运行程序、未改代码）
- **输入**：`AGENTS.md`（根 / apps/desktop）、`CONTEXT.md`、`docs/adr/0001–0037`、`docs/glossary.md`、`docs/video-naming-*-2026-09-19.md`、`change-log/*`、`.trellis/workflow.md`，以及 `apps/desktop/src/main/**`（25 文件）与 `packages/*/src` 的全部关键路径
- **前置基线**：ADR-0011（2026-08-08 工程健康审计）的 17 项债务清单与 Phase 0–5 偿还顺序仍有效；本报告引用其编号，并登记 ADR-0011 之后新产生的问题
- **产出**：本报告 + `docs/adr/0038-architecture-convergence.md`（决策草案）+ Trellis 任务树 `09-29-arch-convergence`（父 + C0–C6）
- **下游**：`09-29-contract-and-gates`（立契约）→ `09-29-index-in-worker`（唯一 P0）

---

## 一、当前实际架构图

```
┌─ Renderer (Vue, sandboxed) ─────────────────────────────────────────────┐
│  composables 各自二选一： window.okashi?.x ? IPC : fetch(:3001)         │
│    ├─ 业务数据：HTTP ≈40 路由（songs/song-lines/metadata/word-detail/    │
│    │   dictionaries/tokenize/tokenizer-dictionaries/tts/settings/…）     │
│    │   IPC 仅 7 个业务方法（search / word-stats / resolve-audio-path /   │
│    │   library-revision / anki×3）                                       │
│    ├─ 媒体字节：只能 HTTP（<audio src=/api/audio-file>、<video src=…>、  │
│    │   CSS background=/api/cover-file）                                  │
│    └─ 原生面 / 事件：IPC（pick-* ×3、window-* ×11、library-index-updated │
│        与 window-*-state 事件）                                          │
└──────────────────────────┬──────────────────────────────────────────────┘
                           │ contextBridge（22 方法，纯转发）
┌─ Preload ────────────────┴──────────────────────────────────────────────┐
└──────────────────────────┬──────────────────────────────────────────────┘
┌─ Electron Main ──────────┴──────────────────────────────────────────────┐
│  index.ts               启动编排 + ipcMain.handle 转发 + 窗口/菜单        │
│  server/apiServer.ts    手写顺序 if 路由（≈40 路由）+ 就地装配依赖上下文   │
│  handlers/* (8 文件)    参数解析 + 业务规则 + 直接开 DB                   │
│  services/* (14 文件)   模块级可变状态 + 编排 + 也直接开 DB               │
│  windows/mainWindow.ts                                                   │
└───┬────────────┬───────────────┬──────────────┬───────────────┬─────────┘
    │ import（external，运行时走 node_modules）                            │
    ▼            ▼               ▼              ▼               ▼
 @okashi/     @okashi/       @okashi/       @okashi/      better-sqlite3 +
 search       jp-nlp         dictionary     tts + lyric-  music-metadata
 (SQL)        (worker 分析器)  (store)       parser        （直接依赖）
    │
    │ spawn ← 正常业务链路（非仅开发/调试）
    ▼
 cmd.exe /c pnpm --filter @okashi/cli start {index|rebuild|backfill-durations|enrich-tokens}
    │  env 传参；stdout 文本标记协议（[okashi-index-summary] / [okashi-progress]）
    ▼
 @okashi/cli → @okashi/indexer → better-sqlite3 写 data/okashi.sqlite

外部进程：VOICEVOX 引擎（detached spawn + unref，不随宿主退出而终止）
文件系统：data/okashi.sqlite(+WAL) · data/dictionaries.sqlite · data/settings.json
          · data/dicts · data/tts-models(+cache/quarantine) · cover-cache · 曲库目录
```

**一句话**：`packages` 之间的依赖是干净的（无一 import desktop）；但 desktop Main 与 packages 的分工不是「壳 vs 核心」，而是「谁先写的」——搜索编排、路径解析、元数据补全、schema 自愈、词频整形都在 Main 里各有一份（A-03/A-05/A-07）。

---

## 二、关键调用链

| # | 链路 | 证据 |
|---|---|---|
| 1 | 搜索：Renderer → IPC `search` / HTTP `/api/search` → `searchRuntime.handleSearch` → `searchEngine.executeSearch`（候选扩展/分组）→ `SqliteSearchService.searchAny`（每次查询新开连接） | `renderer/composables/useSearch.ts:156-159`；`main/index.ts:115-120`；`main/services/searchRuntime.ts:87-89`；`main/services/searchEngine.ts:114-220`；`packages/search/src/index.ts:97-99` |
| 2 | 索引：`libraryIndexer` spawn `pnpm … cli start index` → CLI 读 env → `SqliteIndexer` 写库 → stdout `[okashi-index-summary]` → Main `JSON.parse` → `initializeServices()` → `emitLibraryUpdated('index')` → revision 前进 | `main/services/libraryIndexer.ts:126-247`；`packages/cli/src/cli.ts:322-368`；`main/services/libraryEvents.ts:41-45` |
| 3 | 重建：HTTP `POST /api/settings/library` → handler 校验目录 + 就地改 `rebuildProgress` + `setRebuildInProgress(true)` → spawn CLI rebuild（`[okashi-progress]`）→ 回填 effective 词典 → `initializeServices` → 清缓存 → 重启 watcher → `emitLibraryUpdated('rebuild')` → fire-and-forget enrich | `main/handlers/settingsHandlers.ts:166-283`；`main/services/libraryIndexer.ts:449-597` |
| 4 | 释义：HTTP `/api/word-detail` → `dictionaryService.lookupToken` → `DictionaryStore`（模块级长连接）→ sandboxed HTML；导入另走 worker_thread | `main/services/dictionaryService.ts:22-36`、`:195-205` |
| 5 | TTS：HTTP `/api/tts/*` → `ttsService` → `@okashi/tts` `ensureRunning()` → detached spawn 引擎 + 轮询 `/version`；朗读的插曲暂停在 renderer 侧按 owner 计数 | `main/services/ttsService.ts:59-99`；`packages/tts/src/engine-manager.ts:204-256` |

---

## 三、已确认问题

> 每条：**结论 → 证据 → 影响**。P0 = 会坏/已坏；P1 = 结构性且正在放大；P2 = 真实但可暂缓。

### A-01 (P0) 打包态四条索引管线结构性断裂（ADR-0011 F-02 未清偿，本次复核确认）

- 四个 spawn 点全部 `cmd.exe /c pnpm --filter @okashi/cli start …`：`libraryIndexer.ts:150-173`、`:296-314`、`:349-368`、`:467-489`
- 打包清单只有 `out/**/*` + `package.json`（`apps/desktop/package.json:56-59`），`package:win` 走 `pnpm deploy --prod`（`apps/desktop/package-win.mjs:52-59`）→ 产物无 pnpm、无 CLI、无 packages
- 全仓 `isPackaged` 仅 3 处，均与 spawn 无关（`main/index.ts:28/40`、`main/server/apiServer.ts:381`）→ 无打包态分支
- **影响**：发布版 index/rebuild/backfill/enrich 全失败，且降级为 `watcherError` 文案或仅 console。项目未发布，尚未撞上。

### A-02 (P0) 把 CLI 当内部 API：进程外 + 脆弱 stdout 协议 + 无生命周期

- 协议 = 文本标记 + JSON 行：`[okashi-index-summary]`（`libraryIndexer.ts:184-210`）、`[okashi-progress]`（`:519-543`）；CLI 侧 `console.log` 与协议同一路 stdout（`cli.ts:337-343`、`:377-401`）
- 解析失败=静默：`parsedSummary ?? { 全部 0 }`（`libraryIndexer.ts:231-237`）→ 索引成功但输出格式变了，界面显示「0 首」
- index/backfill/enrich **无超时、不存句柄、退出时不 kill**；仅 rebuild 有 2h 超时（`:468-508`），且 `child.kill()` 杀的是 `cmd.exe`，Windows 下孙进程（node/pnpm）未必随之退出；shutdown（`apiServer.ts:396-403`）不碰任何子进程
- backfill/enrich 失败只 `console.error`（`:328-337`、`:382-393`）—— 不呈现、不可重试、不可观测
- **影响**：这是「不必要的进程边界」本体，且没换来隔离：取消、重试、并发控制全部无法实现。

### A-03 (P1) 搜索编排两份实现且已分叉（ADR-0011 F-06 同类债务重现）

- `SEARCH_CANDIDATE_BUDGET = 32` 各写一遍：`cli.ts:30` / `searchEngine.ts:38`
- 实质差异：

| 维度 | CLI `handleSearch` | 桌面 `executeSearch` |
|---|---|---|
| 整词优先路径 | 无 | 有（`shouldPreferWholeWordSearch`，`searchEngine.ts:76-87`） |
| 候选来源 | 原文 + 假名变体 + `expandJapaneseVerbForms` + token 的 base **与 surface**（`cli.ts:235-261`） | 原文 + 假名变体 + **仅实词 token 的 base** + reading 候选（`searchEngine.ts:180-195`） |
| 结果整形 | 去重 + 打印 | `groupSearchResults` + mediaKind 徽标 |

- **影响**：`okashi search`（也是 AGENTS 的强制回归命令）与界面搜索不是同一套召回；CLI 被当回归基准用，最危险。

### A-04 (P1) 配置：settings.json 的真相只归桌面端，CLI 侧是第二套解析器

- 两套 `findWorkspaceRoot`（`workspaceConfig.ts:10-30` / `cli.ts:32-47`）；两套 `getWorkspacePaths`，**解析顺序不同**：桌面 `runtime → settings → env → 默认`（`workspaceConfig.ts:194-251`），CLI **只认 env**（`cli.ts:113-164`）
- 默认值 `data/library`、`data/okashi.sqlite`、`data/dictionaries.sqlite` 各写一遍（`workspaceConfig.ts:214/238/242`；`cli.ts:133/151/155`）；`settings.json` 的 `tokenizerDictionary` / `tts` 各读一遍
- 代价：每次 spawn 都要手抄 5 个路径 + 词典 id 到 env（`libraryIndexer.ts:163-171` 等四处），代码明写「不显式传下去就是**静默错配**」（`:483-485`）；CLI 裸跑 rebuild 会**清空索引**（`docs/video-naming-refactor-plan-2026-09-19.md:152`）
- 反例（应保留的模式）：分词词典 **desired / effective 双值**是这套配置里唯一健康的（`workspaceConfig.ts:103-122`、`:161-192`）

### A-05 (P1) 双传输：HTTP 已是主业务通道，ADR-0011「单通道」决议悬空且已进一步漂移

- 矩阵（Renderer 实际用法，均有证据）：

| 能力 | IPC | HTTP | 备注 |
|---|---|---|---|
| search / word-stats / library-revision | ✅ | ✅ | **双写**；renderer 逐个 composable 自己 `window.okashi?.x ? IPC : fetch`：`useSearch.ts:156`、`useGojuuon.ts:70/174`、`useWordStats.ts:69`、`useLibraryRevision.ts:103`、`useAnki.ts:229/253`、`useDerivedDataRefresh.ts:91` —— **7+ 份传输决策副本** |
| songs / song-lines / song-metadata / lyrics-metadata / line-tokens / song-stats / song-duration | — | ✅ | 仅 HTTP |
| dictionaries / word-detail / tokenize / tokenizer-dictionaries / tts / settings | — | ✅ | 仅 HTTP（0.36 的 TTS 全部走 HTTP） |
| audio-file / video-file / cover-file | — | ✅ | **结构性必须 HTTP**（`<audio>/<video>`/CSS 不能走 IPC） |
| pick-* / window-* / 事件推送 | ✅ | — | IPC 唯一合理归属 |

- 同一业务两个整形点：`wordStats` 响应整形两遍（`handlers/queryHandlers.ts:58-71` vs `services/searchRuntime.ts:220-233`）、`WORD_STATS_POS_FILTERS` 两份（`queryHandlers.ts:7-14` vs `searchRuntime.ts:18-25`）；搜索响应还残留「数组 or 对象」旧形状容错（`useGojuuon.ts:176-183`）
- **判断**：不是「双通道本身错」，而是**缺一层 application facade**——业务用例在 renderer 被拆成两种调用形状，在 main 被拆成两个整形点，谁都不是权威。

### A-06 (P1) Handler 层承载业务规则、文件系统与运行时状态

- `containsLrcFile`（`handlers/settingsHandlers.ts:71-94`）：handler 内 BFS 遍历用户整个歌词目录树
- 同一 handler 是**策略集合**：绝对路径、非空、必须含 `.lrc`、视频目录豁免（`:202-253`）
- 编排重建：`setRuntimePaths` → `saveSettingsJson` → **就地改写 `rebuildProgress` 的 8 个字段**（那是 service 导出的同一对象引用）→ `setRebuildInProgress(true)` → `stopLibraryWatchers` → `launchLibraryRebuildTask` → `scheduleAutoIndex`（`:255-272`）
- HTTP handler 直接开库写：`PUT /api/song-duration` → `new Database` + `UPDATE song_state`（`server/apiServer.ts:333-369`）；`/api/song-stats` 在 handler 内 `new Database(readonly)`（`handlers/mediaHandlers.ts:467-485`）
- `apiServer.ts` 本身是手写顺序路由器（≈40 次 `if (await handle…Request(...)) return;`），每个 handler 的依赖上下文**就地 new**（`:100-330`）——无统一 facade，也无从枚举端点
- **影响**：这些规则只存在于 HTTP 传输层（无第二调用方，也无法单测）；`rebuildProgress` 的写入者分散在 handler 与 service 两处。

### A-07 (P1) SQLite：一个库 8+ 个进程内连接入口、3 种连接纪律、2 处读路径写库

| 入口 | 模式 | 纪律 | 证据 |
|---|---|---|---|
| `packages/indexer`（CLI 子进程内） | rw | 每任务新开、finally 关（6 处） | `packages/indexer/src/index.ts:270/409/543/1003/1077` |
| `packages/search` 搜索 | **rw**（读库却可写） | 每次查询新开/关 | `packages/search/src/index.ts:99` |
| `packages/search` 词频 | readonly | 每次调用新开/关 | `packages/search/src/index.ts:325` |
| `fileResolver` | readonly | **常驻池** + `closeReadOnlyDbs` | `main/services/fileResolver.ts:150-174` |
| `videoResolver` | readonly | 常驻池（独立一份） | `main/services/videoResolver.ts:22` |
| `songLibraryService` | readonly / **rw** | 每次调用新开/关（5 处） | `main/services/songLibraryService.ts:79/204/246/415/490` |
| `apiServer`（handler 内） | rw | 就地新开/关 | `main/server/apiServer.ts:351` |
| `mediaHandlers`（handler 内） | readonly | 就地新开/关 | `main/handlers/mediaHandlers.ts:472` |

- **读路径会写库**：`handleAllSongs` 以 rw 打开只为跑 `ensureSongStateSchema` + SELECT（`songLibraryService.ts:246-247`）；后台 metadata 补全另开第二条写连接（`:204-213`）
- **schema 归属 = 「谁开库谁负责」**：`ensureSchema`（indexer）、`ensureSongStateSchema` / `ensureSongMetadataColumns`（songLibraryService）、`migrateIndexSchemaIdentifiers`（core）三处都在探测/改列
- WAL 设置不一致：`fileResolver` 设、indexer 设、`packages/search` 与 handler 内的 `new Database` 不设

### A-08 (P2) 「静默降级」仍在核心查询路径（ADR-0011 明令禁止的模式）

- `catch { return [] }`：`packages/search/src/index.ts:263-264`（搜索失败 = 零命中）、`:420-421`（词频失败 = 空）；配合 A-02 的 `parsedSummary ?? 0`
- 视频命名审计已写「静默零命中」是这类漂移的化石；`08-09-online-music-providers/prd.md` 已把「禁止吞错返回空数组」写进 PRD —— **同一仓库两套标准**

### A-09 (P2) 后台任务：9 类任务、无统一生命期、部分真并发

| 任务 | 状态表示 | 互斥 | 取消 | 失败可见性 |
|---|---|---|---|---|
| 自动增量索引 | `autoIndexInProgress/Pending` + 2s debounce | 受 `rebuildInProgress` 拦截 | ❌ | watcherError 文案 |
| 重建 | `rebuildInProgress` + 共享 `rebuildProgress` 对象 | HTTP 409 拦 | ❌（2h 超时 + kill cmd.exe） | `progress.message` |
| backfill-durations | **无** | ❌ | ❌ | 仅 console |
| enrich-tokens | **无** | ❌ | ❌ | 仅 console |
| metadata 补全 | `metadataBackfillInFlight` promise | 单飞 | ❌ | 仅事件 |
| 词典下载 | `dictionaryAssets` 进度对象 | `isDownloading` | ❌ | 进度 + 错误 |
| 词典导入 | `inFlightImport` promise | **「折叠」但不校验同一 zip** | ❌ | 抛错 |
| TTS 模型安装 / 重启 | `installState` / `modelsCache` | 部分 | ❌ | 有 |
| watcher | `watcherReady/watcherError` | — | 有 stop | 有 |

- 真并发风险（可达）：`triggerAutoIndexNow` 结束时 fire-and-forget 启动 enrich（`libraryIndexer.ts:268-272`）；重建路径也 fire-and-forget 启动 enrich（`:583-584`）。两者**都不存句柄** → 「重建开始」无法取消「上一轮索引触发的 enrich」，两个进程可能同时写 `lyric_tokens`（一个 DELETE/INSERT 全量，一个 UPDATE）。WAL 能扛住不崩，但结果是**不确定的 token 状态**。
- 另一处真缺陷：并发导入两个不同 zip 时，第二个调用直接复用第一个的 promise → **用户 B 的 zip 被静默忽略**（`dictionaryService.ts:195-205`）。

### A-10 (P2) 模块级单例与生命周期：有好的做法，也有三处漏洞

- 好：`initializeServices()` 明确 terminate 旧 analyzer（`searchRuntime.ts:49-68`）；`stopLibraryWatchers` 幂等；`closeReadOnlyDbs` / `closeDictionaryService` 成对
- 漏洞 1：`previewAnalyzers` LRU（2 份 native 词典）**永不释放**，shutdown 不清理（`searchRuntime.ts:176-203`）
- 漏洞 2：`rebuildProgress` 是 service 持有、handler 直接改的共享可变对象（见 A-06）
- 漏洞 3：主进程有**两份「当前 db 路径」**：`main/index.ts:36`（模块变量 `dbPath`，供 Anki）与 `searchRuntime.ts:29`（`currentDbPath`，供其余）
- 待确认：TTS engine `detached + unref`、关应用不杀（`packages/tts/src/engine-manager.ts:223-224`）——像是有意的常驻服务，但无任何文档声明

### A-11 (P2) 领域身份：`songId = (video:)? + 相对(自己那类根)路径` —— 多根同名静默丢数据

- 身份规则集中在 core（`packages/core/src/index.ts:60-91`），生成在 scanner（`packages/indexer/src/scanner.ts:583`、`:638`）
- 碰撞处理是「保留第一个 + `console.warn`」：两个音频根各有 `a/b.lrc` 时**第二首不会被索引、界面无任何提示**（`scanner.ts:584-588`；视频同形 `:639-643`）。`audioDirs[]` 是多根配置，所以这不是理论问题
- 类型信息靠前缀承担：`mediaKindOfSongId` 与 `song_state.media_kind` 是同一事实的两个来源（ADR-0030 已登记为「有意为之」）；任何一处漏 `stripMediaPrefix` 就泄漏 `video:` 到界面（现靠 5+ 处调用点自觉：`renderer/App.vue:267`、`renderer/components/SongHitsCard.vue:101`、`renderer/composables/usePlaybackQueue.ts:2`）
- 改动成本：`songId|song_id|前缀相关` 命中 **81 文件 / 1133 处**（renderer composables 21、components 9、main services 7、shared types 6…）→ **本轮不动，只登记「若要支持同名跨根，需把根标识纳入身份」这一约束**

### A-12 (P3) 零散确认项

| 项 | 事实 | 证据 |
|---|---|---|
| `packages/online-music/` | 未入库、被 gitignore 的孤立产物，仓内 0 引用；**删除不可恢复** | `change-log/0.34.0.md:101` |
| 「desktop 不能依赖 indexer」的理由**已失效** | desktop 已直接依赖 `@okashi/jp-nlp`（lindera native）、`better-sqlite3`、`music-metadata`（`apps/desktop/package.json:28-48`；main 内直接 import：`fileResolver.ts:5-7`、`mediaHandlers.ts:490`）；main 构建 `externalizeDepsPlugin`（`apps/desktop/electron.vite.config.ts:15-16`）→ 加 `@okashi/indexer` **零新增依赖**。陈旧理由写于两处：`packages/core/src/schema-migration.ts:13-15`、`main/services/songLibraryService.ts:353-356` | 同左 |
| `OKASHI_LIBRARY_DIR` legacy 别名 | 两个解析器各读一次 | `cli.ts:123`、`workspaceConfig.ts:213` |
| 词典 worker 与主进程各持一个 `DictionaryStore` | 靠 WAL 并存；导入已串行化 | `main/services/dictionaryImportWorker.ts:25` vs `dictionaryService.ts:33` |
| renderer 无统一 api client | 7+ 处二选一分支 + 2 处旧形状容错 | 见 A-05 |

---

## 四、潜在风险（未证实，需运行验证）

1. **打包态失败的具体形态**（A-01）：`spawn error` 还是 `cmd.exe` 退出码 1？验证：`pnpm package:desktop` 后安装，触发一次增量索引，看 `/api/settings` 的 `watcherError`。
2. **`migrateIndexSchemaIdentifiers` 在读路径的实际调用情况**：只在 `songLibraryService.ts:4` 见其 import。若读路径确实未挂自愈点，则「新代码 + 未迁移旧库」窗口仍在（AGENTS 与 `core/schema-migration.ts` 文件头都要求「必须挂」）。验证：grep 调用点 + 造旧 schema 库打开一次。
3. **enrich 与 rebuild 真叠加时的数据结果**（A-09）：未实测是否出现 token 丢失/重复。验证：200 首夹具 → 触发增量索引 → 5 秒内点「保存并重建」→ 比对 `lyric_tokens` 行数与 `pos='unknown'` 占比。
4. **TTS engine 不随宿主退出的意图**（A-10）：验证：读 `engine-manager.ts` 全文注释 + 与作者确认（这是决策，不是事实）。
5. **`child.kill()` 在 Windows 下是否真能终止 rebuild**（A-02）：验证：给 rebuild 传极小超时，观察 `okashi.sqlite-wal` 是否继续增长。
6. **双通道响应形状漂移的现存差异**：IPC `search` 返回对象，但 renderer 仍容忍数组（`useGojuuon.ts:176-183`）——历史遗留，未证实是否还有端点形状不同。

---

## 五、因果与优先级

```
A-02（把 CLI 当 API 用）──根因──┬─→ A-01（打包必断：进程外 + 无 CLI 产物）
                                ├─→ A-04（配置双解析：跨进程只能靠 env 手抄）
                                ├─→ A-03（搜索编排分叉：CLI 与桌面各写一份）
                                └─→ A-09（任务不可取消：句柄/协议都不在自己手里）
A-05（缺 facade）──┬─→ A-06（handler 顺手做业务：没有「用例」这一层可放）
                   ├─→ A-12 renderer 传输分支
                   └─→ wordStats 整形双份 / 白名单双份
A-07（无 DB ownership）──┬─→ A-06 里 handler 直接开库
                         └─→ A-08（静默降级：无人负责「失败该长什么样」）
```

| 级别 | 问题 | 理由 |
|---|---|---|
| **必须立即收敛** | A-02 → A-01、A-04、A-09 的不可取消/并发写部分 | 四者指向同一块：**索引链路被外包给子进程且无所有权**。一起改的成本远低于分开改。 |
| **紧随其后** | A-05 + A-06 + A-07 | 传输/用例/DB 三层是同一次「边界归位」；ADR-0011 单通道决议已悬空 5 个月，越晚收敛迁移面越大（TTS/词典/分词词典全是新加的 HTTP 面）。 |
| **登记、暂缓** | A-11（身份模型）、A-08（错误模型）、A-12 | A-11 现在没坏（碰撞会 warn），动它要碰 81 文件；A-08 先立「新代码禁止吞错」的规范，再逐步清；A-12 是账目。 |

---

## 六、事实校正（推翻 / 修正的既有判断）

| 既有说法 | 实际情况 |
|---|---|
| 「desktop 刻意不依赖 `@okashi/indexer`，因为会把 jp-nlp/lindera/music-metadata 打进 main」 | **已失效**：这三样 desktop 全都直接依赖且在 main 里 import。加 indexer 零新增依赖。 |
| 「索引必须在独立进程，因为 better-sqlite3 同步写会冻结事件循环」 | 结论仍对，但**理由不指向「独立进程」**——仓库已有两个 worker_thread 先例（词典导入、WorkerAnalyzer）解决同一问题。 |
| ADR-0011 F-01「CORS `*` + 绑全网卡 + 零鉴权」 | **已修复**：现绑 `127.0.0.1`（`apiServer.ts:390`）+ Origin 白名单（`:73-91`）。但双通道的其余代价仍在，且 HTTP 面已从 15 处涨到 ≈40 路由。 |
| 「CLI 是开发/调试入口」 | 实际是**四条正常业务管线**的执行体（index/rebuild/backfill/enrich）。 |
| 「`packages/indexer` 只做扫描+入库」 | 成立（scanner 明确不依赖 SQLite/NLP）；重复的是**编排层**（desktop 的 CLI 调用与 CLI 的子命令解析），不是入库逻辑本身。 |

---

## 七、附录：传输矩阵汇总

- **IPC（preload 22 方法）**：业务 7（search / word-stats / resolve-audio-path / library-revision / anki×3）+ 原生面 13（pick×3、window×11 含 2 个事件订阅）+ 2 个事件订阅（`library-index-updated`、`window-*-state`）
- **HTTP（≈40 路由）**：media/lyrics 14、settings 4、dictionary 6、tokenizer-dictionaries 3、tokenize 1、search+word-stats 2、tts 10
- **唯一不可替代的 HTTP 面**：audio-file / video-file / cover-file（媒体字节）
- **唯一不可替代的 IPC 面**：pick-* 对话框、window-* 控制、事件推送