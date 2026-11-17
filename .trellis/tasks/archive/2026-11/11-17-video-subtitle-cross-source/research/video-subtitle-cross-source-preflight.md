# 视频与字幕跨来源配对 — 预研记录

## 1. 用户需求收敛

原始需求包含远程音乐组合；经确认，远程音乐不采用 WebDAV 直连，Subsonic / Jellyfin / Emby 等媒体服务器方案也从本期移出。本期只做视频与字幕：

- 远程视频 + 远程字幕
- 远程视频 + 本地字幕
- 本地视频 + 远程字幕
- 本地视频 + 本地字幕（含独立字幕文件夹）

## 2. 外部事实

SPlayer-Next 的官方 `docs/streaming.md` 把流媒体服务定义为：

- Subsonic 系：Navidrome、OpenSubsonic、Airsonic、Gonic、LMS 等
- Jellyfin
- Emby

其 README 的 Features 同样只列 “Streaming servers — Subsonic / Navidrome / Jellyfin / Emby”，没有 WebDAV 媒体源。

结论：WebDAV 是文件传输，不是媒体库协议；直接做 WebDAV 音频会自行承担目录、标签、封面、歌词、同步与 Range 的全部职责。Subsonic 是另一套协议与数据模型，不能与本期视频字幕配对混做。

另：SPlayer-Next 为 AGPL-3.0；只可参考协议行为与文档，不可直接搬运代码。

## 3. 仓库现状

### 3.1 本地视频

- `packages/indexer/src/scanner.ts`：`walkAndPairCandidates()` 先枚举视频，再在同一 `videoDirs` 根内找 `.ass` / `.srt`。
- `songId`：`video:<相对视频根、去扩展名路径>`。
- 视频没有字幕则不产生条目。
- 视频 + 字幕的配对函数 `pairVideoFiles()` 目前假设一个 `baseKey` 对应一个视频。

### 3.2 WebDAV 视频

- `packages/indexer/src/webdav/scanner.ts`：只枚举视频/字幕；远端首选字幕读取后缓存到 `data/webdav-cache/<sourceId>/`。
- `packages/core/src/webdav.ts`：WebDAV `songId` 为 `video:webdav:<sourceId>:<source-relative-path>`。
- `apps/desktop/src/main/services/videoResolver.ts`：只读 `song_state.source_id` 判断视频来自 WebDAV；`media_path` 在远端条目下存远端路径。
- `apps/desktop/src/main/services/webDavPlaybackService.ts`：Main 用 Range 代理远端视频。

### 3.3 `song_state`

- `source_id`：当前同时被当作 WebDAV 视频媒体来源；本地为 `NULL`。
- `remote_text_path`：远端首选字幕相对 base URL 的路径。
- `text_path`：远端字幕的本地缓存路径；本地条目为原文件路径。
- 没有 `text_source_id`；无法表达“媒体来自来源 A、字幕来自来源 B”。

### 3.4 设置与路径

- `packages/core/src/workspace-settings.ts` 目前解析 `audioDirs` / `lyricsDirs` / `videoDirs`；没有 `subtitleDirs`。
- `apps/desktop/src/main/services/workspaceConfig.ts` 的 `validateLibraryPaths()` 对歌词目录要求至少一个 `.lrc`，视频目录只要求绝对路径与可访问。
- `apps/desktop/src/renderer/components/settings/SettingsLibrarySection.vue` 目前只有本地视频根列表；`WebDavSourcesPanel.vue` 只有视频根。

## 4. 关键设计结论

1. 视频媒体来源与字幕文本来源分离；`source_id` 保持媒体语义，新增 `text_source_id`。
2. 配对必须统一：不能本地/远端各自配对后拼接；否则来源优先级和重复候选无法一致。
3. 基名必须按角色选择最具体根；嵌套根下不能拿“遍历时正在处理的根”当唯一基准。
4. WebDAV 只增加 `video` / `subtitle` 角色；不做音频/歌词角色。
5. `subtitleDirs` 缺省为空；不把 `videoDirs` 复制成字幕根。视频同目录字幕始终由配对兜底处理。
6. 远端字幕源暂时不可用时保留既有索引；显式移除来源才删除行与缓存。
7. 不新增轮询或独立“更新媒体库”按钮；沿用启动后台增量 + 保存并重建。

## 5. 风险清单

- `pairVideoFiles()` 的一视频一 `baseKey` 假设必须移除。
- 现有 `unavailableSourceIds` 只有一份；要拆成媒体/文本两侧，删除豁免按侧判断。
- `parseSongForIndex()` 目前用 `sourceId` 判断本地文本，跨来源后必须改用 `textSourceId`。
- 嵌套 WebDAV 根、同路径多角色可能产生重复候选，需按角色与最长前缀去重。
- 项目未发布：旧 `settings.json` / roles / 索引库不做兼容，开发数据重配或删库重建。

## 6. 参考

- `docs/adr/0027-media-model-generalization.md`
- `docs/adr/0029-subtitle-ingestion-policy.md`
- `docs/adr/0030-index-schema-naming-conventions.md`
- `docs/adr/0038-architecture-convergence.md`
- `docs/adr/0062-webdav-video-source.md`
- SPlayer-Next: <https://github.com/SPlayer-Dev/SPlayer-Next>
- SPlayer-Next streaming docs: <https://github.com/SPlayer-Dev/SPlayer-Next/blob/dev/docs/streaming.md>
