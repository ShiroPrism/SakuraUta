# ADR-0038: 架构收敛 —— 索引执行模型、单一数据入口与业务通道

- 状态：**已接受（2026-09-29）· 修订（2026-10-03）**：决策 5 的「同一时刻至多一个」补**跨进程**那一层（索引库写锁落 `@okashi/indexer` + Electron 单实例锁），正文与其余决策保留原样。本文件由 2026-09-29 只读架构审计产出，与 `docs/architecture-audit-2026-09-29.md` 配套；六条决策已确认，执行批次见 Trellis `09-29-arch-convergence`（C0 立契约 → C1 索引 worker，其余 C2–C6 见父任务 `design.md` §4）。
- 相关：ADR-0011（工程健康审计基线与债务偿还顺序——本 ADR **落实其悬空的决策 3、清偿其未结的 F-02/F-06**）、ADR-0027（媒体模型泛化）、ADR-0030（索引库命名规范，§3 的读路径自愈点将由本 ADR 收敛到唯一入口）、ADR-0020（分词词典 desired/effective——本 ADR 把它推广为「配置单一解析」的样板）
- 对 ADR-0011 决策 3 的关系：**细化而非反转** —— 原文是「IPC-first 或 HTTP-first 二选一，媒体流例外」，本 ADR 选定 HTTP-first 并补齐「IPC 保留哪些面」的定义。

> **修订注记（2026-11-27）**：① 决策 1 在 0.85.0 收口中明确追加 `apps/desktop/src/main/services/ffmpegSlicer.ts` 为 `no-child-process` 门禁下的唯一显式外置工具白名单（以 `execFile('ffmpeg', ...)` 替代 `fluent-ffmpeg` 依赖）；② 决策 2 中的读侧 `closeReadOnlyDbs`/`closeVideoReadOnlyDbs` 与 `migrateIndexSchemaIdentifiers` 已统一收敛为 `indexDb.closeIndexReadDbs()`；③ 决策 3 原生面移除 `getAppInfo`（现 13 个成员）；④ 决策 4 的 `handler-no-db` 门禁已收紧至禁止 `better-sqlite3`、`services/indexDb`、`openIndex*` 与 `.prepare(`，且当前 `main/usecases/` 实际仅存 `wordStats.ts`。

> **修订注记（2026-11-28，0.86.0）**：决策 5 的写锁此前只被 **worker 侧**的 `SqliteIndexer` 五个写入口与
> `remotePlaylistService` 遵守；**主线程**自己发起的短写（`songLibraryService` 的元数据补全 / 时长回写 /
> 元信息 miss 写回）绕过协议直接 `openIndexWrite` 裸写，而 `better-sqlite3` 默认 `busy_timeout = 5000` ——
> 一旦撞上 worker 持锁（增量索引收尾链 `reproject → backfill → enrich` 每个都持锁），主进程事件循环被
> **同步冻结 5s 后抛 `SQLITE_BUSY`**，N 行缺元数据的新歌就是 N × 5s。这正是"索引期间操作卡顿无反应"的根因
> （索引本体确实在 worker 内，实测主线程只读查询最大 1ms）。收敛为：① 主线程写点一律走
> `indexDb.runIndexWrite` → `@okashi/indexer` 的 `withIndexWriteLock`（锁语义天然是 try-acquire：主线程与 worker
> 同 `process.pid`，worker 持锁时立即拒绝、0ms），拿不到锁返回 `busy` 而非等待；② `openIndexWrite` 改
> `timeout: 0` 作为最后防线（任何同步等待都是主线程冻结）；③ 慢 I/O 在取锁之前完成，锁内只写、一个事务；
> ④ `IndexWriteMode` 新增 `metadata-backfill` / `song-duration`，拒绝消息点名称主线程的写点。**锁仍只有
> `writeLock.ts` 一份实现**——本条是把主线程写点从"绕过协议"改为"走协议"，不是新增第二把锁。
> 顺带：`triggerAutoIndexNow` 只在 `hasIndexContentChange` 时才 `initializeServices()`，零变化索引不再 terminate
> 正在服务 `/api/song-lines` 的 NLP worker。正文按冻结纪律保留原样。

## 背景

2026-09-29 对 `main` 做只读架构审计（方法、证据与问题编号见 `docs/architecture-audit-2026-09-29.md`）。三个顶级事实决定了本 ADR 的存在：

1. **索引链路是进程外的 CLI 调用，且无所有权**。`apps/desktop/src/main/services/libraryIndexer.ts` 的四个 spawn 点全部是 `cmd.exe /c pnpm --filter @okashi/cli start {index|rebuild|backfill-durations|enrich-tokens}`（`:150-173`、`:296-314`、`:349-368`、`:467-489`），靠 stdout 文本标记协议回传结果（`[okashi-index-summary]` / `[okashi-progress]`），index/backfill/enrich 无超时、不存句柄、退出不 kill。ADR-0011 的 F-02（「打包产物仍 spawn pnpm，而 resources 中无 pnpm/CLI」）五个月未清偿：打包清单只有 `out/**` + `package.json`，全仓无打包态分支。同一个根因还派生出配置双解析（A-04：CLI 只认 env，每次 spawn 手抄 5 个路径）、搜索编排分叉（A-03：`cli.ts:210-320` 与 `main/services/searchEngine.ts:114-220` 是两份已分叉的实现，`SEARCH_CANDIDATE_BUDGET=32` 各写一遍）。
2. **数据入口无归属**。`data/okashi.sqlite` 在 desktop 进程内至少有 8 个 `new Database` 入口（`fileResolver.ts:158`、`videoResolver.ts:22`、`songLibraryService.ts:79/204/246/415/490`、`apiServer.ts:351`、`mediaHandlers.ts:472`），三种连接纪律（常驻池 / 每次新开 / 读路径以 rw 打开），两处 handler 直接开库（其中 `PUT /api/song-duration` 在 HTTP handler 内直接 UPDATE，绕过全部 service）。
3. **业务通道缺 facade，ADR-0011 的「单通道」决议悬空**。HTTP 已实际成为主业务通道（≈40 路由，TTS/词典/分词词典/设置全在其上），IPC 只剩 7 个业务方法与原生面；renderer 逐个 composable 自己写 `window.okashi?.x ? IPC : fetch`（7+ 份副本），同一业务在 main 被两个地方各自整形（`wordStats` 见 `handlers/queryHandlers.ts:58-71` 与 `services/searchRuntime.ts:220-233`）。

**一个必须先纠正的事实**：`packages/core/src/schema-migration.ts:13-15` 与 `main/services/songLibraryService.ts:353-356` 写着「desktop 刻意不依赖 `@okashi/indexer`，因为会把 jp-nlp / lindera 原生绑定与 music-metadata 一起打进 main」。该理由**已失效**：desktop 早已直接依赖并在 main 中 import 这三样（`apps/desktop/package.json:28-48`；`main/services/fileResolver.ts:5-7`、`main/handlers/mediaHandlers.ts:490`），构建又是 `externalizeDepsPlugin`（`electron.vite.config.ts:15-16`）→ 增加 `@okashi/indexer` 是**零新增依赖**。陈旧的理由比没有理由更危险——它会阻止后人做正确的事。

## 决策

### 1. 索引执行改为 worker_thread 内直调 `@okashi/indexer`；CLI 退出正常业务链路

- `apps/desktop/src/main` 新增索引 worker 入口（与既有两个 worker 同形：`services/dictionaryImportWorker.ts`、`@okashi/jp-nlp` 的 `WorkerAnalyzer`），worker 内 `new SqliteIndexer(...)`，进度与结果走**结构化 postMessage**，不再有文本标记协议。
- desktop `package.json` 增加 `@okashi/indexer` 依赖（零新增传递依赖）；`apps/desktop` 的 dev/build 前置需构建 indexer 的 `dist`。
- `@okashi/cli` **保留原样**（`packages/*` 必须可在 Node 下独立运行、可 CLI 调用 —— 根 AGENTS 硬约束），用途收窄为：开发、运维、CI、单机排查。桌面端不再 spawn 任何 `pnpm`/CLI 子进程。

  > **修订注记（2026-09-30，ADR-0039）**：本条括注引用的「可 CLI 调用 —— 根 AGENTS 硬约束」**已不存在**于当前 root `AGENTS.md`（现行表述是「`@okashi/cli` 只作开发 / 运维 / CI 入口，**不是运行时依赖**」+「`packages/*` … 必须可在 Node 下直接导入与测试」）；`packages/AGENTS.md:7` 已同步删除该要求。且 `lyric-parser` 没有任何 CLI 命令（只经 `indexer` 间接使用），该约束对它从来就不成立。本段正文按 ADR 冻结纪律保留原样，只在此注记更正。
- **不选同进程直调**：better-sqlite3 同步写 + 目录遍历会冻结 Main 的事件循环（HTTP/IPC 全部停摆），这正是当前进程边界的唯一正当理由；worker 保留该隔离而丢掉进程外的全部代价（打包、协议、env 抄配置、不可取消）。

### 2. desktop 侧唯一数据入口 `main/services/indexDb.ts`

- 全部 `new Database`（索引库）收敛到一个模块：readonly / rw 两态、pragma 与 WAL 一次设置、schema 收敛点（`ensureSchema` 类迁移 + `migrateIndexSchemaIdentifiers`）**只在开库时执行一次**。
- 读路径**只用 readonly**（删掉「为跑迁移而 rw 打开」的形态：`songLibraryService.ts:246`）。
- `packages/*` 保持「每进程/线程自持连接」——worker 与 CLI 里天然单写者，不做跨包统一（避免过度设计）。
- `fileResolver` / `videoResolver` 的常驻只读池并入该模块，`closeReadOnlyDbs` / `closeVideoReadOnlyDbs` 的清理语义保留。

### 3. 业务通道 HTTP-first；IPC 只承载原生面与事件

- 业务 API 唯一走进程内 HTTP（`127.0.0.1:3001`，Origin 白名单已具备）；**媒体字节（audio-file / video-file / cover-file）例外** —— `<audio>`/`<video>`/CSS 无法走 IPC。
- IPC 保留：原生对话框（pick-*）、窗口控制（window-*）、事件推送（library-index-updated 与 window-*-state）、以及随设置页走的能力（get-app-info）。

  > **修订注记（2026-09-30，ADR-0039）**：本保留清单是**封闭的**且不含 Anki，而 Anki 的三个业务方法（`anki-submit-card` / `anki-check-connect` / `anki-get-song-lyrics`，后两条在收敛前已是死链）曾长期在 IPC 上承载业务能力 —— 代码与本 ADR 直接矛盾，且无任何 ADR 背书（`no-ipc-business-search` 门禁当时只匹配 `search|wordStats`，拦不住它）。已由 0.38.0 收敛：Anki 业务能力迁到 `POST /api/anki/cards`，只保留复用 `pick-library-directory` 的原生系统目录对话框；`window.okashi` 面现**恰好等于**白名单，由 `ipc-native-surface-only` 门禁断言。见 ADR-0039 决策 2。正文按冻结纪律保留原样。
- renderer 收敛为**一个 api client 模块**，删除 7+ 处「IPC or HTTP」二选一与旧形状容错；`search` / `word-stats` 两个 IPC 业务方法随迁移删除（preload 与 `renderer/env.d.ts` 同步）。
- `dev:desktop:browser`（无 Electron 的纯浏览器联调）因此继续成立——这是 HTTP-first 相对 IPC-first 的决定性优势。

  > **修订注记（2026-09-30，ADR-0039）**：按环境定位策略（ADR-0039 决策 8），`dev:desktop:browser` 是**开发辅助环境、不是产品运行目标**，因此「浏览器联调继续可用」**不能作为** HTTP-first 的主要理由。HTTP-first 的正当理由是「单一传输、消灭 IPC-or-HTTP 二选一、消灭第二实现」；浏览器联调可用只是**附带收益**。正文按冻结纪律保留原样。

### 4. Handler = transport；少量用例层承载业务规则与响应形状

- `handlers/*` 只做：参数解析、形状校验、状态码、调用下游、写响应。禁止直接 `new Database`、禁止遍历用户目录、禁止改运行时状态对象。
- 设立极薄的用例层（不新建宏大分层）：只搬**真正含规则或重复**的三处 —— `wordStats` 整形（两份合一份）、`libraryRebuild`（目录校验 + 重建编排）、`songDuration`（时长写入）。其余 handler 维持薄转发。
- `wordStats` 的 `WORD_STATS_POS_FILTERS` 白名单与 `toRomajiFromKana` 整形只保留一份。

### 5. 索引族任务统一句柄契约；其余任务维持各自实现

- index / rebuild / backfill-durations / enrich-tokens 四类共用一个任务句柄：`{ kind, startedAt, cancel(), done: Promise<Result>, progress }`，同一时刻**至多一个**（新任务启动前先 cancel 在跑的那个；`rebuild` 启动时 cancel 在跑的 enrich/backfill —— 它必然作废）。
- 取消语义 = `worker.terminate()` + 状态机置 `cancelled` + 资源清理由既有 `initializeServices` / 缓存清理承担。
- 词典下载、TTS 安装/重启、metadata 补全**不进入**该抽象（各自的进度与失败呈现已在 UI 上有契约，统一它们属于过度设计）。
- 顺带修一处真缺陷：`dictionaryService.importDictionary` 的「折叠」必须校验同一 zip，否则第二个用户的导入被静默忽略（`dictionaryService.ts:195-205`）。

> **修订注记（2026-10-03）**：本条与决策 1 的「同一时刻**至多一个**」原口径是**单进程内**的
> （`indexTaskRunner` 的 `currentTask` 是模块级变量），因此它挡不住 2026-10-02 深夜真实发生的形态：
> 两个进程——一个"包装进程已报退出、主进程还活着"的桌面端实例 + 后起实例（或桌面端 +
> `pnpm dev:cli -- rebuild`）——各有一把进程内锁，并发跑逐曲 `DELETE + INSERT`，把 `song_lyrics`
> 从 103,072 行写成 **206,144 行**（同句两份、id 相差约 1.3 万 ⇒ 细粒度交错，不是顺序跑两遍）。
> 现补三层，正文保留原样不改：
>
> ① **索引库写锁落在 `@okashi/indexer`**（`packages/indexer/src/writeLock.ts`）：锁文件按库文件路径派生
> （`${dbPath}.index.lock`），五个公开写方法（`rebuild` / `index` / `upsert` / `backfillDurations` /
> `enrichTokens`）各自取锁。落点选这里是因为 **CLI 不 import 桌面端代码** —— 放 `indexDb.ts` 只能挡
> 「桌面端 vs 桌面端」，挡不住真实风险的那一类。协议只有一份实现，桌面端与 CLI 都从这里取。
> ② **接管判据只有「持有者 pid 是否存活」**，刻意不做心跳/陈旧判定：`better-sqlite3` 是同步 API，
> 持有者跑长事务期间一个心跳都发不出去（真实库副本上量到整表 DELETE 的同步块 = 4.29s），
> 陈旧判定会把**正在干活**的持有者抢掉 ⇒ 方向是 fail-unsafe。pid 唯一会出错的形态是死者 pid 被复用，
> 那只导致**过度拒绝**（安全方向）。明确接受的代价：一个「活着但永久卡死」的持有者需人工删锁文件，
> 拒绝消息因此给出 pid / 任务 / 起始时间 / 锁路径。
> ③ 本 ADR 边界 2（桌面端 `new Database` 只允许出现在 `indexDb.ts`）**不被本修订违反**：它的约束对象是
> `apps/desktop/src/main/**`，而 `@okashi/indexer` 本来就自带 5 处连接。但请别把边界 2 读成
> "索引库的连接全世界只有桌面端一个入口"——不是。
>
> 另补一层进程外的闸门（同批实现）：`main/index.ts` 的 `app.requestSingleInstanceLock()`，
> 拿不到锁的第二实例**零副作用**退出（不起 3001、不启目录监听、不碰索引库、一个 handler 都不注册，
> 只在 stderr 留一行原因）—— 事故形态正是「该退的没退干净、该起的还起着」。以及索引任务的收口
> 被并入既有 `before-quit` 闸门**等待**：原先只在 `will-quit` 的 `shutdown()` 里 `void` 掉它，
> 实测干净退出之后锁文件仍留在原地（进程已走 ⇒ 后一个人按 pid 立即接管，不挡路，但不干净）。

### 6. 配置单一解析：`data/settings.json` 是唯一持久真相，env 降级为 override

- 跨进程共享的**纯函数**解析器（schema 类型 + 优先级 + 默认值单一来源）放进 `@okashi/core`（与 ADR-0030 把 schema 改名契约放 core 同理：core 无运行时依赖、两侧都已依赖它）。文件读取由各消费者自己做。
- CLI **必须能读 `data/settings.json`**，不再是「只认 env」的第二个真相（当前默认值 `data/library` / `data/okashi.sqlite` / `data/dictionaries.sqlite` 各写一遍；`OKASHI_LIBRARY_DIR` 是 legacy 别名）。
- 分词词典的 **desired / effective 双值**（ADR-0020）从特例升级为样板：凡「保存后需重建才生效」的配置都按此建模。

## 后果

**正面**

- ADR-0011 的 F-02 从「等着在发布时爆炸」变成在 C1 一次性消除；打包态 index/rebuild/enrich/backfill 恢复可用，且新增可取消、可重试、有终态。
- 同一根因（进程外 CLI）派生出的三个问题（配置手抄、搜索分叉、任务无句柄）随 C1/C5/C3 一起消解，而不是分别打补丁。

  > **修订注记（2026-09-30，ADR-0039）**：本条对「搜索分叉」**不成立**：CLI `handleSearch` 的候选编排并未随 C1/C5/C3 消解，而是长期作为与桌面端 `searchEngine.ts` 已分叉的第二实现存在（审计 A-03；root `AGENTS.md` 曾长期把它登记为「⚠️ 已知未收敛」）。实际由 **ADR-0039** 于 0.38.0 收敛：编排单一实现在 `@okashi/jp-nlp` 的 `buildSearchCandidates`，两侧分歧以 `SEARCH_CANDIDATE_PRESETS` 参数固化，门禁 `pnpm check:search-recall`（golden 逐位比对）+ `single-recall-orchestration`（首次覆盖 `packages/cli/src`）。见 ADR-0039 决策 5。正文按冻结纪律保留原样。
- 数据入口收敛后，「读路径会写库」「handler 直接开库」「schema 谁开谁改」三类隐患有唯一落点；ADR-0030 §3 的读路径自愈点从「多处挂」变为「一处挂」。
- 业务通道收敛后，新增业务面只需在一个 client、一个路由表、一处整形里各写一次。

**负面 / 代价**

- C1 触及索引这条最敏感的链路（扫描、配对、写入、进度、revision 前进），必须按 AGENTS 的回归清单逐项实测；`.vue` 与 worker 产物路径均无类型门禁完全覆盖（worker 入口须加进 `electron.vite.config.ts` 的 rollup `input`）。
- HTTP-first 意味着业务 API 仍然监听本地端口；本轮**不加鉴权**（维持回环绑定 + Origin 白名单），如需 token/一次性端口应另立任务。
- 用例层是新增的一层薄结构；只在三处落地，若未来发现「无处安放」的业务规则继续堆回 handler，等于本决策失效——需要在 review 时守住。

**风险与缓解**

| 风险 | 缓解 |
|---|---|
| worker 迁移引入索引行为回归（静默漏歌/漏 token） | 以当前库为基线：`song_state` / `song_lyrics` / `lyric_tokens` 行数与 ADR-0011 的时长保全为验收断言；不重建真实库，用副本或临时夹具库演练 |
| 打包态验证成本高（要真装一次） | C1 的验收里显式包含一次 `pnpm package:desktop` + 安装后触发一次增量索引 |
| 一次性删除 IPC 业务方法影响面不清 | C3 前先 grep 全 renderer 调用点；`resolve-audio-path` 是否已被 HTTP 取代需在 start 前核查，未使用则一并移除 |
| 传输收敛期间出现「一半 IPC 一半 HTTP」的中间态 | C3 单批完成，不跨版本共存；中间态只存在于工作分支 |

## 明确不做

1. 不重构 ADR-0026/0031/0032/0033/0034/0037 承载的播放、插曲、输出设置、字幕与 TTS 行为契约。
2. 不改 `songId` 身份设计（A-11 只登记约束：若支持同名跨根，需把根标识纳入身份；当前碰撞是 warn + 跳过）。
3. 不收敛既有 schema 命名债（ADR-0030 已登记为债，规范只约束新对象）。
4. 不做通用 JobRegistry / 事件总线 / repository 抽象 —— 只在索引族与三处用例上落地。
5. 不动 `packages/online-music/`（未入库孤立产物，删除不可恢复）。
6. 不在本 ADR 内解决错误模型（A-08 的静默降级）——那是 C6，独立验收。
