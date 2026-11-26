# AGENTS.md — packages

本文件仅覆盖 `packages/**`。未特别说明的全局规则，仍遵循仓库根 [AGENTS.md](../AGENTS.md)。

这 9 个包都是内部 `private` workspace 包，不维护独立 `version`；发布版本只有 root 与 `apps/desktop/package.json` 两处（ADR-0047）。包名保持 `@okashi/*`。

## 目标与边界

- `packages/*` 是核心能力层：必须 Node 可独立导入、可单元测试；不得依赖 Electron / Renderer / UI。
- ⚠️ 「能被 CLI 调用」**不是**包的要求：`@okashi/cli` 只是开发 / 运维 / CI 入口、**不是运行时依赖**；`lyric-parser` 根本没有 CLI 命令（只经 `indexer` 间接使用）。
- 优先修索引、分词、召回、数据建模的根因，不做只在桌面端兜底的补丁。
- SQLite 访问统一使用 `better-sqlite3`。
- 架构与操作细节见 [repository-architecture-and-operations.md](../.trellis/spec/guides/repository-architecture-and-operations.md)。

## 包职责

- `cli`：开发 / 运维 / CI 入口；命令编排；读 `data/settings.json`（与桌面端同源，ADR-0038 决策 6）。
- `core`：领域模型、共享类型与**跨进程契约**（改名清单 / 路径解析 / 词性口径 / 歌词文字判定）；两个进程都要遵守的规则只放这里。⚠️ `pos-taxonomy` 的 `isContentPos`（包含式，词频口径）与 `isRecallContentPos`（排除式，召回口径）**不得合并**（ADR-0039 决策 6）。⚠️ 根入口必须浏览器安全；Node 专用契约走 `@okashi/core/workspace-settings`，不得从根入口 re-export。
- `nlp`：多语言分词 / 英语词形 / 注音 / 罗马音 / 词形扩展 / 分词词典目录与安装 / 召回候选编排（`buildSearchCandidates`，desktop 与 CLI 唯一来源，ADR-0039 决策 5）/ 已安装语言探测。
- `lyric-parser`：LRC 与字幕解析、统计。
- `indexer`：扫描建库、增量更新、状态维护（桌面 worker_thread 与 CLI 共用）。
- `search`：查询与结果组织；⚠️ 查询失败**必须抛 `SearchQueryError`**，不得吞成「零命中 / 空结果」。
- `tts` / `dictionary`：外部引擎与词典资产的适配层。

## 常用命令

```bash
pnpm typecheck
pnpm test
pnpm check:search-recall
pnpm dev:cli -- rebuild
pnpm dev:cli -- index
pnpm dev:cli -- search 食べる
```

## 变更要求

- 改索引 / 分词 / 召回 / schema：提醒执行 `pnpm dev:cli -- rebuild`（CLI 与桌面端同源解析 `data/settings.json`）。
- ⚠️ 改 `packages/*` 源码后要在桌面端做运行时验证：**先 `pnpm build`**（包间解析走 `dist`）。
- ⚠️ 新增「两个进程都要遵守」的规则 / 常量落 `core`；**禁止**在 desktop 与 cli 各写一份（审计 A-04 的教训）。
- 改 `search` 查询路径：错误模型不变（失败抛错、零命中正常返回），跑 `packages/search/tests/error-model.test.ts`。
- 搜索精度改动应附带测试，优先补到 `nlp` 或直接相关包。
- 改分词词典（`dict-catalog` / `dict-schema` / `dict-install` / 词性口径 / 缓存键）：① 字段映射按词典 schema 定位，不硬编码字段位；② 下载版本随 `lindera` 绑定，不取「最新」；③ `line_token_cache` 键必须带词典标识；④ 词性口径只有 `core` 一处来源（ADR-0008/0020）。
- 大库优先走 `index`，别频繁 `rebuild`。
- 变更 API / 数据结构时，必须同步更新调用方与类型声明。

## 验证重点

- **分级执行**：小改动只跑受影响包的 `typecheck` / `test` + `pnpm check:architecture`；大变更收尾或归档前再跑全仓 `pnpm typecheck` + `pnpm test` + CLI 搜索。
- 专项回归（core / search / indexer / 召回 / 字幕 / 词频 / 词典 / enrich / 罗马音 / 媒体）见 `.agents/skills/project-verify/references/packages.md`。
- ⚠️ `pnpm check:search-recall` 的 golden 变了绝不许改 golden 来「通过」；唯一允许更新 golden 的场景是有意的行为改变，且独立 commit（ADR-0039 决策 5）。

## 文档索引

- 全局协作规则：[../AGENTS.md](../AGENTS.md) · ADR：[../docs/adr/*](../docs/adr/*) · 变更日志：[../change-log/*](../change-log/*) · 搜索包说明：[search/README.md](search/README.md)
