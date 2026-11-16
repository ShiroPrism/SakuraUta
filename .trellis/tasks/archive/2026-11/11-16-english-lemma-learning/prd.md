# 英语词形学习与 lemma 搜索

## Goal

为 @okashi/nlp 增加英语语言学分词、UPOS 与屈折 lemma；将英语 token 写入索引并接入词汇搜索；桌面端显示英语词卡、原形与词典，隐藏本轮不支持的 TTS/Anki 入口，保留为后续待办。英语词形学习面与完整学习面显式分层，最后执行重建回归。

## Requirements

- 继续使用 `@okashi/nlp`，不得新建英语 package；英语分析器属于多语言 NLP 包。
- 英语分词采用语言学 tokenization，而非单纯空格切分：
  - `don't → do + n't`
  - `I'm → I + 'm`
  - 每个子 token 独立成词卡；`n't → not`、`'m → be` 等基础形态可见。
- 英语词性保留 Universal POS 原值（`VERB` / `NOUN` / `ADJ` / `AUX` / `PART` 等），按设计映射到现有词性颜色。
- 英语 `base` 存上下文选出的屈折 lemma，不存词干：
  - `built → build`
  - `angels → angel`
  - `better → good`
  - `children → child`
  - `building` 作为名词时保持 `building`；作为动词现在分词时归 `build`。
- 不做派生词干还原（不把 `runner → run`、`happiness → happy` 当作本任务默认口径）。
- 词卡只在 lemma 与 surface 忽略大小写后仍不同的时候显示 `→ 原形`；`It → it` 这类纯大小写差异不显示。
- 英语点击词典沿用现有 `surface / base / reading` 查询机制；没有英语词典时不新增第二套提示或数据源。
- 词典弹窗的英语词条可以正常显示；英语 token 不显示单词朗读、词条朗读和 Anki。
- 英语行不显示整句 TTS 按钮；中韩行的既有“仅词汇搜索”行为保持不变。
- 现有「词汇搜索」升级为 lemma 级检索；「原文搜索」继续做字面精确检索，不新增搜索模式。
- 英语查询侧应展开常见词性 lemma 候选，精确 surface 优先于 lemma 命中；例如查询 `rose` 时同时考虑花和 `rise` 的过去式，查询 `saw` 时同时考虑 `see` 和工具义。
- 将英语加入索引分词语种；英语 token 写入 `lyric_tokens`，`lang='en'`。
- 英语缓存键使用独立 engine id，不借用日语词典 id；不得因改名或日语词典切换错误失效英语缓存。
- 不修改数据库 schema；完成后需要一次全库重建来生成英语 token。
- 现有 `ja / ko / zh` 行为不得回归；中韩仍只服务词汇搜索，日语学习面保持不变。

## Acceptance Criteria

- [ ] 英语行在分词面板显示独立词卡，标点不显示，UPOS 与颜色正确。
- [ ] `It sounds like a tiny march of angels` 中 `angels` 显示 lemma `angel`；`built` 显示 `build`；`better` 显示 `good`。
- [ ] `don't` 被拆成 `do` 与 `n't`，`I'm` 被拆成 `I` 与 `'m`，每个子 token 可见；`n't` 显示 lemma `not`。
- [ ] 英语词卡可点击查词典；没有英语词典时仍走现有“未找到释义”路径，不新增英文专用提示。
- [ ] 英语行不显示整句 TTS；英语词卡的单词/词条 TTS 与 Anki 入口不显示。
- [ ] 英语查询 `build` 能找到含 `built` 的行；查询 `angel` 能找到含 `angels` 的行；查询 `rose` 同时保留花与 `rise` 两种词义路径。
- [ ] 原文搜索 `build` 仍只做字面匹配，不被 English lemma 改写。
- [ ] `INDEXED_NLP_LANGUAGES` 包含 `en`；索引器接受英语 token；重建后 `lyric_tokens` 出现 `lang='en'` 行。
- [ ] 中韩行仍不出现学习词卡；日语词卡、日语词典、日语 TTS 与 Anki 行为不变。
- [ ] `pnpm build`、`pnpm typecheck`、`pnpm test`、`pnpm check:architecture`、`pnpm check:search-recall`、`pnpm --filter @okashi/desktop build` 通过。
- [ ] 在临时夹具上完成一次重建，验证英语 token 从无到有；不拿真实曲库根做测试夹具。

## Notes

- 依赖候选：`wink-nlp` + `wink-eng-lite-web-model` 负责 token/POS，`node-lemmatizer` 负责多候选 lemma；三者均为 MIT，需在任务内做小样本回归。不能只用 wink 的 lemma：实测 `ridden / swam / drank / learnt` 会漏判。
- 任务范围是“词形学习面”，不是“完整学习面”。见 `CONTEXT.md` 的术语更新要求。
- 英语 TTS / Anki / 词频作为后续待办，不在本任务 UI 中出现“暂不支持”文案。
