# 桌面端音乐播放器 UI 更新 — 执行计划

## Ordered Implementation Checklist

### Phase A：窗口与自定义标题栏（main process + renderer）

1. **主进程窗口改造**
   - [ ] `apps/desktop/src/main.ts`：`BrowserWindow` 增加 `frame: false` 与 macOS `titleBarStyle: 'hidden'`。
   - [ ] `createMenu()` 改为 `Menu.setApplicationMenu(null)` 或空模板。
   - [ ] 新增 IPC handlers：`window-minimize`、`window-maximize`、`window-unmaximize`、`window-close`、`window-is-maximized`。
   - [ ] 在 `BrowserWindow` 上监听 `maximize` / `unmaximize` 事件，通过 `webContents.send('window-maximized-state', isMaximized)` 推送状态。

2. **preload 暴露窗口控制 API**
   - [ ] `apps/desktop/src/preload.ts`：新增 `windowMinimize()`、`windowMaximize()`、`windowUnmaximize()`、`windowClose()`、`onMaximizedChange(callback)`、`isMaximized()`。
   - [ ] 更新 `env.d.ts` 或 renderer 类型声明中的 `Window['okashi']` 接口。

3. **自定义标题栏组件**
   - [ ] 新建 `apps/desktop/src/renderer/components/navigation/CustomTitleBar.vue`。
   - [ ] 左侧：应用图标 + 弹出菜单（设置、退出）。
   - [ ] 中间：窗口标题 / 拖拽区。
   - [ ] 右侧：最小化、最大化（图标随状态切换）、关闭按钮。
   - [ ] 使用 `-webkit-app-region: drag/no-drag` 处理拖拽。
   - [ ] 浏览器开发模式下显示占位标题栏，按钮禁用。

4. **App.vue 集成标题栏**
   - [ ] 在 `SidebarNav` 上方引入 `CustomTitleBar`。
   - [ ] 调整整体布局：标题栏高度约 38px，内容区 `h-[calc(100vh-38px-84px)]`。

### Phase B：移除 APP 外部内边距

5. **根容器调整**
   - [ ] `App.vue:2` 移除 `p-7`，根 div 直接 `h-screen w-screen overflow-hidden`。
   - [ ] 内部容器移除 `rounded-[18px]`、`border`、`shadow-[0_24px_56px...]`。
   - [ ] 修正内容区高度为 `h-[calc(100vh-38px-84px)]`（标题栏 38px + 底部播放栏 84px）。
   - [ ] 确认 `SidebarNav` 与 `main` 的边框分割仍然可见。

### Phase C：搜词页右侧歌词面板

6. **SearchView 双栏改造**
   - [ ] `apps/desktop/src/renderer/views/SearchView.vue` 改为 `grid grid-cols-[1fr_420px]` 或 `flex` 左右两栏。
   - [ ] 左侧保留 `SearchInputHistoryPanel` + `SearchResultsPanel`，右侧新增 `LyricsDisplayPanel(timeline)`。
   - [ ] 新增从 `App.vue` 传入的歌词相关 props（与 `NowPlayingView` 一致）。
   - [ ] 右侧宽度可固定为 420-480px，确保歌词不被压缩。

7. **App.vue props 传递**
   - [ ] 在 `SearchView` 调用处传入 `displayedSongLines`、`activeLyricIndex`、`currentPlayTime` 等歌词状态。
   - [ ] 保持 `LyricsDisplayPanel` 接口不变，仅通过 props 注入数据。

### Phase D：正在播放覆盖层

8. **移除侧边栏"正在播放"导航**
   - [ ] `apps/desktop/src/renderer/composables/useNavigation.ts`：从 `SIDEBAR_ITEMS` 移除 `now-playing`。
   - [ ] `apps/desktop/src/renderer/types/ui.ts`：可选保留 `ViewId` 中的 `'now-playing'` 但标记为 deprecated，或保留以兼容旧 localStorage。
   - [ ] `useNavigation.ts` `onMounted`：若 localStorage 读出 `currentView === 'now-playing'` 则回退到 `'home'`。

9. **新建正在播放覆盖层**
   - [ ] 新建 `apps/desktop/src/renderer/components/NowPlayingOverlay.vue`。
   - [ ] 左侧顶部 tab：`cover` / `tokenization`。
   - [ ] 右侧顶部 tab：`timeline` / `metadata`。
   - [ ] 左侧 `cover` 视图新建 `AlbumCoverView.vue`。
   - [ ] 复用 `TokenizationPanel.vue` 和 `LyricsDisplayPanel.vue`。
   - [ ] 覆盖层使用 `fixed inset-0 z-50` 或 Teleport to body，关闭按钮在左上角/右上角。

10. **底部播放栏触发**
    - [ ] `BottomPlayerBar.vue`：专辑图包裹层添加 `@click` 事件，emit `open-now-playing`。
    - [ ] `App.vue`：监听事件并设置 `isNowPlayingOpen = true`。
    - [ ] `App.vue` 在 `CustomTitleBar`/`SidebarNav`/`BottomPlayerBar` 同层级渲染 `NowPlayingOverlay`。

11. **App.vue 视图切换清理**
    - [ ] 从 `App.vue` 的 `main` 中移除 `NowPlayingView` 的 `v-else-if="currentView === 'now-playing'"` 分支。
    - [ ] 保留 `NowPlayingView.vue` 文件，或将其内容迁移到 `NowPlayingOverlay.vue`。

### Phase E：验证与收尾

12. **类型检查与构建**
    - [ ] 运行 `pnpm --filter @okashi/desktop typecheck`。
    - [ ] 运行 `pnpm --filter @okashi/desktop build`。

13. **手动回归测试**
    - [ ] 启动应用，确认无窗口内边距、自定义标题栏正常。
    - [ ] 最小化/最大化/关闭按钮工作。
    - [ ] 侧边栏无"正在播放"项。
    - [ ] 进入搜词页，右侧显示歌词空状态。
    - [ ] 搜索关键词，播放结果，确认右侧歌词滚动。
    - [ ] 点击底部专辑图，打开正在播放覆盖层。
    - [ ] 切换左/右 tab，确认内容正确。
    - [ ] 关闭覆盖层，确认回到原页面且播放不中断。
    - [ ] 切换明暗主题，确认自定义标题栏与覆盖层颜色正常。

## Validation Commands

```bash
# 类型检查
pnpm --filter @okashi/desktop typecheck

# 构建
pnpm --filter @okashi/desktop build

# 开发模式（需要先启动后端）
pnpm --filter @okashi/desktop dev:server
pnpm --filter @okashi/desktop dev:browser
```

## Risky Files / Rollback Points

| 文件 | 风险 | 回滚方式 |
|------|------|----------|
| `apps/desktop/src/main.ts` | `frame: false` 可能导致窗口无法拖动或按钮失效 | 改回 `frame: true` 并恢复 `createMenu()` |
| `apps/desktop/src/renderer/App.vue` | 布局高度计算错误会导致内容被截断或出现滚动条 | 回退 `h-[calc(...)]` 到原始值 |
| `apps/desktop/src/renderer/views/SearchView.vue` | 双栏布局可能在小窗口下挤压搜索结果 | 调整右侧宽度或添加响应式隐藏 |
| `apps/desktop/src/renderer/components/NowPlayingOverlay.vue` | 覆盖层可能遮挡全局事件（如右键菜单、Anki 弹窗） | 降低 z-index 或改用 Dialog |

## Pre-start Gate

- [ ] `prd.md` 已通过 convergence pass，无重复事实或临时章节。
- [ ] `design.md` 与 `implement.md` 已存在且覆盖所有需求。
- [ ] 用户已明确批准本计划进入实现阶段。
