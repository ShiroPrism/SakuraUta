# @okashi/search

`@okashi/search` 负责把查询词转换为 SQLite 命中结果，并输出统一的歌词命中结构（`SearchHit[]`）。

## 当前搜索逻辑（2026-09）

### 1) 输入与归一化

- 上游（desktop backend）会先做输入归一化（含 WanaKana 罗马音转假名）。
- `searchAny(terms)` 内会：
  - 去重、去空白。
  - ⚠️ **不做候选数量截断**。本文曾写「限制最多 16 个候选词」，与代码不符：
    `16` 是 ADR-0009 之前的旧值，现行预算是 **32**（`SEARCH_CANDIDATE_BUDGET`，单一来源于
    `@okashi/jp-nlp`，ADR-0039），而且截断发生在**调用方**（desktop 的 `searchEngine.ts`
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
- 再批量回查整行 token；
- 为每个 token 标记 `matched`；
- 最终按“命中数优先、歌曲 ID、时间”排序输出。

### 4) 词频统计

- `wordStats()` 按 `base_form` 聚合 `lyric_tokens`，同时返回 `songCount`（去重 song_id）与 `tokenCount`（出现次数）；
- 词性与读音都取众数；
- `totalSongs` / `totalCount` / `totalWords` 不受 `limit` 影响；`sort` 支持 `songCount` / `tokenCount`（主键降序、次指标降序、词形升序）；
- 口径（ADR-0013 + ADR-0017）：`lang='ja'` + `pos != 'unknown'` + 非空 `base_form` + **歌词文字判定**（`@okashi/core` 的 `isLyricToken`）——标点/符号/空格在任何口径下都不计入，「全部」口径只放开虚词。判定在 JS 归并前应用，因此**未重建的存量库也立刻正确**（老库里的 ASCII 符号带 IPADIC 兜底词性 `名詞-サ変接続`，纯词性白名单挡不下，实测「(」曾居实词榜第 2）。
- 署名行（`词：`/`曲：`/`编曲：`）在解析层整行排除（ADR-0017），其 token 只在未重建的存量库里出现。

## 与 desktop 的协作约定

- **候选编排由 `@okashi/jp-nlp` 的 `buildSearchCandidates` 单一实现**（ADR-0039），desktop 与 CLI
  各自传入 `SEARCH_CANDIDATE_PRESETS` 的 flag 组合；desktop 侧只保留「整词优先早退」这一控制流。
  改召回/候选口径必须过 `pnpm check:search-recall`（golden 逐位比对）。
- `buildSearchCandidates` 另返回 `narrowCandidates`：去掉由**单字 token** 派生的项，
  供 desktop 对“无空白、长度 > 1、单个 content token”的查询做首轮检索；零命中时回退
  完整候选。单字跨形查询（`爱/风/梦/铁`）不进入该路径，其 `wordLayer` 与汉字变体原样保留。
- 搜索结果只来自正文行的 `lyric_tokens`；LRC/在线歌词投影的译文行保留在 `song_lyrics`
  供展示读取，但零 token（见 ADR-0029/0033 的 2026-10-24 修订注记）。
- desktop 在上游另负责：
  - 词法分析（Lindera / `@okashi/jp-nlp`）
  - 按歌曲聚合 API 响应
- `@okashi/search` 负责：
  - 命中检索
  - token 命中标注与排序
  - 词频统计聚合

## 关键回归词例

每次调整召回/精度建议至少回归：

- `仕込む`：不得误命中 `差し込む/射しこむ`
- `押し寄せる`：应可命中 `押し寄せた`
- `騙す` 与 `だます`：双向召回基本一致

## 构建

```bash
pnpm --filter @okashi/search build
```
