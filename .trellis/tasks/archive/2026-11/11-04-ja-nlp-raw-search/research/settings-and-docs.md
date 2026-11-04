# Research — 设置页词典、文档与 Trellis 约定

## 结论摘要

- 词典 catalog 六项与底层安装机制应保留；官方设置页只展示四套日语词典。
- 当前设置页与分词调试页共用 `GET /api/tokenizer-dictionaries`；需要 `scope=official|all` 区分官方与调试口径。
- 设置页与 API 的过滤必须发生在 `getDictionaryStatus()`；不能只靠模板/CSS。
- 文档最新 ADR 为 0053、change-log 最新 0.61.0；本任务使用 ADR-0054、change-log 0.62.0。

## 证据

### Catalog

- `packages/jp-nlp/src/dict-catalog.ts:28-57` `TokenizerDictionarySpec`：`id/label/description/language:'ja'|'ko'|'zh'/configurable/...`。
- `:65-126` `TOKENIZER_DICTIONARIES`：ipadic / ipadic-neologd / unidic / sudachidict / ko-dic / cc-cedict。
- `:107-125` ko-dic / cc-cedict：`language:'ko'|'zh'`、`configurable:false`。
- `:128-131` `JA_TOKENIZER_DICTIONARIES`：ja + configurable 四项。
- `:134-146` `findTokenizerDictionary()` / `isKnownTokenizerDictionary()` / `isConfigurableTokenizerDictionary()`。

### 设置状态 API

- `apps/desktop/src/main/services/dictionaryAssets.ts:89-138` `getDictionaryStatus()`：
  - `:94-99` desired / effective 只认 `JA_TOKENIZER_DICTIONARIES`；
  - `:101-128` 遍历全部 `TOKENIZER_DICTIONARIES`（六项）；
  - `:106` `selectable = language==='ja' && configurable`；
  - 返回 `items[]`（含 language/configurable/installed/effective/selected/downloading/error）。
- `apps/desktop/src/main/handlers/tokenizerDictionaryHandlers.ts:10-13` 路径常量；`:35-57` `GET /api/tokenizer-dictionaries` 用 `req.url !== LIST_PATH` 精确比较（加 query 前必须改）。
- `apps/desktop/src/renderer/composables/useTokenizerDictionaries.ts:57` 调 `GET /api/tokenizer-dictionaries`。
- `apps/desktop/src/renderer/composables/useTokenizer.ts:173-187` 分词调试页同一接口，过滤 `installed && available`。
- `apps/desktop/src/renderer/components/TokenizerDictionaryPanel.vue:28-33` 按 `groups` 渲染 ja / other。
- `apps/desktop/src/renderer/utils/tokenizerDictionary.ts:11-33` `groupTokenizerDictionaries()`；`:41-53` `canSelect` / `canRemove`。
- `apps/desktop/src/renderer/components/SettingsPanel.vue:156-169` 帮助文案含“韩语/中文词典仅提供下载”。

### 下载 / 安装

- `apps/desktop/src/main/services/dictionaryAssets.ts:161-224` 下载串行、版本 / sha 校验、失败写 state.error。
- `packages/jp-nlp/src/dict-install.ts:263-389` 幂等检查、磁盘预估、流式下载、解压、原子改名、pin。
- `dictionaryAssets.ts:264-301` 删除只删词典目录与当前版本缓存 zip，不动索引/token/用户词典。
- `dictionaryAssets.ts:233-256` select 只接受 JA 且要求 upToDate。

### 脚本

- `scripts/fetch-lindera-dicts.mts:13-16` usage：默认全部六套；`--ja` 只装日语。
- `:90-108` 参数解析：`--ja` / 位置参数 / 默认 `TOKENIZER_DICTIONARIES`。
- `:25-30` 直接 import catalog/install 源码，属于开发引导脚本。
- `package.json:23` `pnpm fetch:dicts`。

### 测试

- `packages/jp-nlp/tests/dict-schema.test.ts`、`dict-install.test.ts`、`dict-availability.test.ts`、`dict-mapping-equivalence.test.ts`。
- `apps/desktop/tests/tokenizer-dictionary-groups.test.mjs`：分组纯函数。
- `apps/desktop/tests/tokenizer-dictionary-language.test.mjs`：调试页语言 / 六项。
- `apps/desktop/tests/tokenizer-dictionary-refresh.test.mjs`：刷新 / 六项断言。
- `apps/desktop/tests/dictionary-converge-policy.test.mjs`。

### 文档

- `PRODUCT.md:17-38` 日语学习定位，未承诺多语言 NLP。
- `README.md:42` 写“多语言 NLP（ja/ko/zh/en）”，与本任务冲突。
- `README.md:155` 主表说明 `song_lyrics + lyric_tokens + song_state`。
- `packages/search/README.md:19-54` 只有 token 搜索；`:47-52` 候选单一实现。
- `docs/glossary.md:27-41` Token / 语种路由；`:64-66` `lyric_tokens` / `song_state` / `song_lyrics`；`:81-95` 索引 / 搜索术语。
- `CONTEXT.md:150-171` 搜索上下文 / 搜索命中 / 命中上下文 / 定位条目 / 命中选中。
- 最新 ADR：`docs/adr/0053-agent-context-layering.md`；最新 change-log：`change-log/0.61.0.md`。
- Trellis 任务：`.trellis/tasks/{MM-DD-slug}/`，复杂任务需要 `prd.md` + `design.md` + `implement.md`；`research/` 放调研；`implement.jsonl` / `check.jsonl` 每行 `{"file","reason"}`。

## 设计含义

1. `getDictionaryStatus({ scope })`：official 只遍历 `JA_TOKENIZER_DICTIONARIES`，all 遍历六项；默认 official。
2. handler 解析 URL pathname + `scope`；设置页默认 official，调试页显式 `scope=all`。
3. 设置面板删除“其他语言”分组与相关 helper；保留 `canSelect` / `canRemove`。
4. `fetch:dicts` 默认四套日语；`--all` 六套；文档说明 `--all` 是开发/社区工具。
5. 不删除已装 ko/zh 目录；download/remove API 仍接受全部 catalog id，select 仍只接受日语。
6. 文档更新：PRODUCT、README、search README、glossary、CONTEXT、ADR-0054、change-log 0.62.0；版本 root + desktop 到 0.62.0。
