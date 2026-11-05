# Implement — 保留所有顶层视图状态

## 0. 开工前

- [ ] 阅读 `prd.md` / `design.md`；确认任务目录 `11-05-top-level-view-state-preservation`。
- [ ] `git status` 确认工作树干净（上一任务已提交 cce3a7e）；不要把 `.trellis` 任务文件混入代码提交。
- [ ] 记录基线：当前搜索页 KeepAlive 行为、各页滚动/排序/展开状态。

## 1. 全量 KeepAlive

- [ ] `apps/desktop/src/renderer/App.vue`：`<KeepAlive :include="['SearchView']">` 改为 `<KeepAlive>`；补注释说明缓存所有顶层视图、浮层不受影响。
- [ ] 新增 `useScrollRestore` 并接入 `SongListPanel`、`FolderTreePanel`、`WordStatsView`、`SettingsView`、`TokenizerView` 分词流、`TokenTable`、`LyricsMetadataPanel`、`VideoPlaybackPanel`；恢复先同步再重试。
- [ ] 新增 `queueScrollMemory` 并在 `PlaybackQueueList` 按 `queueRevision + queueMode` 记忆滚动 / 渲染上限；`usePlaybackQueue` 暴露 revision，NowPlayingOverlay/App 透传；切页签与关闭重开恢复，队列替换回顶。
- [ ] 确认 SearchView 的 `onBeforeRouteLeave` / `onActivated` 滚动恢复仍保留。
- [ ] 手动验证：切到歌曲 → 设置 → 文件夹 → 回搜词，搜索页状态保持。

**Review gate A**：所有视图能被缓存且无空白；SearchView 回归通过。

## 2. 目录展开态保留

- [ ] `useViewEntryEffects.ts`：从 options 删除 `resetFolderExpansion`；删除 `folders` 分支调用；更新注释（不再声称进入 folders 复位）。
- [ ] `App.vue`：调用 `useViewEntryEffects` 时删除 `resetFolderExpansion: folderTree.resetExpansion`。
- [ ] 保留 `useLibraryFolders.resetExpansion()` 函数与测试语义（显式操作，不再由进页触发）。
- [ ] 手动验证：展开多层目录 → 切走再回，展开态保持；`expandAll` / `collapseAll` 仍正常。

**Review gate B**：文件夹展开态与选中目录保持，旧 AC8 复位行为已移除。

## 3. 本地状态矩阵验证

- [ ] 歌曲页：排序 + 筛选 + 滚动 + 播放高亮 → 切页返回保持。
- [ ] 在线歌单：列表排序 / 筛选 / 滚动 → 切页返回保持。
- [ ] 歌词统计：筛选 + 滚动 → 切页返回保持；版本变化时数据刷新。
- [ ] 分词：输入 + 结果 + 页签 → 切页返回保持；进入时仍刷新词典选项。
- [ ] 设置：修改未保存表单 + 滚动 → 切页返回保持。
- [ ] 检查控制台无 error / Vue warning，视图无重复挂载副作用。

**Review gate C**：7 个视图切换矩阵通过。

## 4. 数据刷新不重置本地状态

- [ ] 触发曲库更新（后台增量 / remote delete / 词频版本变化），确认数据更新但滚动 / 排序 / 筛选不清空。
- [ ] 确认 `SongListPanel` 的 `contextKey` 只在显式切换目录 / 歌单时变化；后台刷新不重置视口。
- [ ] 搜索页 remote delete / revision 行为不回归。

## 5. 文档与版本

- [ ] `docs/adr/0021-vue-router-top-level-navigation.md`：加 2026-11-05 修订注记（全量 KeepAlive、目录展开态保留、推翻 0.33.0 AC8）。
- [ ] 新增 `docs/adr/0056-top-level-view-state-preservation.md`（决策、内存权衡、副作用）。
- [ ] `DESIGN.md`：视图状态保留策略；`change-log/0.64.0.md`。
- [ ] `CONTEXT.md` 如需要补充「顶层视图」状态策略（glossary 只写领域事实，不写过细实现）。
- [ ] `.agents/skills/project-verify/references/desktop-shell.md` 加切换矩阵回归项。
- [ ] root 与 `apps/desktop/package.json` → 0.64.0。

## 6. 全量验证

```bash
pnpm typecheck
pnpm test
pnpm check:renderer
pnpm check:architecture
pnpm check:search-recall
pnpm --filter @okashi/desktop build
```

- [ ] 桌面端启动、切页矩阵、数据刷新、控制台零 error。
- [ ] 记录更长的内存/首屏表现（缓存全部视图后）到 change-log。

## 7. 回滚点

- 去掉 `<KeepAlive>` 即回到原行为；目录 reset 可单独恢复。
- 若某视图缓存出现副作用，可改用 `include` 白名单只缓存需要的视图，再逐步扩展。
- 无数据库 / 索引迁移。

## 8. 提交前

- [ ] `git status` 仅本任务相关文件。
- [ ] ADR / change-log / 版本与代码一致。
- [ ] 按 Trellis 检查步骤跑全量门禁并记录结果。
