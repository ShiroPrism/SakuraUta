# 移除首页/歌单/导入三个原型页，搜词成为落地页

> Trellis 任务：`.trellis/tasks/09-23-remove-prototype-pages`
> 复杂度：复杂（`prd.md` + `design.md` + `implement.md`）
> 目标版本：`0.34.0`（功能移除，提升次版本）

## Goal

把仓内三个**纯 mock 的原型页**从应用中彻底移除 —— 首页（内容只有「最近播放」）、歌单（列表 + 详情）、导入 —— 连同它们的路由、侧栏入口、composable、mock 数据与类型。随之把 **「搜词」设为应用落地页**：`/` 重定向到 `/search`，侧栏首项即搜词，启动时高亮落在它上面。并给「启动路由恢复」补一道白名单校验，使老用户机器上残留的陈旧 hash（`#/home` / `#/import` / `#/playlists/xxx`）不会把应用种到一个已不存在的视图上。

## Background（实测事实，非推测）

1. **「最近播放」不是页面，也没有路由**。`views/` 下不存在 RecentlyPlayed 视图；「最近播放」是 `views/HomeView.vue` 的**唯一内容**（`<h3>最近播放</h3>` + `CoverCard` 网格 + `MockBadge`，`defineProps` 只有 `recentlyPlayed` 一项）。侧栏那一项的 `id`/label 是 `home`/「首页」—— 所以「删除最近播放」在代码上等价于「删除首页」。
2. **三个功能全部只在 renderer**：主进程 / IPC / preload / HTTP API / SQLite schema **零关联**。不涉及 `pnpm dev:cli -- rebuild`，不涉及 `data/settings.json`，不涉及 `window.okashi`。
3. **三页的数据全是一次性 mock**：`data/mockData.ts` 的 4 个导出（`MOCK_RECENTLY_PLAYED` / `MOCK_PLAYLISTS` / `MOCK_IMPORT_PLATFORMS` / `MOCK_IMPORT_RESULT`）**只**被 `useRecentlyPlayed` / `usePlaylists` / `useImport` 引用；导入页的「解析」是 `useImport.parsePlaylist()` 里 `await sleep(800)` 后返回 `MOCK_IMPORT_RESULT`，**唯一产出**是 `playlistsCtl.addPlaylist(...)`（即「导入」只生产歌单）。
4. **歌单的持久化只有 localStorage**（键 `okashi:playlists`），最近播放同理（`okashi:recently-played`），上限 30 条。导航位置存 `okashi:desktop-nav`（`{ hash }`，兼容旧格式 `{ currentView, viewParams }`）。
5. ⚠️ **`playlist` 这个名字在代码里另有所指**：`WordStatsScope = 'library' | 'playlist'`（`shared/types/wordStats.ts:1`）里的 `playlist` 是**播放队列**，界面文案写的正是「当前播放队列」（`WordStatsView.vue:18`），取词范围来自 `playbackQueue`（`useDerivedDataRefresh.ts:28`），后端按 `scope === 'playlist'` 收 `songIds`（`main/handlers/queryHandlers.ts:31`），缓存键前缀 `playlist|`（`useWordStats.ts:155`）。**这是本次唯一的静默误删风险点。**
6. **孤儿会连带产生**：`components/common/CoverCard.vue` 与 `common/MockBadge.vue` 的使用方**全部**落在被删的 4 个 View 内 —— 删完后 `components/common/` 整个目录变成孤儿。
7. **`packages/online-music/` 是未入库的孤立产物**：只有 `dist/` + `node_modules/`，**无 src、无 package.json**；`git ls-files packages/online-music` 返回 0 条，`git status --ignored` 显示 `!! packages/online-music/`。仓内无任何代码引用它，导入页也不依赖它。**删除不可恢复**（git 里没有副本）。
8. **门禁的盲区**：`pnpm typecheck` 与 `pnpm --filter @okashi/desktop build` **都不检查 `.vue` 的类型**，所以「路由 name 指向了已删组件」「模板 props 多了/少了字段」这类错误只能在实机暴露。

## Requirements

### R1 移除「首页（最近播放）」

- R1.1 删除 `apps/desktop/src/renderer/views/HomeView.vue`。
- R1.2 删除 `composables/useRecentlyPlayed.ts` 与 `types/ui.ts` 的 `RecentlyPlayedItem`。
- R1.3 `App.vue` 删除 `useRecentlyPlayed` 的装配，以及 `playResult` 里 `recentlyPlayedCtl.recordRecentlyPlayed(...)` 那段副作用（`playResult` 的其余语义**必须逐字不变**：仍是「调 `audio.playResult`」）。
- R1.4 删除 `router.ts` 的 `{ path: '/', name: 'home', component: HomeView }`、`ViewId` 的 `'home'`、`SIDEBAR_ITEMS` 的 home 项、`PAGE_TITLES.home`。
- R1.5 因为 HomeView 消失，`CoverCard.vue` 与 `MockBadge.vue` 一并删除，`components/common/` 目录整体移除（见 R6.1 的孤儿清单）。

### R2 移除「歌单」

- R2.1 删除 `views/PlaylistListView.vue`、`views/PlaylistDetailView.vue`、`components/playlist/PlaylistCard.vue`（含空的 `components/playlist/` 目录）。
- R2.2 删除 `composables/usePlaylists.ts` 与 `types/ui.ts` 的 `Playlist`。
- R2.3 删除路由 `/playlists` 与 `/playlists/:playlistId`、`ViewId` 的 `'playlists'` 与 `'playlist-detail'`、`SIDEBAR_ITEMS.playlists`、`PAGE_TITLES.playlists`。
- R2.4 `useAppNavigation`：删除 `UseAppNavigationOptions.playlists`、`currentPlaylist`、`pageTitle` 的 `playlist-detail` 分支、`navigateBack` 的 `playlist-detail` 分支。
- R2.5 `router.ts` 的 `legacyNavToPath` 删除 `playlist-detail` + `viewParams.playlistId` 的旧格式分支。
- R2.6 ⚠️ **不得改动** `scope='playlist'` 那条链路：`shared/types/wordStats.ts`、`main/handlers/queryHandlers.ts`、`useDerivedDataRefresh.ts`、`useWordStats.ts`、`views/WordStatsView.vue` 保持原样（理由见 Background 5 与 design.md §4）。

### R3 移除「导入」

- R3.1 删除 `views/ImportView.vue`、`composables/useImport.ts`、`types/ui.ts` 的 `ImportPlatform`。
- R3.2 删除路由 `/import`、`ViewId.import`、`SIDEBAR_ITEMS.import`、`PAGE_TITLES.import`。
- R3.3 `App.vue` 删除 `useImport` 装配与 `handleParseImport`；`useViewBindings.ts` 删除 `importFlow` 依赖、`shell.onParseImport` 与 `case 'import'`。
- R3.4 ⚠️ **不改动** `packages/online-music/`（Background 7；另行处置）。

### R4 「搜词」成为应用落地页

- R4.1 `SIDEBAR_ITEMS` 收敛为 **7 项**，顺序固定：`search`(搜词) → `library`(歌曲) → `folders`(文件夹) → `word-stats`(歌词统计) → `gojuuon`(五十音) → `tokenize`(分词) → `settings`(设置)。搜词回到首项。
- R4.2 `/` 用 `{ path: '/', redirect: '/search' }`；**不保留** `home` 这个路由 name（不留别名）。
- R4.3 未知 hash 的兜底 `{ path: '/:pathMatch(.*)*', redirect: ... }` 目标由 `'/'` 改为 `'/search'`（避免多一跳中转）。
- R4.4 `currentView` 在 `route.name` 非字符串时回落 `'search'`（原为 `'home'`）。
- R4.5 `navigateBack` 的非子视图落点由 `home` 改为 `search`（子视图分支随 R2.4 一起删除，函数退化为「一律回搜词」）。
- R4.6 侧栏高亮**不需要新增代码**：选中态是 `currentView === item.id` 的派生，路由是唯一事实源；`aria-current="page"` 同理。验收只验证结果，不新增状态。
- R4.7 `pageTitle` 的兜底值改为 `PAGE_TITLES[currentView] ?? '搜词'`（不再可能出现「首页」）。

### R5 启动路由恢复的白名单校验

- R5.1 `readStoredRoutePath` 增加存在性校验：`hash` 形式的存储值**只在其首段属于现存顶层视图 id 时**才返回；`/home`、`/import`、`/playlists`、`/playlists/xxx` 及任何未知路径一律返回 `null`（= 不种 URL，走 `/` → `/search`）。旧格式 `{ currentView, viewParams }` 同理由 `SIDEBAR_ITEMS` 判定，已删 id 自然落空。
- R5.2 **不写任何 localStorage 清理代码**：`okashi:playlists` / `okashi:recently-played` 作为死键保留（不读即无害），不为已删功能留墓碑代码。

### R6 文档、产物与孤儿清理

- R6.1 删除全部孤儿文件：`components/common/CoverCard.vue`、`components/common/MockBadge.vue`、`components/playlist/PlaylistCard.vue`、`data/mockData.ts`、`composables/useImport.ts`、`composables/usePlaylists.ts`、`composables/useRecentlyPlayed.ts`、`views/HomeView.vue`、`views/ImportView.vue`、`views/PlaylistListView.vue`、`views/PlaylistDetailView.vue`。**删前逐个确认「最后一个引用点确实在删除名单内」**，不做盲 grep 式清扫。
- R6.2 新增 `change-log/0.34.0.md`，写清「删了什么 / 为什么（三个页面都是 PROTOTYPE-MOCK）/ 升级注意（陈旧 hash 与 localStorage 的行为）/ 为什么不开 ADR」。`package.json` 版本号**不动**。
- R6.3 更新 `CONTEXT.md`：删除「歌单（Playlist）」词条；「子视图（Sub-view）」词条保留但标注「当前无实例（原 `playlist-detail` 已移除）」并说明 `?dir=` 是同视图参数而非子视图。
- R6.4 更新 `apps/desktop/AGENTS.md`：回归覆盖面里的「侧栏九页」改为「侧栏七页」，并与实际项数对齐。
- R6.5 更新 `DESIGN.md`：品牌 CTA 举例去掉「解析导入」「新建歌单」；歌单术语段改为历史说明。
- R6.6 新增 `tests/check-prototype-pages-removed.mjs`（**环境无关**，真实库路径只作 `--root` 参数）并在根 `package.json` 加脚本入口。
- R6.7 `.trellis/spec/frontend/*` 的同步（歌单词条、`state-management.md` 的 localStorage 键清单、`index.md` 里两处「记最近播放」）在 Phase 3.3 执行，由 `trellis-update-spec` 承载。

## Out of Scope

- `packages/online-music/`（R3.4）。
- 词频统计 `scope` 值的改名（`playlist` → `queue`）—— 属另一件事，且删掉歌单后该词在库里**只剩一个所指**，歧义自解（R2.6）。
- 新增任何替代首页的页面（不新建 Dashboard）。
- 主进程 / IPC / 数据库 / 索引层面的任何改动。

## Acceptance Criteria

- [ ] **AC1** 侧栏恰好 7 项且顺序为 `搜词 / 歌曲 / 文件夹 / 歌词统计 / 五十音 / 分词 / 设置`；不出现「首页」「歌单」「导入」；无任何未定义项的残留占位。
- [ ] **AC2** 无 hash、无 localStorage 的全新启动落地在 `#/search`：外壳标题栏中段 = 「搜词」，侧栏「搜词」为选中态且带 `aria-current="page"`。
- [ ] **AC3** 四个陈旧深链 `#/home`、`#/import`、`#/playlists`、`#/playlists/1` 均收敛到 `#/search`，控制台零错误。
- [ ] **AC4** 预置陈旧 localStorage 后启动：`{"hash":"/home"}`、`{"hash":"/playlists/1"}`、`{"currentView":"playlists"}` 三种都直接种入 `#/search`（不出现已删视图的空白帧），`{"hash":"/folders?dir=…"}` 仍能正常恢复。
- [ ] **AC5** 歌词统计页「统计范围」两个选项（整个曲库 / 当前播放队列）都能取到数据、切换正常 —— `scope=playlist` 链路未被误伤。
- [ ] **AC6** `pnpm typecheck` 与 `pnpm --filter @okashi/desktop build` 均通过。
- [ ] **AC7** 七个顶层视图逐个切换（含五十音图 46 格、分词页、设置页）控制台零错误。
- [ ] **AC8** 全仓检索 `RecentlyPlayed|recently-played|usePlaylists|useImport|MOCK_IMPORT|MOCK_PLAYLISTS|MOCK_RECENTLY|HomeView|ImportView|PlaylistListView|PlaylistDetailView|PlaylistCard|CoverCard|MockBadge` 在 `apps/ packages/ tests/ scripts/` 下**零命中**（`change-log/`、`docs/`、`.trellis/spec/` 的历史记录除外）。
- [ ] **AC9** 三条「从搜索进播放」交叉边行为不变：点命中 = 单句试听（播完自停）、「入队播放」= 装队列 + 定位 + 开面板、歌级 ▶ = 从 0 秒播整曲且不开面板。
- [ ] **AC10** 全屏播放面板开/关、底栏播放条、队列面板不受影响；`tests/check-playback-interlude.mjs` 与 `tests/check-library-roots.mjs` 仍通过。

## Notes

- 本任务**不需要**执行 `pnpm dev:cli -- rebuild`（不碰索引/分词/schema）。
- 交付纪律：本任务是**一次改动**，只新增一个 `change-log/0.34.0.md`。
- 判据取**主进程真值 + DOM**，不看图标文案；实机验收由助手直连 `127.0.0.1:9222` 自取，不采信实现者自述。
