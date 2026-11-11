# 中韩分词词典回归（仅词汇搜索）— 执行计划

> 顺序执行；每阶段结束跑该阶段的验证命令并在 Review Gate 暂停，确认后再进入下一阶段。实现期间**不 commit**，最终统一在 Phase 6 由用户确认后提交。

## Phase 0：预检

- [ ] 阅读契约：`docs/adr/0008`（多语言引擎 / 字段映射）、`docs/adr/0010`（歌曲主语种）、`docs/adr/0020`（词典选择 / desired-effective）、`docs/adr/0038`（架构边界）、`docs/adr/0039`（召回 golden）、`docs/adr/0054`（被修订的口径）。
- [ ] 阅读验证参考：`.agents/skills/project-verify/references/desktop-tokenizer.md`、`packages.md`、`desktop-index.md`。
- [ ] 基线检查：`git status` 干净；`pnpm typecheck` 与 `pnpm test` 的当前状态记录在案（若已有失败，先区分是否与本次相关）。
- [ ] 确认 `data/dicts` 现状；后续手工验证需要 `jieba` 与 `ko-dic`，可用 `pnpm fetch:dicts jieba ko-dic` 安装到开发目录。

## Phase 1：core 口径 + jp-nlp 词典 / schema / 分析器

### 1.1 core

- [ ] `packages/core/src/nlp-scope.ts`：
  - 删除 `OFFICIAL_NLP_LANGUAGE` / `OfficialNlpLanguage` / `isOfficialNlpLanguage`；
  - 新增 `LEARNING_NLP_LANGUAGE = 'ja'`、`INDEXED_NLP_LANGUAGES = ['ja','ko','zh']`、`LearningNlpLanguage`、`IndexedNlpLanguage`、`isLearningNlpLanguage()`、`isIndexedNlpLanguage()`；
  - 更新模块头注释：解释「学习分词」与「索引分词」的边界。
- [ ] `packages/core/src/index.ts`：导出新常量 / 类型 / 函数。
- [ ] `packages/core/tests/nlp-scope.test.ts`：更新为新契约；覆盖 `null` / `undefined` / `en` / 非法值。

### 1.2 词典目录

- [ ] `packages/jp-nlp/src/dict-catalog.ts`：
  - 新增 `jieba` 规格（sha256 `0a8cad099ba3d28570dbd7502963503cf4fb55a6742d4ffd72b1db77d4f08163`，13,788,270 B，`minBindingVersion: '6.2.0'`）；
  - `cc-cedict` 改 `configurable: true`；`ko-dic` 保持 false；
  - 更新三套中韩词典的 description（见 design §3.1）；
  - 新增 `DEFAULT_ZH_DICT_KIND = 'cc-cedict'`、`ZH_TOKENIZER_DICTIONARIES`；
  - `isConfigurableTokenizerDictionary` 拆为 `isSelectableTokenizerDictionary`（ja/zh）与 `isJapaneseTokenizerDictionary`；
  - 新增 `resolveZhDictKind()`；`TokenizerDictionarySettings` 增加 `zh` / `effectiveZh`。
- [ ] `packages/jp-nlp/src/index.ts`：导出新增常量 / 函数 / 类型。
- [ ] `packages/jp-nlp/tests/dict-schema.test.ts`：补 jieba 规格、7 项顺序、ja 4 / zh 2 / ko 1、两个中文项 configurable、默认值。

### 1.3 schema 定位

- [ ] `packages/jp-nlp/src/dict-schema.ts`：
  - `BASE_FORM_FIELD_CANDIDATES` 增加 `simplified`；
  - `READING_FIELD_NAME` 改为 `READING_FIELD_CANDIDATES = ['reading', 'pinyin']`；
  - `resolveFieldMapping` 结果保持 ja 现有值，新增 cc-cedict / jieba 断言。
- [ ] `packages/jp-nlp/tests/dict-schema.test.ts`：覆盖 cc-cedict（pos 0-3 / base 6 / reading 4）与 jieba（pos 0 / base 4 / reading 2）。

### 1.4 分析器

- [ ] `packages/jp-nlp/src/lindera-analyzer.ts`：
  - `LinderaAnalyzerOptions` 增加 `zhDictKind`，默认 `DEFAULT_ZH_DICT_KIND`；
  - `resolveLangDictPath`：ja / zh 动态目录，ko 固定；
  - `getLang`：ja / zh 都加载 `loadFieldMapping`；
  - `mapChineseToken(token, mapping)`：base=simplified、reading=pinyin（不做假名转换）、pos 用 mapping.posIndexes；
  - `tokenizeAs`：zh 缺 mapping 时回退 `tokenizeFallback`（与 ja 同策略）；
  - 更新模块头注释（zh 从固定字段位改为 schema-driven）。
- [ ] `packages/jp-nlp/src/dict-install.ts`：`inspectInstalledLanguages` 增加 `zhDictKind`，zh 探测 `lindera-${zhDictKind}`；ko 固定。
- [ ] `packages/jp-nlp/tests/`：补 analyzer / dict-install 的 zh 用例（无词典环境可注入临时夹具目录；不要使用真实曲库根）。

### 1.5 阶段验证

```bash
pnpm --filter @okashi/core test
pnpm --filter @okashi/jp-nlp test
pnpm typecheck
```

- [ ] Review Gate 1：展示 catalog / schema / analyzer diff 与测试结果。

## Phase 2：索引器

- [ ] `packages/indexer/src/index.ts`：
  - `SqliteIndexerOptions` 增加 `zhDictKind`；构造内置 `LinderaAnalyzer` 时传入；
  - 新增 `dictKindForRoute(route)`；`lineTokenKey` 调用方按路由传对应词典 id；
  - 阶段一（`prepareBatchForCommit` / `upsertLyricsProjection`）：门禁改为 `isLearningNlpLanguage`，保持 ja-only 兜底 token；
  - `upsertWithDb` token 过滤改为 `isIndexedNlpLanguage`；
  - enrich：门禁改为 `isIndexedNlpLanguage`；按 `availableLanguages.has(route)` 逐语言过滤；`keyToRoute` / `keyToDictKind` 随 key 保存；
  - enrich 分析结果：ja 保留 fallback；zh / ko 只有非空且非全 `pos='unknown'` 才写缓存与 token；
  - `inspectInstalledLanguages` 调用补 `zhDictKind`；
  - 更新相关注释（ADR-0054 → ADR-0057）。
- [ ] `packages/indexer/tests/ja-only-token-policy.test.ts`：改写为「学习面 ja-only + 索引 zh/ko 可选」的新契约，或拆成两个测试文件；不得保留旧断言。
- [ ] `packages/indexer/tests/enrich-language-availability.test.ts`：补 ja 缺失但 zh/ko 可用时仍能富化中韩行；补中韩缺失时互不阻塞。
- [ ] 新增测试：
  - zh / ko 行写入带 lang 的 token；
  - 中韩行不写 `pos='unknown'` 的 fallback；
  - 缓存键在 cc-cedict / jieba 之间不串；
  - `upsertWithDb` 接受 ja / ko / zh。
- [ ] `packages/indexer/tests/remote-project.test.ts`：确认远程投影仍只写 ja 兜底 token，中韩由 enrich 补齐。

### 阶段验证

```bash
pnpm --filter @okashi/indexer test
pnpm typecheck
```

- [ ] Review Gate 2：展示 enrich / 缓存键 / 测试结果。

## Phase 3：搜索 + 学习面闸门

### 3.1 search

- [ ] `packages/search/src/index.ts`：
  - `loadMatchedFacts` 去掉 `lt.lang = ?` 与参数；
  - `hydrateFacts` 的 token 查询增加 `lt.lang`，`SearchHit` token 增加 `lang`；
  - `wordStats` 使用 `LEARNING_NLP_LANGUAGE`（SQL 仍只统计 ja）；
  - 更新注释：词汇搜索跨语言，词频 / 学习面仍 ja。
- [ ] `packages/search/tests/`：补「跨语言命中」「水合 lang」「wordStats 排除 zh/ko」用例。

### 3.2 desktop 学习读路径

- [ ] `apps/desktop/src/main/services/songLibraryService.ts`：
  - `handleSongLines` token 查询加 `AND lang = 'ja'`；
  - 无 token 行的 analyzer fallback 只对 ja 路由执行（`detectSongPrimaryLanguage` + `detectLanguage`），中文行不再产生拼音 ruby；
  - `handleLineTokens` token 查询加 `AND lang = 'ja'`；`LineTokensResult` 增加 `language: TokenLang | null`；
  - 保持译文 / 媒体类型 / 时长路径不变。
- [ ] `apps/desktop/src/main/services/metadataRomaji.ts`：token 查询加 `AND lang = 'ja'`。
- [ ] `apps/desktop/src/shared/types/tokenization.ts`：`LineTokensResponse` 增加 `language`。
- [ ] `apps/desktop/src/shared/types/search.ts`：`SearchTokenHit` 增加 `lang: TokenLang`。
- [ ] `apps/desktop/src/renderer/components/TokenizationPanel.vue`：按 `language` 显示中韩提示；ja 缺词典提示保留。
- [ ] `apps/desktop/src/renderer/components/LyricsMetadataPanel.vue`：分词模式 tooltip 改为「仅日语支持学习分词」。
- [ ] `apps/desktop/src/renderer/components/SongHitsCard.vue`：Anki 按钮仅在有 ja token 时显示；`openAnki` 只挑 ja token。
- [ ] `apps/desktop/src/main/services/searchEngine.ts`：类型透传新 `lang` 字段，不改排序 / 分组语义。

### 阶段验证

```bash
pnpm --filter @okashi/search test
pnpm typecheck
pnpm test
```

- [ ] Review Gate 3：展示搜索 SQL / 学习面 SQL / 组件改动。

## Phase 4：设置 API、运行时与 UI

### 4.1 settings / 运行时

- [ ] `apps/desktop/src/main/services/workspaceConfig.ts`：
  - `writeTokenizerDictionarySetting(language, id)`；
  - `commitTokenizerDictionaryEffective()` 同时回填 ja / zh；
  - 新增 `resolveDesiredZhDictKind()` / `resolveEffectiveZhDictKind()`。
- [ ] `apps/desktop/src/main/services/dictionaryAssets.ts`：
  - `getDictionaryStatus` 返回嵌套 `ja` / `zh` 状态；`items` 返回 7 套；
  - `selectable = spec.configurable`；ko 的 `selected/effective` 由 `usable` 推导；
  - `selectDictionary` 接受 ja / zh，ko 返回「安装即生效，无需选用」；
  - 删除 `scope` 相关分支。
- [ ] 删除 `apps/desktop/src/main/services/dictionaryScope.ts`；更新 `apiServer.ts` 的 `getStatus` 接线与 `tokenizerDictionaryHandlers.ts`（去掉 `scope` query）。
- [ ] `apps/desktop/src/renderer/composables/useTokenizer.ts`：去掉 `?scope=all`。
- [ ] `apps/desktop/src/main/services/searchRuntime.ts`：
  - 增加 `currentZhDictKind`，`initializeServices` 解析 effective zh；
  - `createAnalyzer` / `WorkerAnalyzer` 传 `zhDictKind`；
  - 新增 `getZhDictKind()`；
  - `handleTokenize` 预览：ja 保持试跑提示；zh 用 `zhDictKind=id` 的预览分析器；ko 共享 analyzer；预览缓存键 `${language}:${id}`。
- [ ] `apps/desktop/src/main/services/libraryIndexer.ts`：`buildIndexTaskRequest` 增加 `zhDictKind`（desired）。
- [ ] `apps/desktop/src/main/workers/indexWorker.ts`：`IndexWorkerRequest` 增加 `zhDictKind`；`baseOptions()` 传入；`enrich` 模式的嵌套 `WorkerAnalyzer` 也传。
- [ ] `apps/desktop/src/main/services/dictionaryConvergePolicy.ts`：按 design §11 新输入与规则改写。
- [ ] `apps/desktop/src/main/index.ts` / `apiServer.ts`：下载完成钩子传入新的 ja / zh 状态。

### 4.2 shared 类型与 UI

- [ ] `apps/desktop/src/shared/types/tokenizerDictionary.ts`：嵌套语言状态、`configurable` 注释更新。
- [ ] `apps/desktop/src/renderer/composables/useTokenizerDictionaries.ts`：适配嵌套响应；暴露 `ja` / `zh` 状态；`select` 的提示沿用重建语义。
- [ ] `apps/desktop/src/renderer/components/TokenizerDictionaryPanel.vue`：
  - 三组 `v-for`；组级说明；中文署名；
  - 按语言渲染待重建横幅；
  - ko 无「选用」；zh 有「选用」；
  - 徽标逻辑复用。
- [ ] `apps/desktop/src/renderer/components/SettingsPanel.vue`：section 说明改为 design §10.1 的文案。
- [ ] `apps/desktop/src/renderer/components/RemoveDictionaryDialog.vue`：`isEffective` + `language`；按语言显示删除说明。
- [ ] `apps/desktop/src/renderer/views/TokenizerView.vue`：更新提示（全部 7 套、中文两套只影响本页试跑）。

### 4.3 测试

- [ ] `apps/desktop/tests/tokenizer-dictionary-official-scope.test.mjs`：scope 删除后改写或移除。
- [ ] `tokenizer-dictionary-language.test.mjs` / `tokenizer-dictionary-refresh.test.mjs` / `tokenizer-dictionary-actions.test.mjs`：fixture 从 6 套改 7 套；zh 选用与 ko 安装即生效；嵌套响应。
- [ ] `dictionary-converge-policy.test.mjs`：覆盖 ja / zh / ko 三条规则。
- [ ] 新增 `searchRuntime` 预览测试（ja / zh / ko 三条路径）或手工验证记录。

### 阶段验证

```bash
pnpm --filter @okashi/desktop build
pnpm test
pnpm typecheck
```

- [ ] Review Gate 4：展示设置页 / API / 预览 / 测试结果。

## Phase 5：CLI、脚本、文档、版本

- [ ] `packages/cli/src/cli.ts`：读取 / 解析 zh 词典；重建与 enrich 传 `zhDictKind`；查询侧用 effective zh；帮助文本更新。
- [ ] `scripts/fetch-lindera-dicts.mts`：`--all` 7 套；默认 4 套；注释更新。
- [ ] 新增 `docs/adr/0057-zh-ko-dicts-search-only.md`；ADR-0054 标注 partially superseded。
- [ ] `PRODUCT.md`、`CONTEXT.md`、`docs/glossary.md`、`README.md`、`.agents/skills/project-verify/references/desktop-tokenizer.md`、`packages.md`、`.trellis/spec/guides/repository-architecture-and-operations.md` 同步口径。
- [ ] `change-log/0.67.0.md`。
- [ ] root 与 `apps/desktop/package.json` 升 `0.67.0`。
- [ ] 清理测试 / 文档中「4 套 / 6 套 / 官方只 ja」的过期断言。

### 阶段验证

```bash
pnpm check:architecture
pnpm check:search-recall
pnpm check:agents-budget   # 若改了三份 AGENTS
```

- [ ] Review Gate 5：展示 ADR / 文案 / 版本 / 门禁结果。

## Phase 6：整体验证与收口

- [ ] 全量命令：

```bash
pnpm typecheck
pnpm test
pnpm check:architecture
pnpm check:search-recall
pnpm --filter @okashi/desktop build
```

- [ ] 打包产物索引族：增量 + 重建 + 取消重建（按 `.agents/skills/project-verify/references/desktop-index.md`）。
- [ ] 手工验收（design §15.3）：
  - 7 套三组、下载 / 选用 / 删除；
  - 中文 cc-cedict ↔ jieba 切换 + 重建；
  - 韩语安装即生效；
  - 中韩歌曲纯原文 + 提示、无拼音 ruby、无 Anki；
  - ja 学习面零回归；
  - 调试页 7 套与 Jieba 实际分词。
- [ ] `check:search-recall` 若 golden 有变：确认是跨语言召回的有意变化，单独 commit 更新 golden，并在 change-log 记录。
- [ ] 更新 change-log 的实际行为差异（如有）。
- [ ] 用户确认后 commit（建议消息：`feat(dicts): 中韩分词词典回归（仅词汇搜索）`）。
- [ ] 按 Trellis 流程归档任务；`tasks/*` 不入库的既有约定保持不变。

## 已知陷阱

- 中韩行绝不能走 `tokenizeFallback`；`WorkerAnalyzer` 引擎异常也会返回 fallback（`worker.ts:43/57`），enrich 必须按「非空且非全 `(pos='unknown' && !reading)`」拦截。⚠️ cc-cedict 的正常词条也常是 `pos='unknown'`（POS 字段为 `*`），但带拼音 reading，必须写入。
- `WorkerAnalyzer` 的 `workerData` 整体透传（`worker.ts:30`），但索引 worker 的 `baseOptions()` 与 `enrich` 分支需要**显式**补 `zhDictKind`（`indexWorker.ts:230-241`、`:290-294`）。
- `lineTokenKey` 的第三个参数是「词典 id」，不是「日语词典 id」；zh / ko 必须传各自 id，否则切换中文词典会命中旧缓存。
- **rebuild 清空 `lyric_tokens` 后，阶段一必须从缓存恢复 ja / ko / zh 的真实 token**；只恢复 ja 会让中韩 token 永久丢失（enrich 只处理缓存未命中 key）。回归：`rebuild：阶段一从缓存恢复 zh / ko 的真实 token`。
- `inspectInstalledLanguages` 的 zh 探测当前硬编码 `cc-cedict`（`dict-install.ts:151-168`），必须改成 `zhDictKind`。
- 学习面 SQL 过滤是硬闸门；不要依赖「只有 ja token 入库」，中韩 token 会同时存在于同一张表。
- `SearchTokenHit` / `SearchHit` 的 token 必须带 `lang`，否则 `SongHitsCard` 无法隐藏中韩命中的 Anki。
- `commitTokenizerDictionaryEffective` 必须同时处理 ja / zh，否则中文切换后横幅永远不消失。
- `RemoveDictionaryDialog` 的 `isEffectiveJa` prop 需要改名并适配 ko / zh；不要只改文案。
- `dictionaryConvergePolicy` 的旧规则只描述日语；zh 安装未选中的词典不得触发收敛。
- 调试页去掉 `scope=all` 后，`useTokenizer` / handler / tests 三处都要同步，避免留下「过滤后仍只有 4 套」的第二份真相。
- 文档中的「6 套」「官方只 ja」散落在 README / verify references / 架构文档；收口时用 grep 扫一遍。
