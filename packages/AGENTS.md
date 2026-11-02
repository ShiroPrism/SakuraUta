# AGENTS.md — packages

本文件仅覆盖 `packages/**`。未特别说明的全局规则，仍遵循仓库根 [AGENTS.md](../AGENTS.md)。

这 9 个包都是内部 `private` workspace 包，不维护独立 `version`；产品发布版本只有 root 与
`apps/desktop/package.json` 两处（ADR-0047）。包名保持 `@okashi/*`。

## 目标与边界

- `packages/*` 是核心能力层，必须保持 **Node 可独立导入、可单元测试**（这是硬约束）。
  ⚠️ 「能被 CLI 调用」**不是**包的要求：`@okashi/cli` 只是开发 / 运维 / CI 入口、**不是运行时依赖**（见根 AGENTS.md），
  而 `lyric-parser` 根本没有任何 CLI 命令（只经 `indexer` 间接使用）。别把 CLI 当成包的必要运行形态。
- 不得引入 Electron、Renderer 或其他 UI 依赖。
- 优先修索引、分词、召回、数据建模的根因，不做只在桌面端兜底的补丁。
- SQLite 访问统一使用 `better-sqlite3`。

## 与 Trellis Spec 的分工

- AGENTS 负责核心包层的硬约束、命令与验收底线。
- 架构和操作细节优先看 Trellis 仓库规范：
	- [../.trellis/spec/guides/repository-architecture-and-operations.md](../.trellis/spec/guides/repository-architecture-and-operations.md)

## 包职责

- `cli`：开发 / 运维 / CI 入口；命令编排，且**读 `data/settings.json`**（曲库路径、分词词典、TTS 与桌面端同源解析，ADR-0038 决策 6）
- `core`：领域模型与共享类型 + **跨进程共享契约**（`schema-migration` 改名清单、`workspace-settings` 路径解析、`pos-taxonomy` 词性口径、`lyric-text` 歌词文字判定）——这类"两个进程都要遵守的规则"一律放这里，不得在 desktop 与 cli 各写一份。⚠️ `pos-taxonomy` 现含**两个**词性谓词：`isContentPos`（**包含式**白名单，词频统计口径，ADR-0013/0017）与 `isRecallContentPos`（**排除式**，召回口径，只排 助詞/助動詞/記号）——两者对 `unknown`/`接続詞`/`感動詞` 答案相反，**不得合并**（合并会静默改变召回，对照测试钉在 `packages/core/tests/pos-taxonomy.test.ts`；ADR-0039 决策 6）

  ⚠️ **入口分层**：`@okashi/core` 根入口必须保持浏览器安全，renderer 可直接导入；
  依赖 Node 内置模块的契约（当前是 `workspace-settings` 的 `node:path`）走
  `@okashi/core/workspace-settings` 子路径，只供 main / CLI 等 Node 进程使用。
  不得为了 import 方便把 Node 专用模块重新从根入口 re-export —— Vite 会为 browser
  静默外部化 `node:*`，旧行为只有在运行时才暴露。
- `jp-nlp`：Lindera 多语言分词（日/韩/中，worker_threads 承载）、英语 tokenizer、语种路由、用户词典、注音、罗马音、词形扩展、**分词词典目录与安装（catalog / schema 字段定位 / 下载器）**、**搜索召回候选编排**（`buildSearchCandidates` + `SEARCH_CANDIDATE_PRESETS` + `SEARCH_CANDIDATE_BUDGET`，desktop 与 CLI 的唯一编排来源，ADR-0039 决策 5）、**已安装语言探测**（`inspectInstalledLanguages`，目录完整性判据；en 恒可用）
- `lyric-parser`：LRC 解析与统计
- `indexer`：扫描、建库、增量更新、状态维护（**两个消费者共用**：桌面端 worker_thread 与 CLI）
- `search`：SQLite 查询与结果组织；⚠️ 查询失败**必须抛 `SearchQueryError`**，不得吞成「零命中 / 空结果」——零命中是正常返回，失败要能被界面看见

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

- 修改索引、分词、召回、schema 后，提醒执行 `pnpm dev:cli -- rebuild`（CLI 现与桌面端同源解析 `data/settings.json`；桌面端日常入口仍是「保存并重建」）。
- ⚠️ 改 `packages/*` 源码后要在桌面端做运行时验证：**先 `pnpm build`**（包间解析走 `dist`，否则验的是旧行为）。
- ⚠️ 新增"两个进程都要遵守"的规则/常量（路径解析、默认值、字段名清单、口径判定）时，落在 `core`；**禁止**在 desktop 与 cli 各写一份（审计 A-04 的教训：曾因此让 `dev:cli -- rebuild` 按默认值解析并清空索引）。
- 改 `search` 的查询路径时：保持错误模型不变（失败抛错、零命中正常返回），并跑 `packages/search/tests/error-model.test.ts`。
- 搜索精度相关改动应附带测试；至少优先补到 `jp-nlp` 或直接相关包。
- 改分词词典相关（`jp-nlp` 的 `dict-catalog`/`dict-schema`/`dict-install`，或 `core` 的词性口径、`indexer` 的缓存键）：注意 ① **字段映射必须按词典 schema 定位，不得硬编码字段位**（ADR-0008/0020）；② 词典下载版本必须随 `lindera`（v6.0.0 起由 `lindera-nodejs` 改名）绑定版本，不能取"最新"；③ 新增/调整日语词典时，`line_token_cache` 键必须带词典标识，否则会命中旧词典的 token；④ 词性口径（实词/语法词）只能有 `core` 一处来源。回归项见下方「验证重点」与 ADR-0008/0020。
- 大库场景优先走 `index`，不要把频繁 `rebuild` 当日常流程。
- 变更 API/数据结构时，必须同步更新调用方与类型声明。

## 验证重点

- 至少运行 `pnpm typecheck`、`pnpm test`。
- 至少做一次 CLI 冒烟搜索。
- `core` 新增/修改纯函数（路径解析、口径判定、改名清单）：必须在 `packages/core/tests/` 有环境无关的用例（优先级矩阵、默认值、空数组语义等）。
- `search` 改动：`error-model` 用例必须绿（坏库 → 抛 `db_unavailable`；缺表 → `sql_failed`；零命中 → 正常空数组）。
- `indexer` / `cli` 改动：`pnpm dev:cli -- index` 在真实曲库上应给出 `removedSongs=0` 且库内行数不变（同源解析的判据）。
- 搜索/召回改动**必须跑 `pnpm check:search-recall`**（golden 逐位比对；权威来源是门禁与 `tests/fixtures/search-recall-golden.json`，词表在 `tests/check-search-recall.mjs`）。人类可读摘要：`可愛い / かわいい`、`痛い`、`仕込む`、`押し寄せる`、`騙す / だます`。**golden 变了绝不许改 golden 来「通过」**——唯一允许更新 golden 的场景是有意的行为改变，且独立 commit（ADR-0039 决策 5）。
- 跨语言/汉字搜索改动同样由 `pnpm check:search-recall` 覆盖（人类可读摘要：`梦 → 夢`、`铁 / 鐵 → 鉄`、`愛 / 風`，ADR-0009）；桌面端另需确认日语汉字查询的 token 展示为日语词性/读音。
- `lyric-parser` / `indexer` 字幕侧改动：跑 `pnpm check:subtitle-pairing`（合成夹具模式，环境无关），并守 ADR-0029 口径 —— `Comment`/`Sign`/`Ruby`/`Name=Credit` 全排除、`Format:` 字段顺序无关、清洗后无 `{` 与字面 `\N`、SRT 无 BOM 且多行 cue 合并、一份视频多份字幕首选序 `ja` > `scjp` > `tcjp` > `chs` > `cht` > 无后缀、语言后缀**只剥一层**（`show.5` / `show.720p` 不得误剥）。
- 歌词文字判定 / 词频统计口径改动（ADR-0017）：标点不入榜（`(` `)` `♪` `ー` `々` 不出现在实词榜与「全部」口径）与署名行不入库（`词：`/`曲：`/`编曲：` 行不进 `song_lyrics`）必须同时回归。
- 分词词典字段映射 / 词性口径改动（ADR-0008/0020）：ipadic 逐字段零变化（`可愛い / かわいい`、`痛い`、`押し寄せる`、`仕込む`、`騙す / だます` 的 `surface`/`base`/`pos`/`reading`）；换 UniDic 后 `悲しみ` 的 base=`悲しみ`、reading=`カナシミ`（**不得互换**）；`形状詞` 类な-形容词仍进实词口径；标点在上述口径下仍不入榜。
- 改 enrich 语言可用性（`SqliteIndexerOptions.availableLanguages` / `inspectInstalledLanguages`）：缺词典语言的行不得分析、不得写 `line_token_cache`、不得写 token；en 与 `route === null` 的纯符号行保持原行为；`pnpm --filter @okashi/indexer test` 必须绿。
- 句级罗马音两条口径**刻意不同源**（ADR-0033），别为"统一"合并回一个函数：分词面板按**分词**分段（`心配して` → `shinpai shi te`）、滚动歌词按**假名单位**（`shi n pa i shi te`）；逐分词口径**不要**加 `toHiragana`。改任一条都**不需要重建索引**（罗马音读时计算）。
- 媒体模型改动（`media_kind` 列 / `video:` 命名空间 / 字幕表）：先 `pnpm build` 再 `pnpm typecheck`；schema 迁移是幂等 `ALTER TABLE`，但**必须提醒做一次重建**让旧库补列、视频条目落库（ADR-0027）。⚠️ 改索引库**列名/表名不需要重建**——改名由自愈迁移完成（ADR-0030）；收敛点只有 desktop 的 `indexDb` 一处。

## 文档索引

- 全局协作规则： [../AGENTS.md](../AGENTS.md)
- 版本变更日志： [../change-log/*](../change-log/*)
- 搜索包补充说明： [search/README.md](search/README.md)
- ADR 决策记录： [../docs/adr/*](../docs/adr/*)

## 文档维护

- 本文件不再重复记录阶段日志、完整实现清单或详细搜索策略说明；这些内容应更新到 [../change-log/*](../change-log/*) 等主题文档。
- 本文件只保留核心包协作边界、命令、验证标准和必要链接。
