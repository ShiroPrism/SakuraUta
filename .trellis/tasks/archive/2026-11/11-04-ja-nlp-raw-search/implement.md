# Implement — 日语专用 NLP 收敛与全语言原文搜索

> 顺序约束：Stage 1（索引口径）先落地，Stage 2（原文搜索后端）才能用干净的“原文全量”数据做验收；Stage 3 依赖 Stage 2 的 API / 类型；Stage 4 最后收敛设置与文档。
> 每个 Stage 结束跑该 Stage 的验证；任一红灯停下修，不进入下一 Stage。
> 本任务不写旧版本兼容 / 迁移代码；需要干净旧库时执行一次 rebuild。

## Stage 0 — 基线与上下文

- [ ] `git status` 确认工作树干净；记录当前分支与 HEAD。
- [ ] `python ./.trellis/scripts/task.py current --source` 指向本任务（未指向则用显式路径）。
- [ ] 跑一次基线：`pnpm check:search-recall`，记录输出（词汇 golden 是本任务的不变量）。
- [ ] 读 `.trellis/spec/frontend/index.md`、`component-guidelines.md`、`state-management.md`、`type-safety.md`。
- [ ] 读 `.agents/skills/project-verify/references/desktop-search.md`、`desktop-index.md`、`packages.md`。
- [ ] 记录当前曲库规模（若可用）：`song_lyrics` 行数、`lyric_tokens` 行数；没有真实库就记“夹具验收”。

**Gate 0**：工作树干净；`pnpm check:search-recall` 通过；基线数字记录在任务备注。

## Stage 1 — 索引：全语言原文 + 日语专用 token

### 文件

- `packages/core/src/nlp-scope.ts`（新）
- `packages/core/src/index.ts`
- `packages/indexer/src/index.ts`
- `packages/indexer/tests/ja-only-token-policy.test.ts`（新）
- `packages/indexer/tests/translation-token-policy.test.ts`（同步）
- `packages/indexer/tests/subtitle-pairing.test.ts`（回归）
- `packages/indexer/tests/remote-project.test.ts`（同步）
- `packages/jp-nlp/tests/lindera.test.ts`（路由回归，如需）

### 步骤

- [ ] `packages/core/src/nlp-scope.ts`：
  - `OFFICIAL_NLP_LANGUAGE = 'ja'`；
  - `isOfficialNlpLanguage(lang: string | null | undefined)`；
  - 从 `packages/core/src/index.ts` re-export。
- [ ] `prepareBatchForCommit()`：
  - `allKeys` 只为 `isOfficialNlpLanguage(route)` 构造；
  - `tokensPerLine` 非 ja 直接返回 `[]`；
  - 非 ja 不读 `line_token_cache`、不调用 `tokenizeFallback()`。
- [ ] `upsertWithDb()`：
  - `sortedTokens` 过滤条件增加 `isOfficialNlpLanguage(record.lang ?? OFFICIAL_NLP_LANGUAGE)`；
  - 保持 `tokenIndex` 为数字（含 0）、`base/surface` 非空。
- [ ] `enrichTokensUnlocked()`：
  - 只为 ja 正文行建 `keyToOriginals` / `keyToContext`；
  - 删除 `route === null || route === 'en'` 的旧分支（非 ja 已不进 map）；
  - `misses` 只含未缓存 ja key；`availableLanguages` 只决定 ja 是否 enrich；
  - `insertCache` / `insertToken` 只处理 ja；
  - 保留译文行 token 清理。
- [ ] `projectRemoteTrackUnlocked()`：与 `prepareBatchForCommit` 同一 gate；非 ja 行 `tokens: []`。
- [ ] `pruneTranslationTokens()` 保持；不新增非日语 token 清理 / 迁移代码。
- [ ] 测试：
  - zh/ko/en/未知语言：`original_text` 存在，`lyric_tokens` 零行；
  - 日语歌纯汉字行：ja token；日拉混排含假名 → ja；纯拉丁 → en 零 token；
  - 译文行零 token；
  - seed 旧 ko 缓存（旧 key 格式）后 index：不读、不写新缓存、不写 token；
  - seed 旧 ko `lyric_tokens` 后 `searchAny`（Stage 2 补断言）；
  - 缺全部日语词典：ja 走现有 fallback / enrich 跳过；非 ja 仍零 token；
  - 远程投影非 ja 零 token；
  - 字幕配对 / `end_sec` 现有测试不变。

### 验证

```bash
pnpm --filter @okashi/core test
pnpm --filter @okashi/jp-nlp test
pnpm --filter @okashi/indexer test
pnpm typecheck
pnpm check:subtitle-pairing
```

**Gate 1**：core / jp-nlp / indexer 测试全绿；非 ja 零 token / 零缓存；旧 ko 缓存 seed 用例通过；字幕测试不回归。

**Rollback 1**：仅 Stage 1 提交可回滚；回滚后恢复非 ja token 生成（旧 DB 未 rebuild 时旧 token 仍可见）。

## Stage 2 — 原文搜索后端与 API

### 文件

- `packages/core/src/search-contract.ts`（新，`RawMatchRange`）
- `packages/core/src/lyric-text.ts`（`classifyStoredLyricLines` 或 shared helper）
- `packages/core/src/index.ts`
- `packages/indexer/src/index.ts`（改用 core helper，删除私有分类副本）
- `packages/search/src/index.ts`
- `packages/search/tests/raw-search.test.ts`（新）
- `packages/search/tests/error-model.test.ts`（同步）
- `packages/search/tests/media-kind.test.ts`（同步）
- `apps/desktop/src/shared/types/search.ts`
- `apps/desktop/src/main/services/searchEngine.ts`
- `apps/desktop/src/main/services/searchRuntime.ts`
- `apps/desktop/src/main/handlers/queryHandlers.ts`
- `apps/desktop/tests/search-raw-mode.test.mjs`（新）
- `apps/desktop/tests/search-narrow-candidates.test.mjs`（同步）
- `apps/desktop/tests/search-remote-delete-refresh.test.mjs`（同步）

### 步骤

- [ ] core：
  - `RawMatchRange { start: number; end: number }`；
  - `classifyStoredLyricLines<T extends { id:number; songId:string; time:number; rawText:string }>()`：先按 songId 分组，再调用 `classifyTimedLyricLines()`；
  - indexer 的 `classifyStoredLyricRows()` 改为调用 core helper（字段映射在调用点完成），避免第二份“同时间戳第 2 条是译文”。
- [ ] `packages/search/src/index.ts`：
  - `SearchHit` 加 `matches?: RawMatchRange[]`；
  - `SearchService` 加 `searchRaw(query: string): Promise<SearchHit[]>`；
  - `searchAny()` WHERE 增加 `lt.lang = ?`，参数用 `OFFICIAL_NLP_LANGUAGE`；
  - `SqliteSearchService.searchRaw()`：
    - `trim()` 后空 → `[]`；
    - `instr(lower(original_text), lower(?)) > 0`；
    - `mediaKindColumn` 复用 `hasSongLyricsMediaKind()`；
    - 候选行 → 读取候选歌曲全部行 → `classifyStoredLyricLines()` → 只留正文；
    - `tokens: []`，`matches: buildRawMatches(rawText, query)`；
    - 稳定排序 + 现有 `limit`；
    - 异常包 `SearchQueryError`。
  - `buildRawMatches()` 使用 ASCII-only lower + UTF-16 `indexOf`，返回全部非重叠范围。
- [ ] desktop：
  - `SearchMode`、`RawMatchRange`、`SearchHitItem.matches?`、`SearchQueryMeta.mode`；
  - `executeSearch` options 增加 `mode`；原文分支在 analyzer 检查之前，只要求 `searchService`；
  - 词汇分支返回 `query.mode = 'vocabulary'`；
  - `SearchServiceLike.searchRaw?`；
  - `searchRuntime.handleSearch(word, mode)`；
  - `queryHandlers` 解析 `mode`（缺省 / 未知 → vocabulary）；
  - `apiClient.search(word, mode)` 拼接 query（Stage 3 使用）。
- [ ] 测试：
  - raw 命中 zh/ko/en/ja、词/片段/整句；
  - `%` / `_` 字面；ASCII 大小写；NFC/NFD 差异；空/空格；emoji/astral 多出现；
  - 译文行不命中；
  - `media_kind` 音频/视频；旧库缺列兜底；
  - 旧 ko `lyric_tokens` 不被 `searchAny` 返回；
  - `SearchQueryError` 两种 code；
  - `executeSearch` 在 analyzer=null 时 raw 正常、vocabulary 显式报错；
  - handler `mode=raw` / 缺省 vocabulary。

### 验证

```bash
pnpm --filter @okashi/core test
pnpm --filter @okashi/search test
pnpm typecheck
pnpm check:search-recall
pnpm check:renderer
pnpm check:architecture
```

**Gate 2**：raw 搜索测试全绿；词汇 golden 逐位不变；`searchAny` 不返回旧非 ja token；raw 在 analyzer 缺失时可用。

**Rollback 2**：`mode` 默认 vocabulary；原文服务可保留但 UI 不暴露；回滚不影响词汇搜索。

## Stage 3 — 搜索页双模式、历史 v2 与高亮

### 文件

- `apps/desktop/src/renderer/composables/useSearch.ts`
- `apps/desktop/src/renderer/composables/useViewBindings.ts`
- `apps/desktop/src/renderer/views/SearchView.vue`
- `apps/desktop/src/renderer/components/SearchInputHistoryPanel.vue`
- `apps/desktop/src/renderer/components/SearchResultsPanel.vue`
- `apps/desktop/src/renderer/components/SongHitsCard.vue`
- `apps/desktop/src/renderer/utils/searchHighlight.ts`（新）
- `apps/desktop/src/renderer/utils/apiClient.ts`
- `apps/desktop/tests/search-history-mode.test.mjs`（新）
- `apps/desktop/tests/search-highlight.test.mjs`（新）
- `apps/desktop/tests/playback-queue-modes.test.mjs`（同步）
- 现有 `search-remote-delete-refresh.test.mjs`（同步）

### 步骤

- [ ] `useSearch`：
  - `searchMode` / `rawSearchInput`；
  - 输入时只对词汇模式做 WanaKana；原文模式保留原样；
  - `setSearchMode`：清结果 / meta / hasSearched；恢复原始输入；generation++；`isSearching=false`；
  - `handleSearch`：原文提交 raw input；词汇提交现有归一化值；
  - `runSearch` 传 mode；手动搜索写历史带 mode；
  - 历史 v2：新 key、`{word, mode}`、按模式过滤、`(mode, word)` 去重、按模式限长、清空/删除只作用当前模式；
  - `refreshAfterRemoteDelete` 按当前 mode 重跑。
- [ ] `apiClient.search(word, mode)`；所有调用点同步。
- [ ] `SearchInputHistoryPanel`：
  - 模式切换控件（两个按钮，`aria-pressed`）；
  - placeholder 随模式切换；
  - 历史列表仍用现有折叠/展开/删除逻辑；
  - 搜索中 / 锁定状态的禁用语义不变。
- [ ] `SearchResultsPanel` / `useViewBindings`：
  - `queryInfo.mode`；原文模式显示“原文搜索 · 字面连续匹配”；
  - 词汇空态加“切换到原文搜索”按钮；原文空态文案；
  - 保留现有结果分组与播放 props。
- [ ] `SongHitsCard`：
  - matches 优先高亮；tokens 次之；rawText 兜底；
  - Anki 按钮 `openAnkiModal && hit.tokens.length > 0`；`openAnki()` 无 token 直接返回；
  - 队列条目复用同一组件，无需新增分支。
- [ ] `searchHighlight.ts`：纯函数 + 越界/重叠/emoji 测试。
- [ ] 测试：
  - 历史 v2 两模式分离、同名查询各一条、清空当前模式、旧 key 不读取；
  - 模式切换清结果保输入、不自动重跑、原文不做 WanaKana；
  - 高亮分段（多出现、emoji、越界）；
  - 原文命中无 token 时队列条目 / Anki 不崩；
  - remote-delete 自动刷新不写历史、不串模式。
- [ ] 手工 CDP（`pnpm dev:desktop`，CDP 127.0.0.1:9222）：
  - 词汇 `食べる` / `taberu` 结果与高亮不变；
  - 原文 `你好` / `사랑` / `hello` / `君の名前`；
  - `%` / `_` / `A😀B`；
  - 点原文命中：音频试听、视频定位、入队播放；
  - Anki 按钮不出现；
  - 模式切换 / 历史 / 空态。

### 验证

```bash
pnpm check:renderer
pnpm typecheck
pnpm --filter @okashi/desktop build
```

**Gate 3**：renderer 测试全绿；构建通过；手工 CDP 八项全部符合；词汇搜索结果与高亮无回归。

**Rollback 3**：移除模式切换与历史 v2，恢复单输入框（旧历史已丢弃，接受）；后端 `mode` 可保留。

## Stage 4 — 设置页官方口径、文档与全量回归

### 文件

- `apps/desktop/src/main/services/dictionaryAssets.ts`
- `apps/desktop/src/main/handlers/tokenizerDictionaryHandlers.ts`
- `apps/desktop/src/renderer/composables/useTokenizerDictionaries.ts`
- `apps/desktop/src/renderer/composables/useTokenizer.ts`
- `apps/desktop/src/renderer/components/TokenizerDictionaryPanel.vue`
- `apps/desktop/src/renderer/components/SettingsPanel.vue`
- `apps/desktop/src/renderer/utils/tokenizerDictionary.ts`
- `apps/desktop/src/shared/types/tokenizerDictionary.ts`（如需注释）
- `scripts/fetch-lindera-dicts.mts`
- `apps/desktop/tests/tokenizer-dictionary-official-scope.test.mjs`（新）
- 现有 `tokenizer-dictionary-groups.test.mjs` / `language.test.mjs` / `refresh.test.mjs`（同步）
- `PRODUCT.md`
- `README.md`
- `packages/search/README.md`
- `docs/glossary.md`
- `CONTEXT.md`
- `docs/adr/0054-ja-only-nlp-and-raw-search.md`（新）
- `change-log/0.62.0.md`（新）
- root `package.json`、`apps/desktop/package.json`

### 步骤

- [ ] `getDictionaryStatus(options)` 增加 `scope?: 'official' | 'all'`，默认 official；official 只遍历 `JA_TOKENIZER_DICTIONARIES`。
- [ ] handler 用 `new URL(req.url, ...)` 解析 pathname + `scope`；不能再用 `req.url !== LIST_PATH` 精确比较。
- [ ] `useTokenizerDictionaries` 默认 official（可加 scope 参数）；`useTokenizer.ts` 显式 `?scope=all`。
- [ ] `TokenizerDictionaryPanel` 只渲染官方项；删除“其他语言”分组；帮助文案更新。
- [ ] `tokenizerDictionary.ts` 删除不再使用的分组 helper（及对应测试）；保留 `canSelect` / `canRemove`。
- [ ] `fetch-lindera-dicts.mts`：默认四套日语；`--all` 六套；位置参数仍可用；更新 usage 注释。
- [ ] 文档：
  - `PRODUCT.md` 官方能力 / 非官方边界；
  - `README.md` jp-nlp / 表结构 / `fetch:dicts`；
  - `packages/search/README.md` 词汇 vs 原文两节；
  - `docs/glossary.md` / `CONTEXT.md` 术语；
  - ADR-0054；
  - change-log 0.62.0（含性能数字与手工证据）；
  - root / desktop 版本 0.62.0。
- [ ] 设置测试：
  - 默认 official 返回四项；
  - `scope=all` 返回六项；
  - 下载 / 安装 / 删除 / 404 / 409 语义不变；
  - 已安装 ko/zh 目录不被删除；
  - 调试页仍能看到六项。
- [ ] 全量回归（见下）。

### 全量验证

```bash
pnpm typecheck
pnpm test
pnpm check:renderer
pnpm check:architecture
pnpm check:search-recall
pnpm check:subtitle-pairing
pnpm --filter @okashi/desktop build
```

索引族额外（在打包产物或临时夹具目录，不用真实曲库根）：

- [ ] 增量 index：ja 行有 token，非 ja 行零 token。
- [ ] 全量 rebuild：同上；rebuild 后旧非 ja token 物理消失。
- [ ] 取消 rebuild：锁释放、DB 可继续搜索；不产生半写入的非 ja token。
- [ ] seed 旧 ko 缓存 + 增量 index：不读取旧缓存、不写新缓存。
- [ ] 缺全部日语词典：原文搜索正常；ja 走现有 fallback 安全策略。

性能：

- [ ] 临时脚本（不提交）构造 10 万行 `song_lyrics`，测 `instr(lower(...))` p50/p95；记录到 change-log。
- [ ] 若真实 7.7 万行库可用，跑同一查询；超过 100ms 记录证据，不在本任务引入 FTS5。

**Gate 4**：全部命令绿；设置页四项 / 调试页六项；索引三路径通过；性能达标；文档与版本完成。

**Rollback 4**：API `scope` 默认改回 all、设置页恢复六项（不推荐）；文档回滚随 commit。

## 最终验收清单

- [ ] AC1–AC18（见 PRD）全部勾选。
- [ ] `pnpm check:search-recall` golden 零改动（除本任务明确改变的行为，若有，独立 commit 并记录）。
- [ ] change-log 0.62.0 含：变化、验证命令与结果、性能数字、已知边界、旧库 rebuild 指引。
- [ ] ADR-0054 状态为 Accepted，记录替代方案与否决理由。
- [ ] 任务归档前跑 `python ./.trellis/scripts/task.py validate` 与 scope/commit 收尾。
