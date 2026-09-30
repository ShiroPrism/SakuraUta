# C4 Handler 下沉与任务状态只读化

## Goal

把 `handlers/*` 退回 transport 职责：目录校验策略、重建编排、时长写入下沉到 service/用例；`rebuildProgress` 不再以可变引用对外暴露。目标是不让任何业务规则与运行时状态写入只存在于 HTTP 传输层。

## Background

- 审计证据（A-06）：`docs/architecture-audit-2026-09-29.md` 第三节。`settingsHandlers.ts:71-94` 的 `containsLrcFile`（handler 内 BFS 遍历用户目录）、`:202-253` 的路径策略、`:255-272` 的重建编排（含就地改写 `rebuildProgress` 8 个字段）；`apiServer.ts:333-369` 的 `PUT /api/song-duration` 直接 `new Database` + UPDATE；`mediaHandlers.ts:467-485` handler 内开库。
- 决策：ADR-0038 决策 4；父级设计 §2 C4。

## Requirements

- R1 `workspaceConfig.validateLibraryPaths({ audioDirs, lyricsDirs, videoDirs })`：迁入「至少一个音频/歌词目录、必须绝对路径、必须可访问、歌词目录须含 `.lrc`、视频目录只校验绝对路径与可访问」全部策略与逐条错误文案（**文案是前端契约，逐字保留**：`至少需要一个音频文件夹` / `至少需要一个歌词文件夹` / `音频路径必须是绝对路径: X` / `歌词路径必须是绝对路径: X` / `歌词目录中未检测到 .lrc 歌词文件` / `视频路径必须是绝对路径: X`）。
- R2 `libraryIndexer.requestRebuild({ audioDirs, lyricsDirs, videoDirs })`：迁入 `setRuntimePaths` → `saveSettingsJson` → 进度重置 → `setRebuildInProgress(true)` → `stopLibraryWatchers` → 启动重建 → `scheduleAutoIndex('settings-save-after-rebuild')`；handler 只解析 body + 调它 + 写响应。
- R3 `songLibraryService.updateDurationSec(songId, durationSec)`：迁入 `PUT /api/song-duration` 的 UPDATE（经 C2 的写入口）。
- R4 `rebuildProgress` 只读化：`getRebuildStatusSnapshot()` / `getStatusSnapshot()` 返回拷贝或冻结对象；删除对外暴露的可变引用（`settingsHandlers` 不再接收 `rebuildProgress` 字段）。
- R5 Handler 侧仍保留的职责仅限：URL/方法匹配、body 解析与形状校验（类型、范围、必填）、状态码（含 400/409）、错误包装。
- R6 `apiServer.ts` 移除 `import Database from 'better-sqlite3'`（C0 门禁的 handler 项收网）。

## Acceptance Criteria

- [ ] `grep -rn "new Database" apps/desktop/src/main/handlers` = 0；`grep -rn "better-sqlite3" apps/desktop/src/main/handlers` = 0。
- [ ] 保存并重建全流程实机通过：合法路径 → 200 + 重建启动；六条非法路径各自返回与改动前**逐字相同**的文案与状态码（含重建/索引进行中 409）。
- [ ] `PUT /api/song-duration` 行为不变（播一次视频或音频后时长写入生效），且写入经服务层。
- [ ] 进度字段（8 个）在重建过程中与改动前同形同值；handler 无法再直接改写它（代码层面无引用）。
- [ ] `pnpm typecheck` / `pnpm --filter @okashi/desktop build` 通过；`pnpm test` 全绿。

## 依赖与顺序

- 依赖 C0；建议在 C1 之后（`requestRebuild` 需要 C1 的 runner 句柄），且与 C2 有交叉（R3 的写入经 C2 入口）——若 C2 未做，R3 暂用既有 rw 连接形态，不阻塞。

## 明确不做

- 不改 409 的触发条件、不改状态码、不改任一错误文案（前端按文案断言/展示）。
- 不引入 controller/service 命名体系或依赖注入容器。
- 不把 `containsLrcFile` 改成流式/优化版本（保持语义与实现形态，只搬家）。
- 不重构 `apiServer.ts` 的顺序路由为路由表（父设计提到「数据驱动路由」属可选优化，**不在本批**）。

## Notes

- `design.md` / `implement.md` 在 start 前补齐（需先列出 rebuild 编排的逐行搬迁清单与 8 个进度字段的写入点）。
- 回滚：单批 `git revert`。