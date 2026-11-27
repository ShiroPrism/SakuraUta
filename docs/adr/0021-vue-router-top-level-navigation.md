# ADR-0021: vue-router 接入——hash 模式，只路由顶层页面

- 状态：已接受（2026-09-14）

> **修订注记（2026-11-27）**：路由表后续经多次收口与功能演进：`/home`（`/` 直接重定向至 `/search`）、`/playlists/:playlistId` 与 `/gojuuon` 已移除，`/playlists` 则由 ADR-0042 / 0046 作为在线歌单顶层入口回归；现行共 7 个顶层路由（`search`、`library`、`folders`、`playlists`、`word-stats`、`tokenize`、`settings`），且 `dev:desktop:browser` 已于 0.85.0 退场。

## 背景

桌面端此前没有路由：`useNavigation.ts` 用一个 `currentView` ref + localStorage（`okashi:desktop-nav`）驱动 App.vue 里的 10 个 View 的 `v-if` 链。要接入 vue-router（Vue 3 官方 Router API），需要决定三件事：

1. **history 模式**：生产环境 renderer 以 `file://` 加载本地 `index.html`（`mainWindow.getRendererEntryUrl`），没有 web server 做 history fallback；dev 走 `ELECTRON_RENDERER_URL`；另有 `dev:desktop:browser` 纯浏览器模式。
2. **路由范围**：哪些东西成为 Route View，哪些仍是普通组件。
3. **状态架构**：App.vue 是唯一 composition root（约 20 个 composable 在此解构，以巨量 props 下发给纯展示的 View）。接路由时数据流怎么办。

## 决策

### 1. `createWebHashHistory`

- `createWebHistory` 在 `file://` 下一旦 push 出 `/search`，reload 变成 `file:///…/search` → 白屏，无 fallback 可救。
- `createWebMemoryHistory` 刷新丢位置。
- hash 模式三种环境刷新均安全，是 Electron 的通行做法。URL 形如 `index.html#/search`。

### 2. 只路由 sidebar 级顶层页面

路由表与 sidebar 各项 1:1，外加唯一的参数子路由（0.33.0 起 sidebar 为十项，新增 `folders`）：

| path | name | View |
| --- | --- | --- |
| `/` | home | HomeView |
| `/search` | search | SearchView |
| `/library` | library | LibraryView |
| `/folders` | folders | FoldersView |
| `/playlists` | playlists | PlaylistListView |
| `/playlists/:playlistId` | playlist-detail | PlaylistDetailView |
| `/word-stats` | word-stats | WordStatsView |
| `/gojuuon` | gojuuon | GojuuonView |
| `/tokenize` | tokenize | TokenizerView |
| `/import` | import | ImportView（ADR-0046 已删除） |
| `/settings` | settings | SettingsView |
| `/:pathMatch(.*)*` | — | redirect → `/`（兜底） |

- 路由 **name 复用既有 `ViewId` 值**，SidebarNav / `PAGE_TITLES` 等按 name 对齐，零重命名。
- **歌词不是路由**：歌词活在全局 `NowPlayingOverlay` 浮层，跨页面存在，留在 RouterView 外。
- **词典不是路由**：释义词典管理（`DictionaryManager`）嵌在设置页内、分词词典面板嵌在分词调试页内，职责是设置/工具的子区块，不凑顶层路由。
- 弹窗（AnkiCardModal）、队列面板（QueuePanel）、底部播放条（BottomPlayerBar）均不属于路由。
- 路由 name 不在 `ViewId` 内的未知 hash 一律重定向回 `/`，避免 RouterView 渲染出无 bindings 的空白视图。

### 3. App.vue 保持唯一 composition root

- `useNavigation.ts` 删除，router 成为唯一导航事实源：`currentView = computed(() => route.name)`。
- 十个 View 文件**一行未改**：`<RouterView v-slot="{ Component }">` + `<component :is="Component" v-bind="viewBindings" />`，`viewBindings` 是 App.vue 里按路由 name 组装的 props/事件对象（等价于原先每个 View 的模板绑定）。数据流仍是 composable → App.vue → props → View。
- 不引入 Pinia、不把状态下沉进 View——那是与本任务无关的架构重构。
- 代价：`v-bind` 对象绑定使 vue-tsc 级别的模板 props 类型检查失效（本项目 typecheck 本就只跑 `tsc`，不覆盖 `.vue` 模板，无工具链回退）。

### 4. 启动恢复与持久化的时序（易错点）

刷新（`webContents.reload`）时 URL 自带 hash，天然保留路由——这是 hash 模式的免费收益。但**应用完全重启**时 `loadURL` 固定入口、无 hash，要延续 useNavigation 时代"回到上次页面"的行为，需要 localStorage（`okashi:desktop-nav`，新格式 `{ hash }`，兼容旧格式 `{ currentView, viewParams }` 一次性迁移）。

关键时序约束：**`createWebHashHistory()` 在 `createRouter` 时（router.ts 模块加载）就读取并缓存 `location.hash` 作为初始位置**。因此恢复必须在 `createRouter` 之前，用 `history.replaceState` 把目标 hash 同步种进 URL——router 初始导航直达目标。曾在 mount 前 `router.replace(stored)` 的方案被实测否决：与初始 `'/'` 导航竞态，replace 落败且初始导航的 `afterEach` 会把存储覆盖成 `'/'`。

### 5. 其余约定

- `SIDEBAR_ITEMS` 随路由表迁入 `router.ts`（单一事实源），`SidebarItem` 去掉无用的 `view` 字段；SidebarNav 组件零改动（props/emits 不变，select 时 App.vue 做 `router.push`）。
- `navigateBack` 保留"子视图回父列表页、其余回首页"的既有语义（不是浏览器历史后退）。
- View 全量 eager import，不做路由级代码分割（Electron 本地加载无收益）。

## 后果

### 正面

- 刷新/深链/重启三场景路由全部可恢复；Electron main process / IPC 零改动。
- 未知 hash 不再渲染空白页；sidebar 高亮（`aria-current`）与标题栏自动随路由走。
- 行为对比 useNavigation 时代的唯一**改进**：刷新停留在 `#/playlists/:id` 详情页（旧实现恢复时只认 sidebar 项，详情页回落首页）。

### 负面 / 需要接受

- URL 带 `#/` 前缀，不如 history 模式干净（Electron 本地文件的硬约束）。
- `viewBindings` 是一张 ~200 行的手写映射表，新增 View 时必须同步补一个 case；漏写不会有类型错误，只有运行时空白/缺 props。
- 既有死监听按原样保留：ImportView 的 `update:url` 事件在 App 侧历史上监听的是 `update-url`（不匹配，等于从未生效），迁移时保持死监听而非顺手修复，避免行为变化。该视图已在 ADR-0046 中删除，监听随之消失。

### 遗留债务（不在本任务修）

- 巨型 props 绑定表本质是"App.vue 单根供数"架构的延续；若未来拆 view 级供数（或引入状态管理），`viewBindings` 应随之消解。
- `SearchView` 的歌词面板 props 与 `NowPlayingOverlay` 高度同源，存在双份维护（接入路由前已如此）。

## 修订注记（2026-11-05）

ADR-0056 将 `RouterView` 从“仅缓存 `SearchView`”改为全量 `KeepAlive`：

- 所有 sidebar 顶层视图切页只 deactivate，不重建；滚动由 `useScrollRestore` 显式捕获/恢复。
- 目录展开态不再在进入 `folders` 时复位（推翻 change-log/0.33.0 AC8）。
- 数据刷新仍由 `useViewEntryEffects` / `useDerivedDataRefresh` 驱动；只更新数据，不清本地状态。
- 浮层、播放队列、底栏、NowPlaying 面板仍在 RouterView 外，不受缓存影响。
