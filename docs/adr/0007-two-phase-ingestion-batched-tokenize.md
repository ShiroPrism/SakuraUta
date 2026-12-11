# ADR-0007: 两阶段入库 + \n 拼接批量分词 + worker 编译产物入口

- **Status:** Accepted（**部分失效**：见下方修订注记）
- **Date:** 2026-08-04

> **修订注记（2026-09-30，ADR-0039）**：本 ADR 的三个决策中，「两阶段入库」与「worker 编译产物入口」**仍然有效**；「`\n` 拼接批量分词」已随 0.8.0 的 Lindera 迁移调整，请以 ADR-0008 与 `change-log/0.8.0.md` 为准。另外，阶段二在桌面端的**执行形态**已被 ADR-0038 决策 1 改写：不再是 fire-and-forget 派生 `enrich-tokens` 子进程，而是 worker_thread 内的 `backfill-durations → enrich-tokens` **串行链**（`docs/glossary.md` §两阶段入库 已同步）。正文按冻结纪律保留原样。

## Context

用户报告：音乐库入库重建极慢——2 首歌 ~34 秒，1347 首歌（F:\Music\jp，~77k 歌词行）直接"卡死"。change-log 0.3.x-0.5.0 多轮修复（worker_threads、duration 延迟解析）后仍未解决。经 chrome-devtools 实测与分层计时，根因有三层：

1. **sudachi-wasm 0.1.5 每次 `tokenize` 调用有 ~200-400ms 固定开销**，与文本长度几乎无关（40 字=194ms；1000 行拼接=707ms）。上游 2021 年停更，无新版本。真实歌词（均长 10.8 字）实测 mode C ≈ 9.4ms/行、mode A ≈ 4.9ms/行。索引期逐行调用 → 77k 行 = 数小时 CPU，即"千首卡死"。
2. **tsx 开发环境下 worker_threads 无法加载 TS worker**：Node 24 原生 type-stripping 会执行 `worker.ts` 但不做 `.js→.ts` 映射（`Cannot find module '.../sudachi-analyzer.js'`），且 tsx loader 经 `--import`（含 file URL 形式）注入 worker 线程实证无效 → `WorkerSudachiAnalyzer` 降级为进程内同步分词，主线程阻塞、进度停摆。
3. **降级后 `warmup()` 是 no-op**（`ensureWorker` 提前返回），7.7 秒 WASM 冷加载落在 rebuild 中途；且降级路径 `analyzeBatch` 仍逐行 `fallback.analyze`（200-400ms/行），批量优化在降级路径失效。

补充实测：即使 worker 正常 + 批量分词，单 worker 处理 77k 真实歌词行仍需 ~12 分钟（mode C），"1 分钟"验收基线在单 worker 下物理不可达。

## Decision

**三管齐下，按"优先修根因"原则：**

1. **\n 拼接批量分词**（`jp-nlp/sudachi-analyzer.ts` 的 `tokenizeTextsBatched`）：多行用 `\n` 拼成单次调用（`BATCH_LINE_LIMIT=1000`/块），`\n` 在分词结果中稳定独立成 token，据此拆回逐行；逐行校验 surface 拼接等于原文，失败行回退单行分词。worker 与进程内 analyzer 共用同一实现。

2. **worker 入口优先编译产物**（`worker-analyzer.ts`）：tsx 环境下优先 `../dist/worker.js`（plain node 直跑，无 loader 依赖），仅 dist 缺失时回退 tsx 路径；`dev:cli` 与桌面 `dev`/`dev:server` 脚本显式先 `pnpm --filter @okashi/jp-nlp build` 保证 dist 新鲜。另修：`warmup()` 降级后预热进程内 WASM；`terminate()` 期间 worker 非零退出不再误报降级。

3. **两阶段入库**（用户 grilling 定案）：
   - 阶段一（`rebuild`/`index`，秒级，零 WASM）：行文本命中 `line_token_cache`（新增表，trim+NFC 为 key）则复用缓存真实 token；未命中写兜底 token（`tokenizeFallback`，pos=unknown）。
   - 阶段二（后台 `enrichTokens`，1 worker，用户选定并发度）：只对缓存未命中的行文本分词，写穿缓存并替换所有匹配歌词行的 `lyric_tokens`；可安全重复调用、中断可续。CLI 新增 `okashi enrich-tokens`；桌面端在 rebuild/index 完成后 fire-and-forget 派生子进程（同 backfill-durations 模式，ADR-0004）。
   - 验收基线（grilling 定案）：rebuild 秒级 + 进度连续；富化后台 1 worker（~760MB 内存），千首全量富化允许分钟级。

**明确放弃的替代方案**（grilling 记录）：多 worker 并行单行（内存 ×N 且每行固定开销仍在）；索引期不分词+后台富化但无缓存（重复 rebuild 重复付代价）；自编译优化 WASM（机器无 Rust 工具链，一次性投入大，留作未来根因选项）。

## Consequences

**优点：**
- 千首 rebuild 从"卡死"（>10 分钟不完成）降到 **5.7 秒**（2 首 5.6 秒、UI 触发 1.8 秒），进度连续。
- 缓存写穿后，二次及以后的 rebuild 秒级且 token 完整（无需再付 sudachi 代价）。
- 入库期零 WASM：CLI/后端不再为入库加载 164MB 词典，启动与入库解耦。
- 批量分词使任何必须分词的路径（富化、查询）吞吐提升 2-3 个数量级。

**代价：**
- 富化完成前，未缓存行只有兜底 token：原文整行可搜，但**词级/读音/变形匹配暂不可用**（用户已接受；富化后台渐进补齐，进度见 `[okashi-enrich-progress]`）。
- 新增 `line_token_cache` 表（千首约 53k 行文本，~20-30MB）。
- dev 流程显式依赖 `@okashi/jp-nlp` 构建步骤（脚本已接入；直接改 jp-nlp 源码后跑桌面 backend 需手动重建 dist）。
- `rebuild`/`index` 的 CLI 不再预热 WASM（无需）；`handleSearch` 仍按需加载（~8 秒/次，查询路径可接受）。

**遗留：**
- 发布版 sudachi-wasm 疑似未优化构建是终极根因；未来自建优化 WASM（Rust+wasm-pack）可再获 10x+，届时可考虑取消两阶段。
- 千首库首次富化约 20-40 分钟（1 worker，含 DB 替换开销）；期间搜索召回渐进改善。

## 修订注记（2026-12-12）：播放读时按需分词与后台富化进度可见

- 实机复现两类问题：① `launchLibraryRebuildTask` 此前在 `rebuildInProgress = false` 复位之前调度 `scheduleBackgroundPhase`，导致 `runBackgroundPhase` 因忙碌守卫立即退出并静默吞掉 `enrich`；② 切换词典重建时阶段一秒级完成即提示「重建完成」，而阶段二 `enrich` 在后台运行千余首歌曲时前台无进度展示且播放读路径只读 DB 并过滤 `pos='unknown'`，造成点歌零分词。
- 修正：
  1. `launchLibraryRebuildTask` 改在 `finally` 复位 `rebuildInProgress = false` 后再调度后台收敛链。
  2. `/api/settings/rebuild-status` 透出 `backgroundPhase`（含 `enrich` 的 `processed / total`），顶部状态条（`mode="enrich"`）与词典页在 `enrich` 全部完成前持续反馈进度，不提前宣称词典分词完成。
  3. `/api/line-tokens` 与 `/api/lyrics-metadata` 在未命中已入库学习词元时，使用 `searchRuntime.getAnalyzer()` 执行**纯内存读时按需实时分词**（过滤 `unknown` 兜底与非歌词符号），严守 ADR-0038 索引库单写者边界、绝不在播放读路径写 SQLite。
