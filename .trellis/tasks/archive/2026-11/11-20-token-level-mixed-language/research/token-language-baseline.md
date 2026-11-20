# Token 级混合语种：基线研究摘要

日期：2026-11-20
来源：`.trellis/tasks/archive/2026-11/11-20-word-stats-perf-initial-filter/research/ja-word-stats-latin-and-header-lines.md`
（完整证据保留在归档任务；本文件只保留新任务实现所需的约束与风险。）

## 结论

- 不是整曲误标。纯拉丁行仍路由 en；问题是**行路由语种**被当作 token 语种写入。
- 含假名的行整行进入日语 Lindera；`mapJapaneseToken()` 对这些行内的纯拉丁 token 也写
  `lang='ja'` 和日文词性/读音。
- 修复前真实库有 14,126 条 `lang='ja'` 纯拉丁 token；上一任务用
  `isWordStatsWordForLanguage` 从日语派生表隔离，但 `lyric_tokens.lang` 仍是 ja。
- 另有一批首部「标题 - 艺人」行；上一任务已在 `@okashi/lyric-parser` 窄排除，并完成真实库
  rebuild，当前新任务不重复处理标题行。

## 受影响链路

| 层 | 当前行为 | 新任务需要 |
| --- | --- | --- |
| `packages/nlp` | `analyze()` 按行路由；日语 mapper 给所有 token `lang='ja'` | 非 en 行按脚本段切分；纯拉丁段走 `analyzeEnglish()`；调试 forcedLanguage 不混合 |
| `packages/indexer` | `buildRecordsFromTokens` 原样写 token.lang；line cache key 只带路由/词典 | 混合 token 入库；line cache 加混合路由 + 英语 analyzer 版本；全量 rebuild |
| `packages/search` | 词频按 `lang` 读；搜索按 token base/lemma | 英语榜包含混排行 en token；日语榜继续过滤；搜索候选不另开实现 |
| `main/services/lineTokenLookup.ts` | `WHERE lang = 行语言` | 行语言仍作句级语境；token 查询允许 ja+en |
| `metadataRomaji` | 已读 ja/en；romaji 只取 ja token | 保持 romaji/furigana 只吃 ja，英语 token 无 reading |
| `songLibraryService` | `/api/line-tokens` 用行语言过滤 token | 返回 line language + 混合 token；句级 ruby/romaji 仍按 ja |
| `searchRuntime.handleTokenize` | 行 `lang = tokens[0].lang` | 行 lang 取路由；forcedLanguage 调试仍按词典语言 |
| `useWordDetailPopup` | 按 token.lang 判英语词卡/TTS/Anki | 混合行英文 token 走英语词汇面；origin 仍保留日文行 |

## 真实库基线（上一任务重建后）

- `lyric_tokens`：921,399 行；`song_lyrics`：187,665 行。
- 日语 word stats content：`1468 首 / 290725 次 / 19898 词`；纯拉丁词条 0。
- 英语 word stats content：`792 首 / 37522 次 / 3223 词`。
- `word_stats_meta.schema_version=2`。
- 这些数字是“统计 cohort 隔离”后的结果；本任务完成后英语榜会因混排行 en token 增加，
  日语榜保持不含拉丁词的语义。

## 主要风险

1. **缓存**：`rebuild` 不清 `line_token_cache`；旧 ja key 会把整行日语 token 灌回。必须
   bump 混合路由版本，并让非 en 行 key 依赖英语 analyzer 版本。
2. **学习面过滤**：`readLearningLineTokenRows` 按行 lang 过滤，直接改 token.lang 会让英文
   token 在日文行里消失；必须改为读 ja/en 混合 token。
3. **句子语言**：行级 TTS/语法/纯汉字日语覆写不能被 token 语言覆盖；调试页 forcedLanguage
   必须继续“词典即语种”。
4. **搜索召回**：索引 token 的 base/lemma 变化会影响命中；必须跑 `check:search-recall`，但
   查询候选编排不得另造第二份。
5. **分段边界**：只在纯拉丁段走英语分析器；跨脚本词不得硬拆；表面顺序/标点处理要有固定
   夹具。
6. **Anki / TTS**：词级英文卡片和句级日文语境同时存在，需明确各自使用的语言来源。

## 建议读取顺序

1. `AGENTS.md`、`packages/AGENTS.md`、`apps/desktop/AGENTS.md`
2. `docs/adr/0008`、`0010`、`0013`、`0017`、`0071`
3. `packages/nlp/src/lindera-analyzer.ts`、`language.ts`、`index.ts`
4. `packages/indexer/src/index.ts`（lineTokenKey / buildRecords / enrich / remote）
5. `apps/desktop/src/main/services/lineTokenLookup.ts`、`metadataRomaji.ts`、
   `songLibraryService.ts`、`searchRuntime.ts`
