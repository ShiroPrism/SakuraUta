# 英语完整学习面与逐语言 TTS — 执行计划

## 实施状态（2026-11-17）

- 已完成：Core 常量拆分、搜索原文空格渲染、逐语言 TTS（ja/en）、全局 Anki + 内置卡组选择、英语词频、歌词元信息语言、Yomitan 空释义过滤。
- 已通过：`pnpm typecheck`、`pnpm test`、`pnpm --filter @okashi/desktop test:renderer`（511 pass / 0 fail / 1 skip）、`pnpm --filter @okashi/desktop build`、`pnpm check:architecture`、`pnpm check:search-recall`、`pnpm check:agents-budget`。
- 待实机：AnkiConnect 未运行，真实英语 / 5mdld 出卡未验证；已由单测与手动 payload 覆盖，验收时不得写成已通过。

## 0. 开工前

- [ ] 读 `apps/desktop/AGENTS.md`、`packages/AGENTS.md`、`.trellis/spec/frontend/token-learning-surface.md`、`.agents/skills/project-verify/references/{desktop-tts,desktop-anki,desktop-search,packages}.md`。
- [ ] 记录基线：`git status`、`pnpm typecheck`、`pnpm test`（若时间允许；失败先记录，不顺手修无关问题）。
- [ ] 确认当前曲库已有 `lang='en'` token；若没有，准备一次临时夹具或全库重建。

## 1. Core 边界

- [ ] `packages/core/src/nlp-scope.ts`：删除 `FULL_LEARNING_NLP_LANGUAGE`，增加 `FULL_LEARNING_NLP_LANGUAGES`、`DEFAULT_ROUTE_LANGUAGE`、`JAPANESE_READING_LANGUAGE` 与 `isFullLearningNlpLanguage`。
- [ ] `packages/core/src/index.ts` 同步导出。
- [ ] `packages/core/tests/nlp-scope.test.ts` 更新：完整学习面 ja/en；默认路由 / 日语读音仍 ja。
- [ ] `packages/indexer/src/index.ts`：所有“默认路由 / 兜底 token”用法改 `DEFAULT_ROUTE_LANGUAGE`。
- [ ] `apps/desktop/src/main/services/metadataRomaji.ts`：改 `JAPANESE_READING_LANGUAGE`。
- [ ] `apps/desktop/src/main/services/songLibraryService.ts`：ruby / romaji / 日语行分析改 `JAPANESE_READING_LANGUAGE`；学习 token 读路径按需使用完整学习面集合。
- [ ] `packages/search/src/index.ts`：去掉对单数常量的导入；词频后续单独改。
- [ ] 全局 `rg "FULL_LEARNING_NLP_LANGUAGE"` 清零（除文档历史记录）。

## 2. 搜索空格修复（独立小步，先可验证）

- [ ] `apps/desktop/src/renderer/utils/searchHighlight.ts` 增加 `buildTokenHighlightSegments`。
- [ ] `apps/desktop/src/renderer/components/SongHitsCard.vue` 词汇命中分支改用原文 + token 高亮。
- [ ] 更新/新增 `apps/desktop/tests/search-highlight.test.mjs`：
  - 英语 `Your kindness I'd yet to learn` 保留空格，`learn` 高亮；
  - 重复词只高亮对应位置；
  - 日语原文标点保留；
- [ ] `pnpm --filter @okashi/desktop build` 或最小 renderer 测试通过。

## 3. TTS

### 3.1 packages/tts

- [ ] `edge-client.ts`：`listVoices(localePrefix)`、locale 缓存、`toEdgeVoices` 过滤、`cleanEdgeVoiceName` 通用化、`createDefaultTts` 从 ShortName 推导 locale。
- [ ] `edge-tts-engine.ts`：构造 localePrefix / group；`listVoices` 按 locale 返回；英语 group 用 locale。
- [ ] `packages/tts/tests/edge-client.test.ts` / `edge-tts-engine.test.ts`：ja-JP 与 en-* 过滤、locale 派生、缓存隔离。

### 3.2 共享契约与设置

- [ ] `apps/desktop/src/shared/types/tts.ts` 改为 `TtsLanguage` + `languages` 结构；更新所有注释。
- [ ] `workspaceConfig.ts`：归一化 / 迁移 / patch 合并 / 英语 engine 限制。
- [ ] `settingsHandlers.ts`：新 patch 形状校验；英语 voicevox 400；未知键 400。
- [ ] `useSettings.ts`：默认值与 `normalizeTtsSettings` 同步。
- [ ] `useUiPreferences.ts` / `App.vue`：TTS 设置仍走 `/api/settings`，不需要 localStorage 新增。

### 3.3 主进程服务 / HTTP

- [ ] `ttsService.ts`：per-language edge engines；`getEngines/getStatus/listVoices/speak` 接收 `lang`；声音 / 语速按语言；VOICEVOX 仅 ja。
- [ ] `ttsHandlers.ts`：`lang` 解析与 400；speak body `lang`；context 签名更新。
- [ ] `apiServer.ts` 接线更新。

### 3.4 Renderer

- [ ] `useTtsEngine.ts`：接收 language ref，所有请求带 `lang`。
- [ ] `useTtsPlayer.ts`：per-language offline、`speak` / `speakLines` / `requestSpeech` / `refreshEngineState` 增加 `lang`；队列保存 `queueLanguage`。
- [ ] `TtsSettingsPanel.vue`：语言 Tab、按语言引擎 / 声音 / 语速、共享端口与缓存。
- [ ] `WordDetailPopup.vue`：英语显示单词 / 词条 TTS；按 token lang 传参；不显示 ko/zh。
- [ ] `TokenizationPanel.vue`：按 `lineTokens.language` 显示整句 TTS，移除 `!isEnglishLine` 隐藏。
- [ ] `LyricsMetadataPanel.vue`：按 entry language 显示逐行 / 所选 TTS；传 lang。
- [ ] `TokenizerView.vue`：按结果语言显示 TTS；传 lang。
- [ ] 所有引擎离线 tooltip 改成语言中性。

### 3.5 CLI

- [ ] `packages/cli/src/cli.ts`：`tts --lang ja|en`；读新 settings 结构；英语 voicevox 报错。
- [ ] CLI 帮助文案更新。

## 4. Anki

### 4.1 共享契约

- [ ] `apps/desktop/src/shared/types/anki.ts`：删除 `AnkiLearningLanguage` 与 payload / target `lang`。
- [ ] `ankiHandlers.ts`：移除 `lang` 校验；payload 透传。
- [ ] `useAnki.toPlainAnkiPayload` 移除 `lang`。

### 4.2 主进程 profile / service

- [ ] `ankiProfileService.ts`：`getBuiltinProfiles()` 返回全部内置 profile；`matchProfile` / `findBuiltinProfileForFields` 移除语言过滤；`profile.language` 仅作元数据。
- [ ] `ankiService.ts`：`discoverEggrollsModel(url, override)` 按字段发现任意内置 profile；移除英语特例与语言校验；目标 profile 决定格式。
- [ ] `apps/desktop/tests/anki-note-type.test.mjs` / `anki-profile.test.mjs`：覆盖多内置 profile 选择、英语通用映射、日语 5mdld 回归。

### 4.3 Renderer 设置与弹窗

- [ ] `useSettings.ts`：恢复单一 `ankiDeckName` / `ankiNoteType`。
- [ ] `useUiPreferences.ts`：恢复单一全局 Anki 键，删除 per-language 键。
- [ ] `useAnkiProfileSettings.ts`：移除 `language` 参数与按语言 storage key；`profileOptions` 列出全部内置 + 自定义；新增选择内置卡组时应用 defaultDeck / noteType / profile 的行为。
- [ ] `App.vue`：只创建一个 `ankiProfileSettings`；Anki 弹窗使用全局牌组 / 笔记类型 / profile。
- [ ] `SettingsAnkiSection.vue`：移除语言 Tab；单面板；“内置卡组”选择放在目标区。
- [ ] `AnkiCardDialog.vue`：移除 `lang`；默认牌组不再硬编码。
- [ ] `SongHitsCard.vue`：Anki 入口按完整学习面判断；target 不带 `lang`。
- [ ] `useWordDetailPopup.ts`：`canCreateCard` 按完整学习面；target 不带 `lang`。
- [ ] `SearchResultsPanel` / `PlaybackQueueList` / `NowPlayingOverlay` / `LyricsDisplayPanel` / `LyricsMetadataPanel` 的 callback 类型同步。

## 5. 词频

- [ ] `packages/core/src/pos-taxonomy.ts`：增加英语实词 / 名词集合与 `WORD_STATS_POS_HEADS`；英语 content 去掉 PRON/NUM；更新 core 测试。
- [ ] `packages/search/src/index.ts`：
  - `WordStatsLanguage` / `WordStatsOptions.lang` / `WordStatEntry.lang`；
  - `WORD_STATS_POS_CONDITIONS` 按语言；
  - SQL `lang = ?`；
  - 英语 reading 为空；
  - 测试：英语 content/noun/verb/adjective/adverb/all、PRON/NUM 排除、语言隔离。
- [ ] `apps/desktop/src/shared/types/wordStats.ts`：`lang` query / entry。
- [ ] `apps/desktop/src/main/usecases/wordStats.ts`：`resolveWordStatsLang`；英语 reading/romaji 空。
- [ ] `queryHandlers.ts`：解析 `lang`；GET/POST 都支持；非法回落 ja。
- [ ] `useWordStats.ts`：language ref、缓存签名、loadMore、openWordDetail。
- [ ] `useDerivedDataRefresh.ts` / `useViewBindings.ts` / `App.vue`：透传 language 与 setter。
- [ ] `WordStatsView.vue`：语言 Select、动态列、英语隐藏 reading/romaji、骨架适配。
- [ ] `WordStatRow.vue`：条件列；POS 徽标兼容 UPOS。
- [ ] `apps/desktop/tests/word-stats-*.test.mjs` 更新。

## 6. 歌词元信息语言

- [ ] `songLibraryService.getLyricsMetadata` 为每个 entry 补 `language`（`detectSongPrimaryLanguage` + `detectLanguage`）。
- [ ] `mediaHandlers.ts` 的 `LyricsMetadataResponse.entries` 加 `language`。
- [ ] `useLyricsMetadata.ts` 类型同步。
- [ ] `LyricsMetadataPanel.vue` 用 `entry.language` 控制 TTS 入口。

## 7. 文档与版本

- [ ] `docs/adr/0064-english-full-learning-surface.md`：记录本决策与被否决方案。
- [ ] `docs/adr/0063-english-token-learning-and-lemma-search.md`：在后果处加“后续由 ADR-0064 扩展”注记。
- [ ] `CONTEXT.md` / `docs/glossary.md`：完整学习面 ja/en、逐语言 TTS、词频语言、英语 Anki 通用映射。
- [ ] `.trellis/spec/frontend/token-learning-surface.md`：更新契约与测试表。
- [ ] `packages/search/README.md`、`apps/desktop/AGENTS.md` 中英语隐藏 TTS/Anki 的过期表述。
- [ ] `change-log/0.75.0.md`；root / `apps/desktop/package.json` 版本 0.75.0。

## 8. 验证

### 8.1 包级

- [ ] `pnpm typecheck`
- [ ] `pnpm test`
- [ ] `pnpm check:architecture`
- [ ] `pnpm check:search-recall`（词频 / 常量改动，确认召回未变）
- [ ] `pnpm check:agents-budget`（若改 AGENTS）

### 8.2 桌面构建与 renderer

- [ ] `pnpm --filter @okashi/desktop build`
- [ ] 搜索空格回归测试（新增 `search-highlight` 用例）
- [ ] `pnpm check:renderer`（若脚本存在）

### 8.3 实机冒烟（桌面）

- [ ] 启动桌面端；搜索 `learn`，确认英语句子空格 / 标点 / 高亮正确。
- [ ] 打开英语词卡，点单词朗读与词条朗读；确认使用英语 edge 声音。
- [ ] 播放英语歌词，打开播放面板分词页签，确认整句朗读可用。
- [ ] 设置 → 语音：切换日语 / 英语；日语显示 edge + VOICEVOX，英语只有 edge；分别保存声音 / 语速；重进设置页仍保持。
- [ ] 设置 → 语音：日语 VOICEVOX 未启动时，英语 edge 按钮仍可用；日语按钮按状态置灰。
- [ ] 设置 → Anki：选择内置卡组或自定义映射，保存后从英语搜索命中制卡（Anki 可用时）。
- [ ] 词频页：切换英语；确认无读音 / 罗马音列，`PRON` / `NUM` 不在实词榜；点击词条可打开详情并朗读。
- [ ] 词频 `scope=media` 播放英语歌，确认统计为该歌；切歌后旧数据不残留。
- [ ] 日语既有 TTS / Anki / 词频回归：词卡朗读、5mdld 制卡、日语词频榜。
- [ ] 中韩词卡仍不显示 TTS / Anki；中韩词频不在英语 / 日语榜中混入。

### 8.4 CLI / 索引

- [ ] `pnpm dev:cli -- tts "Hello world" --lang en --out <tmp>`（edge 可用时）。
- [ ] `pnpm dev:cli -- tts "こんにちは" --lang ja`（VOICEVOX 或 edge 按设置）。
- [ ] 若曲库建于 0.74 之前，执行一次重建并确认 `lyric_tokens.lang='en'`。

### 8.5 已知不可验证项

- [ ] AnkiConnect 未运行时，英语制卡只能做单测 + 手动 E2E 记录 blocked；不得用假成功代替。
- [ ] edge-tts 端点受网络 / 限流影响；失败时记录错误文案，不静默回退。

## 9. 收尾

- [ ] 删除临时调试代码 / 临时夹具；确认无 `outputs/` 式目录。
- [ ] `git diff` 自查：无无关重构、无第二实现、无 schema 变更。
- [ ] 按 Trellis 流程提交；提交前汇总验证证据与 blocked 项。
