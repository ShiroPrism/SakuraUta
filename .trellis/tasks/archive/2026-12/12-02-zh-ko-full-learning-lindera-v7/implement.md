# 实施计划：中韩完整学习面与 Lindera v7 升级

按以下 8 个里程碑顺序执行；每完成一个里程碑立即运行对应最小验证命令，收尾统一跑全仓门禁与桌面端构建。

---

### Milestone 1：升级 `lindera@7.2.0` 与实测 v7 词典资产

- **目标文件**：
  - `packages/nlp/package.json`（及根目录 `pnpm-lock.yaml`）
  - `packages/nlp/src/dict-catalog.ts`
  - `packages/nlp/src/dict-install.ts`
  - `packages/nlp/tests/*dict*`
- **工作内容**：
  1. 升级 `lindera` 至 `7.2.0`，运行 `pnpm install`。
  2. 探查 `lindera@7.2.0` API 与 v7.2.0 Release zip 结构（`metadata.json` `format_version: 3` 与内部文件列表）。
  3. 更新 `dict-install.ts` 按 v3 格式校验（清理 v6/v2 旧目录兼容）；运行 `pnpm fetch:dicts` 下载全部 7 套 v7.2.0 词典并采集真实 `approxSizeBytes` 与 `sha256` 回填 `dict-catalog.ts`。
  4. 将 `DEFAULT_ZH_DICT_KIND` 设为 `'jieba'`，更新词典描述（移除「仅词汇搜索」旧文案）。
- **验证**：`pnpm --filter @okashi/nlp test`、`pnpm check:search-recall`（核实日语现有 golden 状态）。

### Milestone 2：中文拼音格式化与韩语形态・罗马音层（`@okashi/nlp`）

- **目标文件**：
  - 新增 `packages/nlp/src/chinese-pinyin.ts`
  - 新增 `packages/nlp/src/korean-morphology.ts`
  - 新增 `packages/nlp/src/korean-romanize.ts`
  - `packages/nlp/src/lindera-analyzer.ts`、`furigana.ts`、`romaji.ts`、`index.ts`
  - `packages/nlp/tests/` 新增中文拼音、韩语形态还原、韩语罗马音测试
- **工作内容**：
  1. 实现 `formatToneNumberPinyin`（数字声调转声调符号 + `u:/v → ü` + `*` 置空）并接入 `mapChineseToken`。
  2. 实现 `processKoreanTokens`：单词元 `VV/VA/VX`（含 `Inflect` 与 `VV/VA+ETN`）`~다` 还原、代词缩略还原（`널 → 너`）、无空白紧邻 `NNG/XR + XSV/XSA` 合并并还原原型（独立后续词尾不强吞），同时隐藏冗余韩文 `reading`。
  3. 实现 `romanizeKorean`（Revised Romanization），扩展 `furigana.ts` 与 `romaji.ts` 支持中文拼音 `<ruby>` 及韩语行级/逐词级罗马音（中文行不生成罗马音）。
- **验证**：`pnpm --filter @okashi/nlp typecheck && pnpm --filter @okashi/nlp test`。

### Milestone 3：`@okashi/core` 四语契约与词性・词频・召回口径

- **目标文件**：
  - `packages/core/src/nlp-scope.ts`
  - `packages/core/src/lyric-text.ts`
  - `packages/core/src/pos-taxonomy.ts`
  - `packages/core/src/word-stats.ts`
  - `packages/core/tests/*`
- **工作内容**：
  1. 将 `TOKEN_LEARNING_NLP_LANGUAGES` 与 `FULL_LEARNING_NLP_LANGUAGES` 扩为 `['ja', 'en', 'zh', 'ko']`。
  2. `SYMBOL_POS_EXACT` 增补 `'x'`, `'w'`。
  3. `pos-taxonomy.ts` 扩展 `WordStatsLanguage`、四语 `WORD_STATS_POS_HEADS`、四语 `posCategory`（不改 `Token.pos`）、以及增量扩展 `isRecallContentPos`（排除中文虚词/标点与韩语助词/词尾/标点，不碰日英标签）。
  4. `word-stats.ts` 升阶 `WORD_STATS_SCHEMA_VERSION = 3`，新增 `WORD_STATS_KO_INITIALS`（14 基本初声 + 双辅音折叠）、中文拼音首字母 `A–Z` 提取及 `zh / ko` 语言 cohort 防线。
- **验证**：`pnpm --filter @okashi/core typecheck && pnpm --filter @okashi/core test`。

### Milestone 4：`@okashi/dictionary` 源语种隔离与设置接口

- **目标文件**：
  - `packages/dictionary/src/store.ts`、`packages/dictionary/tests/*`
  - `apps/desktop/src/main/services/dictionaryService.ts`
  - `apps/desktop/src/main/handlers/dictionaryHandlers.ts`
  - `apps/desktop/src/main/server/apiServer.ts`
- **工作内容**：
  1. `DictionaryStore.lookup` 支持 `{ sourceLanguage }` 过滤（精准匹配归一化语种或 `source_language` 为空/通用），新增 `setSourceLanguage(id, sourceLanguage)`。
  2. `/api/word-detail` 透传 `?lang=`；新增 `PATCH /api/dictionaries/:id/language` 端点。
- **验证**：`pnpm --filter @okashi/dictionary typecheck && pnpm --filter @okashi/dictionary test`。

### Milestone 5：`@okashi/indexer` & `@okashi/search` 四语物化、查询与召回回归

- **目标文件**：
  - `packages/indexer/src/batchWriter.ts`、`packages/indexer/src/wordStats.ts`
  - `packages/search/src/wordStats.ts`
  - `packages/indexer/tests/*`、`packages/search/tests/*`、`tests/check-search-recall.mjs`
- **工作内容**：
  1. 升阶 `LINE_TOKEN_KEY_PREFIX`，清理旧的 `ko/zh` search-only 注释与测试断言。
  2. `indexer/wordStats.ts` 与 `search/wordStats.ts` 全面支持 `ja / en / zh / ko` 四语物化与查询，移除二元 `lang === 'en' ? 'en' : 'ja'` 假定。
  3. 在 `@okashi/search` 与 `tests/` 中新增中文（含繁简、Jieba 词卡）与韩语（`만나다 ↔ 만났습니다`、`사랑하다 ↔ 사랑했어요`）双向召回回归测试，并复核 `pnpm check:search-recall`。
- **验证**：`pnpm --filter @okashi/indexer test && pnpm --filter @okashi/search test && pnpm check:search-recall`。

### Milestone 6：Desktop Main（TTS / Anki / LineTokens / SongLines / WordStats）

- **目标文件**：
  - `apps/desktop/src/shared/types/tts.ts`、`wordStats.ts`、`tokenization.ts`
  - `apps/desktop/src/main/services/workspaceConfig.ts`、`ttsService.ts`、`lineTokenLookup.ts`、`metadataRomaji.ts`、`songLibraryService.ts`、`ankiService.ts`
  - `apps/desktop/src/main/usecases/wordStats.ts`
  - `apps/desktop/tests/*`
- **工作内容**：
  1. 扩展 `TTS_LANGUAGES` 至四语，接入 `zh-` / `ko-` Edge TTS（默认 `zh-CN-XiaoxiaoNeural` / `ko-KR-SunHiNeural`）。
  2. 放开 `lineTokenLookup`、`metadataRomaji`、`songLibraryService` 对 `zh / ko` 的学习与注音/罗马音投影；核实中文 ruby、韩语罗马音与单词朗读文本（`surface`）。
  3. `ankiService` 与弹窗逻辑对齐：中文 `Reading = 带声调拼音`，韩语 `Reading = ''`。
  4. `usecases/wordStats.ts` 放开 `zh / ko` 检验与初声过滤。
- **验证**：桌面端主进程相关单测与 `pnpm --filter @okashi/desktop typecheck`。

### Milestone 7：Desktop Renderer（分词展示 / 词典隔离 / 词频 / 语音 / 设置）

- **目标文件**：
  - `apps/desktop/src/renderer/utils/tokenDisplay.ts`
  - `apps/desktop/src/renderer/composables/useWordDetailPopup.ts`、`useDictionaries.ts`、`useWordStats.ts`、`useDerivedDataRefresh.ts`
  - `apps/desktop/src/renderer/components/TokenizationPanel.vue`、`ParagraphTokenizationView.vue`、`LyricsDisplayPanel.vue`、`LyricsMetadataPanel.vue`、`SongHitsCard.vue`、`WordDetailPopup.vue`、`WordStatsInitialPicker.vue`、`TtsSettingsPanel.vue`、`DictionaryManager.vue`、`TokenizerDictionaryPanel.vue`
  - `apps/desktop/src/renderer/views/WordStatsView.vue`、`SettingsVoiceSection.vue`
- **工作内容**：
  1. `tokenDisplay.ts` 新增学习面友好的 `zh / ko` 中文词性短标签映射（`TokenizerView` 与原生 tooltip 保留原始标签）、扩充 `SYMBOL_POS_PATTERN`、开放 `showBaseForm` 给 `zh / ko`。
  2. `useWordDetailPopup` 查询透传 `lang: token.lang`；`DictionaryManager.vue` 增加每本词典的「源语种」下拉设置。
  3. 词频页开放四语切换与 `zh A–Z` / `ko 14 初声` 筛选器，添加 `cc-cedict` 实词提示；语音设置页开放四语切换；`TokenizerDictionaryPanel` 清理「仅词汇搜索」文案。
  4. 清理所有中韩「不支持学习」的空态/降级死代码。
- **验证**：`pnpm --filter @okashi/desktop typecheck`、`pnpm --filter @okashi/desktop test`。

### Milestone 8：全仓收尾、文档同步与质量门禁

- **工作内容**：
  1. 更新 `.trellis/spec/frontend/token-learning-surface.md` 为四语契约。
  2. 写入新版本 `change-log/`（按 `AGENTS.md` 行为变化升次版本）。
  3. 运行全仓门禁：`pnpm build`、`pnpm typecheck`、`pnpm test`、`pnpm check`（含 `lint` / `format:check` / `check:architecture` / `check:agents-budget`）、`pnpm check:search-recall`、`pnpm check:playback-interlude`、`pnpm --filter @okashi/desktop build`。
  4. 清理任何临时校验产物或豁免注解，完成桌面端冒烟验证后执行 Trellis Phase 3 归档。
