# ADR-0054: 官方日语专用 NLP 与全语言原文搜索

- **Status:** Accepted（§1 / §5 由 ADR-0057 修订；§3 / §4 仍有效）
- **Date:** 2026-11-04
- **Related:** ADR-0007（两阶段入库）、ADR-0008（Lindera 多语言引擎）、ADR-0009（查询双路）、ADR-0010（歌曲主语种）、ADR-0017（歌词文字判定）、ADR-0020（分词词典选择）、ADR-0027/0029/0032/0033（媒体 / 字幕 / 译文）、ADR-0039（召回单一实现）、ADR-0052（词典按需下载）

> **修订注记（2026-11-27）**：ADR-0063 / ADR-0064 / ADR-0072 已将官方学习面由“仅 `ja`”扩至 **日语（`ja`）+ 英语（`en`）**，并支持行内 token 级混合语种（`Token.lang`）；中文（`zh`）与韩语（`ko`）仍仅服务词汇搜索，全语言原文搜索契约不变。

## Context

SakuraUta 的官方产品定位是本地优先的**日语**歌词学习工具。索引器当前仍保留四语路由（ja/ko/zh/en）与多语言 token 生成：阶段一对所有非译文行写兜底 token，enrich 再给 ko/zh/en 写真实 token 并写 `line_token_cache`。这带来三个问题：

1. 官方产品从未承诺完整的韩语 / 中文 / 英语 NLP 学习能力，但索引与设置页仍按“多语言 NLP”呈现。
2. 非日语 token 会进入词汇搜索与缓存，与“日语词根级搜索”的产品口径混杂。
3. 用户需要的是**任意语言歌词都能被原文检索**，而现有搜索只有 token 路径，无法命中没有 token 的中文 / 韩语 / 英语行。

项目尚未正式发行、没有真实用户，因此本决策不承担旧版本兼容层：旧 DB 的派生 token / `line_token_cache` 不做自动迁移；需要干净数据时执行一次 rebuild。`song_lyrics.original_text` 是用户资产，任何策略都不删除它。

## Decision

### 1. 官方 NLP 语种只有 ja

- 官方 NLP 只对最终路由为 `ja` 的正文行执行形态素分析，生成 `surface` / `base_form` / `reading` / `pos` / `lang`。
- `ko` / `zh` / `en` / `null` 路由的正文行只保存 `song_lyrics.original_text`：不生成真实 token、不生成 `pos='unknown'` 兜底 token、不读写 `line_token_cache`、不写 `lyric_tokens`。
- 日语主导歌曲中的纯汉字行继续按 `songPrimary` 覆写为 ja；含假名的日拉混排行仍走 ja；纯拉丁行路由 en，不执行日语分析。
- 日语词典缺失时，ja 行继续遵守现有缺词典安全策略（阶段一兜底 + enrich 跳过）；非日语行不受词典安装状态影响。
- 新增跨包唯一口径 `@okashi/core` 的 `OFFICIAL_NLP_LANGUAGE = 'ja'` / `isOfficialNlpLanguage()`；indexer 的阶段一、enrich、远程投影与 `upsertWithDb` 写入口都消费它。
- `searchAny()` 的 WHERE 追加 `lyric_tokens.lang = 'ja'`，旧非日语 token 即使物理存在也不可见。

### 2. 不写旧版本兼容层

- 不升 `line_token_cache` 前缀、不写 `pruneNonOfficialTokens()` 迁移、不自动删除旧非日语 token / 缓存。
- 非 ja 行不再构造缓存 key，所以旧非日语缓存永远不会被读取；旧 ja 缓存继续复用。
- 建议升级后执行一次全量 rebuild，物理清理旧 `lyric_tokens`；这是唯一的人工步骤，不写自动迁移代码。
- 不改变 `song_lyrics` / `lyric_tokens` / `line_token_cache` / `song_state` 的 schema。

### 3. 原文搜索是独立链路

- `@okashi/search` 新增 `searchRaw(query)`：对 `song_lyrics.original_text` 使用 `instr(lower(original_text), lower(?)) > 0` 做字面连续匹配。
- 不调用 `buildSearchCandidates()`，不依赖 `@okashi/jp-nlp`、分析器或词典；分析器未初始化时原文搜索仍可用。
- `%` / `_` 是普通字符；ASCII 字母大小写不敏感；非 ASCII 大小写不折叠；查询 `trim()`，空 / 纯空白返回空。
- 不做 WanaKana、罗马音、语种检测或 NFC/NFD 归一化（NFC 与 NFD 在 v1 视为不同字面文本）。
- 只命中正文行：SQL 先选候选，再按 song 读取全部行、复用 `@okashi/core` 的 `classifyStoredLyricLines()` 排除译文；不在 SQL 复制“同时间戳第 2 条是译文”的规则。
- 结果 `tokens: []` + `matches: Array<{start, end}>`；范围由主进程按 JS UTF-16 code unit 计算全部非重叠出现位置。SQLite `instr()` 的码点位置不得直接用于 JS 切片。
- 第一版不引入 FTS5 / trigram；10 万行夹具 p95 < 100ms 为性能门槛。

### 4. API 与 UI 显式分离

- HTTP：`GET /api/search?word=<query>&mode=vocabulary|raw`；缺省 / 未知 mode 按 vocabulary。
- `SearchHitItem.tokens` 保持必填，原文命中返回 `[]`；新增可选 `matches`；`SearchQueryMeta` 增加 `mode`。
- 搜索页增加「词汇搜索 / 原文搜索」切换：默认词汇；原文模式不做 WanaKana；切换模式清结果但保留原始输入；历史使用新 key `okashi:search-history:v2` 存 `{word, mode}`，不迁移旧 `string[]`。
- 原文命中没有 token 时 Anki 按钮隐藏；入队播放、播放队列、音频 / 视频定位保持。

### 5. 设置页只展示官方日语词典

- catalog 六项与底层安装机制保留；官方设置页只展示 IPADIC / IPADIC NEologd / UniDic / SudachiDict。
- `GET /api/tokenizer-dictionaries` 默认 `scope=official`；分词调试页显式 `scope=all` 才看到 ko/zh。过滤发生在数据层 `getDictionaryStatus()`，不只靠模板 / CSS。
- download / remove API 继续接受 catalog 中任意已知 id（开发者 / 社区扩展面）；select 仍只接受日语四项。
- 不自动删除已安装的 ko-dic / CC-CEDICT 目录。
- `pnpm fetch:dicts` 默认只装四套日语；`--all` 才装六套，文档注明这是开发 / 社区工具。

## Consequences

**正面**

- 产品边界与实现一致：官方只承诺日语 NLP，词汇搜索只返回日语 token。
- 所有语言的歌词 / 字幕正文都可原文搜索，不再需要为非日语安装词典。
- 索引器不再为非日语行做无效分词 / 缓存；原文搜索不依赖 NLP，分析器故障时仍可用。
- 无 schema 变更；旧 DB 只需一次 rebuild。

**代价 / 已知边界**

- 非日语词汇搜索消失（有意）：旧库里的 ko/zh/en token 不再被返回。
- 旧非日语缓存 / token 可能物理残留到下一次 rebuild；不写自动清理。
- ASCII-only 大小写折叠；NFC/NFD 不互通；需要时再做归一化 / FTS5 决策。
- 原文搜索是全表 `instr` 扫描；大库超过性能门槛时再评估 FTS5 trigram。
- 分词调试页仍能看到 ko/zh 词典；它是开发者诊断面，不是官方产品能力。

## Alternatives

- **保留四语 token 索引**：否决。与官方产品边界冲突，且非日语用户需求由原文搜索覆盖。
- **用伪 token 实现原文搜索**：否决。会把字面匹配伪装成词元匹配，污染 `lyric_tokens` 与 Anki / 词频口径。
- **FTS5 trigram 作为第一版**：延后。当前 7.7 万行规模 `instr` 足够；FTS5 会引入新的写入成本与语义差异。
- **独立 `/api/search/raw` 端点**：否决。`mode` 参数已足够区分，且能复用现有 handler / 客户端 / 世代守卫。
- **升缓存前缀 + 全量 re-enrich**：否决。非 ja 行不再构造 key 已能保证旧缓存不读取；升前缀会无谓废掉 ja 缓存。
- **在设置页用 CSS 隐藏 ko/zh**：否决。API 仍会返回非官方项，数据层口径不一致。

## Notes

- 旧历史 `string[]` 直接丢弃，不做迁移；项目未发行，无真实用户数据。
- 原文搜索的“原文”指 `song_lyrics.original_text` 中的正文行，不是文件名、标题、艺人或译文。
- 术语见 `CONTEXT.md` §搜索与命中与 `docs/glossary.md` §NLP / 分词、§索引 / 搜索。
