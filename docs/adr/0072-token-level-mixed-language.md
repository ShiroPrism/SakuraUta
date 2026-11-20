# ADR-0072: Token 级混合语种与行路由分离

- 状态：已接受（2026-11-20）
- 相关：ADR-0008（多语言引擎）、ADR-0010（歌曲级行路由）、ADR-0013（词频统计口径）、
  ADR-0017（歌词文字/标题行）、ADR-0071（词频物化与 worker）

## 背景

此前 `lyric_tokens.lang` 表示**行路由语种**：含假名的整行交给日语 Lindera，行内的
`ADAMAS` / `I` / `LOVE` 等纯拉丁 token 也被写成 `lang='ja'`，并带着日语词性/读音。
统计 cohort 可以避免它们进入日语榜，但无法让它们获得英语 UPOS/lemma，也无法进入英语榜。

## 决策

1. **`Token.lang` 表示 token 自身语言**。行路由语种仍由 `detectLanguage(rawText, context)`
   决定，继续服务纯汉字日语覆写、语法、标题行与整句 TTS。
2. 非英语行按纯拉丁段分段：拉丁段走 `analyzeEnglish()`，其余文本走行路由分析器。
   `surface` 顺序保持不变；含日文/中文/韩文的词保留原语言；标点仍由 `isLyricToken` 处理。
3. 分词调试页的 `forcedLanguage`（词典即语种）关闭混合分段；`analyzeForSearch()` 也保持
   行级路径，避免查询召回因索引 token 契约改变而漂移。
4. `line_token_cache` 增加 `v10-mixed` 版本，并让非英语行依赖英语分析器 engine id。
   旧整行 ja 缓存不得回灌；本次不做旧库回填/双读兼容。
5. 读路径：ja/en 行的词形学习接口返回 ja+en 混合 token；行语言仍用于句级 ruby/romaji、
   语法和 TTS。词卡、词级 TTS、Anki 按 token 语言工作。
6. 词频派生表继续由索引族在 token 变更后重建；英语榜自然纳入混排行 en token，日语榜
   仍用统计 cohort 防线排除纯拉丁词。

## 后果

- 日文歌词里的英文词可以按英语 lemma 搜索，并进入英语词频、英语词卡、英语词级 TTS/Anki。
- 行级 TTS/语法仍按日语；同一行可以同时存在 ja/en token，但只有一个行路由语种。
- 需要一次全量 `rebuild` 和后台 enrich；`line_token_cache` 旧 key 不再命中。
- 混合分段只切纯拉丁段，跨脚本词与查询路径不改；需要固定夹具防止边界回归。

## 回滚

回退代码后需再执行一次全量 rebuild，并使用旧版本 `line_token_cache` 口径；保留的
`lyric_tokens` 可作为重新分词前的派生数据，不影响 `song_lyrics` 原文。
