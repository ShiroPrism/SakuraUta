# 视频与字幕跨来源配对 — 执行计划

## 0. 开工前

- [x] 读 `prd.md`、`design.md`、`docs/adr/0027`、`0029`、`0030`、`0038`、`0062`。
- [x] 读 `.agents/skills/project-verify/references/desktop-index.md` 与 `desktop-playback.md`。
- [x] 运行基线：`pnpm typecheck`、`pnpm test`、`pnpm check:architecture`。
- [x] 确认工作区干净；不修改真实曲库根做校验类测试，统一使用临时夹具。
- [x] 确认远程音乐 / Subsonic 不在本期；不要顺手加入音频或歌词的 WebDAV 根。

## 1. 路径配置与核心解析

- [x] `packages/core/src/workspace-settings.ts`
  - `WorkspacePathSettings` / `RuntimeLibraryPaths` / `ResolvedWorkspacePaths` 增加 `subtitleDirs`。
  - 解析优先级：runtime → settings → `OKASHI_SUBTITLE_DIR` → `[]`。
  - 不把 `videoDirs` 复制成字幕根；同目录字幕由扫描器兜底。
- [x] `packages/core/tests/workspace-settings.test.ts`
  - 缺省为空数组。
  - runtime 显式覆盖。
  - env 覆盖。
  - 不因 `videoDirs` 存在而自动产生字幕目录。
- [x] `apps/desktop/src/main/services/workspaceConfig.ts`
  - `SettingsJson.subtitleDirs`。
  - `runtimeSubtitleDirs`。
  - `getWorkspacePaths()` 返回 `subtitleDirs`。
  - `setRuntimeLibraryPaths()` 增加参数/字段。
  - `saveSettingsJson()` 支持 `subtitleDirs`，保持 patch 语义。
  - `validateLibraryPaths()` 增加字幕路径：绝对路径 + `access()`；不检查扩展名/内容。
- [x] `packages/cli/src/cli.ts`
  - `getWorkspacePaths` 解构 `subtitleDirs`。
  - index / rebuild 传给 indexer。
  - 保留“存在 webdavSources 时显式失败”。

## 2. WebDAV 来源角色与类型

- [x] `packages/core/src/webdav.ts`
  - 增加 `WebDavRootRole`、`roles`。
  - 新格式强制要求 `roles`；不读取旧的无 roles roots。
  - 校验：角色只允许 `video` / `subtitle`；至少一个启用根；同一根可多角色。
- [x] `apps/desktop/src/shared/types/webdav.ts`
  - `WebDavSourceRootView` / `WebDavSourceInput.roots` 增加 `roles`。
  - `WebDavSourceStatusView.roots` 增加 `roles`。
- [x] `apps/desktop/src/main/services/webDavSourceService.ts`
  - 直接按新格式校验；无 roles 的旧配置不迁移、不静默补默认值。
  - `prepareSourcesForSave` 合并/校验 roles。
  - `preflightSource` 对视频根和字幕根都做检查，状态里带角色。
- [x] `apps/desktop/tests/` 相关 WebDAV 契约测试：新 roots 必须带 roles；同路径多角色；非法角色拒绝。

## 3. 设置页与 API

- [x] `settingsHandlers.ts`
  - `GET /api/settings` 返回 `subtitleDirs`。
  - `POST /api/settings/library` 解析 `subtitleDirs`，传 `requestRebuild`。
  - `SettingsLibraryContext.requestRebuild` 类型增加 `subtitleDirs`。
- [x] `apps/desktop/src/main/server/apiServer.ts`
  - `getWorkspacePaths` 透传 `subtitleDirs` 到 settings handler。
- [x] `useSettings.ts`
  - `settingsSubtitleDirs` ref。
  - GET 载入 / POST 保存 / 恢复草稿。
  - `browseSubtitleDir` / `removeSubtitleDir`。
  - 返回给 ViewBindings。
- [x] `useUiPreferences.ts`
  - 若曲库草稿缓存包含 `videoDirs`，同步加入 `subtitleDirs`（save/restore/validate 三处都要）。
- [x] `useViewBindings.ts` / `SettingsView.vue` / `SettingsLibrarySection.vue`
  - 本地视频卡片改为「视频根目录」+「字幕文件夹」两组 `DirectoryRootList`。
  - 描述文案说明未配置时仍读视频同目录字幕。
  - 媒体库摘要增加字幕文件夹数量。
  - `libraryDirty` 覆盖字幕目录修改。
- [x] `WebDavSourcesPanel.vue`
  - 来源摘要显示视频根/字幕根数量。
  - 目录选择弹窗支持「添加为视频根 / 字幕根」；同路径重复选择合并 roles。
  - 编辑已有来源时展示角色标签；移除角色不误删另一角色。
  - 来源签名包含 roles，草稿态/预检状态正确刷新。
  - 移除来源确认文案改为“删除该来源的索引行、字幕缓存与凭据”，不再只说视频。
- [x] `apps/desktop/tests/settings-library-sections.test.mjs` / `settings-library-dirty-state.test.mjs` / WebDAV 相关测试同步更新。

## 4. 扫描层重构

目标：本地/远端先各自产出候选，配对只有一份实现。

- [x] `packages/indexer/src/scanner.ts` 内收敛配对（未拆 `video/pairing.ts` / `video/localCandidates.ts`）
  - 复用 `buildPairingBaseKey`、字幕语言后缀、`pickPrimarySubtitle`。
  - 新增 `pairVideoCandidates(videos, subtitles)`：
    - 视频以 `songId` 唯一，不再假设 baseKey 唯一。
    - 每个视频独立选 primary。
    - 显式来源按 `sourceRank` 优先；同来源内再按格式/语言/路径排序。
    - 支持一个字幕配多个视频。
  - 本地候选（视频根 / 显式字幕根 / 同目录兜底）在 `collectLocalVideoCandidates()` 内完成，
    按最长前缀选根，显式字幕根压过同目录兜底。
- [x] 新建 `packages/indexer/src/webdav/candidates.ts`
  - 只做 PROPFIND 枚举与候选构造，不配对。
  - 每个来源的每个启用根只列一次。
  - 按 roles 与扩展名分类；按最长前缀选择角色根。
  - 返回远端视频/字幕候选与不可用来源集合。
  - 不 import `scanner.ts`，避免循环依赖。
- [x] 新建 `packages/indexer/src/videoScan.ts`（而非 `video/scanVideo.ts`）
  - 合并本地/远端视频与字幕候选。
  - 调用 `pairVideoCandidates`。
  - 本地 stat；远端视频读 PROPFIND 元数据；远端 primary 字幕缓存。
  - 返回 `ScannedSong[]` + `SubtitleFileRecord[]` + 两侧 unavailable source ids。
- [x] `packages/indexer/src/scanner.ts`
  - 保留音频扫描与公共 `scanLibrary` 入口供 CLI/测试；不保留旧的双配对实现。
  - 本地视频候选由 `collectLocalVideoCandidates()` 收集，配对统一走 `pairVideoCandidates()`。
  - `ScanOptions` / `normalizeScanArgs` 增加 `subtitleDirs`。
  - `RootUsage` 增加 `asSubtitle`；同一根多角色只遍历一次。
- [x] `packages/indexer/src/webdav/scanner.ts`
  - 改为薄适配层，由 `webdav/candidates.ts` + `videoScan.ts` 取代原实现。
  - 保留测试需要的导出时，避免导出第二套配对实现。

## 5. schema、索引与删除豁免

- [x] `packages/indexer/src/index.ts`
  - `SongState` / `ScannedSong` 增加 `textSourceId`。
  - `ensureSchema` 幂等补 `song_state.text_source_id`，建索引。
  - select/upsert 包含 `text_source_id`。
  - `songStateChanged` 比较两侧 source id、remote text path、validators、hash。
  - `hasRemoteChangeValidator` 分媒体/文本两侧判断。
  - `isExemptFromRemoval` 分媒体/文本两侧判断。
  - `parseSongForIndex` 的文本熔断改为看 `textSourceId`，不看 `sourceId`。
  - `runScan` 使用统一视频扫描结果；返回/消费 `unavailableMediaSourceIds` 与 `unavailableTextSourceIds`。
  - `deleteWebDavVideoSource` 改名 `deleteWebDavSource`，删除条件 `source_id = ? OR text_source_id = ?`。
- [x] `packages/indexer/src/writeLock.ts`
  - 仅当删除模式名称变化时同步；不要新增任务族。
- [x] `apps/desktop/src/main/services/libraryIndexer.ts`
  - `buildIndexTaskRequest` / `runIncrementalIndexWithPaths` / `runRebuildWithPaths` / `requestRebuild` / `applySettingsAndRebuild` 全链路增加 `subtitleDirs`。
  - watcher 根集合加入 `subtitleDirs`。
  - 来源移除调用 `deleteWebDavSource`，缓存清理保持 `removeSourceCache`。
- [x] `apps/desktop/src/main/workers/indexWorker.ts`
  - 请求类型与 `SqliteIndexer` 构造增加 `subtitleDirs`。
- [x] `apps/desktop/src/main/index.ts`
  - 启动 watcher 传入 `subtitleDirs`。
- [x] 如果 `videoResolver` / `fileResolver` 读取路径语义无需改，保持不动；不要为了让 `source_id` “更干净”而做大改名。

## 6. 测试

### 6.1 纯函数与本地配对

- [x] `packages/indexer/tests/subtitle-pairing.test.ts`
  - `subtitleDirs` 与视频根不同，按相对基名配对。
  - `subtitleDirs` 为空或未命中时，视频同目录字幕仍可配对。
  - 本地 `subtitleDirs` 优先于远程字幕根（用假候选/纯配对测试）。
  - 同一来源内 `.ass`/语言优先级不变。
  - 无字幕不入库。
  - 嵌套根按最长前缀计算 baseKey。
- [x] `packages/indexer/tests/scanner.test.ts`
  - 同一根同时是视频根/字幕根只遍历一次。
  - `normalizeScanArgs` 的 `subtitleDirs` 缺省/透传/去空白。

### 6.2 WebDAV fixture

- [x] `packages/indexer/tests/fixtures/webdav-server.ts`
  - 增加字幕目录与多根角色夹具。
- [x] `packages/indexer/tests/webdav-scanner.test.ts`
  - roots 缺 roles 直接判非法；新格式正常扫描。
  - 同路径 video+subtitle 角色。
  - 字幕根单独存在时不产生视频候选。
  - 不同 WebDAV 来源的视频/字幕交叉配对。
- [x] `packages/indexer/tests/webdav-indexer.test.ts`
  - 远程视频 + 远程字幕：`source_id`、`text_source_id` 正确。
  - 远程视频 + 本地字幕：`source_id` 有值、`text_source_id` 为 NULL。
  - 本地视频 + 远程字幕：`source_id` 为 NULL、`text_source_id` 有值。
  - 远程视频 + 不同来源字幕：两个 source id 不同。
  - 来源不可达时既有行保留；显式移除后行与缓存清空。
- [x] 远端字幕缓存校验：缓存路径、ETag/Last-Modified/hash 变化触发重索引。

### 6.3 设置页与 API

- [x] `packages/core/tests/workspace-settings.test.ts` 覆盖 `subtitleDirs`。
- [x] `apps/desktop/tests/settings-library-sections.test.mjs` 覆盖字幕文件夹列表与摘要。
- [x] `apps/desktop/tests/settings-library-dirty-state.test.mjs` 覆盖 `browseSubtitleDir` / `removeSubtitleDir` / `settingsSubtitleDirs`。
- [x] WebDAV 面板测试覆盖 roles 合并、无 roles 配置拒绝、移除角色。
- [ ] 路径校验文案测试：`字幕路径必须是绝对路径: X`；空字幕目录允许（当前仅由 typecheck/实机校验覆盖，未新增独立单测）。

## 7. 文档

- [x] `CONTEXT.md`
  - 「扫描根」扩为音频 / 歌词 / 视频 / 字幕四类。
  - 「WebDAV 视频来源」改为「WebDAV 来源」，说明视频根/字幕根；删除“当前没有 WebDAV 音乐来源”以外仍需保留的旧限定。
  - 新增/改写「字幕来源优先级」相关术语。
- [x] `docs/adr/` 新增 ADR-0065
  - WebDAV 只做视频媒体源；字幕文本可跨来源。
  - 媒体 `source_id` 与文本 `text_source_id` 分离。
  - 媒体优先 + 单一配对实现。
  - 否决：WebDAV 音频直连、逐视频手动映射、模糊匹配、本地/远端分别配对。
- [x] `DESIGN.md` 媒体库设置分区文案与来源卡片描述。
- [x] `.agents/skills/project-verify/references/desktop-index.md` 增加 WebDAV 字幕根 / roles 回归项。
- [x] `change-log/0.76.0.md` 补行为变更。

## 8. 验证命令

```bash
pnpm typecheck
pnpm test
pnpm check:architecture
pnpm check:subtitle-pairing
pnpm check:library-roots
pnpm --filter @okashi/desktop build
```

按改动域追加：

```bash
pnpm --filter @okashi/indexer test
pnpm --filter @okashi/core test
pnpm check:renderer
pnpm package:desktop
```

索引 / worker 改动必须在**打包产物**上再跑：

- 一次增量索引
- 一次重建
- 一次取消重建，并确认可立即重试

实机验证（临时夹具，不用真实曲库根）：

1. 设置页添加本地视频根 + 独立字幕文件夹，保存并重建；搜索字幕命中，点视频命中可单句试听，播放面板字幕联动。
2. WebDAV 视频根 + 同来源字幕根；远端字幕缓存后搜索、词元、结束时间正常。
3. WebDAV 视频 + 本地字幕；视频 Range 播放正常，字幕来自本地。
4. 本地视频 + WebDAV 字幕；视频本地播放，字幕来自远端缓存。
5. 两个不同 WebDAV 来源的视频/字幕交叉配对；`source_id` 与 `text_source_id` 不同。
6. 断开 WebDAV 来源后启动/增量索引，既有条目仍在；显式移除来源后行与缓存清空。
7. 旧开发数据不兼容：删除旧索引库并重新配置 WebDAV roots / `subtitleDirs` 后重建，新库扫描正常。

## 9. 风险文件与回滚点

高风险文件：

```text
packages/indexer/src/scanner.ts
packages/indexer/src/index.ts
packages/indexer/src/webdav/*
apps/desktop/src/main/services/libraryIndexer.ts
apps/desktop/src/main/services/workspaceConfig.ts
apps/desktop/src/renderer/components/WebDavSourcesPanel.vue
apps/desktop/src/renderer/composables/useSettings.ts
```

回滚点：

- 路径配置 / UI 先落地后，若扫描层未完成，保持旧视频配对入口，不启用跨来源组合。
- schema 只做增量补列；回滚代码时保留列，避免 destructive migration。
- WebDAV roles 不做旧格式兼容；回滚时直接回退到旧版本并重配开发数据。
- 不在本任务中提交无关的音频、在线歌单、TTS、Anki 改动。

## 10. 完成门禁

- [ ] 所有 AC 有对应测试或实机证据。
- [ ] `pnpm check:architecture` 绿；如有临时豁免，收网后删除。
- [ ] 文档与 ADR 已更新。
- [ ] 提醒用户执行一次重建。
- [ ] 等用户明确要求后再 commit；不要提前提交。
