# @okashi/search

`@okashi/search` 负责把查询转换为 SQLite 命中结果，并输出统一的歌词命中结构（`SearchHit[]`）。

## 两种搜索（ADR-0054 / ADR-0057 / ADR-0063）

### 词汇搜索 `searchAny(terms, options)`

- 只查 `lyric_tokens`，匹配所有索引分词语种（`ja` / `ko` / `zh` / `en`）：日语 / 英语词元服务完整学习与词汇搜索，中韩词元只服务词汇搜索。
- 按 `base_form` / `reading` 精确匹配；候选编排在 `@okashi/nlp` 的 `buildSearchCandidates()`，本包不感知 NLP。
- 结果带整行 tokens 与 `matched` 标记；排序见下文。

### 原文搜索 `searchRaw(query, options?)`

- 直接对 `song_lyrics.original_text` 做**字面连续子串**匹配：`instr(lower(original_text), lower(?)) > 0`。
- 不依赖分析器、词典、语种检测或 `buildSearchCandidates()`；分析器不可用时仍可用。
- `%` / `_` 是普通字符（不是 LIKE 通配符）；ASCII 字母大小写不敏感；非 ASCII 大小写不折叠。
- 查询 `trim()`；空 / 纯空白返回 `[]`；不做 WanaKana、罗马音或 NFC/NFD 归一化。
- 只命中正文行：SQL 先选候选，再按 song 读取全部行、复用 `@okashi/core` 的 `classifyStoredLyricLines()` 排除译文；不得在 SQL 复制分类规则。
- 结果 `tokens: []`，并带 `matches: Array<{ start, end }>`；偏移是 JS UTF-16 code unit，覆盖全部非重叠出现位置。
- 查询失败抛 `SearchQueryError`（`db_unavailable` / `sql_failed`），不吞成零结果。
- 第一版不引入 FTS5；性能门槛与基准见 `change-log/0.62.0.md`。

### 分页搜索 `searchPage(terms, options)` / `searchRawPage(query, options)`（0.63.0）

- 组粒度分页：先轻量排序，再按 `songId` 首次出现顺序分组，按组切页；目标 `targetHits` 默认 200，页尾整组带入，所以单页可能略多于 200。
- `cursor` 是组游标，调用方必须原样回传，不得解析成 offset；响应返回 `totalHits` / `totalGroups` / `nextCursor` / `hasMore`。
- 词汇分页只水合当前页的完整 tokens；排序阶段用 `surface` / `base_form` 轻量流式计算强度，不建立全量 token 对象。
- 原文分页只计算当前页 `matches`；`tokens` 恒为 `[]`。
- `searchAny` / `searchRaw` 全量路径保持不变，CLI 继续使用全量路径；分页是增量能力。
- 排序强度与全量路径逐位一致：精确 surface > 原文包含 > 词典形 > 同词根其它活用 > 仅读音/变体；改口径必须先过 parity 测试与 `check:search-recall`。

### 媒体筛选 `mediaKind`（ADR-0075）

- `searchAny` / `searchPage` / `searchRaw` / `searchRawPage` 都接受可选 `mediaKind?: 'audio' | 'video'`；缺省 = 音频与视频都返回。
- 过滤发生在 SQL 的 `song_lyrics.media_kind`；分页路径的 `totalHits` / `totalGroups` / `cursor` / `hasMore` 都是筛选后的口径。
- 旧索引库没有 `media_kind` 列时沿用 `hasSongLyricsMediaKind()` 的 `'audio'` 兜底：音频筛选可用、视频筛选返回零，不抛 SQL 错误。
- `search(baseForm, options?)` 全量路径同样透传筛选；筛选不会改变词元、排序口径或 schema。

## 词汇搜索细节（searchAny）

### 1) 输入与归一化

- 上游（desktop backend）会先做输入归一化（含 WanaKana 罗马音转假名）。
- 英语（`lang='en'`）token 由 `collectEnglishLemmaCandidates()` 追加屈折候选：`built → build`、`angels → angel`、`better → good`；歧义形同时保留原形与另一词性（`rose → rose/rise`、`saw → saw/see`）。
- `searchAny(terms)` 内会：
  - 去重、去空白。
  - ⚠️ **不做候选数量截断**。本文曾写「限制最多 16 个候选词」，与代码不符：
    `16` 是 ADR-0009 之前的旧值，现行预算是 **32**（`SEARCH_CANDIDATE_BUDGET`，单一来源于
    `@okashi/nlp`，ADR-0039），而且截断发生在**调用方**（desktop 的 `searchEngine.ts`
    与 CLI 各自 `.slice(0, SEARCH_CANDIDATE_BUDGET)`），本包内既无预算常量也无 `slice`。

### 2) SQLite 查询方式

核心查询对 `lyric_tokens` 做并集匹配：

- `lt.base_form IN (...)`
- `lt.reading IN (...)`

⚠️ **不匹配 `lt.surface`**（本文曾把它列进 WHERE，与代码不符 —— `surface` 只被 SELECT
出来供命中行展示 token 用）。这也解释了为什么「把 `token.surface` 放进候选」在召回上
没有任何效果：它只会白占预算名额。

其中 `base_form` 是词根精确匹配，不做 `%term%` 包含匹配。

### 3) 结果组装

- 先按命中 lyric 行收集元信息（`song_id/timestamp/original_text`）；
- 再批量回查整行 token；分页路径只为当前页回查，排序阶段用轻量 `surface/base_form` 流式结果；
- 为每个 token 标记 `matched`；
- 形态优先级（0.62.0）：`4` = 某 token 的 `surface` 恰等于查询词；`3` = 原文包含查询串但被拆词；`2` = 查询词根对应的词典形（`surface === base`）；`1` = 同一词根的其它活用；`0` = 仅读音 / 变体命中。
- 同优先级内按命中的去重查询词数、命中 token 数、`songId/time` 稳定排序。

### 4) 词频统计

- `wordStats()` 按 `base_form` 聚合 `lyric_tokens`，`lang` 选择日语 / 英语（缺省日语），同时返回 `songCount`（去重 song_id）与 `tokenCount`（出现次数）；
- 词性与读音都取众数；
- `totalSongs` / `totalCount` / `totalWords` 不受 `limit` 影响；`sort` 支持 `songCount` / `tokenCount`（主键降序、次指标降序、词形升序）；
- 口径（ADR-0013 + ADR-0017 + ADR-0064）：`lang` + `pos != 'unknown'` + 非空 `base_form` + **歌词文字判定**（`@okashi/core` 的 `isLyricToken`）——标点/符号/空格在任何口径下都不计入，「全部」口径只放开虚词。日语实词为名词 / 动词 / 形容词 / 副词；英语实词为 `NOUN / PROPN / VERB / ADJ / ADV`，默认排除 `PRON / NUM`。判定在 JS 归并前应用，因此**未重建的存量库也立刻正确**（老库里的 ASCII 符号带 IPADIC 兜底词性 `名詞-サ変接続`，纯词性白名单挡不下，实测「(」曾居实词榜第 2）。
- 署名行（`词：`/`曲：`/`编曲：`）在解析层整行排除（ADR-0017），其 token 只在未重建的存量库里出现。

## 与 desktop 的协作约定

- **候选编排由 `@okashi/nlp` 的 `buildSearchCandidates` 单一实现**（ADR-0039），desktop 与 CLI
  各自传入 `SEARCH_CANDIDATE_PRESETS` 的 flag 组合；desktop 侧只保留「整词优先早退」这一控制流。
  改召回/候选口径必须过 `pnpm check:search-recall`（golden 逐位比对）。
- `buildSearchCandidates` 另返回 `narrowCandidates`：去掉由**单字 token** 派生的项，
  供 desktop 对“无空白、长度 > 1、单个 content token”的查询做首轮检索；零命中时回退
  完整候选。单字跨形查询（`爱/风/梦/铁`）不进入该路径，其 `wordLayer` 与汉字变体原样保留。
- 搜索结果只来自正文行的 `lyric_tokens`；LRC/在线歌词投影的译文行保留在 `song_lyrics`
  供展示读取，但零 token（见 ADR-0029/0033 的 2026-10-24 修订注记）。
- 原文搜索由 desktop 的 `mode=raw` 分流到 `searchRaw()`；它不经过候选编排，也不补 token。
- desktop 在上游另负责：
  - 词汇搜索的词法分析（Lindera / `@okashi/nlp`）
  - 按歌曲聚合 API 响应
- `@okashi/search` 负责：
  - 词汇命中检索 / token 命中标注与排序
  - 原文搜索的字面匹配、译文排除与 UTF-16 范围
  - 词频统计聚合

## 关键回归词例

每次调整召回/精度建议至少回归：

- `仕込む`：不得误命中 `差し込む/射しこむ`
- `押し寄せる`：应可命中 `押し寄せた`
- `騙す` 与 `だます`：双向召回基本一致
- `build`：命中 `built` / `building` 的词形 lemma；`angel` 命中 `angels`；`rose` 同时保留 `rose` / `rise`

## 构建

```bash
pnpm --filter @okashi/search build
```
