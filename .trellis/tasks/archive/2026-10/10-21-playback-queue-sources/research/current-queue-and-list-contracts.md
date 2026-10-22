# 当前播放队列与列表入口的事实摘要

本文件只记录规划期从代码核实的事实，不替代 PRD/设计。

## 播放队列

- 状态：`playbackQueue = ref<QueueEntry[]>([])`、`currentQueueIndex = ref(-1)`，位于 `apps/desktop/src/renderer/composables/usePlaybackQueue.ts:34-36`。
- 条目：`QueueEntry extends SearchHitItem`，含 `songId / time / rawText / mediaKind / tokens / songTitle / displayTitle? / displayArtist?`，无专辑、曲目时长、来源。
- 构造：`buildQueueFromResults()` 把 `GroupedSearchResult[]` 的 `hits` 逐歌 `flatMap`；同一首歌的命中连续。
- 游标：`findQueueIndex` 用 `songId + time` 双键；`alignCursorToSongStart` 取该歌第一条命中； `playResult` 只在命中时乐观写游标。
- 装载：只有搜索「入队播放」与搜索卡片 ▶ 调用 `replaceFromResults`。曲库、文件夹、在线歌单点击走 `playSongFromList`，不改队列。
- 推进：底栏 `playNext` / `playPrevious` 在 `App.vue:827-848`，按当前队列下标相邻项走 `playQueueEntry`；主 `<audio>` 未监听 `ended`，没有自动连播。

## 两个呈现面

- 全屏面板：`NowPlayingOverlay.vue` → `PlaybackQueueList.vue`，按 songId 分组复用 `SongHitsCard.vue`。滚动抑制以展平下标为身份，排除游标 `-1`。
- 底栏盒子：`QueuePanel.vue` 平铺命中行，展示 `rawText || songTitle`、`songTitle`、命中时间 `entry.time`，可移除（当前项受保护）。
- 两处都绑定 `QueueEntry[]` 与同一个 `currentQueueIndex`。

## 列表入口

- `SongListPanel.vue` 内部持有 `filterQuery / sortField / sortOrder`，`filteredSongs` 是当前可见集合；`play` 事件目前只发 `SongListRow`。
- `LibraryView`、`FoldersView`、`PlaylistView` 都只把行继续上抛；`useViewBindings` 对三者统一接 `shell.playSongFromList` 或 `onPlaySong($event.songId)`。
- 本地 `SongMeta` 有 `title / artist / album / duration`；在线歌单 `SongListRow` 由 `RemotePlaylistDetailTrack` 映射，含 `album / duration / remote.audio`，且 `duration` 由 `durationMs` 四舍五入。
- 文件夹右侧集合是选中曲库目录的递归子树；其筛选/排序完全由 `SongListPanel` 本地状态决定。

## 测试与文档

- 现有 renderer 测试没有覆盖 `usePlaybackQueue`、`QueuePanel`、`PlaybackQueueList` 或 `playNext/playPrevious`。
- `pnpm check:renderer` 收集 `apps/desktop/tests/*.test.mjs`；`check:app-shell` 静态校验 `useViewBindings` 路由覆盖；`check:architecture` 是 renderer 边界门禁。
- `CONTEXT.md` 的「播放队列」当前定义仍只描述命中句序列；`DESIGN.md` §7 与 `.trellis/spec/frontend/index.md` 同样以命中队列为唯一形态。
- ADR-0035 明确记录过“文件夹播放不装队列、不自动连播”的旧取舍；本次将用新 ADR 修订，不改历史 change-log。
