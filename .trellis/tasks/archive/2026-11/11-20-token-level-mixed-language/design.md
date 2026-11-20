# 技术设计：Token 级混合语种工程

## 1. 语义边界

本次把 `Token.lang` 从“产生 token 的行路由语种”改为“**token 自身语言**”。
行路由语言仍是 `detectLanguage(rawText, context)` 的结果，继续承担：

- 纯汉字日语覆写（ADR-0010）；
- 语法 sidecar 与行级显示；
- 整句 TTS 与句子级项目（ruby / romaji）；
- 分词调试页“词典即语种”的强制语种。

不新增 `lyric_tokens.line_language` 字段：行语言可由原始 `song_lyrics.original_text` +
歌曲主语种重算，避免把同一首歌的上下文复制进每个 token。若后续发现读路径需要稳定缓存，
再单独评估行级字段，不在本次 MVP 内扩大 schema。

## 2. NLP 分析与分段

### 2.1 分段器

新增 `@okashi/nlp` 内部纯函数（单一实现）：

```ts
type MixedScriptSegment =
  | { kind: 'source-language'; text: string }
  | { kind: 'latin'; text: string }
  | { kind: 'neutral'; text: string };
```

规则：

1. 行路由为 `en`：保持现有 `analyzeEnglish()` 整行路径，不进入混合分段。
2. 行路由为 `ja` / `zh` / `ko`：按连续纯拉丁段切出 `latin`，其余作为 `source-language`
   交给该行原分析器；纯标点/空白合并为 neutral，不产生 token。
3. 纯拉丁段用共享的 `analyzeEnglish()` 分析；产出 token 的 `lang='en'`、英语 UPOS/lemma、
   `reading=undefined`。
4. 含日文/中文/韩文字符的混排词不拆走：例如 `B小町` 中 `B` 若被识别为独立拉丁段则归 en，
   `小町` 归原文语言；若原分析器产出跨脚本单 token，则保留原文语言，不做二次硬拆。
5. 分段不得改变 surface 顺序；以 token 流拼接后的 surface 应保持原行的非空白顺序。
6. 标点 token 仍由后置 `isLyricToken` 处理，不在分段器里复制歌词文字规则。

### 2.2 调试与查询

- `LanguageContext.forcedLanguage` 存在时（分词调试页）关闭混合分段，保持“词典即语种”。
- `analyzeBatch` 在索引/富化时启用混合分段；`analyzeForSearch` 保持行级查询路径，除非
  另有独立召回需求。这样搜索召回 golden 不因本次词元契约改变而漂移。
- 分词调试页的 line `lang` 由 `detectLanguage(line, { forcedLanguage })` 计算，不能再取
  `tokens[0].lang`。

### 2.3 缓存版本

`line_token_cache` 的 key 增加混合路由版本，并把英语分析器版本纳入非 en 行的依赖：

```text
<engine-prefix><mixed-routing-version>:<dict-kind>:<route>:<english-engine-id>:<text>
```

旧的整行 ja token 不能命中新 key。该版本变化属于引擎/映射输出变化，不做数据迁移；
全量 rebuild 后由缓存重新生成。

## 3. 索引写路径

- `LinderaAnalyzer.tokenizeAs()` 只返回分段后的 token；indexer 继续通过
  `buildRecordsFromTokens` / `upsertWithDb` 写库，不复制语言判定。
- `tokenizeFallback()` 在阶段一、无词典和远程投影路径也应用同一混合分段；
  `pos='unknown'` 仍由统计/展示过滤。
- `enrichTokens()` 与 `rebuild`、远程 `projectRemoteTrack` 共用同一个
  `lineTokenKey` 和 analyzer 输出，确保本地/远程一致。
- 不新增第二个 worker 或第二套缓存；仍由现有索引族任务与 `line_token_cache` 管理。

## 4. 作业与迁移

- 不兼容未发布旧库：不写回填，不做读时兼容。
- 全量 `rebuild` 是必需步骤：清空并重写 `song_lyrics` / `lyric_tokens`，重建词频派生表。
- 启动收敛 / enrich 可在缓存失效后补齐真实 token；但标题行/解析口径变化仍需全量 rebuild。
- `word_stats_meta.schema_version` 是否需要再升：本次 token 语言结构调整会改变英语榜和
  日语榜数据，但派生表结构不变；沿用当前 schema 版本并要求 rebuild 即可。若实现时发现
  需要改变 cohort 语义，再显式升版本并在 ADR 记录。

## 5. 读路径与桌面端

### 5.1 行 token

`readLearningLineTokenRows(db, lyricId, lineLanguage)`：

- 仍只对 ja/en 行开放词形学习面；
- 若行语言是 ja/en，查询 `lang IN ('ja','en')`，返回混合 token；
- 行语言仍用于句级字段，不用 token 的首个 `lang` 代替。

`readPerTokenDataByTime()` 继续读 ja/en token；`japaneseTokens` 只用于 `romajiText`，
英文 token 的 `reading/romaji` 为空。

### 5.2 API

`LineTokensResult.language` 保持行路由；`tokens[]` 可包含 ja/en 混合。`handleTokenize()`
的 line `lang` 改为路由结果；调试页行数据仍按强制语言工作。

### 5.3 词卡 / TTS / Anki

- 词卡 `selectedToken.lang` 驱动英语 UPOS、词典、TTS 和 Anki；
- 行上下文仍保留 `origin.songId/lineTime`，Anki 例句用原行 rawText；
- 整句 TTS / 语法继续使用 line route；
- 日语 furigana/romaji 从 `lang='ja'` token 计算，不被英语 token 污染。

### 5.4 词频

- `wordStats` 只读派生表，不新增实时过滤分支；
- 英语榜会因 en token 增加；日语榜继续由 `isWordStatsWordForLanguage` 保护；
- `word_stats_*` 由现有索引族在 token 变更后重建。

## 6. 失败模式与取舍

| 风险 | 处理 |
| --- | --- |
| 旧 ja 缓存把整行 token 灌回 | bump line cache 混合路由版本；测试旧 key 不命中 |
| 英语分析器版本变化但 ja 混合缓存未失效 | key 纳入英语 analyzer engine id |
| 分段破坏日文词边界 | 仅切纯拉丁段；跨脚本 token 保留原分析结果；固定回归用例 |
| 调试页被强制语种与混合语言双写 | forcedLanguage 时关闭混合分段；line lang 取路由 |
| 混合 token 污染日语 furigana/romaji | furigana/romaji 只读 ja token |
| 词卡/Anki 出现两种语言 | token 语言决定词汇面；行语言决定句级语境；测试明确 |
| 搜索召回漂移 | 索引侧 token 改变需跑 `check:search-recall`；查询候选不另开第二实现 |
| 旧库直接打开显示空/错榜 | 全量 rebuild；不写兼容层 |

## 7. 验证面

- `packages/nlp`：混合分段、英语 UPOS/lemma、顺序、纯 ja/en 无回归、forcedLanguage 不混合。
- `packages/indexer`：混合行落库、缓存失效、rebuild/index/enrich/reproject 幂等。
- `packages/search`：英语 lemma 命中混排行、日/英统计隔离、搜索召回 golden。
- `apps/desktop`：`/api/line-tokens` 混合 token、行语言、词卡 TTS/Anki、furigana/romaji。
- 真实库：全量 rebuild、enrich、英语/日语词频对比、Electron 实机。
- 打包态：`package:desktop` + `check:packaged-desktop`，必要时 300 首临时夹具。
