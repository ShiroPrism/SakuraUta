# Token Learning Surface & Full Learning Surface (ja / en / zh / ko)

### 1. Scope / Trigger

改以下任一项前读取本契约：

- `@okashi/core` 的 NLP 语种常量 / 谓词；
- `@okashi/nlp` 四语分词、拼音/韩文原型与罗马字、或 query candidates；
- `/api/line-tokens`、`TokenDetail`、`TokenizationPanel`、`ParagraphTokenizationView`、`WordDetailPopup`；
- 词典按源语种隔离（`/api/word-detail?lang=`、`PATCH /api/dictionaries/:id/language`）；
- 四语学习面的 TTS、Anki、词频、词典入口。

### 2. Signatures

```ts
TOKEN_LEARNING_NLP_LANGUAGES: readonly ['ja', 'en', 'zh', 'ko']
FULL_LEARNING_NLP_LANGUAGES: readonly ['ja', 'en', 'zh', 'ko']
DEFAULT_ROUTE_LANGUAGE: 'ja'
JAPANESE_READING_LANGUAGE: 'ja'
INDEXED_NLP_LANGUAGES: readonly ['ja', 'ko', 'zh', 'en']
DEFAULT_ZH_DICT_KIND: 'jieba'

analyzeEnglish(text: string): Token[]
collectEnglishLemmaCandidates(surface: string, pos?: string): string[]
ENGLISH_TOKENIZER_ENGINE_ID: 'wink-en-v1'
formatToneNumberPinyin(raw: string): string | undefined
processKoreanTokens(rawTokens: readonly KoreanRawToken[]): Token[]
romanizeKorean(text: string): string
```

`/api/line-tokens` 返回 `language: 'ja' | 'en' | 'ko' | 'zh' | null`；每个
`tokens[]` 项包含 `surface / base / pos / reading? / romaji? / lang?`：
- `en`：`base` 是屈折 lemma，`reading` 为空；
- `zh`：`reading` 为小写带声调拼音（如 `wǒ`；`cc-cedict` 缺省时为空），不生成 `romaji`；
- `ko`：`base` 经确定性词形规则还原（`VV/VA/VX` 与 `NNG/XR+XSV/XSA` 合词、`널 → 너`），`reading` 为空，`romaji` 按修订版罗马字规则即时派生。

### 3. Contracts

- **词形学习面与完整学习面**：`ja / en / zh / ko` 四语全部开放词卡、点词查词、TTS、Anki、词频统计与搜索召回。
- **语义独立边界**：默认路由 / 兜底 token 仍用 `DEFAULT_ROUTE_LANGUAGE='ja'`；日语假名/ruby/罗马音专属规则仍用 `JAPANESE_READING_LANGUAGE='ja'`，不得用 `FULL_LEARNING_NLP_LANGUAGES` 混替。
- **拼音与罗马音开关语义**：
  - 既有「注音」开关：日语显示汉字假名 `<ruby>`，中文显示拼音 `<ruby>`，韩语不生成 `<ruby>`；`buildFuriganaHtml` 对不含假名的读音保留拉丁带调拼音，不经 `toHiragana`。
  - 既有「罗马音」开关：日语按读音生成罗马音，韩语按修订版罗马字规则转写（不含已显露拼音的中文，避免同一拼音注音与罗马音重复显示）。
- **词性展示（`formatPosLabel`）**：学习面词卡 / 词块 / 释义弹窗 / 词频行对 `zh / ko` 展示简短中文词性标签并沿用 `posCategory` 五色+中性配色；tooltip（`tokenTitle`）与调试页（`TokenizerView`）保留原始引擎标签。
- **标点 / 符号**：UPOS `PUNCT` / `SYM` 与 Jieba `x` / `w` 不上学习词卡。
- **读音槽按展示行判定**：同一行只要有一个词有有效读音（日语假名或中文拼音），整行词块保留与有读音相同的槽高；整行无读音（英语 / 韩语歌词）必须完全收起。
- **英语 clitic**：`don't → do + n't`、`I'm → I + 'm` 保持独立。
- **Yomitan 词典语种隔离**：`/api/word-detail` 携带 `?lang=`；`DictionaryStore.lookup` 用 token 语种过滤词典 `source_language`（未标记为 `NULL` 视为通用）。设置页「词典」提供逐词典 `<Select>`（通用 / 日语 / 英语 / 中文 / 韩语）走 `PATCH /api/dictionaries/:id/language`。
- **TTS 与 Anki**：TTS 支持 `ja`（VOICEVOX / Edge）、`en / zh / ko`（Edge，`zh-CN-XiaoxiaoNeural` / `ko-KR-SunHiNeural` 优先）；单词朗读与词条朗读仅 `ja` 优先读 `reading`，`en / zh / ko` 一律读原文 `surface` / `expression`。Anki 配置保持语言无关：中文 `Reading` 填带调拼音、韩文与英文 `Reading` 置空，句子高亮取 `surface`。
- **词频统计（`WORD_STATS_SCHEMA_VERSION = 3`）**：四语独立分榜与聚合；`zh` 按拼音首字母 A–Z（缺失降 `other`，若中文启用 `cc-cedict` 且非 `all` 口径给非阻塞提示），`ko` 按 14 基本辅音 `ㄱ–ㅎ`（双辅音折叠）；`zh` 保留拼音列、`ko` 展示罗马字列、`en / ko` 不展示读音列。

### 4. Validation & Error Matrix

| 条件 | 期望 |
| --- | --- |
| `lang='ja' / 'en' / 'zh' / 'ko'` 请求 `/api/line-tokens` | 返回对应入库 learning tokens |
| `lang='fr'` 等未支持语言 | `tokens=[]`，词卡与 Anki 不渲染 |
| 英语 `PUNCT`/`SYM` 与中文 `x`/`w` | 不入库（或归符号类）、不上词卡 |
| `lang='zh'`（Jieba）+「注音」开 /「罗马音」关 | 显示拼音 `<ruby>`；`romajiText === undefined` |
| `lang='ko'` +「注音」开 /「罗马音」开 | 无 `<ruby>`；显示修订版罗马字，`사랑했어요 → 사랑하다` |
| `GET /api/word-detail?lang=ko` | 仅查 `source_language = 'ko'` 或 `NULL` 的词典 |
| `PATCH /api/dictionaries/:id/language` 传非法语言 | 返回 400 |
| 英语 / 中文 / 韩文缓存 | 各带独立引擎版本与混合版本 `v11-zhko` |

### 5. Good/Base/Bad Cases

- Good: `built → build`、`wo3 → wǒ`、`사랑했어요 → 사랑하다`、`널 → 너`、`만났습니다 → 만나다`。
- Base: `It → it` 仅大小写差异不显示 `→ 原形`；韩语助词 `은` 同形不显示原形；中文拼音不重复成罗马音。
- Bad: 把 `formatToneNumberPinyin` 经 `toHiragana` 破坏拉丁字母；把 `ko-dic` 独立终结词尾并进前词词形；共用一个模糊语言常量控制全部开关。

### 6. Tests Required

- `pnpm --filter @okashi/core test`：四语范围、中韩 `posCategory` / `isRecallContentPos` / `wordStats` 口径。
- `pnpm --filter @okashi/nlp test`：v3 词典、中文带调拼音、韩语原型归并与修订版罗马字、英语屈折与混合行。
- `pnpm --filter @okashi/dictionary test`：`source_language` 过滤与读写。
- `pnpm --filter @okashi/indexer test`：`v11-zhko` 缓存键、四语 `word_stats_*` 物化。
- `pnpm --filter @okashi/search test`：韩语双向原型召回、中文/韩文 `wordStats` 查询。
- `pnpm --filter @okashi/desktop test`：四语 line-tokens / metadata-romaji / paragraph-tokenization / posLabel / word-stats / dictionary language handler。
- `pnpm check:playback-interlude`：四语词卡制卡入口放行；未支持语言（如 `fr`）不显示。
- `pnpm check:search-recall`：既有日语与英语 golden 全部通过。

### 7. Wrong vs Correct

#### Wrong

```ts
const canCreateCard = computed(() => !!origin.value && !!selectedToken.value);
```

#### Correct

```ts
const canCreateCard = computed(
  () =>
    !!origin.value &&
    !!selectedToken.value &&
    isFullLearningNlpLanguage(selectedToken.value.lang) &&
    !!options.onCreateCard
);
```
