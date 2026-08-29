# 桌面端音乐播放器 UI 更新 — 技术设计

## Architecture Overview

本次改动集中在 `apps/desktop` 的 Electron 主进程与 Vue 渲染进程，后端与核心包保持不变。整体分为四条独立但可串行的改造线：

1. **窗口与布局**：主进程隐藏原生 frame，渲染进程占满窗口。
2. **自定义标题栏**：新增主进程 IPC + 渲染进程 `CustomTitleBar` 组件。
3. **搜词页歌词面板**：`SearchView` 改为左右两栏，右侧复用 `LyricsDisplayPanel`。
4. **正在播放覆盖层**：移除侧边栏 `now-playing` 导航，新增 `NowPlayingOverlay` 组件，由底部播放栏触发。

## Boundaries & Contracts

### 主进程窗口

- `apps/desktop/src/main.ts:89-99` 的 `BrowserWindow` 增加：
  - `frame: false`（Windows/Linux 完全隐藏原生边框）。
  - macOS 使用 `titleBarStyle: 'hidden'` 保留交通灯，或统一 `frame: false` 并自行绘制交通灯；本设计采用 `titleBarStyle: 'hidden'` 以减小平台差异。
  - `minWidth: 900`、`minHeight: 700` 保持不变。
- `createMenu()` 改为 `Menu.setApplicationMenu(null)` 或空模板，确保原生菜单栏不显示。
- 新增 IPC：
  - `window-minimize`
  - `window-maximize` / `window-unmaximize`（或统一 `window-toggle-maximize`）
  - `window-close`
  - `window-is-maximized`（用于同步按钮图标）
- 主进程通过 `BrowserWindow` 实例直接调用 `minimize()`、`maximize()`、`close()`。

### 渲染进程状态

- `CustomTitleBar.vue` 通过 `window.electronAPI`（preload 暴露）调用窗口控制 IPC。
- 新增 `useWindowControls()` composable，管理：
  - 最大化状态监听（`resize` 事件 + `window-is-maximized` IPC）。
  - 双击标题栏切换最大化。
- 标题栏的拖拽区通过 CSS `-webkit-app-region: drag` 实现；按钮和菜单使用 `-webkit-app-region: no-drag`。

### 搜词页与歌词共享状态

- `App.vue` 已通过 provide/inject 暴露 `AudioPlayerStateKey` 和 `AudioPlayerActionsKey`。
- `SearchView` 改为左右两栏后，右侧歌词面板直接注入上述 key 获取 `playingSongId`、`currentPlayTime`、`isPlaying` 等。
- 歌词滚动所需的所有逻辑（`displayedSongLines`、`activeLyricIndex` 等）继续由 `App.vue` 维护并作为 props 传递给 `LyricsDisplayPanel`。
- `SearchView` 新增 props：与 `NowPlayingView` 歌词相关 props 相同的一组（`displayedSongLines`、`activeLyricIndex`、`lyricPanelMode` 等），由 `App.vue` 统一提供。

### 正在播放覆盖层

- 新增 `isNowPlayingOpen` ref 在 `App.vue` 中管理。
- 覆盖层优先级高于 `main` 内容区，使用 `fixed inset-0 z-50` 或 shadcn-vue `Dialog` 的 `modal` 模式。
- 覆盖层不修改 `currentView`，关闭时自然回到原页面。
- 底部播放栏专辑图点击触发 `openNowPlaying()`。
- 覆盖层内部状态：
  - 左侧 tab：`cover` | `tokenization`
  - 右侧 tab：`timeline` | `metadata`
- 左侧 `cover` 视图新建 `AlbumCoverView.vue`（大图 + 标题/艺术家）。
- 左侧 `tokenization` 复用 `TokenizationPanel.vue`。
- 右侧 `timeline` 与 `metadata` 复用 `LyricsDisplayPanel.vue`。

## Data Flow

```
App.vue
├─ provide AudioPlayerStateKey / AudioPlayerActionsKey
├─ CustomTitleBar (via IPC ↔ main process)
├─ SidebarNav (移除 now-playing)
├─ main
│  ├─ HomeView / SearchView / LibraryView / ...
│  └─ SearchView
│     ├─ 左侧：SearchInputHistoryPanel + SearchResultsPanel
│     └─ 右侧：LyricsDisplayPanel(timeline)
├─ BottomPlayerBar
│  └─ 专辑图 click → App.vue:isNowPlayingOpen = true
├─ NowPlayingOverlay
│  ├─ 左侧 tab
│  │  ├─ AlbumCoverView
│  │  └─ TokenizationPanel
│  └─ 右侧 tab
│     └─ LyricsDisplayPanel(timeline | metadata)
└─ audio element
```

## Compatibility & Migration

- `ViewId` 类型中保留 `'now-playing'` 不会立即删除，但会从 `SIDEBAR_ITEMS` 移除，并在 `App.vue` 的视图渲染中不再作为 sidebar 视图渲染。
- 已有 localStorage 中保存的 `currentView: 'now-playing'` 需要在 `useNavigation.ts` 的 `onMounted` 中做一次回退到 `'home'` 的兼容处理。
- `NowPlayingView.vue` 可以保留作为 `NowPlayingOverlay` 的内部封装，或重命名为 `NowPlayingOverlay.vue`。
- 自定义标题栏在浏览器开发模式（`pnpm dev:desktop:browser`）下需要 fallback：检测 `window.electronAPI` 不存在时，只显示占位标题栏，按钮禁用或隐藏。

## Trade-offs

| 决策 | 选项 | 选择 | 理由 |
|------|------|------|------|
| 自定义标题栏跨平台 | `frame: false` 全平台统一 / macOS `hidden` | macOS `titleBarStyle: 'hidden'` | 减少 macOS 交通灯重绘工作量，保留系统原生拖拽体验 |
| 正在播放覆盖层技术 | shadcn Dialog / 自定义 fixed overlay | 自定义 fixed overlay（Teleport to body） | 更易实现全屏展开动画与双栏布局，无需引入 Dialog 依赖 |
| 搜词页歌词共享方式 | props 透传 / provide 注入 | props 透传（App → SearchView → LyricsDisplayPanel） | 与现有 NowPlayingView 一致，保持 `LyricsDisplayPanel` 接口不变 |
| 歌词空状态 | 在 LyricsDisplayPanel 内判断 / 外部传空数组 | 在 LyricsDisplayPanel 内判断 | 改动最小，复用现有空状态 |

## Operational / Rollback

- 如自定义标题栏导致窗口无法拖动，可临时在主进程改回 `frame: true` 并恢复原生菜单。
- 如覆盖层动画导致性能问题，可关闭动画直接 `v-if` 切换。
- 搜词页双栏布局在小于 900px 宽度时可能出现拥挤，后续可加入响应式断点隐藏右侧歌词（本次 MVP 以桌面窗口尺寸为主）。
