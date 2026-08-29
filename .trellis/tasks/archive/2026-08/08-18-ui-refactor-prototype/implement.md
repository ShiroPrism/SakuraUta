# Okashi 桌面端 UI 重构原型框架 — 执行计划

## 实施顺序

### Phase 0 — shadcn-vue 基础环境（前置）

1. 在 `apps/desktop` 目录下初始化 shadcn-vue
   - 运行 `pnpm dlx shadcn-vue@latest init`
   - 选择 `new-york` 风格以匹配 Tailwind v4
   - 配置组件目录为 `src/renderer/components/ui`
   - 配置 utils 别名为 `@/lib/utils`
2. 安装常用组件
   - `pnpm dlx shadcn-vue@latest add button card input tabs scroll-area dialog dropdown-menu badge skeleton separator`
3. 修复 TypeScript 路径解析
   - 在 `apps/desktop/tsconfig.json` 的 `paths` 中补充 `"@/*": ["./src/*"]`
4. 验证
   - 在 `App.vue` 中临时导入一个 shadcn `Button`，确认编译无类型错误
   - 运行 `pnpm --filter @okashi/desktop typecheck`

### Phase 1 — 壳体与导航（不破坏现有功能）

1. 创建类型文件 `apps/desktop/src/renderer/types/ui.ts`
   - 定义 `ViewId`、`ViewParams`、`SidebarItem`、`Playlist`、`WordStat`、`GojuuonWord` 等类型
2. 创建 `apps/desktop/src/renderer/composables/useNavigation.ts`
   - 维护 `currentView` 和 `viewParams`
   - 定义 `SIDEBAR_ITEMS` 配置
   - localStorage 持久化 `okashi:desktop-nav`
3. 创建 `apps/desktop/src/renderer/components/navigation/SidebarNav.vue`
   - 固定宽度侧边栏，图标 + 标签，基于 shadcn `button` + `scroll-area`
   - 激活态使用 `--colorCurekyunkyun` 相关 token
4. 创建 `apps/desktop/src/renderer/components/navigation/BottomPlayerBar.vue`
   - 左侧当前歌曲信息（封面 + 标题 + 艺术家）
   - 中间/右侧复用 `PlayerControls.vue`
5. 创建临时视图 `apps/desktop/src/renderer/views/ClassicView.vue`
   - 把现有 `App.vue` 中的左右双栏内容整体复制进来
   - 作为默认视图，确保旧功能在壳体改造后仍可运行
6. 改造 `apps/desktop/src/renderer/App.vue`
   - 改为三区壳体
   - 保留音频元素、Anki 弹窗、重建提示 toast、背景层
   - 使用 `useNavigation` 切换 `currentView`
   - 默认视图暂时为 `ClassicView`
   - 通过 `provide` 注入全局播放器状态
7. 调整 `apps/desktop/src/renderer/components/PlayerControls.vue`
   - 增加 `compact?: boolean` prop
   - 紧凑模式下减少间距，适配底部条
8. 验证
   - 启动浏览器模式检查壳体布局
   - 确认旧搜索/歌词/播放功能正常

### Phase 2 — 核心视图迁移

1. 创建 `apps/desktop/src/renderer/views/SearchView.vue`
   - 引入 `SearchInputHistoryPanel` 和 `SearchResultsPanel`
   - 从 `App.vue` 中拆分搜索相关状态和 props
2. 创建 `apps/desktop/src/renderer/views/LibraryView.vue`
   - 引入 `SongListPanel`
   - 微调列表在主编区内的样式
3. 创建 `apps/desktop/src/renderer/views/SettingsView.vue`
   - 引入 `SettingsPanel`
4. 创建 `apps/desktop/src/renderer/views/NowPlayingView.vue`
   - 顶部当前歌曲信息
   - 三个标签页：滚动歌词 / 分词 / 歌词元信息
   - 引入 `LyricsDisplayPanel`、`TokenizationPanel`、`LyricsMetadataPanel`
   - 从 `App.vue` 拆分相关状态
5. 更新 `App.vue`
   - 注册新视图组件
   - 移除 `ClassicView` 默认视图
   - 切换到新视图体系
6. 删除 `ClassicView.vue`
7. 验证
   - 各视图切换正常
   - 搜词、歌曲库、设置、正在播放功能完整
   - 底部播放条控制与主音频同步

### Phase 3 — 学习类原型视图

1. 创建 mock 数据文件 `apps/desktop/src/renderer/data/mockData.ts`
   - `MOCK_RECENTLY_PLAYED`
   - `MOCK_PLAYLISTS`
   - `MOCK_WORD_STATS`
   - `GOJUUON_GRID`（46 基础清音）
   - `MOCK_GOJUUON_WORDS`
   - `MOCK_IMPORT_PLATFORMS`
   - `MOCK_IMPORT_RESULT`
2. 创建新增 composables
   - `useRecentlyPlayed.ts`
   - `usePlaylists.ts`
   - `useWordStats.ts`
   - `useGojuuon.ts`
   - `useImport.ts`
3. 创建通用组件（基于 shadcn `card` / `badge` / `button`）
   - `PageHeader.vue`
   - `CoverCard.vue`
   - `MockBadge.vue`
4. 创建领域组件（基于 shadcn `card` / `button`）
   - `PlaylistCard.vue`
   - `WordStatRow.vue`
   - `KanaTile.vue`
5. 创建视图
   - `HomeView.vue`：最近播放卡片网格
   - `PlaylistListView.vue`：播放列表网格
   - `PlaylistDetailView.vue`：播放列表详情与歌曲列表
   - `WordStatsView.vue`：词频统计表格
   - `GojuuonView.vue`：五十音图网格
   - `GojuuonWordListView.vue`：某假名开头的词列表
   - `ImportView.vue`：平台选择 + URL 输入 + 模拟解析
6. 更新 `useNavigation` 和 `SidebarNav` 注册新视图
7. 验证
   - 所有新视图可访问
   - mock 数据显示正确
   - 视图间跳转正常

### Phase 4 — 持久化与收尾

1. `useNavigation` 接入 localStorage
2. `useRecentlyPlayed` 接入 localStorage，上限 30 条
3. `usePlaylists` 接入 localStorage，支持创建/删除
4. 在 `useAudioPlayer.playResult` 中调用 `recordRecentlyPlayed`
5. 清理 `App.vue` 中残留的 `LEFT_PANEL_ITEMS` 旧逻辑
6. 统一视图内边距、滚动条、空状态、hover 反馈
7. 添加 `MockBadge` 到所有 mock 视图
8. 运行 `pnpm --filter @okashi/desktop typecheck`
9. 修复类型错误

### Phase 5 — 验证

1. 启动后端：`pnpm --filter @okashi/desktop dev:server`
2. 启动浏览器：`pnpm --filter @okashi/desktop dev:browser`
3. 手动走查清单：
   - [ ] 壳体：侧边栏 + 主内容区 + 底部播放条可见，无重叠
   - [ ] 导航：切换视图、激活态、视图持久化
   - [ ] 首页：最近播放卡片
   - [ ] 搜词：搜索、历史、结果、播放命中
   - [ ] 歌曲库：列表、筛选、排序、播放
   - [ ] 正在播放：三标签切换、歌词跳转、分词弹窗、Anki
   - [ ] 播放控制：底部条所有控制可用
   - [ ] 播放列表：列表、详情、创建、导入 stub
   - [ ] 歌词统计：按 count 降序、百分比、scope 切换
   - [ ] 五十音：46 格、词列表、歌曲 mock
   - [ ] 导入：平台选择、URL 输入、模拟解析
   - [ ] 主题：暗色/亮色切换正确
   - [ ] 响应式：1280×800 与 1920×1080 无严重错乱
   - [ ] 持久化：刷新后导航、最近播放、播放列表保持

## 回滚点

- Phase 1 完成前保留 `ClassicView.vue`，可随时回退到旧布局
- 每 Phase 结束后提交一次 Git，便于分阶段回滚

## 开发命令

```bash
# 启动后端
cd F:/Sakura_Uta
pnpm --filter @okashi/desktop dev:server

# 启动浏览器开发服务器
pnpm --filter @okashi/desktop dev:browser

# 类型检查
pnpm --filter @okashi/desktop typecheck
```
