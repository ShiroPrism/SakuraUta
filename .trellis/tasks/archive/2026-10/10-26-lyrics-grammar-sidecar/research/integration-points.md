# Research: Integration Points

- Query: Where does SakuraUta read lyrics, translations, and playback state?
- Scope: internal
- Date: 2026-10-26

## Findings

- 路径取数：`resolveTextPath` / `resolveSongMediaKind`（`apps/desktop/src/main/services/fileResolver.ts`）。
- 原文/译文展示：`buildLyricsEntries`、`buildDisplayLyricLines`。
- 歌词行 API：`/api/song-lines`（`apps/desktop/src/main/services/songLibraryService.ts:74`）。
- 元信息 API：`/api/lyrics-metadata`（`apps/desktop/src/main/services/songLibraryService.ts:469`）。
- 播放当前行：`useLyricsTimeline` 按播放时间选最后一条 ≤ 当前时间的展示行。
- renderer 业务通道只走 `apiClient.ts`。
- 现有 lyric/token 缓存按 `songId + corpus revision` 归属。

## Decision

- new endpoint: `/api/lyric-grammar?songId=...`
- new service: `grammarSidecar`（只读）
- new UI consumes typed response; does not parse files.
- Current-line highlight should consume existing playback-derived active line rather than starting a second clock.

## Caveats

- 现有 API 不暴露行 ID/角色/序号；实现时需要新增稳定的 source line projection，不能在前端临时猜。
- `.json` 不在 watcher 白名单；首版刷新靠切歌/重进页面。
