# AGENTS.md — SakuraUta

本文件只放全仓硬约束与入口：验证在 `.agents/skills/project-verify/`，契约在 `.trellis/spec/`，历史在 ADR / change-log。

产品名 **SakuraUta**；`okashi` 是内部技术名（`@okashi/*`、`window.okashi`、`OKASHI_*`、CLI / 数据库 / 缓存文件名）。改品牌不得改内部命名；发布版本只维护 root 与 `apps/desktop/package.json` 两处（内部包不写 `version`）。见 ADR-0047。

## 作用域

- `apps/desktop/AGENTS.md`：桌面端边界与命令；`packages/AGENTS.md`：包级底线。

## 核心边界（全仓硬约束）

- `packages/*` 不得依赖 Electron / Renderer / UI，必须可在 Node 下直接导入与测试。
- `@okashi/cli` 只是开发 / 运维 / CI 入口，不是运行时依赖；桌面端不得以 CLI 子进程作为业务调用链。
- Electron 只是桌面壳：Main / Renderer / IPC 边界清晰，主进程直接调用核心包 API。
- **环境定位**：Electron 桌面壳是**唯一产品运行环境**；`pnpm dev:desktop:browser`（无 preload）只是开发辅助环境（能加载 + 控制台无 error），不作验收、不为它加产品能力或第二实现。术语见 `docs/glossary.md` §架构边界与协作。
- NLP 统一经 `packages/nlp`；词典是外部资产（开发态 `pnpm fetch:dicts`；安装版设置页按需下载，安装包不内置）；学习面见 ADR-0063。
- 改 API / IPC / 数据结构 / schema 时同步更新调用方与类型声明。优先修根因，不做表面 patch。

### 架构收敛后的四条边界（ADR-0038，改相关代码前必读）

1. 索引族只在 worker 内执行（桌面端不启动子进程；族内至多一个任务，`backfill → enrich` 串行；写锁只在 `writeLock.ts` 一份）。
2. 索引库只有一个连接入口（`main/services/indexDb.ts`；池句柄调用方不得 close；读路径 readonly）。
3. 业务通道 HTTP-first（IPC 仅原生面；媒体字节走 URL；renderer 唯一业务入口 `apiClient.ts`）。
4. `main/handlers/*` 只做 transport（规则 / 整形放 `main/usecases/*`，只三处：词频整形 / 重建编排 / 时长写入）。

### 两条防复发元规则

- **不得再造第二份真相**：跨进程解析与口径只在 `@okashi/core`（改名清单 / 路径 / 词性 / 歌词文字判定）；配置优先级只在 `resolveWorkspacePaths`；同一能力不得出现第二实现 / 传输 / 连接。
- **不引入无 ADR 依据的抽象**：`utilityProcess` / 通用 JobRegistry / 事件总线 / 新 package 属 ADR-0038「明确不做」，需要时先修订 ADR。
- 搜索召回已收敛（ADR-0039）：候选编排只在 `@okashi/nlp` 的 `buildSearchCandidates`；改召回必须过 `pnpm check:search-recall` 并记 change-log。

## 改动入口（先读哪份文档）

| 主题 | 入口 |
| --- | --- |
| 索引族 / worker / 锁 | ADR-0038 决策 1/5 + `project-verify` `desktop-index.md` |
| 索引库 schema / 命名 | ADR-0030（改名不需要重建；自愈点 = `indexDb`） |
| 媒体模型 / 字幕 | ADR-0027 / 0029 + `pnpm check:subtitle-pairing` |
| 搜索召回 / 跨语言汉字 | ADR-0039 + `pnpm check:search-recall`；ADR-0008/0009/0010/0017 |
| 导入 / 在线歌单 | ADR-0041 · 0044 · 0046 · 0042 · 0050 |
| 播放 / 歌词 / 音量 / TTS / Anki | ADR-0023–0026 · 0031–0034 · 0040 · 0037 + `project-verify` 播放域 / Anki |
| UI / 分词词典 / 歌词语法 | `ui-component-contract.md` · ADR-0008/0020 · ADR-0051 |
| 包级契约 | `packages/AGENTS.md` + `project-verify` `packages.md` |

## 仓库结构

- `apps/desktop`：Electron + Vue 壳；索引族在 worker 内直调 indexer。
- `packages/core`：领域模型 + 跨进程契约；`nlp`：NLP；`lyric-parser`：LRC / 字幕；`indexer`：建库；`search`：查询（失败抛 `SearchQueryError`）；`cli`：开发 / 运维入口。
- `packages/tts` / `dictionary`：外部引擎与词典适配；`data`：数据库与媒体；`scripts`：工具；`tests`：环境无关回归。
- 依赖方向：`core ← 其余包`；桌面端 `indexDb` / `workspaceConfig` → `searchRuntime` → `songLibraryService` / `libraryIndexer` → `apiServer` → `index.ts`。

## 常用命令

```bash
pnpm install && pnpm fetch:dicts
pnpm typecheck && pnpm test
pnpm check:architecture          # 全仓门禁（改任何东西都跑）
pnpm check:search-recall         # 召回 golden（改召回必跑）
pnpm probe:import -- --url <歌单>  # 导入实网冒烟（默认 dry-run）
pnpm dev:cli -- rebuild|index|search <词>
pnpm dev:desktop                 # 桌面端；CDP 127.0.0.1:9222
pnpm dev:desktop:browser         # 开发辅助环境，非产品目标
pnpm --filter @okashi/desktop build
```

## 验证要求（通用；模块级在 skill）

- 任何改动后：`pnpm check:architecture`；豁免用 `// arch-gate:allow-<id> <理由>`，批次完成后删除收网。
- 改 `packages/*`：`pnpm typecheck` + `pnpm test` + 一次 CLI 搜索；改完源码要在桌面端验证时先 `pnpm build`。
- 改 `apps/desktop/*`：`pnpm --filter @okashi/desktop build` + 启动 / 搜索 / 播放 / 歌词联动。
- 改索引族 / worker：在**打包产物**上跑增量 + 重建 + 取消重建。
- 改索引 / 分词 / schema：提醒执行一次重建；校验类验证用临时夹具目录，不拿真实曲库根。
- 模块级回归与证据标准：`.agents/skills/project-verify/`。改三份 AGENTS：`pnpm check:agents-budget`。

## 文档索引

- 环境变量与快速开始：[README.md](README.md)
- 桌面端架构：[apps/desktop/README.md](apps/desktop/README.md)
- 决策记录：[docs/adr/*](docs/adr/*)（ADR-0038 / 0039 / 0053 为入口）
- 版本变更日志：[change-log/*](change-log/*)
- 项目验证 skill：[.agents/skills/project-verify/SKILL.md](.agents/skills/project-verify/SKILL.md)
- 文档放置指南：[.trellis/spec/guides/doc-and-artifact-placement.md](.trellis/spec/guides/doc-and-artifact-placement.md)
- Trellis 规范：[仓库架构与运维](.trellis/spec/guides/repository-architecture-and-operations.md) · [前端入口](.trellis/spec/frontend/index.md)

## 文档维护

- 产物放置：手工回归 → 根 `tests/`（环境无关、有入口）；工具 → `scripts/`；报告 / 审计 → 任务目录或 `docs/`；日志截图不提交；禁建 `outputs/` 式目录。
- 目录命名集合用复数；重命名文件夹 / 文件单独 `git mv` commit；行为变化写 `change-log/`（每次一个小版本文件），版本号大改升次版本、小修升修订号。
- 分层：本文件只放硬约束与入口；功能级验证在 `project-verify` skill，包级底线在 `packages/AGENTS.md`，历史在 ADR / change-log。
- 细则（tests vs scripts、临时脚本、包内放置）见 [doc-and-artifact-placement.md](.trellis/spec/guides/doc-and-artifact-placement.md)。
