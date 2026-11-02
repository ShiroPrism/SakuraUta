# Implement — 分词词典按需下载

> 顺序约束：**先让「CJK 下载 + 缺词典跳过 enrich」可用，再移除内置词典**。反过来会让全新安装处于「无词典且无下载入口」的断档。
> 每个 Stage 结束跑该 Stage 的验证；任一红灯停下修，不进入下一 Stage。

## Stage 0 — 基线

- [ ] `git status` 确认工作树干净；`python ./.trellis/scripts/task.py current --source` 指向本任务（若未自动指向，后续用显式任务路径）。
- [ ] 记录当前词典占用：
  ```bash
  du -sh apps/desktop/release/win-unpacked/resources/data/dicts 2>/dev/null
  du -sh apps/desktop/release/win-unpacked/resources/data 2>/dev/null
  ls -lh apps/desktop/release/*.exe 2>/dev/null
  ```
  记下 installer / resources 两个口径；没有产物就记「无基线，最终以 `pnpm package:desktop` 实测为准」。
- [ ] 读 `.trellis/spec/frontend/index.md`、`component-guidelines.md`、`hook-guidelines.md` 与 `tests/check-packaged-desktop.mjs`。
- [ ] 直接读 `apps/desktop/AGENTS.md` 的「验证重点 → 分词词典」段（context 注入会因文件超过 32KB 截断，不要只依赖 manifest）。

**Gate 0**：基线数字与命令输出记录在任务备注/实施日志中。

## Stage 1 — `jp-nlp` 已安装语言探测

文件：
- `packages/jp-nlp/src/dict-install.ts`
- `packages/jp-nlp/src/index.ts`
- `packages/jp-nlp/tests/dict-install.test.ts` 或新增 `tests/dict-availability.test.ts`

步骤：
- [ ] 在 `dict-install.ts` 增加 `inspectInstalledLanguages({ dictDir, jaDictKind }): ReadonlySet<LanguageCode>`：
  - `ja → dictionaryDirName(jaDictKind)`；`ko → dictionaryDirName('ko-dic')`；`zh → dictionaryDirName('cc-cedict')`；`en` 恒在集合。
  - 判据复用 `directoryLooksComplete`（五个必需文件），**不要**用 `upToDate`。
  - 从 `json` 语言类型导入 `LanguageCode`（`./language.js`）。
- [ ] 在 `index.ts` 的 installer export 块（`index.ts:470` 附近）re-export。
- [ ] 顺手把 `lindera-analyzer.ts:213` 的 `fetch-lindera-dicts.mjs` 改成 `.mts`。
- [ ] 测试：临时目录造必需文件；断言 ja 随 `jaDictKind`、ko/zh 固定目录、en 恒有、缺文件为 false。

验证：
```bash
pnpm --filter @okashi/jp-nlp test
pnpm typecheck
```

**Gate 1**：jp-nlp 测试全绿；helper 不依赖 Electron。

## Stage 2 — indexer 缺语言跳过 enrich

文件：
- `packages/indexer/src/index.ts`
- `packages/indexer/tests/indexer.test.ts` 或新增 `tests/enrich-language-availability.test.ts`

步骤：
- [ ] `SqliteIndexerOptions` 加 `availableLanguages?: ReadonlySet<LanguageCode>`；构造时保存。
- [ ] `enrichTokensUnlocked` 建 key 时同时建 `keyToRoute: Map<string, LanguageCode | null>`。
- [ ] 在 `total = misses.length` 之前过滤：
  - `cachedKeys.has(key)` → 仍跳过；
  - `route === null || route === 'en'` → 保持现行为；
  - 否则 `available.has(route)`。
- [ ] 被跳过的 key 不进入 `analyzeBatch`、不 `insertCache`、不写/删 `lyric_tokens`。
- [ ] 阶段一 `prepareBatchForCommit` 不改；远程投影不改。
- [ ] 测试（注入 `StubJpNlpAnalyzer` / `FixedCharAnalyzer` + 临时 db）：
  - 缺 ko 时韩文行不写缓存、不产生真实 token；`total` 不含该 key；
  - 第二轮 `availableLanguages` 含 ko 时写入真实 token；
  - ja 缺失同理；en/null 不受影响；
  - 幂等：第二轮后第三轮 `total=0`。

验证：
```bash
pnpm --filter @okashi/indexer test
pnpm typecheck
```

**Gate 2**：indexer 测试全绿；现有 enrich / translation / remote 用例不回归。

## Stage 3 — 设置页/API 扩到六套

文件：
- `apps/desktop/src/shared/types/tokenizerDictionary.ts`
- `apps/desktop/src/main/services/dictionaryAssets.ts`
- `apps/desktop/src/renderer/components/TokenizerDictionaryPanel.vue`
- `apps/desktop/src/renderer/components/SettingsPanel.vue`
- `apps/desktop/src/renderer/composables/useTokenizer.ts`
- `apps/desktop/src/renderer/utils/tokenizerDictionary.ts`（新增纯分组函数）
- `apps/desktop/tests/tokenizer-dictionary-refresh.test.mjs`
- 新增 `apps/desktop/tests/tokenizer-dictionary-groups.test.mjs`

步骤：
- [ ] 共享类型 `TokenizerDictionaryItem` 加 `language: 'ja' | 'ko' | 'zh'`、`configurable: boolean`。
- [ ] `getDictionaryStatus` 遍历 `TOKENIZER_DICTIONARIES`；`selected`/`effective` 仅日语可配置项；ko/zh 恒 false。
- [ ] `startDictionaryDownload` 改用 `findTokenizerDictionary`（含 ko/zh）；`selectDictionary` 保持 `JA_TOKENIZER_DICTIONARIES`。
- [ ] `TokenizerDictionaryPanel.vue`：
  - 用 `groupTokenizerDictionaries` 分成「日语分词词典」「其他语言词典」两组；
  - 行模板只保留一份；
  - 「选用」仅 `item.configurable && item.installed && !item.selected`；
  - 标题改「分词词典资源」。
- [ ] `SettingsPanel.vue` 说明文案补「韩语/中文词典仅下载」。
- [ ] `useTokenizer.ts` 的 `loadPreviewOptions` 过滤加 `item.configurable`。
- [ ] 测试：`ITEM_META` 扩到 6 项（带 `language`/`configurable`）；新增分组纯函数用例；select 仍只测日语项。

验证：
```bash
pnpm check:renderer
pnpm typecheck
pnpm check:architecture
```

**Gate 3**：设置页能看到六项、ko/zh 无「选用」、试跑下拉不含 ko/zh；既有 rebuild 刷新用例仍绿。

## Stage 4 — 下载完成后的重载 + 补 enrich

文件：
- `apps/desktop/src/main/services/searchRuntime.ts`
- `apps/desktop/src/main/services/libraryIndexer.ts`
- `apps/desktop/src/main/services/dictionaryAssets.ts`
- `apps/desktop/src/main/server/apiServer.ts`

步骤：
- [ ] `searchRuntime` 增加 `reinitializeServices()`（模块级 promise 链串行化）；`initializeServices` 里 `previewAnalyzers.clear()`。
- [ ] `libraryIndexer` 增加导出 `schedulePostDictionaryConverge()`：`getWorkspacePaths()` → `scheduleBackgroundPhase({ ..., includeBackfill: false })`；与 `scheduleStartupConvergence` 同形。
- [ ] `dictionaryAssets.startDictionaryDownload(id, hooks?)`：安装成功后 `await hooks?.onInstalled?.(id)`；hook 抛错只 log，不把下载标成失败。
- [ ] `apiServer` 的 `startDownload` 组合：
  ```ts
  dictionaryAssets.startDictionaryDownload(id, {
    onInstalled: async (installedId) => {
      await searchRuntime.reinitializeServices();
      const status = await dictionaryAssets.getDictionaryStatus();
      if (status.rebuildRequired) return; // 交给重建链

      const isJa = isConfigurableTokenizerDictionary(installedId);
      if (isJa && installedId !== searchRuntime.getJaDictKind()) return;

      libraryIndexer.schedulePostDictionaryConverge();
    }
  })
  ```
- [ ] 手工验证（或补纯函数单测，若把策略抽成纯函数）：
  - ko/zh 下载 → 重载 → enrich；
  - ja 重下（effective）→ 重载 → enrich；
  - 下载未选用的日语词典 → 只重载、不 enrich；
  - 已选新 ja 未重建 → 只重载、不 enrich；
  - 下载期间重建中 → handler 409，不进入 hook。

验证：
```bash
pnpm typecheck
pnpm check:architecture
pnpm --filter @okashi/desktop build
```

**Gate 4**：无循环依赖；无并发 terminate；pending rebuild 不误跑 enrich。

## Stage 5 — 无词典提示（最小）

文件：
- `apps/desktop/src/renderer/components/TokenizationPanel.vue`
- 如抽 composable：`apps/desktop/src/renderer/composables/useDictionaryAvailability.ts`（可选）

步骤：
- [ ] 播放面板分词标签取 `useTokenizerDictionaries`（或轻量只读 composable）的 `items`/`effective`；
- [ ] `effective` 对应项 `!installed` 时显示非阻塞提示：「未安装日语分词词典，分词/注音不可用；请到设置 → 分词词典下载。」
- [ ] 不新增启动引导页/路由；搜索页本轮不加提示。

验证：
```bash
pnpm check:renderer
pnpm --filter @okashi/desktop build
```

**Gate 5**：无词典时提示可见；有词典时无多余横条。

## Stage 6 — 移除内置词典 + 文档

文件：
- `apps/desktop/package.json`
- `apps/desktop/src/main/services/workspaceConfig.ts`
- `tests/check-packaged-desktop.mjs`
- `README.md`
- `.trellis/spec/guides/repository-architecture-and-operations.md`
- 根 `AGENTS.md`、`apps/desktop/AGENTS.md`、`packages/AGENTS.md`（按实际引用）
- 新增 `docs/adr/0052-tokenizer-dict-on-demand.md`
- 新增 `change-log/0.60.0.md`
- root + `apps/desktop/package.json` 版本 → 0.60.0

步骤：
- [ ] 删除 `extraResources` 中 `lindera-ipadic` / `lindera-ko-dic` / `lindera-cc-cedict` 三项。
- [ ] 删除 `PACKAGED_SEED_DICTS`、`readPin`、`seedPackagedDict` 与播种循环；保留目录骨架 + `data/user-dict/ja.csv` 种子；清理无用 import。
- [ ] `check-packaged-desktop.mjs`：
  - 删除 `required` 里的 `lindera-ipadic/metadata.json`；
  - 增加反向断言：`resources/data/dicts` 下不得存在 `lindera-*`。
- [ ] README 更新：
  - 安装包只带程序/静态资源/`data/user-dict/ja.csv`；
  - 首次使用在设置页下载词典；
  - 开发态仍需 `pnpm fetch:dicts`，打包不再依赖它。
- [ ] spec / AGENTS 同步；历史 ADR/change-log 不改。
- [ ] ADR-0052：记录「不内置词典」的取舍（体积 vs 首启离线）与回滚方式。
- [ ] change-log 0.60.0：用户可见变化 + 验证结果 + 已知边界（首启无网降级）。
- [ ] 版本 bump。

验证：
```bash
pnpm build
pnpm package:desktop
pnpm check:packaged-desktop
du -sh apps/desktop/release/win-unpacked/resources/data
ls apps/desktop/release/win-unpacked/resources/data/dicts 2>/dev/null
ls -lh apps/desktop/release/*.exe
```
- [ ] 确认 resources 无 `lindera-*`；记录 installer / resources 体积对比。

**Gate 6**：打包校验绿；fresh userData 启动；设置页能下载。

## Stage 7 — 全量验证与实机回归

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

实机矩阵（打包产物 + 隔离 userData）：
- [ ] 全新 userData：应用启动、resources 无词典、设置页六项、播放面板提示未安装；
- [ ] 下载 IPADIC：进度 → installed → `/api/tokenize` 真实 ja token → 索引/播放面板分词；
- [ ] 下载 ko-dic：完成后韩文行出现 `lang=ko` 真实 token；
- [ ] 选择 UniDic：`desired` 变 / `effective` 不变 / `rebuildRequired=true` → 重建 → `effective` 切换 + 面板就地刷新；
- [ ] 缺 ko 时检查 `line_token_cache` 无 ko key；下载后 enrich 写入；
- [ ] ko/zh 无「选用」；select API 400；试跑下拉不含 ko/zh；
- [ ] 既有用户 userData（已有词典）升级：不重新下载、effective 不变、索引可用。

**Gate 7**：全部命令绿 + 实机矩阵通过；再进入 Phase 3（spec 更新 / commit / wrap-up）。

## Stage 8 — 删除本地词典（R7）

文件：
- `apps/desktop/src/shared/types/tokenizerDictionary.ts`
- `apps/desktop/src/main/services/dictionaryAssets.ts`
- `apps/desktop/src/main/handlers/tokenizerDictionaryHandlers.ts`
- `apps/desktop/src/main/server/apiServer.ts`
- `apps/desktop/src/renderer/composables/useTokenizerDictionaries.ts`
- `apps/desktop/src/renderer/utils/tokenizerDictionary.ts`
- `apps/desktop/src/renderer/components/TokenizerDictionaryPanel.vue`
- 新增 `apps/desktop/src/renderer/components/RemoveDictionaryDialog.vue`
- `apps/desktop/src/renderer/components/SettingsPanel.vue`
- `apps/desktop/tests/tokenizer-dictionary-refresh.test.mjs`
- `apps/desktop/tests/tokenizer-dictionary-groups.test.mjs`
- `change-log/0.60.0.md`、`docs/adr/0052-*.md`、`apps/desktop/AGENTS.md`、`README.md`、`CONTEXT.md`、`docs/glossary.md`

步骤：
- [ ] 共享类型：`TokenizerDictionaryRemoveRequest/Response`；`TokenizerDictionaryItem` 已有 `usable`。
- [ ] `dictionaryAssets.removeDictionary`：catalog 校验、下载中拒绝、删目录、删当前版本缓存 zip + `.part`、清下载状态、失败返回 reason。
- [ ] handler：`/api/tokenizer-dictionaries/remove`；400 未知/未下载/失败；409 下载中/重建中/索引收尾中；context 增加 `remove` / `isIndexing`。
- [ ] `apiServer`：删除成功后 `await searchRuntime.reinitializeServices()`；不排 converge；`isIndexing` 取 `rebuildInProgress || autoIndexInProgress || backgroundPhase.active`。
- [ ] Renderer：`remove` action；`canRemoveTokenizerDictionary`；面板删除按钮（ghost/danger，下载/重建禁用）+ 确认 Dialog；徽标按 `usable` 修正（生效未安装 / 已选未安装）。
- [ ] 测试：`canRemove` 纯函数；`useTokenizerDictionaries.remove` 假后端；更新 `ITEM_META`/`buildItems`；删除后状态刷新。
- [ ] 文档：R7/AC10、ADR 决策、change-log、AGENTS 回归项、README/术语。

验证：
```bash
pnpm check:renderer
pnpm typecheck
pnpm check:architecture
pnpm --filter @okashi/desktop build
TEMP='F:\okashi-build-tmp' TMP='F:\okashi-build-tmp' pnpm package:desktop
pnpm check:packaged-desktop
```
- [ ] 打包态 E2E：下载 IPADIC → remove → 状态 `installed/usable=false`、目录消失、`/api/tokenize` 回退；重新下载可选恢复；下载/重建中 remove 409。
- [ ] 重新量安装包体积（删除功能不应改变打包资源白名单）。

**Gate 8**：删除/刷新/回退/409 全通过；不删索引与用户数据。

## 回滚点

| 出问题的位置 | 回滚方式 |
| --- | --- |
| enrich 跳过逻辑 | 回退 Stage 2；保留 CJK 下载与 UI（仍可下载，只是不再阻止 fallback 缓存） |
| 下载完成钩子 | 回退 Stage 4；词典仍能下载，用户手动重建/下次启动 enrich 收敛 |
| 打包移除 | 只恢复 `extraResources` + `workspaceConfig` 播种；Stage 1-5 的前端/索引改动可保留 |
| UI 分组 | 回退 Stage 3 的面板改动；API 仍可返回六项（旧 UI 会平铺展示六项，功能不崩） |
