# 设计文档：SakuraUta 桌面端 `.suta` 多平台外链音源与在线歌单默认隐藏

- **所属任务**：`11-29-suta-netease-desktop`（父任务 `11-29-multi-source-suta-netease`）
- **权威决策**：[ADR-0080](../../../docs/adr/0080-multi-source-suta-netease-and-online-playlist-visibility.md)

## 1. 架构边界与跨层数据流

### 1.1 `@okashi/core` 多平台外链契约（`packages/core/src/external-media.ts`）
- **`song_state` 编码（零表结构变更）**：
  - `source_id` 取值扩展为 `'external:youtube' | 'external:netease' | 'external:multi'`；`isExternalAudioSourceId(sourceId)` 统一识别三者。
  - `audioSourceKindFromSourceId(sourceId)` 将三者分别映射为 `'youtube' | 'netease' | 'external'`，其余本地音频为 `'local'`。
  - `media_path` 存放由 `;` 分隔、去重保序的平台引用段：`netease:<csv>`、`youtube:<csv>`（单平台单条时向后兼容 `youtube:<11位id>` / `netease:<数字id>`）。
  - `normalizeNeteaseSongId` 兼容裸正整数 ID 与 `music.163.com/song?id=`、`music.163.com/#/song?id=`、`music.163.com/m/song?id=`、`y.music.163.com/m/song?id=`、`y.music.163.com/m/song/<id>`，拒绝播放列表或非数字 ID。
  - `externalAudioCacheKey(songId, platform, trackId)`：`youtube` 维持 `${songId}::yt:${trackId}`，`netease` 使用 `${songId}::ncm:${trackId}`，隔离不同平台与候选曲目缓存。
  - `resolveDefaultExternalAudioPreference(locale)`：`_` 归一化为 `-` 后，以 `zh-cn` 或 `zh-hans-cn` 开头返回 `'netease'`，其余返回 `'youtube'`。

### 1.2 `@okashi/lyric-parser` 与 `@okashi/indexer`
- 移除 `@okashi/lyric-parser` 中的 `extractLrcMediaSource` 及相关类型（保留 `normalizeYoutubeVideoId`）。
- `packages/indexer/src/scanner.ts` 移除独立 `.lrc` `[yt:]` 扫描分支（无配对本地音频的独立 `.lrc` 一律跳过为孤儿）；`.suta` 扫描同时提取并去重 `audioSources.netease` 与 `audioSources.youtube` 全量有效 ID，生成 `source_id` 与 `media_path`。

### 1.3 `@okashi/music-import` 单曲外链解析
- `resolveNeteaseExternalPlaybackUrl`（`packages/music-import/src/playback.ts`）：按 `netease-session`（已登录，过完整性闸门）→ `platform` 匿名（`client.url(id, 'netease')` + `judgeSourceCompleteness === 'full'` 拒绝 30s 试听片段）→ `gdstudio` 兜底依次尝试，不走酷我跨平台搜歌换源。

### 1.4 `@okashi/search` 远程曲目可见性过滤
- `SearchAnyOptions` / `SearchPageOptions` / `SearchRawOptions` / `WordStatsOptions` 新增 `excludeRemote?: boolean`。
- 词汇搜索与原文搜索开启 `excludeRemote` 时在 SQL 过滤 `song_id NOT LIKE 'remote:%'`。
- `wordStats` 在开启 `excludeRemote` 且 `song_id LIKE 'remote:%'` 存在于 `word_stats_by_song` 时从 `word_stats_by_song` 聚合排除 `remote:%` 的词频，无远程行时沿用物化表 `word_stats_library` 快路径；`playlist` / `media` 范围直接过滤 `remote:` ID。

### 1.5 Desktop Main 与 Renderer
- `workspaceConfig.ts`：在 `data/settings.json` 新增 `externalAudioPreference` 与 `showOnlinePlaylists`（默认 `false`），首次缺省由 `app.getLocale()` 计算初始偏好。
- `settingsHandlers.ts`：`GET /api/settings` 返回 `onlineServices`；新增 `POST /api/settings/online-services` 保存修改，并在 `showOnlinePlaylists` 变更时触发 `emitLibraryUpdated('online-visibility')`（`impact: 'catalog'`）。
- `externalAudioPlaybackService.ts`：统一编排多平台外链音频与封面流；复用 `remotePlaybackService.ts` 导出的共享 `MetingClient` / `GdstudioClient` / `SessionSourceProvider` 单例，不创建第二套 Meting/Gdstudio 客户端，严格按当前首选平台顺序尝试候选并在全失败时自动回退至另一平台，缓存严格跟随当前首选偏好。
- `SettingsLibrarySection.vue`：新增「外链音源与在线服务」卡片（首选外链音源切换、常驻网易云账号连接弹窗、显示在线歌单开关）；`useAppNavigation.ts` 根据 `showOnlinePlaylists` 动态过滤侧栏 `playlists` 入口并在关闭时重定向离开 `/playlists`；`AudioSourceBadge.vue` 区分 `YT`、`网易云` 与双源 `外链`。
