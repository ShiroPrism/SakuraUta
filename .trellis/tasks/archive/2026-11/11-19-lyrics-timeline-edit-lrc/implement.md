# 实施计划：LRC 时间轴编辑写回与索引刷新

> 完成（2026-11-19）：LRC token 编辑、文件层、API、renderer 编辑面与自动门禁均已落地；
> 已在重启后的 dev 实例上完成实机点击验收。

## 步骤

- [x] `packages/lyric-parser/src/lrc-timeline-editor.ts`：token 扫描、整体偏移、组编辑、
      精度格式化、`[offset:*]` 置 0；从 `src/index.ts` 导出。
- [x] `packages/lyric-parser/tests/lrc-timeline-editor.test.ts`：成功与拒绝用例。
- [x] `apps/desktop/src/main/services/fileResolver.ts`：本地 LRC metadata 增加
      `sourceFingerprint` 与 entries 的 `editGroup`；字幕/远程不填充。
- [x] `apps/desktop/src/main/services/lyricsTimelineFileEditor.ts`：指纹冲突、原子写、
      sidecar 调用、一步撤销。
- [x] `apps/desktop/src/main/services/lyricsTimelineEditor.ts`：当前 dbPath、索引调度与
      metadata 组装。
- [x] `apps/desktop/src/main/handlers/lyricsTimelineHandlers.ts` + `server/apiServer.ts`：
      `POST /api/lyrics-timeline`、`POST /api/lyrics-timeline/undo`。
- [x] `apps/desktop/src/renderer/utils/apiClient.ts`：`editLyricsTimeline` /
      `undoLyricsTimeline`。
- [x] `useLyricsMetadata.ts`：强制刷新 / 应用新缓存；`LyricsMetadataPanel.vue` + 宿主 props。
- [x] 脏草稿守卫：`useTimelineEditGuard` 接入 `playResult`、右栏页签切换、关闭面板与
      `beforeunload`，不新增播放上下文。
- [x] 新增 handler / file editor 测试与 core / parser 测试。

## 验证

- [x] `pnpm --filter @okashi/lyric-parser test`
- [x] `pnpm check:renderer`：585 tests / 584 pass / 1 skip / 0 fail
- [x] `pnpm check:corpus-revision`
- [x] `pnpm typecheck`
- [x] `pnpm test`
- [x] `pnpm check:architecture`
- [x] `pnpm --filter @okashi/desktop build`
- [x] 实机（重启后的 dev 实例，真实曲库单曲）：整体偏移、行编辑、sidecar ready、撤销、
      搜索页只读、脏草稿拦截关闭。

## 回滚点

- token 扫描/写回未过包测试：不接 API 与 UI。
- main 服务未过冲突/撤销测试：不启用 renderer 编辑入口。
- renderer 未过脏草稿/搜索只读测试：保留 main 能力，UI 退回只读。
