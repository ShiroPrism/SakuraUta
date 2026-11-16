# 英语词形学习与 lemma 搜索设计

## 1. 边界与术语

### 词形学习面（Token Learning Surface）

当前句的分词、UPOS、lemma 与点击词典。当前支持 `ja` 与 `en`。

### 完整学习面（Full Learning Surface）

TTS、Anki、词频统计、日语读音/罗马音等完整学习能力。当前仍只支持 `ja`。

这两个概念必须成为显式口径，禁止继续用单个 `LEARNING_NLP_LANGUAGE = 'ja'` 同时表达两者。

## 2. 英语分析器

### 依赖与位置

在 `@okashi/nlp` 内新增英语分析模块，建议：

- `src/english-analyzer.ts`
- `src/english-pos.ts`
- `src/english-lemma.ts`
- `tests/english-analyzer.test.ts`

依赖：

- `wink-nlp` + `wink-eng-lite-web-model`：lossless tokenizer、UPOS 与上下文词性。
- `node-lemmatizer`：按词性返回多个 lemma 候选，覆盖不规则动词、比较级和复数。

不引入新 package，不把英语逻辑写到 desktop main / renderer。

### Token 输出

```ts
{
  surface: string;   // 原文片段，保留大小写
  base: string;      // 上下文选出的屈折 lemma，小写
  pos: string;       // 原始 Universal POS
  lang: 'en';
  reading?: never;   // 英语不产生日语读音
}
```

### 分词与缩写

以 wink 的 token 边界为主。对 wink 没有拆开的常见缩写做确定性后处理：

- `don't / doesn't / didn't / can't / won't` → 词干 + `n't`
- `I'm / I’m` → `I` + `'m`
- 其他 `'re / 've / 'll / 'd / 's` 优先使用 wink 的拆分结果；若某些高频形态仍合并，补入小型 clitic 表。

每个子 token 都是独立 `Token`：

- `n't`: `pos='PART'`, `base='not'`
- `'m` / `'re` / `'s`: `pos='AUX'`, `base='be'`
- `'ve`: `pos='AUX'`, `base='have'`
- `'ll`: `pos='AUX'`, `base='will'`
- `'d`: 按上下文取 `would` 或 `had`

不得把 clitic 合并回一个显示 token；分词与搜索必须同源。

### lemma 选择

1. 用 wink 判断上下文 UPOS。
2. 用 `node-lemmatizer` 取得词性候选。
3. 选择与当前 UPOS 对应的候选；若有多个候选且其中一个是非自身词形，优先选择非自身词形（例如 `saw` 的动词路径选 `see`）。
4. 若 wink UPOS 与 lemma 候选冲突，使用受控上下文规则：
   - 前一 token 为 `AUX` / `VERB` 时优先动词 lemma；
   - `DET` 后的名词形态优先名词 lemma；
   - 代词后的过去式/动词形态在无 DET 时优先动词 lemma。
5. 不做派生 stemming；`building` 作为名词时 lemma 为 `building`。

### 查询候选

新增纯函数：

```ts
collectEnglishLemmaCandidates(surface: string, pos?: string): string[]
```

返回所有常见词性 lemma，至少覆盖：

- 动词：`build / built / building` → `build`
- 名词复数：`angel / angels` → `angel`
- 形容词比较级：`better / best` → `good`
- 歧义词：`rose` → `rose`、`rise`；`saw` → `saw`、`see`

`buildSearchCandidates` 在英语 token 上追加这些候选；查询侧仍保留原始 surface，结果排序继续由 `primaryTerm` / `primaryBaseForms` 决定。不得把候选扩展变成 stemming。

## 3. 语种与索引

### core 口径

在 `packages/core/src/nlp-scope.ts` 建立单一来源：

```ts
export const TOKEN_LEARNING_NLP_LANGUAGES = ['ja', 'en'] as const;
export const FULL_LEARNING_NLP_LANGUAGE = 'ja' as const;
export const INDEXED_NLP_LANGUAGES = ['ja', 'ko', 'zh', 'en'] as const;
```

要求：

- token 展示/词典读路径用 `TOKEN_LEARNING_NLP_LANGUAGES`。
- TTS、Anki、词频等完整学习读路径用 `FULL_LEARNING_NLP_LANGUAGE`。
- 不再保留含混的 `LEARNING_NLP_LANGUAGE` 作为两个概念的唯一常量；迁移完成后全仓不得再出现该歧义常量。

### indexer

- `INDEXED_NLP_LANGUAGES` 增加 `en` 后，阶段一允许 en 进入 token 记录；en 不生成阶段一 fallback token。
- `enrichTokens` 对 en 跑英语分析器；`inspectInstalledLanguages` 已经恒包含 `en`，无需新词典资产。
- `dictKindForRoute('en')` 返回稳定的英语 engine id，例如 `wink-en-v1`；不得继续回落到日语词典 id。
- 不升全局 `LINE_TOKEN_KEY_PREFIX`，避免无意义地使 ja / ko / zh 缓存全部失效；英语 engine id 本身提供隔离。
- `upsert` 写入门禁改为接受 en；更新“拒绝 en”的旧测试。
- 重建后应在临时夹具中验证 `lyric_tokens` 出现 `lang='en'`。

## 4. 搜索行为

### 词汇搜索

- 英语加入 `INDEXED_NLP_LANGUAGES`，`searchAny` / `searchPage` 自然匹配 `base_form`。
- 查询 `build`、`built`、`building` 的候选都要能召回含对应屈折形式的英语行。
- 查询 `rose` / `saw` 这类歧义形式时，查询侧展开候选，不要求单个查询词在无上下文时选定唯一词义。
- 结果排序仍遵循「精确 surface > 词典形 > 其它词形」；英文 query 的 exactSurface 与 base 判定不得改变日语既有排序。

### 原文搜索

原文搜索继续只匹配 `original_text` 的字面连续子串，不经过 lemma、分词或英语分析器。

## 5. 桌面展示

### HTTP `/api/line-tokens`

- 解析当前行语种。
- 仅对 `ja` 与 `en` 读取 `lyric_tokens` 并返回 token；`ko/zh` 维持既有“只搜索、不展示词卡”行为。
- `ja` 继续生成 ruby / romaji；`en` 不生成 ruby / romaji。
- 英语行返回的 `language='en'`，token `pos` 为 UPOS，`base` 为 lemma。

### `/api/song-metadata` 的逐 token 数据

- 不把英语 token 混入元信息面板的日语 romaji 计算；英语条目返回 `tokens` 时不得生成日语 ruby/romaji。
- 若元信息面板当前只消费 ja token，保持 ja-only；以测试确认没有英语 ruby 泄漏。

### 分词面板

- `nonLearningLanguage` 只对 `ko/zh` 生效；`en` 显示词卡。
- 英语行隐藏整句 TTS；不显示“英语暂不支持”提示。
- 英语词卡点击仍打开 `WordDetailPopup`。
- `showBaseForm` 对英语按忽略大小写比较，避免显示 `It → it`。
- 标点/符号（UPOS `PUNCT` / `SYM`）不得出现在词卡流。

### 词典弹窗

- 英语 token 保留词典查询。
- 词卡与词条 TTS 对英语隐藏。
- Anki 按钮对英语隐藏；`useWordDetailPopup` 的 `canCreateCard` 必须读取 token 的 lang，而不能只看 origin 是否存在。

### 词性映射

原始 UPOS 标签不变，展示色组：

- `NOUN / PROPN / PRON / NUM` → noun
- `VERB` → verb
- `ADJ` → adjective
- `ADV` → modifier
- `AUX / DET / ADP / CCONJ / SCONJ / PART` → function
- `INTJ / PUNCT / SYM / X` → other

`isSymbolPos` / `isLyricToken` 需识别英语 `PUNCT` / `SYM`，避免标点写库或上屏。

## 6. 数据迁移与发布

- 无 schema 变更。
- 发布后必须提醒用户执行一次全库重建；重建期间 en 行由 enrich 写入 token。
- 旧索引中的英语行可以没有 token；在重建前保持原文与原文搜索可用，不伪造英语 token。
- 若英语分析器依赖加载失败，必须显式报错或在开发日志中可见；不得静默将所有英语词退化为无 lemma 的 `word` token。

## 7. 文档与 ADR

- 新增 ADR-0063：英语进入词形学习面与 lemma 搜索；记录 `wink-nlp + node-lemmatizer`、缩写拆分、上下文 lemma、查询候选展开和不做 TTS/Anki 的取舍。
- 更新 `CONTEXT.md`：英语 lemma、词形学习面、完整学习面、English clitic、UPOS 展示口径。
- 更新 `packages/AGENTS.md`、`apps/desktop/AGENTS.md`、project-verify references 与 README 中的英语能力说明。
- 写 `change-log`：本任务改变索引语种与搜索召回，属于行为变化，必须记录。

## 8. 风险

- wink POS 在小样本上会把部分不规则动词判为名词；用 `node-lemmatizer` 和受控上下文规则兜底，并建立含 `ridden/swam/drank/learnt` 的回归集。
- 缩写拆分可能产生不自然的词卡；这是 Q3-B 的显式取舍，不得在实现中悄悄合并显示 token。
- 英语查询候选可能放大歧义词命中；靠 exact-surface 排序和候选预算控制。
- 将 en 加入索引会影响索引语种门禁与旧测试；必须同步更新 `indexer` 测试与架构说明。
