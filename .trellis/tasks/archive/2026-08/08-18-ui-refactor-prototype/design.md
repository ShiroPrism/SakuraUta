# Okashi 桌面端 UI 重构原型框架 — 技术设计

## 架构概述

继续沿用 Electron + Vue 3 Composition API + 独立 composable 的现有架构，不引入新状态管理库或路由库。本次重构核心是：
1. 把 `App.vue` 的布局从「左右双栏」改为「侧边栏 + 主内容区 + 底部播放条」
2. 把现有面板组件拆分为独立视图组件（views）
3. 新增与学习相关的原型视图（播放列表、词频统计、五十音图、导入）
4. 通过 `provide/inject` 在 `App.vue` 注入全局播放器状态，降低视图间 prop drilling

## 布局设计

```
App.vue
├─ BackgroundLayer        (背景渐变 + 光斑)
├─ RebuildToast           (索引重建提示)
├─ SidebarNav             (左侧固定 ~220px)
├─ MainContent            (flex-1 圆角容器)
│  └─ <component :is="currentViewComponent">
│     ├─ HomeView
│     ├─ SearchView
│     ├─ LibraryView
│     ├─ NowPlayingView
│     ├─ PlaylistListView / PlaylistDetailView
│     ├─ WordStatsView
│     ├─ GojuuonView / GojuuonWordListView
│     ├─ ImportView
│     └─ SettingsView
├─ BottomPlayerBar        (固定 ~84px)
│  ├─ NowPlayingInfo
│  └─ PlayerControls
└─ AnkiCardModal
```

### 组件基础：shadcn-vue

引入 `shadcn-vue`（Tailwind CSS v4 / new-york 风格）作为基础组件层，避免从零写 Button / Card / Tabs / Input 等原子组件，加快重构速度。约定如下：

| 项 | 约定 |
|---|---|
| 组件目录 | `apps/desktop/src/renderer/components/ui`（通过 `components.json` 配置） |
| 公共工具 | `apps/desktop/src/renderer/lib/utils.ts`（`cn` 辅助函数） |
| 图标 | shadcn 组件默认使用 `@lucide/vue`；项目自定义组件保留现有 `lucide-vue-next`，后续可统一迁移 |
| 样式覆盖 | shadcn 组件以 CSS 变量主题工作；本项目额外用 `--ok-*` token 覆盖背景/边框/文字层级，保持现有视觉 |

复用 shadcn 组件清单（按需添加）：
- `Button`：所有按钮/图标按钮
- `Card`：封面卡片、播放列表卡片、统计卡片
- `Input`：搜索框、URL 输入
- `Tabs`：`NowPlayingView` 三标签切换
- `ScrollArea`：侧边栏、内容区滚动容器
- `Dialog`：创建播放列表、导入确认
- `DropdownMenu`：播放列表操作菜单
- `Badge`：mock 角标、scope 标签
- `Skeleton`：加载占位
- `Separator`：分隔线

### 样式 token 复用

| Token | 用途 |
|---|---|
| `--ok-shell` | 侧边栏、主内容区背景 |
| `--ok-shell-strong` | `NowPlayingView`、底部播放条背景 |
| `--ok-shell-border` | 面板/侧边栏/底部条边框 |
| `--ok-paper` / `--ok-paper-soft` | 搜索框、设置表单高可读表面 |
| `--ok-text-primary` / `--ok-text-secondary` / `--ok-text-muted` | 文字层级 |
| `--colorCurewink` / `--colorCureidol` / `--colorCurekyunkyun` | 主题色语义 |
| `--ok-control-bg` / `--ok-control-hover` / `--ok-control-border` | 列表项/按钮 hover |
| `.ok-scroll` | 自定义滚动条 |

## 路由设计

不引入 vue-router。使用 `useNavigation` composable 维护 `currentView` ref，通过 `<component :is="currentViewComponent">` 切换视图。

```ts
type ViewId =
  | 'home'
  | 'search'
  | 'library'
  | 'now-playing'
  | 'playlists'
  | 'playlist-detail'
  | 'word-stats'
  | 'gojuuon'
  | 'gojuuon-words'
  | 'import'
  | 'settings';
```

视图参数（如 `playlist-detail` 的 playlistId、`gojuuon-words` 的 kana）通过 `useNavigation` 中的 view state 对象传递。

## 状态管理

### 全局播放器状态（provide/inject）

在 `App.vue` 组装 `useAudioPlayer` 后，通过 `provide` 导出：

```ts
// AudioPlayerStateKey
{
  playingSongId: Ref<string | null>;
  isPlaying: Ref<boolean>;
  currentPlayTime: Ref<number>;
  duration: Ref<number>;
  volume: Ref<number>;
  playbackRate: Ref<number>;
}

// AudioPlayerActionsKey
{
  playResult: (hit: SearchHit) => Promise<void>;
  togglePlay: () => void;
  playPrevious: () => void;
  playNext: () => void;
  onSeek: (time: number) => void;
  setVolume: (v: number) => void;
  setPlaybackRate: (r: number) => void;
}
```

### 新增 composables

| Composable | 状态 | 持久化 |
|---|---|---|
| `useNavigation.ts` | `currentView`、viewParams、侧边栏配置 | `localStorage: okashi:desktop-nav` |
| `useRecentlyPlayed.ts` | 最近播放列表（上限 30） | `localStorage: okashi:recently-played` |
| `usePlaylists.ts` | 播放列表数组、CRUD、导入占位 | `localStorage: okashi:playlists` |
| `useWordStats.ts` | 词频结果、scope、排序 | 不持久化（mock） |
| `useGojuuon.ts` | 46 基础假名、词映射 | 不持久化（mock） |
| `useImport.ts` | 平台选择、URL、解析状态 | 不持久化（stub） |

### 现有 composables

保持接口不变，仅调整在 `App.vue` 中的组合位置：
- `useSearch` → `SearchView`
- `useSongList` → `LibraryView`
- `useLyricsDisplay` / `useLyricsTimeline` / `useTokenization` / `useLyricsMetadata` / `useShadowReading` → `NowPlayingView`
- `useSettings` → `SettingsView`
- `useAnki` → `App.vue`（全局弹窗）

## 组件设计

### shadcn-vue 原子组件（按需安装）

存放在 `apps/desktop/src/renderer/components/ui/`，由 CLI 管理：
- `button`、`card`、`input`、`tabs`、`scroll-area`、`dialog`、`dropdown-menu`、`badge`、`skeleton`、`separator`

### 新增通用组件（项目自定义）

- `SidebarNav.vue`：侧边栏，基于 shadcn `button` + `scroll-area`
- `BottomPlayerBar.vue`：底部条，组合 `NowPlayingInfo` + `PlayerControls`
- `PageHeader.vue`：页面标题 + 返回/操作区
- `CoverCard.vue`：封面 + 标题 + 副标题通用卡片（基于 shadcn `card`）
- `MockBadge.vue`：原型数据角标（基于 shadcn `badge`）

### 新增领域组件（项目自定义）

- `PlaylistCard.vue`：播放列表卡片（基于 shadcn `card`）
- `WordStatRow.vue`：词频统计行
- `KanaTile.vue`：五十音格子按钮（基于 shadcn `button`）

### 视图组件

- `HomeView.vue`：最近播放网格
- `SearchView.vue`：搜索主视图
- `LibraryView.vue`：歌曲库主视图
- `NowPlayingView.vue`：沉浸式播放 + 三标签切换
- `PlaylistListView.vue` / `PlaylistDetailView.vue`
- `WordStatsView.vue`
- `GojuuonView.vue` / `GojuuonWordListView.vue`
- `ImportView.vue`
- `SettingsView.vue`

## Mock 数据

所有 mock 数据集中在 `apps/desktop/src/renderer/data/mockData.ts`，导出均带 `// PROTOTYPE-MOCK` 注释：

- `MOCK_RECENTLY_PLAYED`
- `MOCK_PLAYLISTS`
- `MOCK_WORD_STATS`
- `GOJUUON_GRID`
- `MOCK_GOJUUON_WORDS`
- `MOCK_IMPORT_PLATFORMS`
- `MOCK_IMPORT_RESULT`

## 兼容性

- 最小窗口尺寸：1280×800
- 1120px 以下侧边栏可考虑折叠为图标栏（本阶段可选）
- 现有 `PlayerControls.vue` 增加 `compact?: boolean` prop 以适配底部条

## 风险与兜底

| 风险 | 兜底 |
|---|---|
| 动态视图导致 prop drilling 复杂 | `App.vue` provide 全局播放器状态 |
| 底部条与 `NowPlayingView` 控制重复 | 底部条负责常驻控制，`NowPlayingView` 不显示完整控制条 |
| 旧功能回归 | Phase 1 用 `ClassicView.vue` 兜底，每阶段跑 typecheck + 浏览器验证 |
| Mock 替换工作量大 | 所有 mock 集中在 `mockData.ts` 并标注 |
