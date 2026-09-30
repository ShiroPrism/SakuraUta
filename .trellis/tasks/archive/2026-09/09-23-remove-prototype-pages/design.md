# design.md — 移除首页/歌单/导入三个原型页，搜词成为落地页

> 配套 `prd.md`。本文件只写**技术设计**：边界、契约、数据流、取舍、兼容与回滚。

## 1. 边界（改动地图）

### 1.1 会被改动的文件（全部在 `apps/desktop/src/renderer/`，`router.ts` 除外）

| 文件 | 动作 | 关键点 |
| --- | --- | --- |
| `renderer/router.ts` | 改 | 删 4 条路由（`/`、`/playlists`、`/playlists/:id`、`/import`）、新增 `{ path:'/', redirect:'/search' }`、兜底改 `'/search'`、`SIDEBAR_ITEMS` 收敛为 7 项、`legacyNavToPath` 删 `playlist-detail` 分支、`readStoredRoutePath` 加白名单校验、删掉不再使用的图标 import |
| `renderer/types/ui.ts` | 改 | `ViewId` 删 `'home' | 'playlists' | 'playlist-detail' | 'import'`；删 `RecentlyPlayedItem` / `Playlist` / `ImportPlatform` 三个接口 |
| `renderer/composables/useAppNavigation.ts` | 改 | 删 `playlists` 选项与 `currentPlaylist`；`currentView` 兜底 `'search'`；`navigateBack` 一律回 `search`；`PAGE_TITLES` 删 3 项；`pageTitle` 删 playlist-detail 分支、兜底 `'搜词'` |
| `renderer/composables/useViewBindings.ts` | 改 | `ViewBindingContext` 删 `playlists`、`importFlow`；`shell` 删 `recentlyPlayed`、`onParseImport`；删 `case 'home' / 'playlists' / 'playlist-detail' / 'import'` |
| `renderer/App.vue` | 改 | 删 3 个 composable 装配 + `recordRecentlyPlayed` 调用 + `handleParseImport`，以及投给 `useAppNavigation` / `useViewBindings` 的对应字段 |
| `renderer/views/*`（4 个）、`renderer/components/common/*`（2 个）、`renderer/components/playlist/*`（1 个）、`renderer/composables/*`（3 个）、`renderer/data/mockData.ts` | 删 | 见 prd R6.1 清单 |

### 1.2 **刻意不动**的文件（改动禁区）

| 文件 | 为什么不能动 |
| --- | --- |
| `shared/types/wordStats.ts`、`main/handlers/queryHandlers.ts`、`composables/useDerivedDataRefresh.ts`、`composables/useWordStats.ts`、`views/WordStatsView.vue` | 其中的 `'playlist'` 是**播放队列**（界面文案「当前播放队列」），与歌单无关；误删/改名会静默废掉一个统计口径 |
| `composables/useNowPlaying.ts`、`utils/songId.ts` | `currentCoverUrl` 与 `parseSongIdFallback` 都另有使用者（底栏播放条、队列卡片标题） |
| `packages/**`、`apps/desktop/src/main/**`、`src/preload/**` | 三个功能与主进程/IPC/DB 零关联 |
| `data/**`、`resource/**` | 无关联 |

## 2. 契约变更

### 2.1 路由表（`router.ts`）

```
变更前                                   变更后
{ path: '/',               name:'home' }        { path: '/', redirect: '/search' }
{ path: '/search',         name:'search' }      { path: '/search', name:'search' }      ← 不变
{ path: '/library',        name:'library' }     ← 不变
{ path: '/folders',        name:'folders' }     ← 不变
{ path: '/playlists',      name:'playlists' }   ✗ 删除
{ path: '/playlists/:id',  name:'playlist-detail' }  ✗ 删除
{ path: '/word-stats',     name:'word-stats' }  ← 不变
{ path: '/gojuuon',        name:'gojuuon' }     ← 不变
{ path: '/tokenize',       name:'tokenize' }    ← 不变
{ path: '/import',         name:'import' }      ✗ 删除
{ path: '/settings',       name:'settings' }    ← 不变
{ path: '/:pathMatch(.*)*', redirect: '/' }     { path: '/:pathMatch(.*)*', redirect: '/search' }
```

- **不保留 `home` 这个 name**（连 redirect 别名也不留）：留别名会让 `pageTitle` 与 `currentView` 出现第二条合法路径，侧栏高亮需要额外特判 —— R4.6 的前提就是「路由 name 与侧栏 id 一一对应」。
- `redirect: '/search'` 而非 `redirect: { name: 'search' }`：与既有 `/:pathMatch` 写法保持一致，且路径字符串在 hash 模式下更直观。

### 2.2 `ViewId` 联合类型

```
变更前: 'home' | 'search' | 'library' | 'folders' | 'playlists' | 'playlist-detail'
      | 'word-stats' | 'gojuuon' | 'tokenize' | 'import' | 'settings'      (11)
变更后: 'search' | 'library' | 'folders' | 'word-stats' | 'gojuuon' | 'tokenize' | 'settings'  (7)
```

⚠️ 类型收敛是**本任务的第一道防线**：`ViewId` 同时被 `SidebarItem.id`、`PAGE_TITLES`、`useViewBindings` 的 switch、`useAppNavigation.currentView` 引用，所以「漏删一处」在 `pnpm typecheck` 阶段就会炸出来（而不是等到运行时的空白页）。**先改类型，再按编译错误逐个收尾**是推荐顺序。

### 2.3 启动恢复的白名单（`readStoredRoutePath`）

```
读出 localStorage 'okashi:desktop-nav'
  ├─ { hash: string }  → 剥掉 query 得 pathname
  │     pathname === '/'                     → 返回原值（它自己会 redirect 到 /search）
  │     pathname === '/<SIDEBAR_ITEMS 的 id>' → 返回原值（query 原样带回）
  │     其余（'/home'、'/import'、'/playlists'、'/playlists/x'、'/search/x' …）→ return null
  └─ { currentView } → 仅当 currentView ∈ SIDEBAR_ITEMS 的 id 时返回 '/<id>'，否则 null
返回 null ⇒ seedInitialRoute 不 replaceState ⇒ URL 无 hash ⇒ 初始导航命中 '/' ⇒ redirect '/search'
```

- 白名单来源就是 `SIDEBAR_ITEMS`（同一模块内的常量），**不新建第二份视图清单** —— 否则清单分叉时会重演「漏一处就是静默失效」。
- 要求**精确形**而不是「首段匹配」：`/search/x` 既不是现存视图、也不该被种进 URL，放行它会让初始导航先渲染一次兜底再重定向。
- 比对时剥掉 query，但**返回带 query 的原值** —— `/folders?dir=…` 必须继续能恢复（ADR-0035 的既有行为）。

### 2.4 `navigateBack` 语义

```
变更前: playlist-detail → 'playlists'；其余 → 'home'
变更后: 一律 → 'search'（子视图分支随歌单一起删除）
```

只有一个调用点（`views` 里的返回按钮，随 PlaylistDetailView 一起删除后，`navigateBack` 实际上**已无调用者**）。处置：**保留函数**并改为回搜词 —— 它是「顶栏返回」这条能力的落点，未来新增子视图时会用到；但要在注释里写明当前无调用者，避免下一次「死代码清理」把它误删。

> 若实现者倾向于连函数一起删，必须先确认全仓 `navigateBack` 零引用再删。两种都可接受，**不得**留下一个指向已删 `home` 的实现。

## 3. 数据流（无变化的部分才是重点）

删除的三个功能**都不在**任何数据流上，所以本任务的数据流改动是「减法」：

- **播放链路**：`playResult` 删除 `recordRecentlyPlayed(...)` 之后，其余步骤（乐观写 `currentPlayingHit` + 队列游标 → 起播 → 失败回滚）**逐字不变**。`parseSongIdFallback` 与 `nowPlaying.currentCoverUrl` 的调用点是**删掉的那段**与**底栏**两处，只删前者。
- **搜索链路**：`useViewBindings` 的 `case 'search'` **一个字都不改** —— 它是三条交叉边的装配点，改它就是回归 AC9 的风险。
- **派生数据链路**：`useDerivedDataRefresh` 的 `playbackQueue` → `scope=playlist` 取词范围不变（禁区）。
- **曲库版本链路**：`useLibraryRevision` 与三个功能的删除无关。

## 4. 取舍与已否决的方案

| 决策 | 选定 | 已否决 | 理由 |
| --- | --- | --- | --- |
| 「首页」的处置 | 连同首页一起删 | 保留空首页壳 | 首页的唯一内容是最近播放；留一个空白目的地违反 DESIGN.md 的克制原则，且让「搜词是落地页」出现两个入口 |
| 词频统计 `scope: 'playlist'` | **不改名** | 改名 `queue` | 它不是歌单而是播放队列；歌单删除后该词在库里只剩一个所指，歧义自解。改名要动 API 参数 + 缓存键 + 类型 + 前端 3 处，纯属另一件事 |
| 陈旧 localStorage | 只加导航白名单校验 | 写一次性清理代码删 `okashi:playlists` / `okashi:recently-played` | 为已删功能留墓碑代码是纯负债；死键不读即无害 |
| 是否新开 ADR | **不开** | 开一条「移除原型页」ADR | domain-modeling 的三条判据第 1 条（难以回退）不成立：纯代码删除，`git revert` 即可回退。决策理由写进 change-log |
| `home` 路由 name | 彻底删除 | 保留 `{ path:'/', name:'home', component: SearchView }` | 会让「路由 name ↔ 侧栏 id」一一对应关系破掉，侧栏高亮与 `pageTitle` 都要特判 |
| `packages/online-music/` | 不动 | 顺手删除 | 未入库 + 被 gitignore ⇒ 删除不可恢复；且不属于本次功能范围 |
| 回归方式 | 新增 `tests/check-*.mjs` + 实机 CDP | 只手工点一遍 | 本任务的核心风险是「多删/少删」，脚本化断言可复跑；且 `.vue` 类型不被门禁覆盖，必须有实机这一层 |

## 5. 兼容性、升级注意与回滚

### 5.1 兼容性

- **无 IPC / 无 API / 无 schema 变更** ⇒ 不需要重建索引，不需要重启主进程之外的特殊操作。
- **老用户的机器上会有三种残留**：① 导航 hash 指向已删视图；② `okashi:playlists` 与 `okashi:recently-played` 两个死键；③ 侧栏折叠态 `okashi:sidebar-collapsed`（与本次无关，保持）。①② 的处置见 §2.3 与 §4。
- **`deep link` 语义变化**：`#/playlists/xxx` 从「可恢复的详情页」变为「未知路径」→ 收敛到搜词。这是**有意的**（该页已不存在），必须写进 change-log 的「升级注意」。

### 5.2 回滚点

| 回滚点 | 手段 | 说明 |
| --- | --- | --- |
| R0 全部 | `git revert <commit>` | 纯代码改动，可完整回退；**没有数据迁移**，所以回退后 localStorage 里的旧数据仍然完好 |
| R1 仅回滚「落地页」 | 把 `/` 从 redirect 改回承载组件 | 需要连同重写一个首页组件，成本高 —— 这是本任务真实的「难回退点」 |
| R2 仅回滚「白名单校验」 | 移除 `readStoredRoutePath` 的校验分支 | 独立小改动，无副作用 |

### 5.3 验证策略（对应 prd AC）

| 层 | 手段 | 覆盖 |
| --- | --- | --- |
| 静态 | `pnpm typecheck` | `ViewId` 收敛后的漏改（AC1/AC6） |
| 构建 | `pnpm --filter @okashi/desktop build` | 路由 import 指向已删文件、图标 import 冗余（AC6） |
| 全仓检索 | `rg` 死符号清单 | 残留引用（AC8） |
| 脚本（环境无关） | `tests/check-prototype-pages-removed.mjs` | 侧栏项集合与顺序、死符号清单（AC1/AC8） |
| 实机（CDP `127.0.0.1:9222`） | 直连 WebSocket 自取真值 | 落地页、陈旧深链、陈旧 localStorage、七页零错误、词频统计 scope、三条交叉边（AC2–AC5、AC7、AC9、AC10） |

⚠️ **脚本与实机必须分工**：`.vue` 的类型不被任何门禁检查，所以「实机走一遍」是**唯一可信验收**，脚本不能替代它；反过来，全仓死符号与侧栏项集合用脚本跑更可靠。脚本**必须环境无关**（真实库路径只作 `--root` 参数），并按 0.32.4 的产物纪律放在根 `tests/`、在根 `package.json` 挂入口。
