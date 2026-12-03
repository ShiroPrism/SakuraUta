# Phase 1 实施清单：全仓文案治理、精简与术语归一化

> 状态前置：审阅本清单并运行 `python ./.trellis/scripts/task.py start` 激活本任务后再开始修改代码。

## 执行批次

### Batch A — 缺陷修复、Walküre 彩蛋与死文案清理
1. 新增 `apps/desktop/src/renderer/utils/brandSlogan.ts`，实现 5 条 Walküre 语录（含人物主题色与角色名）及会话级随机抽取。
2. 更新 `apps/desktop/src/renderer/index.html`（`lang="zh-CN"`）、`App.vue`（写入 `document.title`）与 `components/navigation/SidebarNav.vue`（渲染主题色副标题与角色 `title`）。
3. 修复事实/逻辑 bug：
   - `components/playlists/OnlinePlaylistLinkImport.vue`（删除过时下载说明）；
   - `components/TtsSettingsPanel.vue`（四语在线声音标签映射）与 `main/handlers/ttsHandlers.ts`（`TTS_LANGUAGES` 校验提示）；
   - 清除 `SettingsLibrarySection.vue` 与 `GrammarSidecarPanel.vue` 中的裸 Markdown 反引号 `` `.suta` ``。
4. 修复 `useDictionaries.ts`、`useSettings.ts`、`useSearchHitContext.ts`、`usePlaybackOrchestrator.ts` 的 10 处双前缀错误拼接；清理 5 处已退场浏览器模式提示与确认零消费的死代码（`importRows.ts`、`remoteAudioLabel`、`apiClient.ts` 未用方法、`useTokenization.ts` 死 `catch`）。

### Batch B — 设置、曲库、Anki、TTS、WebDAV 与歌单区域文案精简与归一
1. 精简 `SettingsLibrarySection.vue`、`SettingsGeneralSection.vue`、`SettingsDictionarySection.vue`、`SettingsVoiceSection.vue`、`SettingsAnkiSection.vue`，删除同屏车轱辘话与自明废话，清除内部技术术语（`扫描根`/`根目录`/`相对基名`/`相对电平`/`schema 回填`/`索引行`等）。
2. 收口 `WebDavConnectionsPanel.vue`、`LibrarySaveBar.vue`、`DirectoryRootList.vue`、`FolderTreePanel.vue`、`SongListPanel.vue`、`PlaylistListPanel.vue`、`PlaylistView.vue` 及 `playlists/*` 弹窗文案；统一网易云 VIP 判定与账号文案，清除左右栏重复空态。
3. 精简 `AnkiSettingsPanel.vue`、`AnkiFieldConfigDialog.vue`、`AnkiCardDialog.vue`、`TtsSettingsPanel.vue`、`TtsVoicePicker.vue`、`DictionaryManager.vue`、`TokenizerDictionaryPanel.vue`、`RemoveDictionaryDialog.vue`；统一文件大小与计数单位、加载态 `…` 与空态标点。

### Batch C — 播放、歌词、分词、语法、搜索与词频统计区域归一
1. 统一 `router.ts` 与 `useAppNavigation.ts` 单一导航标题（侧栏 `分词调试`）；统一 `PlayerControls.vue` 按队列模式切换 `上一句/下一句` vs `上一首/下一首`。
2. 统一 `NowPlayingOverlay.vue`、`PlaybackQueueList.vue`、`LyricsDisplayPanel.vue`（移除 `TIME`/`ON`）、`LyricsMetadataPanel.vue`（本地化复制头标签、去掉无用空行与 `当前`/`时间轴歌词` 冲突）、`LyricsTimelineEditBar.vue`、`VideoPlaybackPanel.vue`、`WordDetailPopup.vue`（统一 `词典形`、`精确匹配` 徽标）。
3. 精简 `utils/grammarPanel.ts`、`GrammarSidecarPanel.vue`、`GrammarBlockListPanel.vue`、`GrammarBlockDetailPanel.vue`；合并 `tokenDisplay.ts` 与 `grammarPanel.ts` 重复词性表。
4. 规范 `SearchView.vue`、`SearchInputHistoryPanel.vue`、`SearchResultsPanel.vue`、`WordStatsView.vue`、`TokenizationPanel.vue`、`ParagraphTokenizationView.vue`、`TokenizerView.vue`（移除 `pnpm fetch:dicts` 等工程输出，**完整保留特制日语梗占位/样例**）。

### Batch D — 后端与核心包过期/泄密文案收口 + 测试同步
1. 收口 `packages/nlp/src/dict-catalog.ts` 7 条技术黑话描述、`packages/music-import/src/online-runner.ts` 无时间轴提示、`main/services/ttsService.ts` 与 `useTtsEngine.ts` 重复标签及 `main/services/ankiService.ts` 冗余拼装提示。
2. 同步更新受影响测试（包含 `apps/desktop/tests/*.test.mjs`、`tests/check-*.mjs` 如涉及），确保零遗漏。

## 验证命令

```bash
pnpm --filter @okashi/desktop typecheck
pnpm --filter @okashi/desktop test
pnpm check:architecture
pnpm check:prototype-pages
pnpm lint
pnpm format:check
```

## 回滚点

- 建议按 Batch A → B → C → D 逐批运行 `pnpm --filter @okashi/desktop test` 与 `pnpm check:architecture`，任一批出现跨包行为回归可独立还原该批变更。
