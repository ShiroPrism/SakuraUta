# ADR-0015: 词典本地导入与查询——格式中立模型 + 结构化释义 + 沙箱渲染

- 状态：已接受（2026-09-10）
- 相关任务：Yomitan 词典本地导入与查询（无独立 `.trellis/tasks` 目录，以 CLI/API/UI 一体化变更落地）
- 取代：旧 JMDict 词典数据库路径选择 + 搜索页「飞快译文」/ token 行内释义的 gloss 预览机制（一并移除）

## 背景

应用原本支持通过设置页选择一份 JMDict SQLite 数据库，并在搜索页对片假名词展示英文飞快译文、在歌词 token 面板内联展示 gloss。该路径功能笼统、格式单一，且 gloss 展示与应用 UI 混在一起。

需求改为：以 Yomitan `.zip` 词典作为外部输入，导入到 Sakura_Uta 自己的本地 SQLite 词典库并建立查询索引，与 Lindera token 查询流程打通（点击歌词 token 后按 `surface / base_form / reading` 查询）。Yomitan 只是当前的一种输入格式，内部领域模型与 SQLite schema 必须与之解耦，为未来其它词典格式留扩展空间。

## 决策

1. **格式中立领域模型**：新增 `packages/dictionary` 包，定义 `DictionaryInfo / DictionaryEntry / DictionaryTermMeta / DictionaryTag / DictionaryLookupResult` 等类型。SQLite schema（`dictionaries` / `dictionary_entries` / `dictionary_term_meta` / `dictionary_tags`）不包含任何 Yomitan 概念；`source_format` 仅作来源记录（值如 `"yomitan"`）。Yomitan 专属解析逻辑全部隔离在 `packages/dictionary/src/yomitan/`。
2. **Yomitan 仅作输入格式**：`importYomitanZip` 解析 `index.json`、`term_bank_*`、`term_meta_bank_*`、`tag_bank_*`、`styles.css`，转换为内部模型后写入。不引入 Yomitan runtime，不实现 MDict / EPWING / StarDict 原生解析。
3. **保留 structured glossary**：词条释义以 `GlossaryEntry[]`（`text` / `structured-content` / `image` / `unknown`）存储，其中 `structured-content` 保留受限 HTML 状树（tag + attributes + styleClass + children），不压平为纯文本。渲染时经 allowlist renderer（`renderGlossaryToHtml`）转成受限 HTML，仅放行白名单标签/属性。
4. **样式与不可信内容隔离**：词典 `styles.css` 存入 `dictionaries.styles_css`，仅在查询结果经 `buildSandboxedGlossaryDocument` 包装为自包含文档后，注入到 `sandboxed <iframe sandbox="allow-same-origin" srcdoc>` 中渲染。不开 `allow-scripts`/`allow-top-navigation`、无外联资源加载，词典 CSS/HTML 与应用 UI 完全隔离。
5. **事务化导入与批量写入**：`DictionaryStore.beginImport` 用 `BEGIN IMMEDIATE` 包裹单事务，通过 prepared statement 批量写入各 bank；`commit()` 前对其它连接不可见，异常或显式 `rollback()` 原子回滚。建库 pragma 采用 WAL / `synchronous=NORMAL` / `mmap_size` / `cache_size` 以支撑大型词典（实测 13.9 万词条导入）。
6. **查询打通 Lindera token 流程**：`lookup(candidates)` 接收 `surface / base_form / reading` 候选集合，按 `expression` 或 `reading` 命中、按词典 `priority` 排序返回。服务层 `buildWordDetailResponse` 将结果组装为 `WordDetailResponse`，前端 `WordDetailPopup` 以沙箱 iframe 渲染。
7. **索引与查询分库**：词典库独立于歌曲索引库，默认路径 `data/dictionaries.sqlite`，可用 `OKASHI_DICTIONARY_DB_PATH` 覆写；与 `data/okashi.sqlite` 无关。

## 后果

- 移除旧 JMDict 路径选择 UI（设置页）、搜索页飞快译文、token 行内 gloss 展示；`TokenDetail`/搜索相关类型同步删除 `glosses` 字段。
- 新增 CLI 子命令 `dict import/list/lookup/remove/enable/disable`、HTTP API（`/api/dictionaries*`、`/api/word-detail`）与设置页最小词典管理 UI（`DictionaryManager`）。
- ZIP 解析依赖成熟库 `yauzl`，不自实现 parser；测试用 `yazl` 构造样例 zip。
- 回滚：无歌曲索引/分词 schema 迁移，无需 `rebuild`；词典库为独立 SQLite 文件，删除即回滚。
- 已知限制：词条内的图片（`image` 与 `src`）当前不落盘也不渲染，仅显示占位文案；词典内嵌资源如需展示需后续单独提供资源提取与本地服务方案。