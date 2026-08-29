# 桌面端音乐播放器 UI 更新

## Goal

将 okashi 桌面端从"原型式三栏布局"升级为接近 Spotify / Apple Music 等商业桌面音乐播放器的标准交互：内容占满窗口、自定义标题栏、搜词时即可看歌词、正在播放通过底部播放栏触发。

## Background / Confirmed Facts

- `apps/desktop/src/renderer/App.vue:2` 根容器使用 `p-7`，在窗口四周留下 28px 内边距，内部再用 `rounded-[18px] border` 画一个"卡片"。
- `apps/desktop/src/renderer/App.vue:25` 内容区高度为 `h-[calc(100vh-56px)]`，而实际底部播放栏 `BottomPlayerBar.vue:3` 高度为 84px，存在高度预留不一致。
- `apps/desktop/src/main.ts:89-99` 的 `BrowserWindow` 未设置 `frame: false`，`main.ts:240-269` 使用 `Menu.setApplicationMenu` 创建原生菜单栏。
- `apps/desktop/src/renderer/composables/useNavigation.ts:12` 把 `now-playing` 作为侧边栏导航项；用户希望从导航中移除。
- `apps/desktop/src/renderer/components/navigation/BottomPlayerBar.vue:6-13` 的专辑图当前为纯展示，无点击交互。
- `apps/desktop/src/renderer/views/SearchView.vue` 为单列垂直布局（搜索输入 + 结果列表），没有歌词区域。
- `apps/desktop/src/renderer/views/NowPlayingView.vue` 为顶部 tab + 单面板布局，tab 为"滚动歌词 / 分词 / 歌词元信息"。
- `apps/desktop/src/renderer/components/LyricsDisplayPanel.vue` 已支持 `timeline` 与 `metadata` 两种模式，可直接复用。
- `apps/desktop/src/renderer/components/TokenizationPanel.vue` 已存在，可复用于新"正在播放"左侧面板。
- App.vue 通过 `AudioPlayerStateKey` / `AudioPlayerActionsKey` provide 全局播放状态，避免深层 prop drilling。

## Requirements

1. **移除 APP 外部整体内边距**
   - 根容器不再保留 `p-7`，主体内容直接占满整个 Electron 窗口。
   - 移除内部容器的 `rounded-[18px]` 边框/圆角（保留底部播放栏与侧边栏必要的分割线）。
   - 修正内容区高度，使其与底部播放栏实际高度一致。

2. **替换 Electron 原生菜单栏为自定义菜单栏**
   - 主进程窗口关闭原生 frame，渲染进程顶部增加自定义标题栏（custom title bar）。
   - 自定义标题栏仅保留：左侧应用图标菜单（收纳退出、设置等核心入口）、窗口标题/拖拽区、右侧最小化 / 最大化 / 关闭按钮。
   - 在 Windows 上实现 `-webkit-app-region: drag` 拖拽区域与按钮的 `no-drag`；macOS 保留交通灯可由系统绘制或同样隐藏后自定义。
   - 保留现有键盘快捷键（如 `CmdOrCtrl+Q` 退出），通过 IPC 实现；复制粘贴等编辑快捷键仍由 Electron 默认 role 处理。

3. **搜词页右侧显示实时滚动歌词**
   - `SearchView` 在搜索后改为左右两栏：左侧保留搜索输入与结果列表，右侧显示当前播放歌曲的滚动歌词。
   - 右侧使用 `LyricsDisplayPanel` 的 `timeline` 模式，与 `NowPlayingView` 共用同一套歌词状态与时间同步逻辑。
   - 一进入"搜词"页面右侧歌词区域即显示；未搜索或未播放歌曲时展示空状态。
   - 确保用户能看到完整歌词内容，不被搜索面板截断。

4. **重构"正在播放"页面为弹窗式交互**
   - 将 `now-playing` 从侧边栏导航 `SIDEBAR_ITEMS` 中移除，并从 `ViewId` 类型与 `App.vue` 的视图切换中解耦。
   - 点击底部播放栏专辑图后，弹出全屏/大尺寸"正在播放"覆盖层，类似 Apple Music / Spotify 的展开动画；关闭后回到原页面。
   - 弹出的"正在播放"页面采用左右两栏：
     - **左侧**：顶部 tab 切换"专辑图"与"分词"视图。
     - **右侧**：顶部 tab 切换"滚动歌词"与"歌词元信息"视图。
   - 专辑图视图展示当前封面大图与歌曲标题/艺术家；分词视图复用 `TokenizationPanel`。
   - 滚动歌词视图复用 `LyricsDisplayPanel` 的 `timeline` 模式；歌词元信息视图复用 `metadata` 模式。
   - 弹窗关闭后回到之前的页面，不影响当前播放。

## Acceptance Criteria

- [ ] 启动后窗口四周无内边距，内容直达边缘；调整窗口大小时无滚动条或空白边。
- [ ] 顶部显示自定义菜单栏，原生菜单栏不可见；最小化/最大化/关闭按钮工作正常。
- [ ] 侧边栏导航中不再出现"正在播放"项；首页仍正常显示最近播放。
- [ ] 进入"搜词"页面并搜索后，右侧出现实时滚动歌词；播放歌曲时歌词随时间高亮滚动。
- [ ] 点击底部播放栏专辑图，弹出"正在播放"覆盖层；覆盖层左侧可在专辑图/分词间切换，右侧可在滚动歌词/歌词元信息间切换。
- [ ] 关闭"正在播放"覆盖层后，返回之前的页面，播放不中断。
- [ ] 明暗主题切换后，新 UI 仍保持可读性，自定义标题栏颜色跟随主题。
- [ ] 运行 `pnpm --filter @okashi/desktop build` 通过，无新增类型错误。
- [ ] 手动回归：启动应用、搜索关键词、播放结果、查看歌词、打开/关闭正在播放页面。

## Out of Scope

- 不修改播放核心逻辑（`useAudioPlayer`、`useLyricsTimeline` 等）。
- 不新增歌曲推荐、播放队列、设备切换等额外商业播放器功能。
- 不修改后端 API 或索引逻辑。
- 自定义菜单栏的完整菜单项（如 View、Window、Help）仅保留核心入口，后续可扩展。

## Key Decisions

- 自定义标题栏仅保留应用图标菜单 + 窗口标题/拖拽区 + 最小化/最大化/关闭按钮，不重建完整 File/Edit 菜单。
- "正在播放"使用全屏/大尺寸覆盖层，关闭后返回原页面。
- "搜词"页面右侧歌词区域始终显示，未搜索/未播放时展示空状态。
