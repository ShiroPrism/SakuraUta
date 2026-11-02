# AGENTS.md — SakuraUta

本文件是仓库级快速协作规则，默认适用于整个 monorepo。**只放"每次工作都必须预先知道的硬约束"**：
实现级回归清单、单组件契约、历史事故、ADR 细节一律不放这里，按下面「改动入口」表去对应文档取。

产品名是 **SakuraUta**；`okashi` 是**内部技术名**（`@okashi/*`、`window.okashi`、
`OKASHI_*`、CLI 与数据库/缓存文件名）。改产品品牌时不得顺手改内部命名；发布版本只维护
root 与 `apps/desktop/package.json` 两处，内部 `private` 包不写 `version`。见 ADR-0047。

## 作用域

- `AGENTS.md`：全仓默认规则（架构边界 / 通用验证 / 文档纪律）
- `apps/desktop/AGENTS.md`：桌面端局部规则 + **实现级回归清单**（改桌面代码前必读）
- `packages/AGENTS.md`：核心包局部规则 + 包级验证底线

## 核心边界（全仓硬约束）

- `packages/*` 是核心能力层：不得依赖 Electron / Renderer / UI，必须可在 Node 下直接导入与测试。
- `@okashi/cli` 只作开发 / 运维 / CI 入口，**不是运行时依赖**；桌面端不得以 CLI 子进程作为业务调用链。
- Electron 只是桌面壳：Main / Renderer / IPC 边界必须清晰，主进程直接调用核心包 API。
- **环境定位**：**Electron 桌面壳 = 唯一的产品运行环境**；`pnpm dev:desktop:browser`（无 preload）= **开发辅助环境，不是产品运行目标**。三条推论：① **不为浏览器模式新增产品能力、不为它保留第二实现**（一个能力若只在浏览器模式下需要第二条路径，那条路径就不该存在）② 浏览器模式的功能完整性**不作验收标准**，只要求「能加载 + 控制台无 error」这个开发工具底线 ③ 既有的廉价降级守卫（「当前模式不支持…」）保留不动。术语见 `docs/glossary.md` §架构边界与协作。
- NLP 能力统一经 `packages/jp-nlp` 暴露；词典是外部资产（开发态新环境先 `pnpm fetch:dicts`；安装版在设置页按需下载，安装包不内置）。
- 修改 API / IPC / 数据结构 / schema 时，必须同步更新调用方与类型声明。
- 优先修根因，不做表面 patch。

### 架构收敛后的四条边界（ADR-0038；改相关代码前先读该 ADR）

1. **索引族只在 worker 内执行，桌面端不得启动子进程**：index / rebuild / backfill-durations / enrich-tokens 经 `main/services/indexTaskRunner.ts` 在 worker_thread 内直调 `@okashi/indexer`。族内同一时刻至多一个任务；索引完成后的后台阶段是 `backfill → enrich` **串行链**（各自 fire-and-forget 会互相顶掉）；**rebuild 只跑 enrich**（不触发全量音频解码）。⚠️ 「至多一个」是**进程内**口径，跨进程由 `@okashi/indexer` 的索引库写锁兜住（锁文件按 `dbPath` 派生，**接管只看持有者 pid 是否存活**，无心跳/陈旧判定），桌面端另有 `requestSingleInstanceLock`（第二实例零副作用退出）。两把锁协议只在 `writeLock.ts` 一份，不得在 CLI 或 main 里各写一套（ADR-0038 决策 5 的 2026-10-03 修订注记）。
2. **索引库只有一个连接入口**：`apps/desktop/src/main/**` 内 `new Database` 只允许出现在 `main/services/indexDb.ts`（池化只读 / 一次性只读 / 短写三态）；**池句柄调用方不得 close**；读路径一律 readonly；schema 收敛（改名迁移 + 补列）只在该入口按库路径发生一次。
3. **业务通道 HTTP-first**：新增业务能力一律走进程内 HTTP（`127.0.0.1:3001`）；IPC 只承载原生面（对话框 / 窗口控制 / 事件推送）；媒体字节走 URL（例外清单 = `audioUrl` / `mediaUrl` / `coverUrl` / `POST /api/tts/speak`，登记在 `apiClient.ts` 头部，基址只有 `renderer/utils/apiBase.ts` 一份）。renderer 唯一业务入口是 `renderer/utils/apiClient.ts`，**不得**再写「IPC or HTTP」二选一。
4. **`main/handlers/*` 只做 transport**：解析 / 形状校验 / 状态码 / 写响应；含规则或整形的用例放 `main/usecases/*`（**只三处**：词频整形 / 重建编排 / 时长写入），不得扩成通用分层。

### 两条防复发元规则

- **不得再造第二份真相**：跨进程共享的解析与口径只在 `@okashi/core`（schema 改名清单 / 曲库路径解析 / 词性口径 / 歌词文字判定）；配置优先级只在 `resolveWorkspacePaths`（CLI 与桌面端同源读 `data/settings.json`）；同一能力不得出现第二实现 / 第二传输 / 第二连接。
- **不引入无 ADR 依据的抽象**：`utilityProcess` / 通用 JobRegistry / 事件总线 / 新 package 属 ADR-0038「明确不做」，需要时先修订 ADR。

搜索召回**已收敛**（ADR-0039，0.38.0）：候选编排单一实现在 `@okashi/jp-nlp` 的 `buildSearchCandidates`；desktop 与 CLI 的既有分歧以 `SEARCH_CANDIDATE_PRESETS` 的 flag 组合**固化**（裁决待产品判断，别顺手统一）；改召回/候选口径必须过 `pnpm check:search-recall`（golden 逐位比对）并记 change-log。

## 改动入口（先读哪份文档；本文件不复述细节）

| 你要改的东西 | 先读 |
| --- | --- |
| 索引族 / worker / 任务句柄 | ADR-0038 决策 1/5 + `apps/desktop/AGENTS.md` 验证重点 |
| 索引库 schema（改列名 / 新对象命名） | ADR-0030（**改名不需要重建**；读路径自愈点 = `indexDb`） |
| 媒体模型（`media_kind` / `video:` / `song_subtitles`） | ADR-0027 |
| 字幕解析 / 字幕配对 | ADR-0029 + `pnpm check:subtitle-pairing` |
| 搜索召回 / 排序 / 跨语言汉字 | ADR-0039 + `pnpm check:search-recall`（golden 逐位比对）· ADR-0008 / 0009 / 0010 / 0017 |
| Anki 制卡 / 传输边界（apiClient / IPC 原生面 / 媒体字节例外）/ TTS 引擎回收 / 环境定位 | ADR-0039 |
| 外部歌单导入（provider / 换源 / 落盘 / 导入门禁 / 在线歌单统一入口） | ADR-0041 · ADR-0046 |
| 非网易云歌单（匿名读取 / 凭据方案 / 音源路由 / Spotify·Apple·YouTube 为何不做） | **ADR-0044** |
| 在线歌单 / 远程曲目（歌词投影与重投影 / 播放代理 / 音频·封面缓存 / 同步 / 下载为本地） | ADR-0042 |
| 分词词典（ipadic / UniDic / 词性口径） | ADR-0008 / 0020 |
| 句级罗马音 / 译文展示 / 面板文本可选性 | ADR-0033 |
| 歌词语法 Sidecar / 重复片段复用 / 语义审计 | ADR-0051 + `.trellis/spec/frontend/lyrics-grammar-sidecar-contract.md` |
| 播放互斥 / 插曲 / 输出设置 / 音量补偿 / 视频句尾边界 | ADR-0023–0026 / 0031 / 0032 / 0034 / 0040 |
| TTS 朗读 / VVM 模型 | ADR-0037 |
| 桌面端任何实现级改动 | `apps/desktop/AGENTS.md` §验证重点（逐模块回归清单） |
| 包级契约（core / search / indexer / cli） | `packages/AGENTS.md` §验证重点 |

## 仓库结构

- `apps/desktop`：Electron + Vue 桌面壳（索引族在 worker 内直调 indexer，不经 CLI）
- `packages/core`：领域模型、共享类型与**跨进程契约**（改名清单 / 路径解析 / 词性口径 / 歌词文字判定）
- `packages/jp-nlp`：多语言 NLP；`packages/lyric-parser`：LRC 与字幕解析；`packages/indexer`：扫描建库（worker 与 CLI 共用）；`packages/search`：查询与结果组织（失败抛 `SearchQueryError`，不得吞成空结果）；`packages/cli`：开发 / 运维入口
- `packages/tts` / `packages/dictionary`：外部引擎与词典资产的适配层
- `data`：默认数据库与媒体目录；`scripts`：辅助脚本；`tests`：根级手工回归脚本（须环境无关）

依赖方向（详细版见 `apps/desktop/AGENTS.md` §目录结构）：`core ← 其余包`；桌面端 `indexDb`（被所有人依赖）/ `workspaceConfig` → `searchRuntime` → `songLibraryService` / `libraryIndexer` → `apiServer` → `index.ts`。

## 常用命令

```bash
pnpm install && pnpm fetch:dicts
pnpm typecheck && pnpm test
pnpm check:architecture          # 七条门禁：ADR-0038 四条边界 + 召回编排单一实现 + 导入两条（ADR-0041）（改任何东西都跑）
pnpm check:search-recall         # 召回候选 golden 门禁（改召回/候选口径必跑）
pnpm probe:import -- --url <歌单>  # 外部歌单导入实网冒烟（默认 dry-run，不落盘）
pnpm dev:cli -- rebuild|index|search <词>
pnpm dev:desktop                 # 桌面端；dev 实例 CDP 在 127.0.0.1:9222
pnpm dev:desktop:browser         # 无 preload 的浏览器模式（**开发辅助环境，非产品运行目标**）
pnpm --filter @okashi/desktop build
```

## 验证要求（通用；实现级清单在各自 AGENTS）

- 任何改动后：`pnpm check:architecture`。既有豁免以 `// arch-gate:allow-<id> <理由>` 登记在文件里；**批次完成后删除豁免收网**，不放宽门禁。
- 改 `packages/*`：`pnpm typecheck` + `pnpm test` + 一次 `pnpm dev:cli -- search <词>` 冒烟。⚠️ 改完源码要在桌面端做运行时验证时**先 `pnpm build`**（包间解析走 `dist`）。
- 改 `apps/desktop/*`：`pnpm --filter @okashi/desktop build`，并验证启动 / 搜索 / 点击播放 / 歌词联动。
- 改索引 / 分词 / schema：提醒执行一次重建（日常走桌面端「保存并重建」；CLI 与桌面端同源解析 `data/settings.json`）。
- 改索引族或 worker：在**打包产物**（`pnpm package:desktop` / `.deploy-app`）上跑一次增量索引 + 一次重建，并实测一次**取消重建**（打包态曾是这四条管线的静默断裂点）。
- 校验类验证（「这个输入应当被拒绝 / 应当失败」）**一律用临时夹具目录**，不得拿真实曲库根当"应当失败"的输入。

## 文档索引

- 环境变量与快速开始： [README.md](README.md)
- 桌面端架构与启动： [apps/desktop/README.md](apps/desktop/README.md)
- 架构审计与收敛决策： [docs/architecture-audit-2026-09-29.md](docs/architecture-audit-2026-09-29.md) · [ADR-0038](docs/adr/0038-architecture-convergence.md) · [ADR-0039（架构收口）](docs/adr/0039-architecture-closure.md)
- 决策记录： [docs/adr/*](docs/adr/*)（按上表取入口）· 索引库命名规范： [ADR-0030](docs/adr/0030-index-schema-naming-conventions.md)
- 版本变更日志： [change-log/*](change-log/*)
- Trellis 规范： [仓库架构与运维](.trellis/spec/guides/repository-architecture-and-operations.md) · [前端入口](.trellis/spec/frontend/index.md)

## 文档维护

- ⚠️ **产物放置纪律：禁止新建 `outputs/` 式平行产物目录。** ① 手工回归检查 → 根 `tests/`（**必须环境无关**：默认参数用自造夹具，真实路径仅作可选参数；**每个脚本都要在根 `package.json` 有入口**，否则会变成死脚本目录）；② 可复用工具 → `scripts/`；③ 报告 / 审计 / 事故 → Trellis 任务目录或 `docs/`；④ 运行时日志与截图 → 不提交。单元测试放 `packages/*/tests/`（`pnpm test` 不会跑到根 `tests/`）。
- **目录命名：集合性质用复数。** 根级目录中表示「一组同类文件」的用复数（`docs/`、`tests/`、`scripts/`、`packages/`、`apps/`）；根级测试目录固定 `tests/`、根级文档目录固定 `docs/`。不机械改特殊语义或工具要求的目录（`.github/`、`node_modules/` 等），也不顺手改包内与 `apps/*` 内的子目录名（如 `packages/*/src`、`apps/desktop/src`）。
- **重命名纪律：文件夹 / 文件重命名必须单独提交一个 Commit（用 `git mv`）**，严禁与大幅内容修改混在同一 Commit —— 保障 Git 历史可追溯；路径引用在同批的后续 Commit 统一修正。
- **`tests/` 与 `scripts/` 的职责分工**：`tests/` 判断「代码对不对」—— 验证行为 / 回归检查 / 架构门禁（自动断言、失败即红、**必须环境无关**、每个脚本都要有根 `package.json` 入口）；`scripts/` 帮助「开发者做事情」—— 开发 / 调试 / 构建 / 环境准备 / 数据处理 / bench / **实机探测（CDP）** / 维护（允许环境相关；一次性诊断用完即删）。
- **命名语义**：`check-*` 自动断言（归 `tests/`）；`probe-*` / `bench-*` / `debug-*` / `build-*` / `fetch-*` / `ensure-*` / `kill-*` 归 `scripts/`；`verify-*` 按用途定 —— 断言型且环境无关 → `tests/`，依赖真机 / 真数据 → `scripts/`。**不得新建平行脚本目录**。
- **`scripts/` 允许临时脚本**：临时性 / 一次性 / 实验性的调查、复现、对拍脚本允许放进 `scripts/` —— 不要求长期维护，也不需要为了"进正式测试体系"而迁移到 `tests/`；Agent 为调查 Bug、验证方案、复现问题、数据对拍或实验而临时建脚本是允许的。**验证完成后没有长期复用价值的应主动删除**，不要为保留历史痕迹而永久留在仓库。
- **判断标准与入口**：不要把「测试脚本」等同于「必须进 `tests/`」—— 判断标准是它是否属于**长期、可重复维护的测试资产**（`tests/` 只保存这类资产；验证形成稳定、可重复、有长期回归价值后，才整理为正式测试放 `tests/` 或包内 `tests/`）。一次性脚本**不要求**为留存而加 `package.json` 入口；但**决定长期保留的**，必须具备明确的发现与运行方式（入口或文档引用）。
- **何时放包内**：验证包内 / 桌面端内部逻辑（或需要该包依赖，如 renderer 的 `vue`）→ 放 `packages/*/tests/` 或 `apps/desktop/tests/`，不强行上移到根。
- 行为变化写入 [change-log/*](change-log/*)，每次新建一个小版本文件，不要堆进 AGENTS。
- 版本号：依赖大改 / 功能重构 → 提升次版本；小修 → 只提升修订号。
- **分层纪律**：本文件只放全仓硬约束与入口；功能级回归清单放 `apps/desktop/AGENTS.md`，包级底线放 `packages/AGENTS.md`，背景与历史放 ADR / change-log / spec。
