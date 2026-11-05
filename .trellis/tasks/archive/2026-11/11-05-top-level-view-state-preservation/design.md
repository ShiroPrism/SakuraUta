# Design — 保留所有顶层视图状态

## 1. 现状

`App.vue` 的 `RouterView` 目前是：

```vue
<KeepAlive :include="['SearchView']">
  <component :is="Component" v-bind="viewBindings" />
</KeepAlive>
```

只有 `SearchView` 被缓存；其它顶层视图切换时销毁重建。数据层大部分在 App 组合根（`useSongList` / `useLibraryFolders` / `useWordStats` / `useTokenizer` / `useSettings`），所以数据能保留；但视图与子组件本地状态随重建丢失：

- 歌曲 / 文件夹 / 在线歌单：`SongListPanel` 的 `sortField` / `sortOrder` / `filterQuery` / 滚动 / 虚拟视口。
- 文件夹：`useLibraryFolders.expandedIds` 虽由组合根持有，但 `useViewEntryEffects` 在每次进入 `folders` 时调用 `resetFolderExpansion()`（0.33.0 AC8，刻意行为）。
- 歌词统计：`scrollRef` / `isScrolled` / 滚动位置；筛选在根状态。
- 分词：`activeTab`；输入 / 结果在 `useTokenizer` 根状态。
- 在线歌单：`SongListPanel` 本地状态、`deleteTarget` 等。
- 设置：表单本地状态。

`SearchView` 已有路由离开捕获 + `onActivated` 恢复滚动，保持现有实现。

## 2. 决策

### 2.1 全量 KeepAlive

- 移除 `include`，让路由顶层视图全部缓存：

```vue
<KeepAlive>
  <component :is="Component" v-bind="viewBindings" />
</KeepAlive>
```

- 只缓存 `RouterView` 的 `Component`；NowPlaying 浮层、QueuePanel、Anki 弹窗、底部播放条都在 RouterView 外，不受影响。
- 不引入 `:max` 淘汰：当前 7 个顶层视图全部需要保留；未来新增路由再评估。
- `SearchView.defineOptions` 可保留（无 include 后不依赖名字，但便于调试）。

### 2.2 目录展开态不再复位

- 从 `UseViewEntryEffectsOptions` 删除 `resetFolderExpansion`，并删除 `folders` 分支的调用。
- `useLibraryFolders.resetExpansion()` 函数保留（仍是显式“回到只展开根”的操作与测试对象），只是不再由“进入视图”触发。
- 目录选中仍走 URL query / 根状态，不改变。
- 这是对 0.33.0 AC8 的反转，必须在 ADR-0021 修订注记 + change-log 记录。

### 2.3 保留数据刷新副作用

- `useViewEntryEffects` 继续负责：进入分词页刷新字典选项、进入歌词统计页按曲库版本加载。
- `useDerivedDataRefresh` 继续监听曲库更新；数据刷新只更新 props，不重建视图，因此本地滚动 / 排序 / 筛选保持。
- `SongListPanel` 的 `contextKey` 滚动复位只在显式切换目录 / 歌单时触发；后台 refresh 不换 `contextKey`（既有契约，见 `library-list-contract.md`）。
- 搜索页的 `refreshAfterRemoteDelete` / revision 重置仍只更新数据与已加载页，不改变 SearchView 缓存策略。

### 2.4 生命周期与清理

- KeepAlive 下 `onBeforeUnmount` 只在应用销毁时执行；视图隐藏期间 `ResizeObserver` / 滚动监听 / 延时器会保留。
- 当前每个顶层视图只有一个实例；这些清理只防止应用退出时泄漏，不承担“切页清理”职责，保留现状即可。
- 滚动位置由 `useScrollRestore` 处理：active 时监听 scroll 保存，deactivated 时保存最后位置并移除监听（避免隐藏后的归零事件覆盖），activated 时先同步写回，再按 0/140/380ms 有界重试。
- 搜词右栏 `LyricsMetadataPanel` / `VideoPlaybackPanel` 同样接入；选中命中 / 多选等本地状态由 KeepAlive 保留。
- 全屏播放面板队列列表不在 KeepAlive 内（NowPlayingOverlay 是路由外浮层）：按 `queueRevision + queueMode` 在 `queueScrollMemory` 保存 `scrollTop / renderLimit`，切左栏页签、关闭重开面板恢复；队列替换回顶。
- 不在视图里新增“切页释放资源”的 `onDeactivated`：隐藏 DOM 不参与布局，观察器不会持续触发；新增清理反而会破坏恢复后的状态。若未来某视图持有媒体元素 / 大对象，再单独评估释放策略。

### 2.5 状态保留范围

| 视图 | 保留状态 |
| --- | --- |
| 搜词 | 滚动、已加载页、选中命中、输入/历史 |
| 歌曲 | 排序、筛选、滚动、虚拟视口 |
| 文件夹 | 目录展开态、选中目录、右栏列表排序/筛选/滚动 |
| 在线歌单 | 列表排序/筛选/滚动、删除确认目标 |
| 歌词统计 | 筛选、滚动、活动行 |
| 分词 | 输入、结果、页签、隐藏符号等本地开关 |
| 设置 | 未保存表单、滚动 |

## 3. 实施点

- `apps/desktop/src/renderer/App.vue`：移除 `KeepAlive` 的 include；保留 SearchView 的 `onBeforeRouteLeave`/`onActivated`。
- 新增 `composables/useScrollRestore.ts`，接入 `SongListPanel`、`FolderTreePanel`、`WordStatsView`、`SettingsView`、`TokenizerView` 分词流、`TokenTable`。
- `apps/desktop/src/renderer/composables/useViewEntryEffects.ts`：删除 `resetFolderExpansion` 选项与 folders 分支；更新注释（不再声称“进入文件夹=新浏览”）。
- `apps/desktop/src/renderer/App.vue` 调用 `useViewEntryEffects` 时移除 `resetFolderExpansion`。
- 文档：ADR-0021 修订注记、新 ADR-0056（全量 KeepAlive 与目录展开态）、DESIGN 视图状态策略、change-log 0.64.0、验证 skill。
- 测试：现有 `library-folders.test.mjs` 继续覆盖 `resetExpansion` 纯函数；新增（如可行）`useViewEntryEffects` 不再调用 reset 的单元测试或改用组件级冒烟；至少完成切换矩阵手工回归。
- 版本：root 与 `apps/desktop/package.json` → 0.64.0（行为变化，非纯修复）。

## 4. 风险与权衡

- **内存**：7 个视图 DOM 常驻；列表已虚拟化，量级可控。用户明确要求保留状态，接受。
- **陈旧 UI**：缓存视图可能显示旧滚动/旧筛选；数据刷新仍会更新 props，`contextKey` 不随后台刷新变化，符合预期。
- **生命周期副作用**：观察器/监听器在隐藏期间保留；单实例、无持续触发，接受。若出现资源问题再按视图处理。
- **设置未保存表单**：切页保留草稿；用户可能期望离开即丢弃，但本任务明确选择保留。
- **目录展开态**：推翻旧 AC8；需在 ADR / change-log 明示，避免未来被当成回归“修回去”。

## 5. 验证

- 自动化：`pnpm typecheck`、`pnpm test`、`pnpm check:renderer`、`pnpm check:architecture`、`pnpm check:search-recall`、桌面 build。
- 手工切换矩阵（每个页面设置状态 → 切到另一页 → 返回）：
  - 歌曲：排序 / 筛选 / 滚动 / 播放高亮。
  - 文件夹：多层展开 + 选中目录 + 右栏滚动。
  - 搜词：滚动 + 已加载页 + 选中命中。
  - 在线歌单：列表排序 / 筛选 / 滚动。
  - 歌词统计：筛选 / 滚动。
  - 分词：输入 / 结果 / 页签。
  - 设置：未保存表单。
- 数据刷新：触发曲库更新 / 词频版本变化，确认数据更新但本地状态不被清空。
- 控制台无 error / Vue warning。
