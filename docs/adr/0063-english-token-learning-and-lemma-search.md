# ADR-0063: 英语词形学习面与 lemma 搜索

- **状态**：accepted（2026-11-16）
- **后续**：完整学习面（TTS / Anki / 词频）由 ADR-0064 扩展；本 ADR 的词形学习面、
  lemma 搜索与缩写拆词决策继续有效。
- **相关**：ADR-0008（多语言引擎）、ADR-0017（歌词文字判定）、ADR-0039（召回单一实现）、
  ADR-0052（词典按需下载）、ADR-0054 / ADR-0057（学习面与索引语种边界）

## 背景

英语行此前只由正则 tokenizer 切成小写词形，既不写 `lyric_tokens`，也不进入学习面。
产品现在需要：

1. 英语歌词按语言学 token 展示 UPOS、屈折 lemma 与词典查询；
2. 词汇搜索支持屈折召回（`build` 命中 `built`、`angel` 命中 `angels`）；
3. 保留缩写内部的独立子 token（`don't` → `do` + `n't`，`I'm` → `I` + `'m`）；
4. 不把英语与日语完整学习能力混为一个含混的 `LEARNING_NLP_LANGUAGE`。

## 决策

### 1. 能力边界拆成三层

- **词形学习面（Token Learning Surface）**：分词、UPOS、lemma、点击词典，当前支持 `ja` / `en`。
- **完整学习面（Full Learning Surface）**：TTS、Anki、词频、日语读音/罗马音等，当前仍只支持 `ja`。
- **索引分词语种**：`ja` / `ko` / `zh` / `en`，其 token 都可写 `lyric_tokens` 并参与词汇搜索。

跨包常量落在 `@okashi/core`：`TOKEN_LEARNING_NLP_LANGUAGES`、`FULL_LEARNING_NLP_LANGUAGE`、
`INDEXED_NLP_LANGUAGES`。不再保留 `LEARNING_NLP_LANGUAGE` 作为两个概念的共同别名。

### 2. 英语分析器留在 `@okashi/nlp`

依赖固定为：

- `wink-nlp` + `wink-eng-lite-web-model`：语言学 tokenizer 与上下文 UPOS；
- `node-lemmatizer`：按词性给出屈折 lemma 候选，补齐 wink 漏判的
  `ridden / swam / drank / learnt`。

不新建英语 package，也不把英语规则放进 desktop main / renderer。

### 3. 分词与 clitic

- 以 wink token 边界为主；wink 未拆开的 `I'm / I’m` 做确定性后处理。
- `n't` → `not`（`PART`）；`'m / 're / 's` → `be`（`AUX`）；`'ve` → `have`；
  `'ll` → `will`；`'d` 保留 wink 的 `would / had` 上下文结果。
- 每个子 token 独立成词卡；标点 / 符号保留在调试分析结果中，但不写库、不上学习词卡。

### 4. 只做屈折 lemma

- 入库 `base` 是上下文选出的屈折 lemma：`built → build`、`angels → angel`、
  `better → good`、`children → child`。
- `building` 作为名词保持 `building`；作为动词现在分词时归 `build`。
- 不做派生 stem，不把 `runner → run`、`happiness → happy` 当默认口径。
- wink UPOS 与 lemma 冲突时使用受控上下文规则：`DET` / 形容词后的名词形保持名词；
  `AUX` / 动词、代词后的屈折形优先动词；并列连词延续前一个已解析动词。

### 5. 查询候选

`collectEnglishLemmaCandidates(surface, pos?)` 返回所有常见词性的 lemma 候选。
`buildSearchCandidates` 只对 `lang='en'` token 追加候选并保留原始 surface：

- `build / built / building` → `build`；
- `rose` → `rose` + `rise`；
- `saw` → `saw` + `see`。

结果排序不变：「原文精确 surface > 词典形 > 其它词形」。原文搜索仍只做字面连续匹配。

### 6. 索引与缓存

- 英语 token 写 `lyric_tokens.lang='en'`；无 schema 变更。
- 英语缓存使用独立 engine id `wink-en-v1`，不借用日语词典 id，也不升全局
  `LINE_TOKEN_KEY_PREFIX`。
- 阶段一允许 en 从缓存恢复，但不生成临时 fallback token；enrich 用英语分析器补齐。
- 发布后需要一次全库重建；重建前旧英语行保持原文可用，不伪造 token。

### 7. 桌面展示

- `/api/line-tokens` 只对 `ja` / `en` 返回学习 token；`ko` / `zh` 仍只服务搜索。
- 英语词卡保留点击词典；没有英语词典时走既有「未找到释义」路径。
- 英语行隐藏整句 TTS；英语词卡隐藏单词/词条 TTS 与 Anki，不增加「暂不支持」提示。
- 英语词卡的 `→ 原形` 只在忽略大小写后仍有差异时显示。

## 被否决的方案

| 方案 | 否决理由 |
| --- | --- |
| 继续用空格/正则切英语 | 无法满足 clitic 拆词、UPOS 与上下文 lemma |
| 只信 wink 自带 lemma | 实测 `ridden / swam / drank / learnt` 会漏判 |
| 新建英语 npm package | 英语属于多语言 NLP 能力，拆包会产生第二套 token 契约 |
| 继续复用 `LEARNING_NLP_LANGUAGE='ja'` | 无法分别表达词形学习面与完整学习面 |
| 英语缓存沿用日语词典 id | 日语词典切换会错误失效/命中英语缓存 |
| 本轮同时开英语 TTS / Anki / 词频 | 依赖声音与卡片模板口径，不在本轮产品范围 |

## 后果

- 新增纯 JS 依赖约 7MB（含模型与 lemma 词典），不引入 native 模块。
- 英语查询候选会扩大歧义词召回；由 exact-surface 排序和候选预算控制。
- `node-lemmatizer` 无类型声明，适配层用最小本地接口收口。
- 英语 TTS / Anki / 词频在本 ADR 中保留为后续任务；已由 ADR-0064 落地为完整学习面。
