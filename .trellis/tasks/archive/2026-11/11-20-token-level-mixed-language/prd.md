# Token 级混合语种工程

## Goal

让日文歌词行中的纯拉丁词条按**词元自身语言**归类：拉丁词由英语分析器产出 UPOS/lemma，
进入英语词频、英语词卡、搜索与制卡；日语句级显示、语法与整句 TTS 仍保持日语。

## Background

已确认的现存事实：

- `lyric_tokens.lang` 目前记录的是**行路由语种**；含假名的日文混排行整行交给 Lindera，
  `mapJapaneseToken()` 把行内 `I` / `LOVE` / `ADAMAS` 也写成 `lang='ja'` 和日文词性。
- 真实库修复前有 14,126 条 `lang='ja'` 的纯拉丁 token；上一任务已用统计 cohort 把它们从
  日语榜隔离，但没有改变 token 契约，因此它们也不会自动进入英语榜。
- `readLearningLineTokenRows()` 当前按行语言过滤 token；`readPerTokenDataByTime()` 已读
  ja/en token，但句级罗马音只取 ja；`handleTokenize()` 把首个 token 的语言当作行语言。
- 行级语种仍需用于纯汉字日语覆写、语法 sidecar、句级 TTS 与日文歌词显示；不能把
  “token 语言” 直接等同于“整行语言”。

相关证据：

- `docs/adr/0008-lindera-multilingual-engine.md`
- `docs/adr/0010-song-level-language-override.md`
- `docs/adr/0013-word-stats-content-words.md`
- `docs/adr/0017-lyric-text-ingestion-filter.md`
- `docs/adr/0071-word-stats-materialization-and-filters.md`
- `.trellis/tasks/archive/2026-11/11-20-word-stats-perf-initial-filter/research/ja-word-stats-latin-and-header-lines.md`

## Requirements

### R1：混合行按脚本段/词元产出语言

- 非英语行中的纯拉丁连续段使用现有 `analyzeEnglish()` 产出 `lang='en'`、英语 UPOS/lemma、
  无日语 reading/romaji。
- 日文段继续使用当前日语词典；含日文文字的混排词保留日语归类。
- token 顺序与 `surface` 拼接顺序必须保持原文顺序；不得产生网络/UI 侧第二套切分。
- 纯 ja/en 行与现有分析器的行为保持兼容。

### R2：区分 token 语言与行路由语言

- `Token.lang` 改表示词元自身语言；行路由仍由现有 `detectLanguage()` 与歌曲主语种覆写决定。
- 行级 TTS、语法分析和纯汉字日语覆写不得被 token 级分类改变。
- 分词调试页的“词典即语种”强制模式不得偷偷切成混合语言；调试页行 `lang` 应反映该行路由，
  而不是首个 token。

### R3：索引与缓存

- `lyric_tokens` 写入混合 token；本地索引、增量索引、远程投影和 enrich 走同一入口。
- `line_token_cache` 版本必须使旧的整行 ja token 缓存失效；混合行 token 输出还必须与
  英语分析器版本绑定。
- 不写旧库回填/双读兼容；部署后必须执行一次全量 `rebuild`，并等待后台 enrich。

### R4：搜索与词频

- 日文混排行里的英文 token 应能被英语 lemma 搜索命中，并保留正确的高亮/上下文。
- 英语词频榜应包含这些 token；日语词频榜继续排除它们；`totalSongs` / `songCount` /
  `tokenCount` 仍按现有统计口径计算。
- 现有 `isWordStatsWordForLanguage` 保留为派生表构建防线，不因 token 级修复而删除。

### R5：词卡、TTS 与 Anki

- 混合行中的英文 token 打开词卡时使用英语 UPOS/lemma、无日语读音/罗马音；英文词级 TTS、
  词典查询与 Anki 入口按 token 语言工作。
- 该 token 所在歌词行仍作为日语例句上下文可用；整句 TTS、语法与行级显示继续按行路由。
- 制卡选择的例句文本/高亮不得因混合 token 丢失或重复。

### R6：可观测与回归

- 混合行的 token 输出不得改变 `isLyricToken` 的歌词文字边界、标题行过滤与统计 cohort。
- 搜索召回、语法 sidecar、字幕、词频派生表、桌面词卡/播放链路均要有回归证据。
- 统计派生表、缓存和索引重建过程不得引入新的主进程同步重计算。

## Acceptance Criteria

- [ ] AC1：`ありがとう thank you` 产出的日文 token 为 ja，`thank` / `you` 为 en；英语 token
  有 UPOS/lemma、无日语 reading/romaji，原始 surface 顺序可还原。
- [ ] AC2：`I am a venusだ` 中的拉丁段为 en、`だ` 为 ja；中文/韩文/纯符号行不因该规则
  误切成混合 token。
- [ ] AC3：重建后 `lyric_tokens` 中混排行英文词为 `lang='en'`；旧 `line_token_cache` 不会
  把整行 ja token 灌回；重复 rebuild 幂等。
- [ ] AC4：英语搜索能命中日文混排行中的英文词；日语搜索不因新增 en token 产生错误命中。
- [ ] AC5：英语词频榜包含混排行英文词，日语榜不包含；`songCount`/`tokenCount` 与派生表
  totals 一致。
- [ ] AC6：`/api/line-tokens` 返回行路由 ja 与混合 token；英文 token 词卡显示英语 UPOS/
  lemma，词级 TTS/Anki 可用；整句 TTS/语法仍走 ja。
- [ ] AC7：纯 ja/en 现有分析器测试、搜索召回 golden、语法/字幕门禁无回归。
- [ ] AC8：真实库和打包态各完成一次全量重建；构建、包测试与 Electron 实机探针通过。

## Key Decision

推荐接受“词级学习、句级语境”：

- 英文 token 可以进入英语榜、英语词卡、英语 TTS/Anki；
- 它所在的日文行仍以日语作为句级语言，行上下文、语法和整句 TTS 不被英语覆盖。

## Out of Scope

- 本次不改字幕语言 hint 丢失、中文汉字-only 行被 songPrimary 覆写等相邻问题。
- 本次不重新设计词频物化表、标题行过滤或首字/单次词 UI；这些已在上一任务完成。
- 本次不为未发布旧库保留回填或双读兼容。

## Open Questions

无阻塞开放问题；等待用户批准最终规划摘要后再进入实现。
