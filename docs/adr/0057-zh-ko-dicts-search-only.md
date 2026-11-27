# ADR-0057: 中韩分词词典回归与学习面日语专用边界

- **Status:** Accepted
- **Date:** 2026-11-10
- **Related:** ADR-0008（Lindera 多语言引擎）、ADR-0009（查询双路）、ADR-0010（歌曲主语种）、ADR-0017（歌词文字判定）、ADR-0020（分词词典选择）、ADR-0039（召回单一实现）、ADR-0052（词典按需下载）、ADR-0054（官方日语专用 NLP 与全语言原文搜索）

> **后续（2026-11-19，ADR-0070）**：中韩学习面明确暂缓，本 ADR 的 search-only 边界继续有效。
> 重开条件见 ADR-0070；中文还受 Lindera v7 + 项目 mode/黄金集阻塞，韩语受 ko-dic
> 无 lemma 阻塞，不能只靠换词典或等 Lindera 更新。
>
> **修订注记（2026-11-27）**：ADR-0063 / ADR-0064 已将完整学习面由“仅 `ja`”扩至 **日语（`ja`）+ 英语（`en`）**（`FULL_LEARNING_NLP_LANGUAGES = ['ja', 'en']`、`INDEXED_NLP_LANGUAGES = ['ja', 'ko', 'zh', 'en']`）；中文与韩语维持 search-only 边界。

## Context

ADR-0054 把官方 NLP 收敛为只处理 ja：ko / zh / en / null 只保存原文，不生成 token；设置页只展示四套日语词典；词汇搜索的 WHERE 追加 `lyric_tokens.lang='ja'`。这解决了「官方承诺与实现不一致」和「非日语 token 混入学习面」的问题，但也带来两个产品缺口：

1. 用户曲库里的中韩歌词无法用词汇搜索定位；原文搜索只能做字面包含，无法按词命中。
2. Lindera 官方在 v6.2.0 已提供两套中文词典（CC-CEDICT / Jieba）与一套韩语词典（ko-dic），catalog / 下载 / 安装机制完整保留，但产品入口被完全隐藏。

本次产品决定：中韩词典回到设置页，但只服务词汇搜索；学习面仍只允许日语。这需要在不重新打开「中韩学习能力」的前提下，部分恢复非日语 token 入库与词汇搜索。

## Decision

### 1. 官方词典 7 套，中文 2 选 1，韩语安装即生效

- catalog 共 7 套：ja 4（IPADIC / IPADIC-neologd / UniDic / SudachiDict）、zh 2（cc-cedict / jieba）、ko 1（ko-dic）。
- 设置页按 ja / zh / ko 三组展示；中文 2 选 1（默认 cc-cedict），切换走「已选择 → 重建 → 生效」；韩语只有一套，安装即生效，不提供选用。
- settings.json 的 `tokenizerDictionary` 扩为 `{ ja, effectiveJa, zh, effectiveZh }`；查询侧用 effective，重建用 desired。
- `scope` 过滤移除：官方设置页与调试页都看到完整 7 套。

### 2. 索引分词恢复 ja / ko / zh，学习面仍只 ja

- 新增跨包口径 `@okashi/core`：
  - `LEARNING_NLP_LANGUAGE = 'ja'` / `isLearningNlpLanguage()`；
  - `INDEXED_NLP_LANGUAGES = ['ja','ko','zh']` / `isIndexedNlpLanguage()`。
- 阶段一仍只为 ja 写临时 / 兜底 token；但会从 `line_token_cache` 恢复 ja / ko / zh 的已有真实 token（rebuild 不丢中韩 token）。zh / ko 的缓存未命中由 enrich 在对应词典可用时补齐。
- zh / ko 不使用 `tokenizeFallback`：分析为空或全 `pos='unknown'` 时跳过，不写缓存、不写 token。
- 学习读路径（`/api/line-tokens`、`/api/song-lines`、元信息罗马音、词频、Anki、单词 TTS）显式按 `lang='ja'` 过滤；中韩歌曲显示纯原文 + 「仅词汇搜索，暂不支持学习功能」。
- 修复滚动歌词 fallback 的拼音 ruby 泄漏：无 token 行只在 ja 路由下现场分析。

### 3. 词汇搜索跨语言，原文搜索与词频口径不变

- `searchAny` / `searchPage` 去掉 `lyric_tokens.lang='ja'` 过滤，匹配所有索引分词语种；汉字查询保留 ADR-0009 的日语双路。
- `wordStats` 仍只统计 ja。
- 搜索结果 token 携带 `lang`；中韩命中保留内联文本 + 命中高亮，不显示 Anki。

### 4. 缓存键按语言词典 id 隔离

- `line_token_key` 对 ja / zh / ko 分别使用选中的 ja 词典 id、zh 词典 id、`ko-dic`；切换 cc-cedict / jieba 不会命中旧缓存。
- 不升版本前缀：ja 缓存继续复用；旧版本非日语键使用 ja 词典 id，与新键自然不重合。

### 5. 设置页文案与许可

- 中文 / 韩语组明确「仅用于词汇搜索；分词学习、注音、释义、制卡、词频暂不支持」。
- 中文组署名：CC-CEDICT（CC BY-SA 4.0）；Jieba（MIT）。
- `pnpm fetch:dicts` 默认仍装 4 套日语；`--all` 装 7 套。

### 6. 无迁移，重建是唯一人工步骤

- 不写 schema 迁移、不清理旧非日语 token / 缓存。
- 旧库可能残留 0.62.0 之前的非日语 token；去掉搜索 lang 过滤后会重新可见。项目未发行，建议升级后执行一次重建。

## Consequences

**正面**

- 中韩歌词可按词搜索，原文搜索仍覆盖全语言。
- 学习面边界从「靠数据不存在」升级为「靠显式 lang 过滤」，边界更明确、可测试。
- 设置页与产品能力一致：7 套词典都有明确用途与限制说明。

**代价 / 已知边界**

- 汉字查询会同时命中日 / 中歌曲（跨语言 token 的自然结果）。
- 韩语无词形还原，词汇搜索为表面形级；中文两套切分口径不同，需用户选择。
- 切换 ja / zh 词典需要整库重建；首次安装中韩词典走后台收敛。
- 旧非日语 token / 缓存可能物理残留；重建可清理。

## Alternatives

- **只把词典放回设置页、不改运行时**：否决。文案「仅用于词汇搜索」名不副实，搜索仍只命中日语。
- **查询侧即时匹配原文、不写中韩 token**：否决。新增第三种搜索语义，收益接近原文搜索。
- **中文固定优先级、不做选用**：否决。两套都装时行为不可解释。
- **保持 ja-only token、只修文案**：否决。用户明确要求中韩词典服务词汇搜索。
- **中韩词典继续只在调试页可见**：否决。与「加回设置页」直接冲突。

## Notes

- 术语见 `CONTEXT.md` §分词词典 与 `docs/glossary.md` §NLP / 分词、§索引 / 搜索。
- ADR-0054 §1 / §5 由本 ADR 修订；§3（原文搜索）/ §4（API 与 UI 分离）继续有效。
