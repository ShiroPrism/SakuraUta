# 实施清单：SakuraUta 桌面端 `.suta` 多平台外链音源与在线歌单默认隐藏

1. **Trellis 启动**：完成 `design.md` / `implement.md` 并执行 `python ./.trellis/scripts/task.py start 11-29-suta-netease-desktop`。
2. **`@okashi/core`**：更新 `packages/core/src/external-media.ts`、`packages/core/src/index.ts` 及 `packages/core/tests/external-media.test.ts`。
3. **`@okashi/lyric-parser`**：移除 `extractLrcMediaSource` 相关实现与导出，更新对应测试保留 `normalizeYoutubeVideoId` 覆盖。
4. **`@okashi/indexer`**：更新 `packages/indexer/src/scanner.ts` 退场独立 `.lrc` `[yt:]`、支持 `.suta` `netease + youtube` 双平台，更新扫描索引测试。
5. **`@okashi/music-import`**：新增 `resolveNeteaseExternalPlaybackUrl` 与单测。
6. **`@okashi/search`**：实现 `excludeRemote` 搜索与词频过滤及单测。
7. **构建与验证共享包**：执行 `pnpm --filter @okashi/core --filter @okashi/lyric-parser --filter @okashi/indexer --filter @okashi/music-import --filter @okashi/search build` 及各包 `test`。
8. **Desktop Shared & Main**：更新共享类型、`libraryEvents.ts`、`workspaceConfig.ts`、`settingsHandlers.ts`、`searchRuntime.ts`、`searchEngine.ts`、`wordStatsRead.ts`、`fileResolver.ts`、`songLibraryService.ts`、`remotePlaybackService.ts`，新增 `externalAudioPlaybackService.ts`，接线 `mediaHandlers.ts`、`ankiHandlers.ts`、`apiServer.ts`。
9. **Desktop Renderer**：更新 `AudioSourceBadge.vue`、`useSettings.ts`、`useAppNavigation.ts`、`useDerivedDataRefresh.ts`、`useViewBindings.ts`、`App.vue`、`SettingsView.vue`、`SettingsLibrarySection.vue`，确保无外部音乐域名泄漏到 renderer。
10. **全面验证**：执行各包与桌面端测试、`pnpm typecheck`、`pnpm check:architecture`、`pnpm --filter @okashi/desktop build`。
