# AGENTS.md — packages

本文件仅覆盖 `packages/**`。未特别说明的全局规则，仍遵循仓库根 [AGENTS.md](../AGENTS.md)。

## 目标与边界

- `packages/*` 是核心能力层，必须保持 Node 可独立运行、可 CLI 调用、可单元测试。
- 不得引入 Electron、Renderer 或其他 UI 依赖。
- 优先修索引、分词、召回、数据建模的根因，不做只在桌面端兜底的补丁。
- SQLite 访问统一使用 `better-sqlite3`。

## 与 Trellis Spec 的分工

- AGENTS 负责核心包层的硬约束、命令与验收底线。
- 架构和操作细节优先看 Trellis 仓库规范：
	- [../.trellis/spec/guides/repository-architecture-and-operations.md](../.trellis/spec/guides/repository-architecture-and-operations.md)

## 包职责

- `cli`：开发 / 运维 / CI 入口；命令编排，且**读 `data/settings.json`**（曲库路径、分词词典、TTS 与桌面端同源解析，ADR-0038 决策 6）
- `core`：领域模型与共享类型 + **跨进程共享契约**（`schema-migration` 改名清单、`workspace-settings` 路径解析、`pos-taxonomy` 词性口径、`lyric-text` 歌词文字判定）——这类"两个进程都要遵守的规则"一律放这里，不得在 desktop 与 cli 各写一份
- `jp-nlp`：Lindera 多语言分词（日/韩/中，worker_threads 承载）、英语 tokenizer、语种路由、用户词典、注音、罗马音、词形扩展、**分词词典目录与安装（catalog / schema 字段定位 / 下载器）**
- `lyric-parser`：LRC 解析与统计
- `indexer`：扫描、建库、增量更新、状态维护（**两个消费者共用**：桌面端 worker_thread 与 CLI）
- `search`：SQLite 查询与结果组织；⚠️ 查询失败**必须抛 `SearchQueryError`**，不得吞成「零命中 / 空结果」——零命中是正常返回，失败要能被界面看见

## 常用命令

```bash
pnpm typecheck
pnpm test
pnpm dev:cli -- rebuild
pnpm dev:cli -- index
pnpm dev:cli -- search 食べる
```

## 变更要求

- 修改索引、分词、召回、schema 后，提醒执行 `pnpm dev:cli -- rebuild`（CLI 现与桌面端同源解析 `data/settings.json`；桌面端日常入口仍是「保存并重建」）。
- ⚠️ 改 `packages/*` 源码后要在桌面端做运行时验证：**先 `pnpm build`**（包间解析走 `dist`，否则验的是旧行为）。
- ⚠️ 新增"两个进程都要遵守"的规则/常量（路径解析、默认值、字段名清单、口径判定）时，落在 `core`；**禁止**在 desktop 与 cli 各写一份（审计 A-04 的教训：曾因此让 `dev:cli -- rebuild` 按默认值解析并清空索引）。
- 改 `search` 的查询路径时：保持错误模型不变（失败抛错、零命中正常返回），并跑 `packages/search/test/error-model.test.ts`。
- 搜索精度相关改动应附带测试；至少优先补到 `jp-nlp` 或直接相关包。
- 改分词词典相关（`jp-nlp` 的 `dict-catalog`/`dict-schema`/`dict-install`，或 `core` 的词性口径、`indexer` 的缓存键）：注意 ① **字段映射必须按词典 schema 定位，不得硬编码字段位**（ADR-0008/0020）；② 词典下载版本必须随 `lindera-nodejs` 绑定版本，不能取"最新"；③ 新增/调整日语词典时，`line_token_cache` 键必须带词典标识，否则会命中旧词典的 token；④ 词性口径（实词/语法词）只能有 `core` 一处来源。回归项见仓库根 AGENTS.md。
- 大库场景优先走 `index`，不要把频繁 `rebuild` 当日常流程。
- 变更 API/数据结构时，必须同步更新调用方与类型声明。

## 验证重点

- 至少运行 `pnpm typecheck`、`pnpm test`。
- 至少做一次 CLI 冒烟搜索。
- `core` 新增/修改纯函数（路径解析、口径判定、改名清单）：必须在 `packages/core/test/` 有环境无关的用例（优先级矩阵、默认值、空数组语义等）。
- `search` 改动：`error-model` 用例必须绿（坏库 → 抛 `db_unavailable`；缺表 → `sql_failed`；零命中 → 正常空数组）。
- `indexer` / `cli` 改动：`pnpm dev:cli -- index` 在真实曲库上应给出 `removedSongs=0` 且库内行数不变（同源解析的判据）。
- 搜索/召回改动至少回归：`可愛い / かわいい`、`痛い`、`仕込む`、`押し寄せる`、`騙す / だます`。
- 跨语言/汉字搜索改动至少回归：`梦 → 夢`、`铁 / 鐵 → 鉄`、`愛 / 風`（ADR-0009）。

## 文档索引

- 全局协作规则： [../AGENTS.md](../AGENTS.md)
- 版本变更日志： [../change-log/*](../change-log/*)
- 搜索包补充说明： [search/README.md](search/README.md)
- ADR 决策记录： [../doc/adr/*](../doc/adr/*)

## 文档维护

- 本文件不再重复记录阶段日志、完整实现清单或详细搜索策略说明；这些内容应更新到 [../change-log/*](../change-log/*) 等主题文档。
- 本文件只保留核心包协作边界、命令、验证标准和必要链接。
