# ADR-0056: 顶层视图状态保留（全量 KeepAlive）

- **Status:** Accepted
- **Date:** 2026-11-05
- **Related:** ADR-0021（顶层路由）、ADR-0055（搜词页分页与 KeepAlive）、change-log/0.33.0（目录展开态复位 AC8）

## Context

顶层路由只缓存 `SearchView`，其它 sidebar 视图切换时销毁重建。数据层大部分在 App 组合根，因此数据不丢；但视图与子组件本地状态会丢：列表排序 / 筛选 / 滚动、文件夹展开态、词频滚动、分词页签、设置未保存表单。用户要求所有页面状态在切页后保留。

目录展开态在 0.33.0 AC8 中被刻意设计为“进入 folders = 新的一次浏览，只展开根”；这条行为与“所有页面状态保留”冲突，需要显式推翻。

## Decision

### 1. 所有顶层视图统一 KeepAlive

- `App.vue` 的 `RouterView` 使用无 `include` 的 `<KeepAlive>`，缓存全部 sidebar 顶层视图。
- 浮层、播放队列、底栏、NowPlaying 面板仍在 RouterView 外，不进入缓存。
- 不引入 Pinia / 全局状态库；本地状态仍归 View / 子组件，数据仍归组合根 composable。

### 2. 滚动位置显式捕获/恢复

- KeepAlive 只保实例，浏览器把隐藏 DOM 的 `scrollTop` 归零；新增 `useScrollRestore(elementRef)`：
  - active 时监听 scroll 更新保存值；
  - deactivated 时保存最后位置并停止监听（避免隐藏后的归零事件覆盖）；
  - activated 时先同步写回（避免首帧闪动），布局未就绪再按 0/140/380ms 有界重试。
- 接入：`SongListPanel`、`FolderTreePanel`、`WordStatsView`、`SettingsView`、`TokenizerView` 分词流、`TokenTable`、`LyricsMetadataPanel`、`VideoPlaybackPanel`。
- `SearchView` 已有路由离开捕获 + activated 恢复，改为同步优先；右栏选中 / 多选 / 滚动随视图缓存保留。

### 3. 全屏播放面板队列列表（非路由）

- `NowPlayingOverlay` 不在 RouterView 内、没有 KeepAlive；切左栏页签 / 关闭面板都会销毁 `PlaybackQueueList`。
- 按「`queueRevision` + `queueMode`」在模块内存中保存 `{ scrollTop, renderLimit }`（`queueScrollMemory`），重新挂载时同步恢复；队列整体替换 revision 变化时使用新 key，回到顶部。
- 切换页签 / 关闭面板前的保存使用最后一次 scroll 事件值与已有正快照，避免隐藏 DOM 归零把快照覆盖成 0。

### 4. 目录展开态不再复位

- 从 `useViewEntryEffects` 删除 `resetFolderExpansion` 与 `folders` 分支；`useLibraryFolders.resetExpansion()` 保留为显式操作/测试对象。
- 这是对 0.33.0 AC8 的反转。

### 5. 数据刷新副作用保留
- 进入分词页仍刷新词典选项；进入歌词统计页仍按曲库版本加载。
- 曲库更新 / remote delete 仍更新数据与已加载页；只更新 props / 数据，不重建视图、不清本地排序/筛选/滚动。
- `SongListPanel.contextKey` 仍只在显式切换目录/歌单时复位；后台刷新不重置视口。

## Consequences

### 正面

- 切页行为一致：所有顶层视图保留用户上下文，不再出现“离开一次就回到默认”。
- 数据刷新与本地状态解耦，版本变化不会把用户滚动/筛选清空。
- 无状态库、无持久化格式变更；回滚只需移除 KeepAlive 或恢复 folders reset。

### 负面 / 需要接受

- 7 个顶层视图 DOM 常驻，内存上升；列表已虚拟化，短期可控。
- 隐藏视图上的观察器/监听器在应用退出前不释放；单实例、无持续触发，接受。
- 设置页未保存表单会跨页面保留；这是明确选择。
- 视图状态只在会话内保留，应用重启仍回到默认（除既有 localStorage 偏好）。

## Alternatives considered

| 备选 | 否决理由 |
| --- | --- |
| 只缓存列表类视图（歌曲/文件夹/歌单） | 与“所有页面”不一致；分词/设置仍会重置 |
| 把状态提升到 Pinia / 全局 store | 大重构，超出需求；现有组合根 + 本地状态足够 |
| 视图卸载时持久化到 localStorage | 需要逐视图序列化与版本迁移，成本高；用户只要求切页保留 |
| 保留目录展开态复位 | 与用户明确要求冲突；旧 AC8 被本 ADR 推翻 |
| 只靠 KeepAlive、不做 scroll 恢复 | 实测隐藏 DOM 的 scrollTop 归零；滚动必须显式恢复 |
