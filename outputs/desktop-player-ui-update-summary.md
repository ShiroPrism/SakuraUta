# 桌面端音乐播放器 UI 更新总结

## 完成项

1. **无边框窗口 + 自定义标题栏**
   - Electron 主进程：`frame: false`、`titleBarStyle: 'hidden'`
   - 新增 IPC：`window-minimize`、`window-maximize`、`window-close`、`window-is-maximized`、`window-maximized-state`
   - 新增 `CustomTitleBar.vue`：应用图标菜单、拖拽区、窗口控制按钮；浏览器开发模式自动隐藏原生控制按钮

2. **移除 APP 外部整体内边距**
   - `App.vue` 根容器改为 `h-screen w-screen`，主体内容直接占满窗口

3. **搜词页右侧歌词面板**
   - `SearchView.vue` 改为 `grid-cols-[1fr_420px]` 左右两栏
   - 新增 `SimpleLyricsPanel.vue`：仅显示歌词、自动滚动到当前行；未播放时展示空状态

4. **“正在播放”全屏覆盖层**
   - 从首页/侧边栏移除 `now-playing` 导航项
   - 底部播放栏专辑图改为按钮，点击触发
   - 新增 `NowPlayingOverlay.vue`（`Teleport to="body"`）
   - 左侧 tab：`专辑图` / `分词`
   - 右侧 tab：`滚动歌词` / `歌词元信息`
   - 新增 `AlbumCoverView.vue`

## 验证

- chrome-devtools MCP 验证通过：
  - 首页无内边距、自定义标题栏显示
  - 侧边栏无“正在播放”
  - 搜词页左右两栏，右侧歌词实时滚动
  - 点击底部专辑图弹出全屏覆盖层
  - 覆盖层四 tab 可切换
  - 关闭覆盖层回到原页面，播放不中断
- `pnpm --filter @okashi/desktop build` 通过
- 提交：`f629a4a`
