# Token Learning Surface (ja / en)

### 1. Scope / Trigger

改以下任一项前读取本契约：

- `@okashi/core` 的 NLP 语种常量 / 谓词；
- `@okashi/nlp` 英语 tokenizer、UPOS、lemma 或 query candidates；
- `/api/line-tokens`、`TokenDetail`、`TokenizationPanel`、`WordDetailPopup`；
- 英语 / 日语学习面的 TTS、Anki、词典入口。

### 2. Signatures

```ts
TOKEN_LEARNING_NLP_LANGUAGES: readonly ['ja', 'en']
FULL_LEARNING_NLP_LANGUAGE: 'ja'
INDEXED_NLP_LANGUAGES: readonly ['ja', 'ko', 'zh', 'en']

analyzeEnglish(text: string): Token[]
collectEnglishLemmaCandidates(surface: string, pos?: string): string[]
ENGLISH_TOKENIZER_ENGINE_ID: 'wink-en-v1'
```

`/api/line-tokens` 返回 `language: 'ja' | 'en' | 'ko' | 'zh' | null`；每个
`tokens[]` 项包含 `surface / base / pos / lang?`，英语 `base` 是屈折 lemma。

### 3. Contracts

- 词形学习面：`ja` / `en` 可显示词卡与词典查询。
- 完整学习面：TTS、Anki、词频、日语读音 / 罗马音仍仅 `ja`。
- `ko` / `zh` 只写 token 服务词汇搜索，不显示词卡。
- 英语行隐藏整句 TTS；英语词卡隐藏单词 / 词条 TTS 与 Anki，不显示“不支持”提示。
- 标点 / 符号：UPOS `PUNCT` / `SYM` 不写学习词卡。
- 英语 clitic 必须独立：`don't → do + n't`、`I'm → I + 'm`。

### 4. Validation & Error Matrix

| 条件 | 期望 |
| --- | --- |
| `lang='ko' / 'zh'` 请求 line-tokens | `tokens=[]` |
| 英语 token `pos='PUNCT' / 'SYM'` | 不入库、不上词卡 |
| 英语词卡 `lang='en'` + Anki callback | `canCreateCard=false` |
| 英语完整学习入口 | TTS / Anki 不渲染，不出现替代提示 |
| 英语缓存 | key 含 `wink-en-v1`，不得借用日语词典 id |
| 英语分析器加载失败 | 显式报错，不静默退化成 `word` token |

### 5. Good/Base/Bad Cases

- Good: `built` → `build`，`angels` → `angel`，`better` → `good`，`rose` 查询同时保留
  `rose` / `rise`。
- Base: `It` → `it` 仅是大小写差异，不显示 `→ 原形`；日语助词行为不变。
- Bad: 用空格切 `Don't`；把 `building` 一律归 `build`；用一个含混常量同时控制
  词卡与 TTS / Anki。

### 6. Tests Required

- `pnpm --filter @okashi/nlp test`：不规则屈折、clitic、歧义词、UPOS、标点。
- `pnpm --filter @okashi/indexer test`：临时曲库 `lang='en'` 写入、rebuild 缓存恢复。
- `pnpm --filter @okashi/search test`：build/built、angel/angels、rose 两路径、raw 字面边界。
- `pnpm check:playback-interlude`：英语 `canCreateCard=false`。
- `pnpm check:search-recall`：英语候选 golden 与既有日语 golden 同时通过。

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
    selectedToken.value.lang !== 'en' &&
    !!options.onCreateCard
);
```
