# 修复 useSongLyrics 版本化缓存

## Goal

为 `useSongLyrics` 的 songId 键歌词行缓存补上曲库版本归属：换库 / 重建后，同一 songId 不得继续复用上一曲库的歌词行；当前播放歌曲要自动重取，旧版本在途响应不得写缓存或上屏。

这是个人项目、尚未发布；本次只修缓存归属，不改变歌词行形状、播放互斥、搜索命中语义，也不引入新依赖或抽象。

## Requirements

- R1：`useSongLyrics` 的缓存条目记录取数时的曲库版本；命中条件为 `songId` 相同 **且** 版本相同。版本不符时删除旧条目并按 miss 重新请求。
- R2：订阅 `onCorpusChanged`。曲库版本前进时清空歌词行缓存与在途请求；若当前播放歌曲的 songId 非空，自动重取该歌曲的歌词行。
- R3：拉取期间曲库版本再次前进时，响应返回 `[]` 且不写缓存；不得把上一曲库的歌词行交给调用方。
- R4：同一 songId 的在途请求仍应合并；曲库变更后允许为同一 songId 启动新请求，旧请求收尾不得删掉新请求的登记。
- R5：`useSongLyrics` 新增 `primarySongId` 选项，用于“曲库变更后自动重取当前播放歌曲”；`ensureSongLines` / `getSongLines` 的既有签名与返回形状不变。
- R6：`App.vue` 创建 `useSongLyrics` 时传入 `primarySongId: audio.playingSongId`。播放上下文与搜索上下文仍读同一份缓存。
- R7：扩展 `apps/desktop/tests/corpus-revision.test.mts`，覆盖：版本前进后自动重取当前播放歌曲；旧版本在途响应被丢弃；版本未变时仍命中缓存。
- R8：补充文档与版本：ADR-0023 将该债务标记为已清偿；glossary 的派生缓存失效补 `useSongLyrics`；新增 `change-log/0.52.2.md`；root 与 `apps/desktop/package.json`、`tests/check-packaged-desktop.mjs` 版本同步为 `0.52.2`。

## Non-Goals

- 不修 `useLyricsMetadata`（已于 0.52.1 完成）。
- 不给歌词行缓存设容量上限。
- 不改 `/api/line-tokens` 的视频字幕解析缓存。
- 不改歌词行 API 形状、播放队列、搜索召回或播放互斥。
- 不新增 IPC、HTTP 端点、schema 变更或依赖。

## Acceptance Criteria

- [ ] AC1：同一曲库、同一 songId 重复请求命中缓存，不重复发 `/api/song-lines`。
- [ ] AC2：曲库版本前进后，旧歌词行立即不可读；当前播放歌曲自动重新请求并显示新歌词行。
- [ ] AC3：旧版本在途请求在版本变化后返回时，不写入缓存；调用方拿到 `[]`，不会把旧库歌词上屏。
- [ ] AC4：搜索命中上下文按需 `ensureSongLines` 的行为不变；未缓存歌曲仍会请求，已有同版本缓存仍即时命中。
- [ ] AC5：`pnpm lint`、`pnpm typecheck`、`pnpm test`、`pnpm check:renderer`、`pnpm check:corpus-revision`、`pnpm check:architecture`、`pnpm --filter @okashi/desktop build` 全部通过。
- [ ] AC6：实机验证：播放一首歌并打开歌词面板，模拟曲库版本前进后歌词行自动重取；搜索命中另一首歌时歌词上下文仍正常。

## Notes

- 轻量任务：PRD-only；实现与测试集中在 `useSongLyrics`、`App.vue` 与 `corpus-revision.test.mts`。
- 版本前进的模拟沿用现有 `applyLibraryUpdatedPayload`，不触碰真实曲库文件。
