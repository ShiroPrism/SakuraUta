# 死代码清理、零历史兼容收口与第二真相收敛（Child 2 Implement）

> 前置条件：必须在 `11-27-audit-1-deps-packaging-scripts` 完成之后执行。

## 实施清单

- [x] **1. 收敛四处「第二真相」至 `@okashi/core` 与 `httpBody.ts`**
  - [x] 在 `packages/core` 新增浏览器安全 `parseSongIdFallback`，并把 `WordStatsPosFilter`、`WordStatsSort` 迁入 `@okashi/core` 根导出。
  - [x] 在 `packages/core/src/workspace-settings.ts` 新增 `findWorkspaceRootSync` / `resolveWorkspaceRootSync`（支持 `OKASHI_APP_ROOT` → `pnpm-workspace.yaml`），迁移 `cli.ts`、`dict-paths.ts`、`workspaceConfig.ts`（桌面端保留 `app.isPackaged` 分支）。
  - [x] 迁移 `songLibraryService.ts`、`renderer/utils/songId.ts`、`useSongList.ts`、`packages/search/src/index.ts`、`shared/types/wordStats.ts` 消费上述单一来源。
  - [x] 升级 `apps/desktop/src/main/handlers/httpBody.ts`（默认 8 MB 上限），删除 `readJsonBody.ts` 并迁移 `queryHandlers.ts`、`lyricsTimelineHandlers.ts` 与 `apiServer.ts:679` 内联读取（返回 413/400）。
  - [x] 为新增的 `@okashi/core` 导出补充单元测试。

- [x] **2. 清除 A 类死代码（11 项）与闲置 UI 组件（14 文件）**
  - [x] 删除死 IPC `getAppInfo`/`get-app-info`（`main/index.ts`、`preload.ts`、`env.d.ts`）及 `tests/check-architecture.mjs:80` 白名单中的 `getAppInfo`。
  - [x] 删除 `GET /api/audio-path`、`GET /api/video-path`、`GET /api/song-stats`（`mediaHandlers.ts`、`apiServer.ts`、同步清理 `external-youtube-handlers.test.mjs`）。
  - [x] 删除 `closeVideoReadOnlyDbs`、`closeReadOnlyDbs` 包装，`apiServer.ts` 改调一次 `closeIndexReadDbs()`。
  - [x] 删除 14 处零调用导出及 `packages/nlp/src/en-tokenizer.ts`（更新 `english-analyzer.test.ts`、`lindera.test.ts`、`corpus-revision.test.mts`、`grammar-panel.test.mjs`）。
  - [x] 删除 `App.vue` 5 个死 `--ok-*` CSS 兼容别名、renderer 死 `landingProgress`/`landingResults`、死 `markRemoteDownloaded`/`markRemoteTrackDownloadedRow`、旧单目录 `SqliteIndexerOptions` 与 `normalizeScanArgs` 重载。
  - [x] 删除 `components/ui/{badge,card,scroll-area,separator}/` 及 `DialogTrigger.vue`、`PopoverAnchor.vue`、`PopoverClose.vue`、`TabsContent.vue` 与各自 `index.ts` 导出。

- [x] **3. 按零历史兼容基线清理 B 类迁移代码 & 修复质量隐患**
  - [x] 把 `meta_title`/`meta_artist`/`meta_album`/`meta_has_cover` 合入 `packages/indexer/src/index.ts` `CREATE TABLE song_state` DDL；删除 `ensureSchema` 内 13 个 `ALTER TABLE` 分支与 `remote.ts` `ensureColumn`。
  - [x] 删除 `packages/core/src/schema-migration.ts`、`core/src/index.ts` 导出、`indexDb.ts` & `indexer` 调用及 `packages/indexer/tests/schema-identifiers.test.ts`。
  - [x] 简化 `indexDb.ts`（删除 `ensureSongMetadataColumns`/`ensureRemoteTrackColumns`/`ensureSchemaConverged` 迁移），清除 5 处服务中散落的 `PRAGMA table_info`/`hasColumn` 兜底。
  - [x] 移除 `remote_tracks.local_song_id` 列及全部读侧守卫（同步更新测试）。
  - [x] 清除 `legacyNavToPath`、单目录 settings 迁移、`LEGACY_ANKI_NOTE_TYPE`、`workspaceConfig` flat TTS 迁移、`OKASHI_LIBRARY_DIR`、renderer 旧 main 防御分支（确保对应测试夹具字段完整）。
  - [x] 修复 `packages/search/src/index.ts:401,450,829,874` 为 `{ readonly: true }`；修复 `scripts/probe-36-min-window-size.mjs`（加 `/playlists`）与 `apps/desktop/tests/manual-anki-e2e.mjs`（默认输出 `os.tmpdir()`）。

- [x] **4. 批次验证**
  - [x] `pnpm build && pnpm check`
  - [x] `pnpm test && pnpm check:renderer && pnpm check:corpus-revision`
  - [x] `pnpm check:search-recall && pnpm check:theme-tokens && pnpm check:prototype-pages`
  - [x] `pnpm --filter @okashi/desktop build`
