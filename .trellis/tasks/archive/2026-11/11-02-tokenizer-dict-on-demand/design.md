# Design — 分词词典按需下载

## 1. 目标

在不改变「四种日语词典可选 + desired/effective + 重建」模型的前提下：

1. 设置页/API 能下载全部六套词典；ko/zh 只下载，不参与选择。
2. 某语言词典缺失时，enrich 跳过该语言的行，且**不把兜底 token 写进 `line_token_cache`**；下载后重载分析器并补 enrich。
3. 安装包不再内置 IPADIC / ko-dic / cc-cedict。

## 2. 现状事实（改动前）

| 事实 | 证据 |
| --- | --- |
| 设置页状态/下载只认四套日语词典 | `apps/desktop/src/main/services/dictionaryAssets.ts:92`、`:132` |
| 下载完成没有任何回调 | `dictionaryAssets.ts:154-175` 只有内存进度态 |
| 缺失词典被永久缓存为 `null` | `packages/jp-nlp/src/lindera-analyzer.ts:205-215`、`:239` |
| enrich 会把兜底结果写进缓存 | `packages/indexer/src/index.ts:1373-1378` |
| enrich 只处理未缓存文本 | `packages/indexer/src/index.ts:1324-1326` |
| `line_token_cache` 键含 `jaDictKind` 与路由 | `packages/indexer/src/index.ts:104-117` |
| 没有「已安装语言集合」helper | `packages/jp-nlp/src/dict-install.ts` 只有按 id 的 `inspectDictionary`；`upToDate` 要求 pin 命中，不能当「可用」判据 |
| 没有 enrich-only 对外入口 | `libraryIndexer` 的 `runEnrichTask` / `scheduleBackgroundPhase` / `buildIndexTaskRequest` 均模块私有 |
| 没有轻量 reload | `searchRuntime.initializeServices` 是唯一重载手段；`previewAnalyzers` 无失效入口 |
| 设置页是单一扁平列表 | `TokenizerDictionaryPanel.vue:28-124` |
| 打包校验要求 resources 含 ipadic | `tests/check-packaged-desktop.mjs:42-51` |
| 首启复制内置词典 | `apps/desktop/src/main/services/workspaceConfig.ts:29`、`:96-104` |

## 3. 数据流

### 3.1 设置页/API

```text
GET /api/tokenizer-dictionaries
  → dictionaryAssets.getDictionaryStatus
      → readTokenizerDictionarySettings（只服务 ja 的 desired/effective）
      → 遍历 TOKENIZER_DICTIONARIES（六套）
          → inspectDictionary(id)（安装/版本/pin）
      → items[] 带 language / configurable / installed / selected / effective
  → renderer 分组：日语四套（可选）/ 其他语言（只下载）

POST /api/tokenizer-dictionaries/download { id }
  → startDictionaryDownload(id, hooks)
      → findTokenizerDictionary(id)（含 ko/zh）
      → installDictionary(...)（复用 dict-install.ts）
      → hooks.onInstalled(id)
          → searchRuntime.reinitializeServices()
          → 若 status.rebuildRequired === false：libraryIndexer.schedulePostDictionaryConverge()

POST /api/tokenizer-dictionaries/select { id }
  → selectDictionary(id)（仍只接受 JA_TOKENIZER_DICTIONARIES）
      → 写 desired；effective 等重建回填
```

### 3.2 enrich

```text
enrichTokensUnlocked
  → 读 song_lyrics / 正文与译文分类 / 歌曲级语种
  → 逐行 detectLanguage + lineTokenKey
      → keyToOriginals / keyToContext / keyToRoute
  → 读 line_token_cache
  → misses = 未缓存 && (route 为 null/en || 该语言词典可用)
  → analyzeBatch(misses)
  → 写缓存 + 替换 lyric_tokens
```

关键：**过滤发生在 `total = misses.length` 之前**，否则进度分母会包含被跳过的行。

## 4. 契约与模块设计

### 4.1 `packages/jp-nlp`：已安装语言探测

新增（`dict-install.ts`，并从 `index.ts` re-export）：

```ts
export function inspectInstalledLanguages(options: {
  dictDir: string;
  jaDictKind: string;
}): ReadonlySet<LanguageCode>;
```

- 目录映射：`ja → lindera-<jaDictKind>`、`ko → lindera-ko-dic`、`zh → lindera-cc-cedict`；`en` 恒在集合里（正则 tokenizer，不依赖词典）。
- 判据用 `directoryLooksComplete`（五个必需文件齐备），**不用** `inspectDictionary().upToDate`。理由：`upToDate` 要求 pin 与绑定版本 + 期望 sha 完全一致，会把手工解压/旧 pin 的可用目录误判为不可用；引擎实际只要求目录存在且文件可读。
- 复用 `REQUIRED_DICT_FILES`（`dict-install.ts:38`）与 `dictionaryDirName`（`dict-catalog.ts:173`）。
- 语言目录名与 `lindera-analyzer.ts:75-79` 的 `LANG_DICT_DIR_NAME` 保持一致；后续可把两处收敛到 `dict-catalog` 的一个 helper，本次不扩散。

顺手修正 `lindera-analyzer.ts:213` 的提示文案（`fetch-lindera-dicts.mjs` → `.mts`）。

### 4.2 `packages/indexer`：按语言跳过 enrich

`SqliteIndexerOptions` 增加：

```ts
/** 可选：本次索引可用的语言集合；缺省时按 dictDir + jaDictKind 现场探测。 */
availableLanguages?: ReadonlySet<LanguageCode>;
```

`enrichTokensUnlocked`：

1. 在 `keyToOriginals` 旁新增 `keyToRoute: Map<string, LanguageCode | null>`；建 key 时同时 `set`。
2. 在 `total` 之前过滤：
   ```ts
   const available =
     this.availableLanguages ??
     inspectInstalledLanguages({ dictDir: resolveDictPaths().dictDir, jaDictKind: this.jaDictKind });
   const misses = [...keyToOriginals.keys()].filter((key) => {
     if (cachedKeys.has(key)) return false;
     const route = keyToRoute.get(key) ?? null;
     if (route === null || route === 'en') return true;
     return available.has(route);
   });
   ```
3. 被跳过的 key 不进入 `analyzeBatch`、不写 `insertCache`、不写/删 `lyric_tokens`。
4. 阶段一 `prepareBatchForCommit` **不改**：继续允许 `tokenizeFallback` 占位；展示层已过滤 `unknown`。远程投影 `projectRemoteTrackUnlocked` 同样不改。
5. `availableLanguages` 只覆盖 `ja/ko/zh`；`en` 与 `null` 保持现行为。

注意：`jaDictKind` 是**本次任务口径**（桌面端 `buildIndexTaskRequest` 用 desired；重建用的是 desired，正确）。因此 post-download 触发 enrich 前必须确认没有 pending rebuild（见 4.5）。

### 4.3 `packages/jp-nlp` / `dictionaryAssets`：状态与下载面

共享类型 `apps/desktop/src/shared/types/tokenizerDictionary.ts`：

```ts
export interface TokenizerDictionaryItem {
  // ...现有字段
  language: 'ja' | 'ko' | 'zh';
  configurable: boolean;
  /** 目录完整、引擎可加载（不要求 pin 精确匹配）；「能不能分词」用它。 */
  usable: boolean;
}
```

- `getDictionaryStatus` 遍历 `TOKENIZER_DICTIONARIES`（六套）；`selected` / `effective` 只在 `language === 'ja' && configurable` 且与设置匹配时为 true；ko/zh 恒 false。
- `installed` 保持 pin 精确匹配（设置页的下载 / 重下状态）；`usable` 取 `inspectDictionary().installed`（目录完整性），供播放面板的缺词典提示使用——两者不可混用。
- `desired` / `effective` / `rebuildRequired` 语义不变（只描述日语选择）。
- `startDictionaryDownload(id, hooks?)` 改为 `findTokenizerDictionary(id)`（含 ko/zh）；`selectDictionary` 保持 `JA_TOKENIZER_DICTIONARIES.find`。
- 下载成功后在 `installDictionary` 返回之后、`finally` 之前调用 `await hooks?.onInstalled?.(id)`；hook 失败只 `console.error`，不把已成功的下载标成失败，也不把 `state.running` 卡在 true。
- `dictionaryAssets` 仍只依赖 `workspaceConfig`；**不** import `searchRuntime` / `libraryIndexer`。

### 4.4 `searchRuntime`：可重入的重载

新增：

```ts
let reinitChain: Promise<void> = Promise.resolve();

/** 串行重载分析器与查询服务；供词典下载完成钩子调用。 */
export function reinitializeServices(): Promise<void> {
  reinitChain = reinitChain
    .then(() => initializeServices())
    .catch((error) => {
      console.error('[search-runtime] 重载失败：', error);
    });
  return reinitChain;
}
```

- `initializeServices` 内 `previewAnalyzers.clear()`：下载后必须丢掉持有 `loaded:null` 的试跑实例，否则调试页对刚下载的词典仍然报缺失。
- 串行化避免两次并发 `initializeServices` 互相 terminate 新 worker。
- 重载窗口内 `handleTokenize` 可能短暂返回 `Search backend is not ready`；这是既有重建路径也存在的短窗口，本次不新增 UI 处理。

### 4.5 `libraryIndexer`：下载后的收敛入口

新增导出（与 `scheduleStartupConvergence` 同形）：

```ts
export function schedulePostDictionaryConverge(): void {
  void (async () => {
    try {
      const { audioDirs, lyricsDirs, videoDirs } = await getWorkspacePaths();
      scheduleBackgroundPhase({ audioDirs, lyricsDirs, videoDirs, includeBackfill: false });
    } catch (error) {
      console.error(`[dict-converge] ${error instanceof Error ? error.message : String(error)}`);
    }
  })();
}
```

- `scheduleBackgroundPhase` 已有合并语义：正在跑收尾链时只覆盖目标，不并发（`libraryIndexer.ts:468-476`）。
- 不跑 backfill（不为词典下载触发全量音频解码）；实际链是 reproject → enrich。
- `buildIndexTaskRequest` 使用 desired；因此只有 `status.rebuildRequired === false`（desired === effective）时才允许触发，避免「索引/查询侧 A、enrich 侧 B」的错配。

### 4.6 `apiServer`：组合下载完成钩子

```ts
startDownload: (id: string) =>
  dictionaryAssets.startDictionaryDownload(id, {
    onInstalled: async (installedId) => {
      await searchRuntime.reinitializeServices();

      const status = await dictionaryAssets.getDictionaryStatus();
      if (status.rebuildRequired) {
        // 已选新日语词典但未重建：由重建链负责，不能在这里用 desired 跑 enrich
        return;
      }

      const isJa = isConfigurableTokenizerDictionary(installedId);
      if (isJa && installedId !== searchRuntime.getJaDictKind()) {
        // 下载了未选用的日语词典：只完成下载，不碰当前索引口径
        return;
      }

      libraryIndexer.schedulePostDictionaryConverge();
    }
  })
```

- `apiServer` 已同时 import `dictionaryAssets` / `searchRuntime` / `libraryIndexer`（`apiServer.ts:91-95`），不新增依赖方向；`isConfigurableTokenizerDictionary` 从 `@okashi/jp-nlp` 引入。
- 任意词典下载都先重载查询侧（ko/zh 立即对新语言可用；日语重下也清掉 `getLang` 的 null 缓存）。
- 是否补 enrich 需要同时满足：`rebuildRequired === false`，且 installedId 是 ko/zh 或等于当前 effective 日语词典。非生效日语词典只重载、不 enrich；pending rebuild 时交给重建链。

### 4.7 Renderer

#### 类型与分组

- 新增纯函数 `apps/desktop/src/renderer/utils/tokenizerDictionary.ts`：
  ```ts
  export function groupTokenizerDictionaries(items: TokenizerDictionaryItem[]): {
    ja: TokenizerDictionaryItem[];
    other: TokenizerDictionaryItem[];
  };
  ```
  便于在无宿主渲染器下单测。
- `TokenizerDictionaryPanel.vue`
  - 用 `groups` / 两个 computed 渲染两个 `<ul>`；行模板只保留一份（外层 `v-for` 分组，内层 `v-for` item）。
  - 标题从「可配置的分词词典」改为「分词词典资源」；分组标题「日语分词词典」「其他语言词典」。
  - 动作区：`选用` 仅 `item.configurable && item.installed && !item.selected`；ko/zh 只有 `下载/重下`；`badgeOf` 对 ko/zh 只可能出现「已下载」。
  - 进度条/错误/版本原因沿用现有模板。
- `SettingsPanel.vue` 的说明文案补一句「韩语/中文词典仅下载，不做切换」。

#### 试跑下拉

`useTokenizer.ts` 的 `loadPreviewOptions` 过滤条件加 `item.configurable`（`useTokenizer.ts:169-171`）。服务端 `searchRuntime.ts:105-108` 本来就会忽略非日语 id；不加会在下拉里出现 ko/zh，选中文案与实际引擎不一致。

#### 无词典提示

- `TokenizationPanel.vue` 使用 `useTokenizerDictionaries`（或抽一个只读 `useDictionaryAvailability`）取 `items` 与 `effective`：
  ```ts
  const missingJa = computed(() => {
    const current = items.value.find((item) => item.id === effective.value);
    return Boolean(current && !current.installed);
  });
  ```
- `missingJa` 时在分词网格上方显示非阻塞提示：「未安装日语分词词典，分词/注音不可用；请到设置 → 分词词典下载。」
- 不新增启动引导页/路由；搜索页本轮不加提示（设置页是权威入口）。

#### 下载完成提示

不新增事件。下载结束由现有 800ms 轮询自然收敛为 `installed`；面板显示「已下载」。若需要更明确的「正在补充分词」，可在 `useTokenizerDictionaries.load` 里比较上一次 `downloading` → 本次 `installed` 并设置 `notice`，但不改变轮询/事件契约。

### 4.8 打包

- `apps/desktop/package.json`：删除三套词典的 `extraResources`（`:80-100`）。
- `workspaceConfig.ts`：删除 `PACKAGED_SEED_DICTS`、`readPin`、`seedPackagedDict` 与播种循环（`:29`、`:31-66`、`:96-104`）；保留目录骨架与 `data/user-dict/ja.csv` 种子；清理不再使用的 `rename`/`rm` import。
- `tests/check-packaged-desktop.mjs`：删除 `required` 里的 `lindera-ipadic/metadata.json`（`:45`）；新增反向断言：
  ```js
  const dictsDir = path.join(resourcesDir, 'data', 'dicts');
  const leaked = existsSync(dictsDir)
    ? readdirSync(dictsDir).filter((name) => name.startsWith('lindera-'))
    : [];
  if (leaked.length > 0) throw new Error(`Packaged dictionaries must be absent:\n${leaked.join('\n')}`);
  ```
- `package-win.mjs` 不需要改；它本来就不搬 `data/dicts`。
- 版本 bump：root + `apps/desktop/package.json` → 0.60.0；新增 `change-log/0.60.0.md`。
- 新增 `docs/adr/0052-tokenizer-dict-on-demand.md`（反转 0.51.0 的「安装包带默认词典」假设；记录体积 vs 首启离线的取舍）。

### 4.9 删除本地词典

- `dictionaryAssets.removeDictionary(id)`：
  - 只接受 catalog 已知 id；`isDownloading()` 时返回失败。
  - 目标目录 `dictDir/dictionaryDirName(id)`；不存在 → 失败（「尚未下载」）。
  - `rm(targetDir, { recursive: true, force: true })`；同时删除 `cacheDir/dictionaryAssetName(id, bindingVersion)` 与其 `.part`（当前版本缓存 zip，避免占用空间；旧版本 zip 不动）。
  - `downloads.delete(id)` 清掉该 id 的历史进度/错误态。
  - 失败（文件被占用等）返回 `{ removed:false, reason }`，不吞成成功。
- API：`POST /api/tokenizer-dictionaries/remove`，body `{ id }`。
  - 400：未知 id / 尚未下载 / 删除失败；409：正在下载 / 重建 / 索引收尾。
  - `TokenizerDictionaryContext` 增加 `remove` 与 `isIndexing`；`isIndexing = getStatusSnapshot().rebuildInProgress || autoIndexInProgress || backgroundPhase.active`。handler 只做 transport。
- 组合根：`apiServer` 的 `remove` 在成功删除后 `await searchRuntime.reinitializeServices()`，让查询侧丢掉内存里的已加载词典；**不**排 converge、不删索引/token/cache DB。删除生效日语词典后 analyzer 回退兜底，播放面板的 `usable` 提示自动出现。
- Renderer：
  - `useTokenizerDictionaries.remove(id)`：调用 API、刷新状态、成功提示「已删除本地词典。」；失败走既有 error 文案。
  - 新增 `RemoveDictionaryDialog.vue`（沿用 `DeleteOnlinePlaylistDialog` 的 Dialog + destructive Button 形制）；删除按钮为 ghost/danger，下载/重建时禁用。
  - `canRemoveTokenizerDictionary(item)` = `(item.usable || item.installed) && !item.downloading`；放在纯函数文件里单测。
  - 徽标语义随 `usable` 修正：生效但不可用 → 「生效词典未安装」；已选不可用 → 「已选择 · 未安装」；可用 → 「使用中 / 已选择 · 待重建 / 已下载」。`installed` 仍表示 pin 精确（下载/重下按钮），`usable` 表示可分词。
- 不删除已有 `lyric_tokens` / `line_token_cache`：它们仍是该词典版本产出的有效结果；重新下载同版本可继续使用。版本升级/缓存失效仍按 ADR-0020 的既有口径处理。
- 测试：`canRemove` 纯函数；`useTokenizerDictionaries.remove` 的假后端用例；打包态 E2E 下载 IPADIC → 删除 → 状态不可用 + `/api/tokenize` 回退；删除中/重建中 409。

## 5. 关键决策与理由

| 决策 | 理由 | 放弃的方案 |
| --- | --- | --- |
| 可用性用目录完整性，不用 `upToDate` | `upToDate` 要求 pin 命中；手工/旧目录实际可分词但会被误判不可用 | 直接复用 `inspectDictionary` |
| enrich 跳过缺失语言，不写缓存 | 写缓存后 `line_token_cache` 不会被 rebuild 清理；后下载永远命中坏缓存 | 允许 fallback 入库、下载后不管 |
| 阶段一不改 | 保持 ADR-0007 两阶段与 `remote-project.test.ts:120` 的既有语义；展示层已过滤 unknown | 阶段一也跳过（会改变「enrich 前可搜」语义） |
| 下载完成走完整 `initializeServices` | `loaded` Map 无法失效；`previewAnalyzers` 也要清 | 只调 `analyzer.terminate()` / 加轻量 invalidate |
| 钩子在 `apiServer` 组合 | 保持 `dictionaryAssets` 叶子层；依赖顺序不变 | `dictionaryAssets` 直接 import `searchRuntime`/`libraryIndexer` |
| pending rebuild 时不跑 enrich | enrich 用 desired，查询侧用 effective；会静默错配 | 下载后无条件 enrich |
| 不新增启动引导页 | 用户明确暂不做；设置页 + 播放面板提示足够 | 首启全屏向导 |

## 6. 兼容性与迁移

- **已有用户**：`%APPDATA%\SakuraUta\workspace\data\dicts` 里的词典继续存在；`ensurePackagedWorkspace` 不再复制，但不会删除既有目录。`inspectDictionary` 仍能识别，effective 不变，无需重新下载。
- **新装用户**：无词典；应用可扫描/播放，分词/注音/罗马音与基于分词的搜索降级；设置页下载后恢复。
- **开发态**：`pnpm fetch:dicts` 仍是必需；打包构建不再依赖 `data/dicts` 存在。
- **缓存**：`line_token_cache` 键不变；被跳过的行没有缓存行，下载后 enrich 可正常写入。历史版本留下的 fallback 缓存行不在本次自动清理范围；需要时清缓存/重建。
- **回滚**：代码改动（CJK 下载、跳过 enrich、钩子、UI）与打包移除可分开提交；若打包移除出问题，只恢复 `extraResources` + `workspaceConfig` 播种即可，前端/索引改动保持向后兼容。

## 7. 风险与缓解

| 风险 | 缓解 |
| --- | --- |
| 首启无词典且用户不知道去哪下载 | 设置页显著显示未安装；播放面板分词标签提示并指向设置页 |
| GitHub Releases 不可达 | 沿用现有下载错误态与重试；本次不做镜像/本地导入 |
| `initializeServices` 并发 terminate | `reinitializeServices` 串行化；下载与重建互斥已由 handler 409 拦住 |
| 下载后试跑仍报缺失 | `initializeServices` 清 `previewAnalyzers` |
| enrich 进度分母包含跳过行 | 在 `total` 之前过滤 |
| 旧测试夹具只有 4 项 | 更新 `tokenizer-dictionary-refresh.test.mjs` 的 `ITEM_META` 为 6 项并补字段 |
| `check-packaged-desktop` 仍要求 ipadic | 删除 required 项 + 增加反向断言 |
| `getLang` 缓存 null | 下载完成钩子重载；不依赖实例自愈 |
| pending rebuild 时 enrich 错配 | 钩子检查 `rebuildRequired`，重建链负责 |
| 阶段一 fallback token 可被搜索 | 已知降级；UI 过滤 + 提示；下载后 enrich 替换 |

## 8. 测试策略

| 层 | 用例 |
| --- | --- |
| `packages/jp-nlp` | `inspectInstalledLanguages`：ja 按 `jaDictKind`、ko/zh 固定目录、en 恒有、缺文件为 false；临时目录夹具复用 `dict-install.test.ts` 的必需文件集合 |
| `packages/indexer` | 注入 `availableLanguages`：缺 ko → 不分析/不写缓存/不写 token；补上后第二轮 enrich 写入；en/null 行为不变；`total` 不含跳过行 |
| `apps/desktop` renderer | `groupTokenizerDictionaries` 纯函数；`tokenizer-dictionary-refresh.test.mjs` 夹具扩到 6 项 + `language`/`configurable` |
| `apps/desktop` 手工 | 设置页分组、ko/zh 无选用按钮、下载进度、下载后重载、播放面板缺词典提示、试跑下拉不含 ko/zh |
| 打包 | `check-packaged-desktop`：resources 不含 `lindera-*`；全新 userData 启动 |
| 全局 | `pnpm typecheck` / `pnpm test` / `pnpm check:renderer` / `pnpm check:architecture` / `pnpm check:search-recall` |

## 9. 文档

- 新增 `docs/adr/0052-tokenizer-dict-on-demand.md`。
- 新增 `change-log/0.60.0.md`。
- 更新 `README.md:100-108`、`.trellis/spec/guides/repository-architecture-and-operations.md:29`、根 `AGENTS.md` 的词典说明、`apps/desktop/AGENTS.md` 的分词词典回归段、`packages/AGENTS.md`（若涉及 jp-nlp 新 helper）。
- 历史 ADR / change-log / 归档任务不改。
