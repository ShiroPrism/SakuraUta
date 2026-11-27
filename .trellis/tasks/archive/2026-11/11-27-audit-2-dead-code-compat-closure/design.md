# 死代码清理、零历史兼容收口与第二真相收敛（Child 2 Design）

## 1. A 类死代码清理清单（11 项）

1. **死 IPC `getAppInfo` / `'get-app-info'`**：
   - 删除 `apps/desktop/src/main/index.ts:243-246`、`preload.ts:10-12`、`renderer/env.d.ts:13-16`；
   - 同步更新 `tests/check-architecture.mjs:80`（从 `ipc-native-surface-only` 白名单移除 `|getAppInfo\b` 并更新对应夹具用例）。
2. **3 个死 HTTP 路由**（`apps/desktop/src/main/handlers/mediaHandlers.ts` & `server/apiServer.ts`）：
   - 删除 `GET /api/audio-path`（`mediaHandlers.ts:15-38`）、`GET /api/video-path`（`mediaHandlers.ts:138-161`）、`GET /api/song-stats`（`mediaHandlers.ts:603-692`，同步清理 `external-youtube-handlers.test.mjs` 中对该死路由的测试）；直接清除 handler 内的 `openIndexReadOnce` 与 `music-metadata` 越界调用。
3. **重复关闭包装**：删除 `videoResolver.ts:21-23`（`closeVideoReadOnlyDbs`）与 `fileResolver.ts:182-184`（`closeReadOnlyDbs`），`apiServer.ts:768-769` 改为单次调用 `closeIndexReadDbs()`。
4. **14 处零生产调用导出 / 文件**：
   - `packages/music-import`：`METING_MIN_INTERVAL_MS`（`providers/meting.ts` & `index.ts`）、`downloadFiles`（`downloader.ts:138` & `index.ts`）、`SOURCE_CHANNEL_LABELS`（`types.ts:192`）；
   - `packages/nlp`：删除 `src/en-tokenizer.ts` 及 `index.ts` 的 `tokenizeEnglish` 导出（更新 `english-analyzer.test.ts`、`lindera.test.ts` 改调 `analyzeEnglish`）；删除 `buildRomajiText`（`romaji.ts:193` & `index.ts`）；
   - `packages/search`：删除 `StubSearchService`（`index.ts:1214-1234`）；
   - `packages/indexer`：删除 `StubIndexer`（`index.ts:2266`）与 `providerOfRemoteSongId`（`remote.ts:540`）；
   - `packages/lyric-parser`：删除 `parseLrc`（`lrc.ts:61` & `index.ts`）；
   - `apps/desktop`：删除 `applyCorpusRevision`（`useLibraryRevision.ts:82-97`，更新 `corpus-revision.test.mts` / `grammar-panel.test.mjs`）、`getSearchService`（`searchRuntime.ts:36`）、`resolveWordStatsPosFilter`（`usecases/wordStats.ts:30`）、`apiPut`（`utils/apiClient.ts:117`）、`platformLabelOf`（`importRows.ts:203`）。
5. **5 个死 CSS 兼容别名**（`apps/desktop/src/renderer/App.vue:1742-1770,1814`）：删除 `--ok-shell-border`、`--ok-shell-divider`、`--ok-entry-card-bg`（暗/亮两处）、`--ok-badge-accent-bg`、`--ok-context-menu-bg`。
6. **Renderer 死 `landing` 接线**：删除 `useImport.ts` 的 `landingProgress`、`importRows.ts` 的 `landingStatus`/`landingResults`/`landingByKey`、`OnlinePlaylistLinkImport.vue:116` 的 `landingResults: []` 传参。
7. **死写路径 `markRemoteDownloaded`**：删除 `packages/indexer/src/index.ts:2091-2123` 与 `packages/indexer/src/remote.ts:520-530`（`remote-project.test.ts` 同步移除相关历史测试用例）。
8. **旧单目录索引选项**：删除 `SqliteIndexerOptions` 的 `libraryDir`/`audioDir`/`lyricsDir`（`indexer/src/index.ts`）与 `normalizeScanArgs` 单目录重载（`indexer/src/scanner.ts`），单测夹具统一传 `audioDirs`/`lyricsDirs` 数组。
9. **闲置 shadcn UI 原语（14 文件）**：删除 `components/ui/{badge,card,scroll-area,separator}/` 全目录，及 `DialogTrigger.vue`、`PopoverAnchor.vue`、`PopoverClose.vue`、`TabsContent.vue` 并更新各自 `index.ts`。

## 2. B 类零历史兼容收口设计（Q2 A）

1. **`indexer` DDL 合入 `meta_*` 并清理补列逻辑**：
   - `packages/indexer/src/index.ts` `CREATE TABLE song_state` 增加 `meta_title TEXT`、`meta_artist TEXT`、`meta_album TEXT`、`meta_has_cover INTEGER DEFAULT 0`；
   - 删除 `ensureSchema` 内 `PRAGMA table_info(song_state)` 13 次 `ALTER TABLE` 历史补列分支（索引 `idx_song_state_*` 保留）及 `packages/indexer/src/remote.ts` 的 `ensureColumn` / `ensureColumn(db, 'remote_tracks', 'source_channel', 'TEXT')`（`CREATE TABLE remote_tracks` 已含该列）。
2. **移除 `schema-migration.ts`**：
   - 删除 `packages/core/src/schema-migration.ts` 及 `packages/core/src/index.ts` 导出；
   - 移除 `indexer/src/index.ts:1749` 与 `indexDb.ts:113` 的 `migrateIndexSchemaIdentifiers` 调用；
   - 删除 `packages/indexer/tests/schema-identifiers.test.ts`（其专测已删的改名迁移）。
3. **简化 `indexDb.ts` 与清除 5 处散落 `PRAGMA table_info`**：
   - `apps/desktop/src/main/services/indexDb.ts`：删除 `ensureSongMetadataColumns`、`ensureRemoteTrackColumns` 与 `ensureSchemaConverged` 写迁移流程；保留 `openIndexRead`（池化 `{ readonly: true }`）、`openIndexReadOnce`、`openIndexWrite`（应用写 pragma）与 `closeIndexReadDbs`。
   - 删除 `fileResolver.ts`、`videoResolver.ts`、`songLibraryService.ts`、`searchRuntime.ts`、`packages/search/src/index.ts` 中所有 `hasColumn` / `PRAGMA table_info` 探测分支，直接按当前完整 schema 查询。
4. **移除 `remote_tracks.local_song_id` 历史守卫**：
   - 从 `packages/indexer/src/remote.ts`（`CREATE TABLE remote_tracks`、`WHERE local_song_id IS NULL` 等）、`indexer/src/index.ts`、`remoteLibraryService.ts`、`shared/types/remote.ts`、`remotePlaylistDisplay.ts` 彻底移除 `local_song_id` 列及兼容字段，并同步更新关联单测。
5. **移除旧前端/配置/环境变量迁移**：
   - `router.ts`：删除 `legacyNavToPath`；
   - `useUiPreferences.ts`：删除 `audioPath`/`libraryPath`/`useSameLyricsPath`/`lyricsPath` 单目录迁移；
   - `shared/types/anki.ts` + `useUiPreferences.ts` + `ankiService.ts`：删除 `LEGACY_ANKI_NOTE_TYPE`（`'eggrolls-JLPT10k-v3'`）与 `'Okashi'` 旧默认值清洗；
   - `workspaceConfig.ts`：删除平铺 `tts.engineId`/`speed`/`voiceByEngine` → `tts.languages.ja` 迁移；
   - `workspace-settings.ts` & `packages/cli/src/cli.ts`：删除 `OKASHI_LIBRARY_DIR` 回落；
   - `useLibraryRevision.ts` & `useSongList.ts`：移除缺失 `impact`/`tokenRevision`/`roots`/`relativeDir` 的旧 main 进程防御分支（同步检查测试夹具传参完整）。

## 3. 四处「第二真相」收敛与质量修复

1. **`parseSongIdFallback(songId, options?)` 收敛至 `@okashi/core`**：
   - 浏览器安全新模块（如 `packages/core/src/song-id.ts`，从 `core/src/index.ts` 导出）：实现「若 basename 含 `' - '` 则取 basename，否则取整串；按首段 `' - '` 切出 `artist` 与 `title`，空 `artist` 使用 `options?.unknownArtist ?? 'Unknown Artist'`」。
   - `songLibraryService.ts`、`renderer/utils/songId.ts`（传 `unknownArtist: '-'`）、`useSongList.ts` 统一调用该函数。
2. **HTTP JSON Body 读取收敛至 `apps/desktop/src/main/handlers/httpBody.ts`**：
   - 给 `parseJsonBody(req, maxBytes = 8 * 1024 * 1024)` 设默认 8 MB 上限；增设 `parseJsonObjectBody`（非纯对象返回 `null` 或抛错，或提供清晰错误分支）；
   - 删除 `readJsonBody.ts` 并迁移 `queryHandlers.ts` 与 `lyricsTimelineHandlers.ts`；
   - 替换 `apiServer.ts:679-687` 的无上限内联 `req.on('data')`，超限返回 413、非法 JSON 返回 400。
3. **`findWorkspaceRoot` 收敛至 `@okashi/core/workspace-settings`**：
   - 在 `packages/core/src/workspace-settings.ts` 提供 `findWorkspaceRootSync(startDir)` 与 `resolveWorkspaceRootSync(startDir)`（检查 `OKASHI_APP_ROOT` → 上溯 `pnpm-workspace.yaml` → 回退 `startDir`）。
   - `packages/cli/src/cli.ts`、`packages/nlp/src/dict-paths.ts`、`apps/desktop/src/main/services/workspaceConfig.ts`（保留 `electron.app.isPackaged` 优先分支）共用该实现，顺手修复 CLI 忽略 `OKASHI_APP_ROOT` 的缺陷。
4. **`WordStatsPosFilter` / `WordStatsSort` 收敛至 `@okashi/core`**：
   - 移入 `@okashi/core` 根导出；`packages/search/src/index.ts` 与 `apps/desktop/src/shared/types/wordStats.ts` 改为从 `@okashi/core` re-export。
5. **其它质量修复**：
   - `packages/search/src/index.ts:401,450,829,874`：4 处 `new Database(this.dbPath)` 全部加上 `{ readonly: true }`。
   - `scripts/probe-36-min-window-size.mjs:80`：`ROUTES` 补入 `'/playlists'`。
   - `apps/desktop/tests/manual-anki-e2e.mjs:19`：默认报告路径改用 `path.join(os.tmpdir(), 'sakurauta-anki-e2e-report.json')`（仍支持 `ANKI_E2E_EVIDENCE` 覆盖）。
