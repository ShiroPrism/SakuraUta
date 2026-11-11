# 中韩分词词典回归（仅词汇搜索）— 技术设计

## 1. 决策摘要

- 官方词典从「4 套日语」扩为「4 套日语 + 2 套中文 + 1 套韩语」，全部出现在设置页；中文 2 选 1，韩语安装即生效。
- 中韩 token 重新写入 `lyric_tokens`（仅当对应词典安装 / 选中），词汇搜索匹配所有已索引语言；原文搜索与词频口径不变。
- 学习面（当前句学习面、ruby / 罗马音、元信息分词模式、词详情、Anki、词频、单词 TTS、搜索结果 Anki）显式只读 `ja`。
- 中韩行不使用 `tokenizeFallback`；分析失败只跳过，不写缓存、不写 token。
- 行分词缓存键按路由使用对应词典 id（ja / zh / ko），切换中文词典不会复用旧缓存。
- 设置页按语言分组；中韩组标注「仅词汇搜索」；中文组附 CC-CEDICT（CC BY-SA 4.0）与 Jieba（MIT）署名。
- 新增 ADR-0057 修订 ADR-0054 §1 / §5；版本 0.67.0；无 schema 变更、无迁移。

## 2. 领域口径

现有 `packages/core/src/nlp-scope.ts` 的 `OFFICIAL_NLP_LANGUAGE = 'ja'` 在本次改动后语义会分裂：官方搜索分词包含 zh / ko，但学习面仍只有 ja。继续叫「Official NLP」会产生第二份真相，因此拆成两个跨包口径：

```ts
export const LEARNING_NLP_LANGUAGE = 'ja' as const;
export const INDEXED_NLP_LANGUAGES = ['ja', 'ko', 'zh'] as const;

export type LearningNlpLanguage = typeof LEARNING_NLP_LANGUAGE;
export type IndexedNlpLanguage = (typeof INDEXED_NLP_LANGUAGES)[number];

export function isLearningNlpLanguage(lang: string | null | undefined): lang is LearningNlpLanguage;
export function isIndexedNlpLanguage(lang: string | null | undefined): lang is IndexedNlpLanguage;
```

- 学习读路径、词频、学习面 SQL 过滤使用 `LEARNING_NLP_LANGUAGE`。
- 索引写入、token 水合、搜索匹配使用 `INDEXED_NLP_LANGUAGES` / `isIndexedNlpLanguage`。
- 删除 `OFFICIAL_NLP_LANGUAGE` / `isOfficialNlpLanguage` / `OfficialNlpLanguage`；全仓调用点一次性改名（indexer、search、docs/glossary）。
- 术语同步：CONTEXT.md / glossary 的「官方 NLP 语种」拆为「学习分词语种（Learning NLP Language）」与「索引分词语种（Indexed NLP Language）」。

## 3. 词典目录（packages/jp-nlp/src/dict-catalog.ts）

### 3.1 新增 jieba 规格

| 字段 | 值 |
| --- | --- |
| id | `jieba` |
| label | `Chinese (Jieba)` |
| language | `zh` |
| configurable | `true` |
| approxSizeBytes | `13788270` |
| sha256 | `0a8cad099ba3d28570dbd7502963503cf4fb55a6742d4ffd72b1db77d4f08163` |
| minBindingVersion | `6.2.0`（当前绑定已验证；资产自 v6.2.0 起发布） |

- `cc-cedict` 的 `configurable` 改为 `true`；描述改为「CC-CEDICT 词典型分词，四级词性，带拼音与繁简对照；体积较小。仅用于词汇搜索。」
- `ko-dic` 保持 `configurable: false`；描述改为「韩语标准分词词典，无词形还原。仅用于词汇搜索。」
- jieba 描述：「Jieba 词频词典分词，切分粒度与 CC-CEDICT 不同，带拼音与繁简对照；体积较大。仅用于词汇搜索。」

### 3.2 列表与解析函数

```ts
export const DEFAULT_ZH_DICT_KIND = 'cc-cedict';

export const JA_TOKENIZER_DICTIONARIES = TOKENIZER_DICTIONARIES.filter(
  (spec) => spec.language === 'ja' && spec.configurable
);
export const ZH_TOKENIZER_DICTIONARIES = TOKENIZER_DICTIONARIES.filter(
  (spec) => spec.language === 'zh' && spec.configurable
);
```

- `isConfigurableTokenizerDictionary` 当前语义是「日语可选项」；改为 `isSelectableTokenizerDictionary(id)`（ja 或 zh 且 configurable），并补 `isJapaneseTokenizerDictionary(id)` 供只需要日语的调用方使用。
- 新增 `resolveZhDictKind(input)`，与 `resolveJaDictKind` 同构：显式 > `OKASHI_TOKENIZER_DICT_ZH` > `settings.zh` / `effectiveZh` > `DEFAULT_ZH_DICT_KIND`；候选必须在 `ZH_TOKENIZER_DICTIONARIES` 内。
- `TokenizerDictionarySettings` 扩为 `{ ja?, effectiveJa?, zh?, effectiveZh? }`。

## 4. 字段映射（packages/jp-nlp/src/dict-schema.ts）

现有 `resolveFieldMapping` 只服务日语；扩展为两套中文词典共用：

```ts
const BASE_FORM_FIELD_CANDIDATES = [
  'base_form',
  'orthographic_base_form',
  'normalized_form',
  'simplified'
] as const;
const READING_FIELD_CANDIDATES = ['reading', 'pinyin'] as const;
```

- `posIndexes` 仍按 `part_of_speech` + `part_of_speech_subcategory_1..3` 收集；jieba 只有 `part_of_speech`，cc-cedict 有四级。
- 读取字段取候选名中第一个存在的项。
- 结果与现有硬编码完全一致：cc-cedict → pos `[0,1,2,3]`、base `simplified` = details 6、reading `pinyin` = details 4；jieba → pos `[0]`、base `simplified` = details 4、reading `pinyin` = details 2。
- `loadFieldMapping` 继续从词典目录的 `metadata.json` 读取 `dictionary_schema.fields`；ja 与 zh 都使用它，ko 保持硬编码。

## 5. 分析器（packages/jp-nlp/src/lindera-analyzer.ts）

### 5.1 选项与目录解析

```ts
export interface LinderaAnalyzerOptions {
  dictDir?: string;
  jaDictKind?: string;
  zhDictKind?: string;
  mode?: LinderaMode;
  userDictDir?: string;
  quiet?: boolean;
}
```

- `zhDictKind` 默认 `DEFAULT_ZH_DICT_KIND`。
- `resolveLangDictPath`：ja → `lindera-${jaDictKind}`；zh → `lindera-${zhDictKind}`；ko → 固定 `lindera-ko-dic`。
- `LANG_DICT_DIR_NAME` 只保留 ko 的固定目录名。

### 5.2 加载与映射

- `getLang('ja' | 'zh')` 都调用 `loadFieldMapping(dictPath)`；`LoadedLang.mapping` 对 ja / zh 生效，ko 为 undefined。
- `tokenizeAs`：ja / zh 缺少 mapping 时回退 `tokenizeFallback`（与 ja 现有策略一致）；ko 保持现有映射。
- `mapChineseToken(token, mapping)`：
  - `details.length === 0` → `pos: 'unknown'`、`base = surface`、无 reading。
  - `base = details[mapping.baseIndex] ?? surface`（即 simplified）。
  - `pos = joinPos(details, mapping.posIndexes)`。
  - `reading = details[mapping.readingIndex]`（拼音，**不**做 `katakanaToHiragana`）。
  - `lang: 'zh'`。
- `mapJapaneseToken` 不变。
- `WorkerAnalyzer` 的 `workerData` 是整个 `LinderaAnalyzerOptions`（`worker.ts:30`），补字段即可透传；`WorkerAnalyzer` 自身无需协议改动。

### 5.3 查询与调试

- `analyzeForSearch` 不变：zh 查询按当前 `zhDictKind` 分析；汉字查询仍追加 ja 双路。
- 调试页 `handleTokenize` 需要让「中/韩词典只切换本页语种」升级为「按所选词典实际分词」：
  - `previewSpec` 为 ja 且与当前 effective 不同 → `jaPreview` 分析器（`jaDictKind = id`），保留「索引未重建」提示。
  - `previewSpec` 为 zh 且与当前 effective 不同 → 新建 / 复用 zh 预览分析器（`zhDictKind = id`）；`previewDictionary` 仍返回 null（不产生重建提示），`engine.dictionary` 返回实际 id。
  - `previewSpec` 为 ko → 共享 analyzer + `forcedLanguage: 'ko'`。
  - 预览分析器缓存键改为 `${language}:${id}`。

## 6. 设置与 HTTP API

### 6.1 settings.json

`tokenizerDictionary` 形状扩为：

```json
{
  "ja": "sudachidict",
  "effectiveJa": "sudachidict",
  "zh": "cc-cedict",
  "effectiveZh": "cc-cedict"
}
```

- 旧配置缺 `zh` / `effectiveZh` 时按 `cc-cedict` 解析，不写迁移。
- `writeTokenizerDictionarySetting(language: 'ja' | 'zh', id)`：
  - 写对应 desired；
  - `effective*` 固定在旧值（旧 effective ?? 旧 desired ?? 该语言默认），避免「选了未重建」时查询侧提前切换。
- `commitTokenizerDictionaryEffective()`：重建成功后分别回填 `effectiveJa` 与 `effectiveZh`。
- 新增 `resolveDesiredZhDictKind()` / `resolveEffectiveZhDictKind()`。

### 6.2 状态快照（dictionaryAssets.getDictionaryStatus）

响应改为按语言嵌套：

```ts
export interface TokenizerDictionaryLanguageState {
  desired: string;
  effective: string;
  rebuildRequired: boolean;
}

export interface TokenizerDictionariesResponse {
  bindingVersion: string;
  rebuilding: boolean;
  ja: TokenizerDictionaryLanguageState;
  zh: TokenizerDictionaryLanguageState;
  items: TokenizerDictionaryItem[];
}
```

- `items` 直接返回 `TOKENIZER_DICTIONARIES`（7 套），删除 `scope` 概念与 `dictionaryScope.ts`。
- `selectable` = `spec.configurable`（ja / zh）。
- 每项 `selected` / `effective`：
  - ja：与 `selectedJa` / `effectiveJa` 比较；
  - zh：与 `selectedZh` / `effectiveZh` 比较；
  - ko：`usable`（目录完整）即为 `selected` / `effective`，表示安装即生效。
- `selectDictionary(id)` 只接受 ja / zh 可配置项；ko 返回「该词典安装即生效，无需选用」。
- 删除 `dictionaryScope.ts`、handler 的 `scope` 参数、调试页 `?scope=all`；`apiServer` 的 `getStatus` 签名同步收窄。

### 6.3 默认值

- ja 默认 `ipadic`。
- zh 默认 `cc-cedict`。
- ko 无选择，固定 `ko-dic`。

## 7. 索引器（packages/indexer/src/index.ts）

### 7.1 选项

```ts
export interface SqliteIndexerOptions {
  // ...existing
  jaDictKind?: string;
  zhDictKind?: string;
  availableLanguages?: ReadonlySet<LanguageCode>;
}
```

- 构造内置 `LinderaAnalyzer` 时传 `zhDictKind`（与 `jaDictKind` 同层）。
- `inspectInstalledLanguages({ dictDir, jaDictKind, zhDictKind })`：ja / zh 检查各自选中的目录，ko 固定 `lindera-ko-dic`；返回的集合语义仍是「语言是否可用」，zh 项反映选中的中文词典。

### 7.2 缓存键

```ts
function dictKindForRoute(route: LanguageCode | null): string {
  if (route === 'ja') return this.jaDictKind;
  if (route === 'zh') return this.zhDictKind;
  return 'ko-dic';
}

function lineTokenKey(text: string, route: LanguageCode | null, dictKind: string): string;
```

- 阶段一读缓存时也覆盖 ja / ko / zh；键按路由词典 id（缓存未命中时只有 ja 写 fallback）。
- enrich / 查询侧中文键必须带 `zhDictKind`，否则 cc-cedict 与 jieba 会共用缓存。- 不升版本前缀：ja 键不变；旧版本非日语键使用 `jaDictKind`，新键使用 `zhDictKind` / `ko-dic`，自然不再命中。

### 7.3 阶段一（prepareBatchForCommit / remote projection）

- 阶段一读缓存时覆盖 ja / ko / zh，键按路由词典 id；缓存未命中时只有 ja 写 fallback，zh / ko 留空给 enrich。
- 中韩行在阶段一保持空 token（缓存未命中时），由 enrich 写真实 token；这样学习面永远不会看到中韩兜底 token。
- `upsertWithDb` 的 token 过滤从 `isOfficialNlpLanguage` 改为 `isIndexedNlpLanguage`，允许 zh / ko 记录写入；默认 lang 仍为 ja。

### 7.4 enrich

- 路由门禁从 ja-only 改为 `isIndexedNlpLanguage(route)`。
- 每条 key 记录 route 与对应 dictKind；按 `availableLanguages.has(route)` 过滤：
  - ja 缺失 → 跳过 ja 行；
  - zh 缺失 → 跳过 zh 行；
  - ko 缺失 → 跳过 ko 行；
  - 各语言互不阻塞（不再用单个 `jaAvailable` 卡住整批）。
- 分析结果处理：
  - ja：`analyzed.length > 0 ? analyzed : tokenizeFallback(...)`，保持现有行为并写缓存。
  - zh / ko：仅当 `analyzed.length > 0` 且不是全 `pos === 'unknown' && !reading` 时写缓存与 token；否则跳过（不缓存、不写 token、计入 failed 或跳过计数）。⚠️ cc-cedict 的正常词条 POS 字段常为 `*`（映射为 `unknown`），但带拼音 reading，必须入库；兜底判据必须带「无读音」。
  - 写库前仍过滤 `isLyricToken`；token 的 `lang` 来自引擎结果。
- `total` 只统计可用语言且未命中的 key；不可用语言的行不进分母。

### 7.5 远程投影

- `upsertLyricsProjection` 与阶段一同口径：从缓存恢复 ja / ko / zh；缓存未命中时只有 ja 写 fallback，中韩 token 由后续 enrich 补齐。
- `reprojectRemoteLyrics` 不改变语义。

## 8. 搜索（packages/search/src/index.ts 与 desktop searchEngine）

### 8.1 词汇搜索

- `loadMatchedFacts` 去掉 `WHERE lt.lang = ?` 与对应参数；`base_form IN (...) OR reading IN (...)` 匹配所有已索引语言。
- `hydrateFacts` 的 token 查询增加 `lt.lang`，每条 `SearchHit` token 带 `lang`。
- `SearchHit` / `SearchTokenHit` 的 token 类型增加 `lang: string`（desktop shared 类型用 `TokenLang`）。
- 排序（精确表面形 > 词典形 > 其它活用 > 读音 / 变体）不变；`loadTokenStrengthFlags` 继续扫描该行全部 token，允许跨语言命中参与排序。
- 词频 `wordStats` 的 `WHERE` 保持 `lt.lang = LEARNING_NLP_LANGUAGE`；不统计中韩 token。
- 原文搜索 `searchRaw` / `searchRawPage` 完全不变。
- `searchEngine` 的 `SearchHitLike` 与分组逻辑只透传 token 的新字段。

### 8.2 中韩命中的 Anki 闸门

- `SongHitsCard.vue`：Anki 按钮条件改为 `openAnkiModal && hit.tokens.some((t) => t.lang === 'ja')`。
- `openAnki` 只在 ja token 中挑 matched / base / reading；中韩命中不进入制卡。
- 命中行的内联文本 + 高亮渲染保持不变（该卡片没有词性 chips / 点词，不构成学习面）。

## 9. 学习面闸门（desktop）

以下读路径必须显式 `AND lang = LEARNING_NLP_LANGUAGE`，不能依赖「只有 ja token 入库」的旧假设：

| 位置 | 改动 |
| --- | --- |
| `songLibraryService.handleSongLines` token 查询 | 增加 `lang = 'ja'`；无 token 行的 analyzer fallback 只对 ja 路由执行（用 `detectSongPrimaryLanguage` + `detectLanguage` 判定），不再把中文行长出拼音 ruby |
| `songLibraryService.handleLineTokens` token 查询 | 增加 `lang = 'ja'`；响应增加 `language: TokenLang \| null`，供面板区分「ja 缺词典」与「中韩不支持学习」 |
| `metadataRomaji.readPerTokenDataByTime` | 增加 `lang = 'ja'`；中韩行不产生 token 条目 |
| `TokenizationPanel` | 中韩行显示「该语言仅支持词汇搜索，暂不支持学习功能」；ja 缺词典仍显示原「未安装日语分词词典」提示 |
| `LyricsMetadataPanel` | 分词模式 tooltip 改为「仅日语支持学习分词」；中韩行保持纯文本 |
| `WordDetailPopup` / Anki / 单词 TTS | 没有 ja token 即不可达，无需新增逻辑；保持现状 |
| `WordStats` | SQL 已限定 ja，改用 `LEARNING_NLP_LANGUAGE` 常量 |

- 滚动歌词、行学习面、元信息面板的 SQL 过滤是硬闸门；renderer 只做展示，不自行判定语言。
- 句级 TTS 仍可朗读原文（不依赖 token），不属于本次关闭的「单词 TTS」。

## 10. 设置页 UI

### 10.1 分组与文案

- `TokenizerDictionaryPanel.vue` 从单个「日语分词词典」列表改为三组 `v-for`：
  - `日语分词词典`
  - `中文分词词典 · 仅词汇搜索`
  - `韩语分词词典 · 仅词汇搜索`
- 组级说明（中文 / 韩语）：「仅用于词汇搜索；分词学习、注音、释义、制卡、词频暂不支持。」
- 中文组底部：「中文词典数据：CC-CEDICT（CC BY-SA 4.0）；Jieba（MIT）。」
- `SettingsPanel.vue` 的 section 说明改为：「分词词典决定歌词如何被切分。日语词典用于学习与词汇搜索；中文、韩语词典只用于词汇搜索，暂不支持学习功能。切换日语或中文词典后需要重建一次索引。」

### 10.2 徽标与按钮

- ja / zh：沿用「使用中 / 已选择 · 待重建 / 已下载 / 生效词典未安装」。
- ko：安装即可用时 `selected` / `effective` 由后端置 true，显示「使用中」；无「选用」按钮。
- 「选用」条件不变：`configurable && installed && !selected`（zh 自动满足）。
- 待重建横幅按语言分别渲染：
  - ja：`已选择「X」，但当前索引仍由「Y」建立。到「音乐库」执行一次重建后，切换才会生效。`
  - zh：同上，把「日语」替换为「中文」。
  - 两者同时存在时分行显示。

### 10.3 删除弹窗

`RemoveDictionaryDialog` 的 `isEffectiveJa` 改为 `isEffective` + `language`：

- 通用描述保持「只删除本地词典文件，不会删除曲库、索引或已生成的分词结果」。
- ja 生效：保留现有「分词、注音与罗马音会降级」说明。
- zh 生效：「删除后中文词汇搜索仍可命中已生成的 token，但新入库歌词不再生成中文分词。」
- ko 生效：「删除后韩语词汇搜索仍可命中已生成的 token，但新入库歌词不再生成韩语分词。」
- 非生效项：「需要时可以重新下载。」

## 11. 词典下载后的收敛（dictionaryConvergePolicy）

输入改为：

```ts
export interface DictionaryConvergeInput {
  installedId: string;
  jaRebuildRequired: boolean;
  zhRebuildRequired: boolean;
  currentJaDictKind: string;
  currentZhDictKind: string;
}
```

规则：

1. 任一语言存在待重建切换 → 不排收敛（避免把两套口径混进同一个库）。
2. 安装的是 ja：仅当 `installedId === currentJaDictKind` 才排。
3. 安装的是 zh：仅当 `installedId === currentZhDictKind` 才排；安装未选中的中文词典不排。
4. 安装的是 ko：排。
5. 其已知但未命中的词典：不排。

`apiServer` 的下载完成钩子传入新的 `ja` / `zh` 状态；`libraryIndexer` 的 reproject → enrich 链保持串行。

## 12. CLI / fetch / 版本

- `scripts/fetch-lindera-dicts.mts`：默认仍 `JA_TOKENIZER_DICTIONARIES`（4 套）；`--all` 使用 `TOKENIZER_DICTIONARIES`（7 套）；注释与帮助文本更新。
- `packages/cli/src/cli.ts`：
  - 读取 `settings.tokenizerDictionary` 的 `zh` / `effectiveZh`；
  - `resolveZhDictKind` 支持 `OKASHI_TOKENIZER_DICT_ZH`；
  - 重建 / enrich 传 `zhDictKind`，查询侧用 effective zh；
  - 帮助文本补中文词典说明。
- 版本：root `package.json` 与 `apps/desktop/package.json` 升 `0.67.0`；新增 `change-log/0.67.0.md`。

## 13. 文档

- 新增 `docs/adr/0057-zh-ko-dicts-search-only.md`：
  - 官方词典 7 套；中文 2 选 1；韩语安装即生效；
  - 中韩 token 仅服务词汇搜索；学习面只 ja；
  - 缓存键按语言词典 id；学习读路径硬过滤；
  - ADR-0054 §1 / §5 被本 ADR 修订，§3 / §4 继续有效。
- `docs/adr/0054-ja-only-nlp-and-raw-search.md`：状态行补「Partially superseded by ADR-0057」。
- `PRODUCT.md`：Official Scope 改为「官方学习仅日语；官方分词含中 / 韩，仅服务词汇搜索」；保留「不得声称完整中韩 NLP 学习」。
- `CONTEXT.md` / `docs/glossary.md`：分词词典、词汇搜索、学习分词语种、索引分词语种。
- `README.md`、`.agents/skills/project-verify/references/desktop-tokenizer.md`、`.agents/skills/project-verify/references/packages.md`、`.trellis/spec/guides/repository-architecture-and-operations.md` 中「4 套 / 6 套 / 官方只 ja」的口径同步。

## 14. 兼容性、重建与回滚

- 无 schema 变更；`song_lyrics` / `lyric_tokens` / `line_token_cache` / `song_state` 不动。
- 旧库可能残留 0.62.0 之前的非日语 token；去掉搜索 lang 过滤后会重新可见。项目未发行，不做迁移，建议升级后执行一次重建。
- 旧 zh / ko 缓存键使用 `jaDictKind`；新键使用 `zhDictKind` / `ko-dic`，旧条目自然不再命中；ja 缓存继续复用，不升前缀。
- 首次安装中韩词典：converge 自动补齐，不要求整库重建。
- 切换 ja / zh 词典：必须整库重建；查询侧继续用 effective，避免错配。
- 删除词典：保留已有 token；新入库歌词不再生成该语言 token；重新下载后由 converge 补齐。
- 回滚点：若中文搜索噪音不可接受，可把 zh 两项退回 `configurable: false` 并恢复搜索 lang 过滤；若学习面闸门有遗漏，先修 `LEARNING_NLP_LANGUAGE` 过滤，不改索引数据。

## 15. 测试计划

### 15.1 单元 / 集成

- core：`LEARNING_NLP_LANGUAGE` / `INDEXED_NLP_LANGUAGES` / `isIndexedNlpLanguage`。
- jp-nlp：
  - catalog 7 项、顺序、默认值、ja / zh 可配置、ko 不可配置；
  - jieba 规格（体积、sha256、minBindingVersion）；
  - `resolveFieldMapping` 对 cc-cedict / jieba / 四套日语的结果；
  - `resolveZhDictKind` 优先级与非法值回落；
  - analyzer 在已安装中文词典时的分词 / base / reading（无词典时跳过）。
- indexer：
  - zh / ko 行在词典可用时写 token，缺失时不写；
  - 中韩行不写 `tokenizeFallback`；
  - 缓存键含对应词典 id，切换 cc-cedict / jieba 后旧缓存不命中；
  - `availableLanguages` 各语言互不阻塞；
  - `upsertWithDb` 接受 zh / ko、拒绝其他语种。
- search：
  - 去掉 lang 过滤后命中 zh / ko；
  - 水合 token 带 `lang`；
  - `wordStats` 仍只统计 ja；
  - 原文搜索不变。
- desktop：
  - 词典状态嵌套结构、zh 选用、ko 安装即生效；
  - converge 策略新输入；
  - 学习读路径 SQL 只读 ja（用临时夹具）；
  - `SongHitsCard` Anki 闸门（ja token 才显示）。

### 15.2 命令

```bash
pnpm typecheck
pnpm test
pnpm check:architecture
pnpm check:search-recall
pnpm --filter @okashi/desktop build
```

- `check:search-recall` 若 golden 变化，必须先确认是有意的跨语言召回变化，再独立 commit 更新 golden（ADR-0039）。
- 索引族改动在打包产物上跑增量 + 重建 + 取消重建。

### 15.3 手工验收

- 设置页：三组、7 项、组说明、中文署名、下载进度、删除确认。
- 中文：安装 cc-cedict / jieba；选用、待重建横幅、重建、搜索中文歌词、切换词典再重建。
- 韩语：安装 ko-dic，徽标「使用中」，搜索韩语歌词。
- 学习面：中韩歌曲纯原文 + 提示；无拼音 ruby；无 Anki；词频不含中韩；ja 学习面零回归。
- 调试页：7 套可选，选 Jieba 时实际按 Jieba 分词。
- 打包产物：增量 / 重建 / 取消重建；中韩词典下载与索引收尾。

## 16. 备选方案

- **只把词典放回设置页、不改运行时**：否决。文案「仅用于词汇搜索」会名不副实，搜索仍只命中日语。
- **查询侧即时匹配原文、不写中韩 token**：否决。会新增第三种搜索语义，收益接近原文搜索。
- **中文固定优先级、不做选用**：否决。两套都装时行为不可解释。
- **保持 ja-only token、只修文案**：否决。用户明确要中韩词典服务词汇搜索。
- **中韩词典继续只在调试页可见**：否决。与「加回设置页」直接冲突。
