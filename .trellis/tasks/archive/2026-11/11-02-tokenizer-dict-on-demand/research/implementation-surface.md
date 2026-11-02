# Research — 分词词典按需下载的实现面

> 只读勘察；行号对应当前工作树（2026-11-02，commit `2a0bda5` 之后）。未修改任何代码。

## 1. 结论先行

- 服务层已有「四套日语词典下载 + 选择」完整链路；**ko/zh 在 catalog 中但未暴露到设置页**。
- 下载完成**没有任何回调/事件**，只有内存进度态供轮询。
- `enrichTokens` **会把兜底 token 写进 `line_token_cache`**；`rebuild` 不清该表，所以缺失词典时的 fallback 会被永久烙住。
- `LinderaAnalyzer.getLang` 把「词典缺失」**缓存为 `null`**；不重建分析器实例不会自愈。
- 没有「已安装语言集合」helper，也没有 enrich-only 的对外入口。
- 打包校验目前**要求** resources 含 `lindera-ipadic`，移除内置词典后会红。

## 2. 关键代码事实

### 2.1 词典资产服务

`apps/desktop/src/main/services/dictionaryAssets.ts`

- `getDictionaryStatus`（L79-123）只遍历 `JA_TOKENIZER_DICTIONARIES`（L92）；ko/zh 不在返回里。
- `selectedId` / `effectiveId` 只在 `JA_TOKENIZER_DICTIONARIES` 中查（L84-89）。
- `startDictionaryDownload`（L131-178）用 `JA_TOKENIZER_DICTIONARIES.find`（L132）；ko/zh 直接返回「未知的词典」。
- 安装调用 `installDictionary`（L164）；成功只设 `state.percent = 100`（L165），`finally` 置 `running = false`（L173）；**无完成回调**。
- `selectDictionary`（L187-210）只用 ja 列表；写入 desired（L207），effective 等重建回填。
- 依赖仅 `workspaceConfig`（L23-24），不 import `searchRuntime` / `libraryIndexer`。唯一消费者是 `apiServer.ts:91`。

### 2.2 API 接线

`apps/desktop/src/main/server/apiServer.ts`

- 词典 handler ctx 在 L155-161：`getStatus` / `startDownload` / `select` / `isDownloading` / `isRebuilding`。
- `apiServer` 同时 import `searchRuntime`（L94）与 `libraryIndexer`（L95），是组合 post-download hook 的天然位置。
- 唯一重建入口 `POST /api/settings/library`（L418-427）；**没有 enrich-only 端点**。

### 2.3 索引器 enrich

`packages/indexer/src/index.ts`

- 阶段一（`prepareBatchForCommit` L842-883）：只读缓存、不写缓存；未命中写 `tokenizeFallback`（L869）。fallback token 会进 `lyric_tokens`，但不会进 `line_token_cache`。
- `enrichTokensUnlocked`（L1264-1418）：
  - 逐行建 key：`lineTokenKey(row.rawText, detectLanguage(row.rawText, context), this.jaDictKind)`（L1314）。
  - `keyToOriginals` / `keyToContext`（L1318-1321），**没有 route map**。
  - 缓存读取与 misses（L1324-1326）。
  - `analyzeBatch`（L1356-1366）。
  - **兜底 + 写缓存**（L1373-1378）：`tokenizeFallback` 结果也 `insertCache.run(...)`。
- key 格式含 `jaDictKind` 与 route（L104-117）；`rebuild` 不清 `line_token_cache`（注释 L106-114）。
- `SqliteIndexerOptions`（L295-331）有 `jaDictKind`、`analyzer`，**没有 `dictDir`**；默认分析器内部 `resolveDictPaths()`（L385-391）。
- 测试可注入 `analyzer`（L312）；夹具 `StubJpNlpAnalyzer` / `FixedCharAnalyzer` / `CharAnalyzer`。

### 2.4 分析器缺失缓存

`packages/jp-nlp/src/lindera-analyzer.ts`

- `private readonly loaded = new Map<LanguageCode, LoadedLang | null>()`（L169）。
- `getLang`（L204-241）：`loaded.has(lang)` 直接返回；目录不存在时 `loaded.set(lang, null)`（L214）；catch 分支也 `set(lang, null)`（L239）。
- `tokenizeAs` 在 `getLang` 为 null 时 `tokenizeFallback`（L308-311）。
- 提示文案仍指向 `scripts/fetch-lindera-dicts.mjs`（L213），实际是 `.mts`。

### 2.5 搜索运行时

`apps/desktop/src/main/services/searchRuntime.ts`

- `initializeServices`（L40-59）：先 `analyzer = null`、terminate 旧 worker，再按 effective ja 新建 `WorkerAnalyzer` + `SqliteSearchService`。
- 没有轻量 reload；`previewAnalyzers`（L171-198）缓存 `LinderaAnalyzer`，**无失效入口**。
- `handleTokenize` 非日语 `previewDictionary` 会被 `isConfigurableTokenizerDictionary` 静默忽略（L105-108）。
- 导出 `getJaDictKind`（L70）可供 hook 判断 effective。

### 2.6 索引编排

`apps/desktop/src/main/services/libraryIndexer.ts`

- 导出面：`scheduleAutoIndex` L478、`launchLibraryRebuildTask` L585、`scheduleRemotePostImportConverge` L671、`scheduleStartupConvergence` L687、`requestRebuild` L705、`getStatusSnapshot` L733 等。
- `runEnrichTask` L321-357、`scheduleBackgroundPhase` L468-476、`buildIndexTaskRequest` L181-209 均为模块私有。
- `scheduleBackgroundPhase` 已有合并语义（L469-476）；`scheduleStartupConvergence`（L687-696）是「reproject → enrich，不跑 backfill」的现成形态。
- `buildIndexTaskRequest` 用 desired（L203），所以 pending rebuild 时跑 enrich 会与 effective 查询侧错配。

### 2.7 前端

- 共享类型 `apps/desktop/src/shared/types/tokenizerDictionary.ts:9-41`：**无 `language` / `configurable` 字段**。
- `TokenizerDictionaryPanel.vue`：单一扁平 `<ul>`（L28-124）；`badgeOf` L145-156；`选用` 条件 L103；标题 L3-8。
- `useTokenizerDictionaries.ts`：800ms 轮询（L19、L85-92）；只在有 `downloading` 时轮询；订阅 `library-updated` 仅处理 `rebuild`（L148-150）。
- `SettingsPanel.vue:156-168`：「分词词典」section，文案只提日语。
- `useTokenizer.ts:165-179`：试跑下拉只过滤 `installed && available`，**未过滤 configurable**。
- `TokenizerView.vue:165-171`：已有「词典可能缺失」横条（`unknown` 占比 ≥ 0.9 启发式，`useTokenizer.ts:33`、L135-149）。
- `TokenizationPanel.vue`：只有通用空态（L36-40），**无缺词典提示**。
- 现有测试 `apps/desktop/tests/tokenizer-dictionary-refresh.test.mjs`：`ITEM_META` 只有 4 项（L27-32），`buildItems` L34-52；断言 rebuild 后就地刷新 / enrich 事件不取数 / 卸载退订。

### 2.8 打包

- `apps/desktop/package.json:65-101` `extraResources`：assets、user-dict/ja.csv、`lindera-ipadic`、`lindera-ko-dic`、`lindera-cc-cedict`。
- `apps/desktop/src/main/services/workspaceConfig.ts`：
  - `PACKAGED_SEED_DICTS` L29；
  - `readPin` L31-37；`seedPackagedDict` L49-66；
  - `ensurePackagedWorkspace` L76-120：目录骨架 L83-94（保留）、播种循环 L96-104（删除）、user-dict 种子 L106-119（保留）。
- `tests/check-packaged-desktop.mjs:41-63`：`required` 含 `lindera-ipadic/metadata.json`（L45）；`forbidden` 目前只查个人数据。
- `package-win.mjs` 无词典逻辑；`package:desktop` 不跑 `fetch:dicts`。
- 文档：`README.md:100-108` 写明安装包带三套词典与首启复制（约 156MB，占用翻倍）；`.trellis/spec/guides/repository-architecture-and-operations.md:29` 同样描述。

## 3. 明确不存在

1. 下载完成回调 / 事件 / 队列。
2. 「已安装语言集合」helper（只有按 id 的 `inspectDictionary`，且 `upToDate` 语义不适合当可用判据）。
3. enrich-only 对外入口 / `/api/...enrich`。
4. `searchRuntime` 轻量 reload / analyzer 失效接口。
5. 共享类型里的 `language` / `configurable` 字段。
6. 播放面板 / 搜索页的「词典缺失」提示。
7. `SqliteIndexerOptions.dictDir`（只有 `jaDictKind`）。
8. 打包资源的「不得含词典」反向断言。

## 4. 验证入口

```bash
pnpm build
pnpm typecheck
pnpm test
pnpm check:renderer
pnpm check:architecture
pnpm check:search-recall
pnpm package:desktop
pnpm check:packaged-desktop
```

测试落点：
- `packages/jp-nlp/tests/dict-install.test.ts`（必需文件夹具）
- `packages/indexer/tests/indexer.test.ts`（enrich / 幂等 / 缓存）
- `packages/indexer/tests/translation-token-policy.test.ts`
- `apps/desktop/tests/tokenizer-dictionary-refresh.test.mjs`
- `tests/check-packaged-desktop.mjs`

已知既有语义：`packages/indexer/tests/remote-project.test.ts:120` 断言阶段一 fallback token 在 enrich 前存在；本次不改变阶段一，避免破坏该语义。
