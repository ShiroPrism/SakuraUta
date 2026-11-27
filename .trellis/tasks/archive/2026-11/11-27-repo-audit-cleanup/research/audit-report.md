# SakuraUta 全仓审计基线报告（2026-11-27）

> 本报告汇总四路只读审计的实测证据（全部经源码、`package.json`、`pnpm-lock.yaml`、`.deploy-app` 与 `app.asar` 核验），作为父任务 `11-27-repo-audit-cleanup` 及 4 个子任务的唯一事实基线。

---

## 一、依赖与打包体积审计

### 1.1 `wanakana` 专项核验（与 Lindera 能力对照）
- **`apps/desktop/package.json:53`（`wanakana@^5.3.1`）**：`apps/desktop/**` 零 import（仅 `songLibraryService.ts:61,68,80` 注释提及），确认冗余。
- **`packages/nlp/package.json:22`（`wanakana@^5.3.1`，508 KB，0 传递依赖）**：不可替代，必须保留。已查 `packages/nlp/node_modules/lindera/index.d.ts`：Lindera 只返回词典片假名读音（`details: string[]`），不提供：
  - `toRomaji`：`packages/nlp/src/romaji.ts:10,13,121,126,154`（滚动歌词逐拍罗马音、分词面板整词长音 `コーヒー→koohii`、`toRomajiFromKana` 导出）；
  - `isJapanese` / `toKana(IMEMode)` / `toHiragana`：`packages/nlp/src/normalize.ts:8,39,44`（搜索词 `kawaii→かわいい` 归一）。

### 1.2 确认无用 / 版本错位依赖
| 依赖 | 位置 | 问题 | 处置 |
| --- | --- | --- | --- |
| `wanakana@^5.3.1` | `apps/desktop/package.json:53` | 桌面端 0 引用 | 删除 |
| `node-edge-tts@1.2.12` | `apps/desktop/package.json:46` vs `packages/tts/package.json:19` (`^1.2.12`) | 桌面端 0 直接引用（只走 `@okashi/tts`），且 `packages/tts` 用 `^` 与 `patches/node-edge-tts@1.2.12.patch` 冲突 | 桌面端删除；`packages/tts` 锁死 `"1.2.12"` |
| `@okashi/core` | `packages/dictionary/package.json:19` | `packages/dictionary/{src,tests}/` 0 引用 | 删除 |
| `concurrently@^8.2.2` | `package.json:74` | 唯一引用 `dev:desktop:browser`（`package.json:23`）调不存在的 `dev:server` | 随 `dev:desktop:browser*` 一起删除 |
| `vue@^3.4.21` / `vite@^5.0.11` | `apps/desktop/package.json` | 低于 `@vueuse/core@14.4.0`（peer `vue@^3.5.0`）与 `@tailwindcss/vite@4.2.1`（peer `vite@^5.2.0`） | 升下限至 `^3.5.0` / `^5.2.0` |
| `typescript` / `tsx` | 根 + `apps/desktop` 重复声明 | 均以 devDependencies 存在；`apps/desktop` `test:renderer` 硬编码 `./node_modules/tsx/dist/cli.mjs` | 评估保留或统一调用方式 |

### 1.3 `app.asar` 体积浪费（v0.82.0 构建实测 `app.asar/node_modules = 95.58 MB`）
1. **误入生产 `dependencies` 的 9 个纯 renderer 包（浪费 39.59 MB / 41.4%）**：
   - `@lucide/vue`（13.78 MB）、`reka-ui`（7.43 MB + `@internationalized/date` 1.12 MB 等）、`vue` + `@vue/compiler-sfc` + `@babel/*`（~11.6 MB）、`tailwind-merge`（0.84 MB）、`@vueuse/core`（0.68 MB）、`vue-router`（0.63 MB）、`clsx`、`class-variance-authority`、`tw-animate-css`（纯构建期 CSS）。
   - `main/**` 与 `preload/**` 对以上 9 包 **0 引用**；renderer 已打入 2.00 MB 的 `out/renderer/`。移入 `devDependencies` 立减 ~39.59 MB。
2. **`fluent-ffmpeg@^2.1.3` + `@types/fluent-ffmpeg@^2.1.28`（浪费 11.74 MB）**：
   - 仅 `apps/desktop/src/main/services/ankiService.ts:4,294-311` 一处调用系统 `ffmpeg` 切片；包内 `coverage/` 即占 11.26 MB 且上游已归档停更。替换为 `ffmpegSlicer.ts`（`execFile('ffmpeg', ...)`）再减 ~11.74 MB。
3. **保留但备忘的重型运行时依赖**：`better-sqlite3`（26.11 MB，含 `deps/` 9.78 MB）、`youtubei.js@18.3.0`（15.65 MB，含 `bundle/` 12.15 MB）、`wink-nlp` + `wink-eng-lite-web-model` + `node-lemmatizer`（6.68 MB，角色正交）。
4. **边界检查**：`packages/*` 对 Electron/UI **0 违规**；`apps/desktop/src/**` 对 `@okashi/cli` **0 引用**。

---

## 二、架构边界、死代码与历史兼容代码审计

### 2.1 门禁基线与漏洞
- 当前 `pnpm check:architecture` 8 条门禁全过（`violations=0, exemptions=0`），代码清理标记（`TODO`/`FIXME`/`HACK`/`@ts-ignore`）0 处，`eslint-disable` 仅 1 处合理用法（`packages/music-import/src/naming.ts:21`）。
- **漏洞**：`handler-no-db`（`tests/check-architecture.mjs:87-92`）只检测 `better-sqlite3`，放过了 `apps/desktop/src/main/handlers/mediaHandlers.ts:10,634-670` 通过 `openIndexReadOnce` 直查 `song_state` 并调用 `music-metadata`。

### 2.2 A 类：确认死代码（11 项）
1. 死 IPC：`window.okashi.getAppInfo()` / `'get-app-info'`（`main/index.ts:243-246`、`preload.ts:10-12`、`renderer/env.d.ts:13-16`、`tests/check-architecture.mjs:80`）。
2. 3 个死 HTTP 路由：`GET /api/audio-path`（`mediaHandlers.ts:15-38`）、`GET /api/video-path`（`mediaHandlers.ts:138-161`）、`GET /api/song-stats`（`mediaHandlers.ts:603-692`，含越界 SQL）。
3. 重复关闭包装：`videoResolver.ts:21-23`（`closeVideoReadOnlyDbs`）与 `fileResolver.ts:182-184`（`closeReadOnlyDbs`），在 `apiServer.ts:768-769` 连续调两次 `closeIndexReadDbs()`。
4. 14 处 0 生产调用导出/模块：`METING_MIN_INTERVAL_MS`、`packages/nlp/src/en-tokenizer.ts`（`tokenizeEnglish`）、`StubSearchService`、`StubIndexer`、`applyCorpusRevision`、`parseLrc`、`buildRomajiText`、`downloadFiles`、`getSearchService`、`apiPut`、`providerOfRemoteSongId`、`SOURCE_CHANNEL_LABELS`、`resolveWordStatsPosFilter`、`platformLabelOf`。
5. 5 个 0 引用 CSS 兼容别名（`App.vue:1742-1770,1814`）：`--ok-shell-border`、`--ok-shell-divider`、`--ok-entry-card-bg`、`--ok-badge-accent-bg`、`--ok-context-menu-bg`。
6. Renderer 死 `landing` 接线：`useImport.ts:191,379`（`landingProgress`）、`importRows.ts:95-194`（`landingStatus`/`landingResults`/`landingByKey`）、`OnlinePlaylistLinkImport.vue:116`。
7. 死写路径：`SqliteIndexer.markRemoteDownloaded`（`indexer/src/index.ts:2091-2123`）与 `markRemoteTrackDownloadedRow`（`indexer/src/remote.ts:520-530`）。
8. 生产 0 调用旧单目录参数：`SqliteIndexerOptions.libraryDir`/`audioDir`/`lyricsDir`（`indexer/src/index.ts:385-390,478-492`）与 `normalizeScanArgs` 重载（`indexer/src/scanner.ts:143,227`）。
9. 4 组 0 引用 shadcn UI 目录（`components/ui/{badge,card,scroll-area,separator}/`，14 文件）及 4 个 0 引用子组件（`DialogTrigger.vue`、`PopoverAnchor.vue`、`PopoverClose.vue`、`TabsContent.vue`）。

### 2.3 B 类：零历史兼容收口范围（用户拍板 Q2 A）
1. 将 `meta_title` / `meta_artist` / `meta_album` / `meta_has_cover` 直接并入 `packages/indexer/src/index.ts` `CREATE TABLE song_state` DDL。
2. 删除 `packages/core/src/schema-migration.ts`（及 `core/src/index.ts` 导出、`indexDb.ts` 与 `indexer/src/index.ts` 调用、`packages/indexer/tests/schema-identifiers.test.ts`）。
3. 删除 `indexDb.ts` 的 `ensureSongMetadataColumns` / `ensureRemoteTrackColumns`，及 5 处散落的 `PRAGMA table_info` / `hasColumn` 兜底（`fileResolver.ts:202-223,259,315`、`videoResolver.ts:41-44,67-79`、`songLibraryService.ts:284-290`、`searchRuntime.ts:142-145`、`packages/search/src/index.ts:229-236,620,919-920`）。
4. 移除 `remote_tracks.local_song_id` 列与读侧退役守卫（`packages/indexer/src/remote.ts`、`indexer/src/index.ts`、`remoteLibraryService.ts`、`shared/types/remote.ts`、`remotePlaylistDisplay.ts`）。
5. 移除旧配置/`localStorage`/环境变量迁移：`legacyNavToPath`（`router.ts:63-69,108`）、单目录设置（`useUiPreferences.ts:167-181`）、`LEGACY_ANKI_NOTE_TYPE`（`shared/types/anki.ts:9`、`useUiPreferences.ts:195-201`、`ankiService.ts:83`）、flat TTS 迁移（`workspaceConfig.ts:270-298`）、`OKASHI_LIBRARY_DIR`（`workspace-settings.ts:98-99`、`cli.ts:230`）、前端旧 main 兼容分支（`useLibraryRevision.ts:118-135,166`、`useSongList.ts:105`）。

### 2.4 C 类：第二真相与只读连接缺陷
1. **3 份 `parseSongId`**：`songLibraryService.ts:415`（去前缀+`Unknown Artist`）、`renderer/utils/songId.ts:10`（不去前缀+`-`）、`useSongList.ts:72`（不去前缀+`Unknown Artist`）→ 收敛到 `@okashi/core` `parseSongIdFallback`。
2. **3 份 HTTP JSON body 解析**：`httpBody.ts:24`、`readJsonBody.ts:6`、`apiServer.ts:679-687`（无体积上限）→ 收敛到 `httpBody.ts`。
3. **3 份 `findWorkspaceRoot`**：`workspaceConfig.ts:30`、`cli.ts:45`（忽略 `OKASHI_APP_ROOT`）、`dict-paths.ts:32-52` → `@okashi/core/workspace-settings` 共享查找。
4. **重复 WordStats 联合类型**：`WordStatsPosFilter` / `WordStatsSort` 在 `packages/search/src/index.ts:96-99` 与 `apps/desktop/src/shared/types/wordStats.ts:7-9` 重复声明 → 收敛到 `@okashi/core`。
5. **非只读库句柄**：`packages/search/src/index.ts:401,450,829,874` 打开 `new Database(this.dbPath)` 未传 `{ readonly: true }`。

---

## 三、文档、术语表、Trellis 规范与 ADR 审计

1. **官方学习面口径冲突**：`PRODUCT.md:17,40-49` 与 `README.md:159` 仍写仅日语 / 英语无 TTS 与 Anki，直接冲突 ADR-0063 / ADR-0064 及 `CONTEXT.md:339`。
2. **`CONTEXT.md` vs `docs/glossary.md` 重复与漂移**：15+ 术语在两份文档重复；`docs/glossary.md` 残留 Sidecar v2 哈希与 `retimed`（L67-68,201）、旧列名 `lrc_mtime_ms`（L70）、已废除 `JMDict`/`lookupGlosses`（L72）、错别字 `ADR-004`（L106）、旧 preload 计数 15 含已删 `pickVvmModelFile`（L224）、已删 `main-dev.js`（L213）；`CONTEXT.md` 混入多处数据库列名与常量符号。
3. **3 份包清单缺 `packages/music-import`**：`README.md:40-48`、`AGENTS.md:56-57`、`packages/AGENTS.md:15-24` 均仅列 8 包。
4. **损坏脚本与错误文档**：5 处文档引用失效的 `pnpm dev:desktop:browser`；`apps/desktop/README.md:24` 的 `out/main/` 漏列 `edgeTtsWorker.js` 与 `wordStatsWorker.js`；根 `AGENTS.md` 声称 `main/usecases/` 有 3 个模块，实际仅 1 个（`wordStats.ts`）。
5. **`.trellis/spec/` 污染与漂移**：
   - `guides/code-reuse-thinking-guide.md:193-269` 与 `guides/cross-layer-thinking-guide.md:166-299` 混入 Trellis CLI 上游仓库文档（`cli_adapter.py`、`docs-site/beta`、`rsync`）；
   - `guides/index.md` 漏列 `doc-and-artifact-placement.md`，后者 L55 错贴 `AGENTS.md` 结语；
   - `frontend/{type-safety,hook-guidelines,quality-guidelines,directory-structure,state-management,library-list-contract,index,lyrics-grammar-sidecar-contract}.md` 存在不存在路径 `apps/desktop/src/types/`、rAF 自相矛盾、已退场紫色调色板、漏 `PlaylistView.vue`、旧 `AudioPlayerStateKey`、旧 cache 列、`f:\make-skills` 硬编码路径等问题。
6. **ADR 与 `change-log/`**：10 份历史 ADR（`0006,0009,0012,0018,0021,0032,0041,0049,0054,0057`）缺后续取代/修订注记，`0009` 含失效链接 `../plan/...`；3 份 2026-09 审计/方案独立文档缺结案横幅；`0.83.0` 之后 `48ab794`（Sidecar v3）与 `cb4d161`（进度条分段点）未补 `change-log/`。

---

## 四、脚本、测试网与代码质量审计

1. **损坏/规范缺陷脚本**：`bench:tokenize` 默认崩在已删的 `sudachi`；`check-anon-playlist-import.mjs` 用 `createRequire` 加载 ESM 包且发实网请求；`ensure-electron.mjs` `require` 与 `createRequire` 顺序错乱；`probe-36` 漏 `/playlists`；`manual-anki-e2e.mjs` 默认路径指向已归档任务目录；根目录残留未跟踪 `.tmp-esm-test/`。
2. **测试网与 CI 缺口**：`pnpm test` 跳过全部 101 个桌面端测试（100 `*.test.mjs` + `corpus-revision.test.mts`）；`@okashi/cli` 0 测试；`tsconfig.base.json` 缺 `@okashi/music-import`；`.github/workflows/ci.yml` 缺 `pnpm check` 与桌面端/离线 checks；`.vue` 无 `vue-tsc`（按 Q7 B 拆为后续独立任务）。
3. **超大文件观察清单（本轮不拆分，留作后续重构参考）**：
   - `packages/indexer/src/index.ts` (2,295L)、`packages/core/src/lyrics-grammar.ts` (2,170L)、`LyricsMetadataPanel.vue` (2,009L)、`App.vue` (1,881L)、`youtubePlaybackService.ts` (1,725L)、`packages/search/src/index.ts` (1,234L)、`grammarPanel.ts` (1,157L)、`scanner.ts` (1,013L)、`libraryIndexer.ts` (1,001L)、`useVideoPlayer.ts` (1,001L)、`cli.ts` (959L)、`WebDavConnectionsPanel.vue` (958L)、`ankiProfileService.ts` (901L)、`mediaHandlers.ts` (842L)、`apiServer.ts` (779L)。
