# implement.md — 移除首页/歌单/导入三个原型页，搜词成为落地页

> 配套 `prd.md` + `design.md`。本文件是**执行清单**：顺序、验证命令、评审门、回滚点。
> 目标版本 `0.34.0`。**不需要** `pnpm dev:cli -- rebuild`（不碰索引/分词/schema）。

## 0. 前置约束（动手前先读）

1. **改动范围只有 `apps/desktop/src/renderer/` 下的 5 个既有文件（`router.ts` / `types/ui.ts` / `useAppNavigation.ts` / `useViewBindings.ts` / `App.vue`）+ 11 个删除文件 + 4 类文档/产物**。主进程、preload、`packages/**`、`data/**` **一律不碰**。
2. **禁区**（`design.md` §1.2）：`shared/types/wordStats.ts`、`main/handlers/queryHandlers.ts`、`useDerivedDataRefresh.ts`、`useWordStats.ts`、`WordStatsView.vue` 里的 `'playlist'` 是**播放队列**，不是歌单。删错了不会报错，只会静默废掉「歌词统计 → 当前播放队列」这个统计范围。
3. **推荐顺序 = 先改类型、再按编译错误收尾**：`ViewId` 一收敛，`pnpm typecheck` 会把「漏删一处」全部炸出来（`SidebarItem.id`、`PAGE_TITLES`、`useViewBindings` 的 switch、`currentView`）。这比人工 grep 可靠。
4. **`.vue` 的类型不被任何门禁检查**（`typecheck` 与 `build` 都不看），所以「路由 name 指向已删组件」「模板 props 不匹配」只能靠**实机**暴露 → 步骤 9 不可省。
5. 全仓 grep 时排除 `node_modules/`、`dist/`、`change-log/`、`docs/`、`.trellis/`（后三者是历史记录，**不得**改写 ADR）。

---

## 1. 类型收敛（`types/ui.ts`）

- [ ] 1.1 `ViewId` 改为 7 成员：`'search' | 'library' | 'folders' | 'word-stats' | 'gojuuon' | 'tokenize' | 'settings'`；注释里「sidebar 之外的 `'playlist-detail'` 是唯一子视图」这句必须删掉（已无子视图）。
- [ ] 1.2 删除 `RecentlyPlayedItem`、`Playlist`、`ImportPlatform` 三个接口。
- [ ] 1.3 顺带确认 `SidebarItem`、`WordStat`、`AudioPlayerState/Actions`、`VideoPanelBinding`、`MediaBadgeKind`、两个 `InjectionKey` **逐字保留**。

**门**：`pnpm --filter @okashi/desktop typecheck` —— 此时应报出一批「Type 'x' is not comparable to type 'ViewId'」/「Cannot find name 'Playlist'」错误。**把这份错误清单抄下来当作业清单**，逐个消化（步骤 2–6）。

## 2. 路由（`renderer/router.ts`）

- [ ] 2.1 删 4 条路由：`/`(home)、`/playlists`、`/playlists/:playlistId`、`/import`。
- [ ] 2.2 新增 `{ path: '/', redirect: '/search' }`，放在路由表**首位**。
- [ ] 2.3 兜底 `{ path: '/:pathMatch(.*)*', redirect: '/search' }`（原为 `'/'`），并更新注释。
- [ ] 2.4 `SIDEBAR_ITEMS` 收敛为 7 项，顺序 `search/library/folders/word-stats/gojuuon/tokenize/settings`；删 `home`/`playlists`/`import` 三项。
- [ ] 2.5 删 4 个 View 的 `import`，以及 `SIDEBAR_ITEMS` 里已无使用的 Lucide 图标 import（`House`、`ListMusic`、`Download`）—— 漏删不会被 eslint 默认规则拦住，务必手工核对（`Search/Library/FolderTree/ChartColumn/Grid3x3/ScanText/Settings` 保留）。
- [ ] 2.6 `legacyNavToPath` 改成：**不带参数**，仅接受 `currentView ∈ SIDEBAR_ITEMS 的 id` 并返回 `'/<id>'`，否则 `null`；删掉 `viewParams` / `playlistId` / `playlist-detail` 分支。
- [ ] 2.7 `readStoredRoutePath` 加白名单：`hash` 形式先剥掉 query 取 pathname，**根路径 `/` 放行**（它会 redirect），其余要求 pathname **精确等于** `/<现存顶层视图 id>`；不命中 → `return null`。⚠️ **必须保留 `?dir=` 的恢复**（ADR-0035：文件夹视图靠 `to.fullPath` 落 localStorage）—— 比对时剥 query，但**返回给调用方的仍是带 query 的原值**。
- [ ] 2.8 顶部注释块里的「弹窗…不属于路由」等说明保留；`afterEach` 与 `seedInitialRoute` 的时序注释**不动**。

**为什么要在 `readStoredRoutePath` 里做，而不是靠 `/:pathMatch(.*)*`**：兜底 redirect 只在**真实导航**时生效，而 `seedInitialRoute` 是 `history.replaceState` 直接改写 URL —— 陈旧值会被原样种进去，初始导航先渲染兜底、再跳一次，多一帧空白（AC4 判据）。

## 3. 导航 composable（`composables/useAppNavigation.ts`）

- [ ] 3.1 删 `Playlist` 类型 import 与 `UseAppNavigationOptions`（连同 `options` 参数；若函数因此不再需要入参，**保留无参签名** `useAppNavigation()`，并同步改 `App.vue` 的调用点）。
- [ ] 3.2 删 `currentPlaylist` computed 与其返回值。
- [ ] 3.3 `currentView` 兜底由 `'home'` 改为 `'search'`。
- [ ] 3.4 `navigateTo` 的 `params` 形参随 `playlist-detail` 一起删（已无参数化顶层视图）；`navigateToFolder` 的 `replace({ name:'folders', query:{ dir: id } })` **一个字不改**（⚠️ 别顺手给它加 `encodeURIComponent`）。
- [ ] 3.5 `navigateBack` 一律 `router.push({ name: 'search' })`，并加注释：「当前无调用者（原唯一调用者是已删的 PlaylistDetailView）；保留是给未来子视图用，别当死代码删」。
- [ ] 3.6 `PAGE_TITLES` 删 `home`/`playlists`/`import` 三项。
- [ ] 3.7 `pageTitle` 删 `playlist-detail` 分支，退化为 `PAGE_TITLES[currentView.value] ?? '搜词'`；保留「标题栏中段语义只有当前页面名」那段注释（它记录了一段真实历史）。

**门**：`pnpm --filter @okashi/desktop typecheck` 应只剩 `useViewBindings.ts` / `App.vue` 的错误。

## 4. 绑定表（`composables/useViewBindings.ts`）

- [ ] 4.1 `ViewBindingContext` 删 `playlists` 与 `importFlow` 两个字段；`shell` 删 `recentlyPlayed` 与 `onParseImport`。
- [ ] 4.2 删 `case 'home'`、`case 'playlists'`、`case 'playlist-detail'`、`case 'import'` 四个分支。
- [ ] 4.3 删顶部 `import type { RecentlyPlayedItem, ... }`、`useImport`、`usePlaylists` 三个 type import；`RecentlyPlayedItem` 从 `../types/ui.js` 的导入里去掉后**确认该 import 语句仍需要**（`VideoPanelBinding` 还在）。
- [ ] 4.4 ⚠️ **`case 'search'` 一个字都不改** —— 它是三条交叉边的装配点，改了就是 AC9 的风险。
- [ ] 4.5 解构行 `const { nav, appearance, search, songLibrary, folders, playlists, ... }` 与 `const { importFlow, ... }` 同步去掉已删项（否则 `typecheck` 会因解构不存在的属性报错）。

## 5. 组合根（`renderer/App.vue`）

- [ ] 5.1 删 3 个 import：`useImport`、`usePlaylists`、`useRecentlyPlayed`。
- [ ] 5.2 删 3 处装配：`const playlistsCtl = usePlaylists();`、`const recentlyPlayedCtl = useRecentlyPlayed();`、`const importFlow = useImport();`。
- [ ] 5.3 `playResult`：只删 `recordRecentlyPlayed(...)` 那 6 行（含 `if (audio.playingSongId.value) { ... }` 整块），函数体退化为 `await audio.playResult(hit)`。**其余一行不动**（乐观写入/回滚语义在 `useAudioPlayer` 里，不在 App.vue）。
- [ ] 5.4 删 `handleParseImport` 整个函数。
- [ ] 5.5 投给 `useAppNavigation` 的 `{ playlists: playlistsCtl.playlists }` 实参随签名删除（步骤 3.1）。
- [ ] 5.6 投给 `useViewBindings` 的 `ViewBindingContext` 里删 `playlists: playlistsCtl`、`importFlow`、`shell.recentlyPlayed`；同时确认 `shell` 对象其余字段（**尤其 `playSongById` / `playSongFromSearchResults` / `playQueueSong` / `selectSearchHit` / `playSearchHitGlobally` / `playHitLineSingle` / `loopHitLineSingle` / `playHitLines` / `loopHitLines` / `stopShadowReading` / `seekToLyricTime` / `onSelectStatWord` / `openAnkiModal` / `formatTime` / `persistUiSettings` / `playResult` / `playSongFromList`）**一个不少**。
- [ ] 5.7 清理注释：`playResult` 上方的「播放 + 记最近播放（播放器自身不认识「最近播放」记录）」改为只描述播放；全文其他提到「最近播放」的注释（如 `selectSearchHit` 上方「不记「最近播放」」）按需改成「不写全局播放状态」以避免指向已不存在的概念。
- [ ] 5.8 ⚠️ `parseSongIdFallback` 的 import **保留**（`App.vue:902` 的 `nowPlaying` 展示仍用它）。

**门**：`pnpm --filter @okashi/desktop typecheck` **必须零错误**。

## 6. 删除孤儿文件（逐个确认最后引用点已在删除名单内）

- [ ] 6.1 视图：`views/HomeView.vue`、`views/PlaylistListView.vue`、`views/PlaylistDetailView.vue`、`views/ImportView.vue`
- [ ] 6.2 composable：`composables/useRecentlyPlayed.ts`、`composables/usePlaylists.ts`、`composables/useImport.ts`
- [ ] 6.3 组件：`components/common/CoverCard.vue`、`components/common/MockBadge.vue`、`components/playlist/PlaylistCard.vue`（删空目录 `components/common/`、`components/playlist/`）
- [ ] 6.4 数据：`data/mockData.ts`（4 个导出全部只服务这三个功能）
- [ ] 6.5 每个文件删除**前**跑一次「谁引用它」：`rg -l "<基名>" apps packages test scripts --glob '!node_modules'`，确认命中集合 ⊆ 名字清单。**不做盲 grep 式清扫**。
- [ ] 6.6 只删 `git ls-files` 能列出的文件（用 `git rm`），**不**触碰未入库路径（尤其 `packages/online-music/`，见下）。

## 7. 文档与产物

- [ ] 7.1 **`change-log/0.34.0.md`**（新建，唯一一个）。内容四段：
  - **变更**：删三页（首页=最近播放 / 歌单 / 导入，均为 `PROTOTYPE-MOCK`）、搜词成为落地页、`/` → `/search`、侧栏 10→7 项。
  - **为什么**：三页数据源全是 mock、唯一产出彼此自环（导入 → 歌单），已无独立价值。
  - **升级注意**：陈旧 hash `#/playlists/xxx` 从「可恢复详情」变为「未知路径 → 收敛到搜词」；`okashi:playlists` / `okashi:recently-played` 成为死键（**刻意不清理**）；侧栏项数变化会影响按页数写的回归覆盖面。
  - **不做的事与理由**：不改词频统计的 `scope='playlist'`（它是播放队列）、不动 `packages/online-music/`（未入库、删除不可恢复）、**不开 ADR**（判据「难以回退」不成立，纯代码删除可 revert）。
- [ ] 7.2 `CONTEXT.md`：删「歌单（Playlist）」词条（含 `_Avoid_` 行）；「子视图（Sub-view）」词条改为标注「当前无实例 —— 原唯一实例 `playlist-detail` 已移除；`/folders?dir=` 是同一顶层视图的**参数**，不是子视图」。**不要**动其他词条。
- [ ] 7.3 `apps/desktop/AGENTS.md`：`侧栏九页` → `侧栏七页`（并与实际项数一致）。
- [ ] 7.4 `DESIGN.md`：品牌 CTA 举例去掉「解析导入」「新建歌单」（换成现存动作，如「保存并重建」「制卡提交」）；`404` 行附近的「歌单（playlist）：用户歌集…」段改为历史说明（**已移除**，并注明 `playlist` 一词现在唯一所指 = 播放队列）。
- [ ] 7.5 `tests/check-prototype-pages-removed.mjs`（新建，**环境无关**）：
  - 载入方式：`node --test`，**不得 import `router.ts`** —— 它 import 了 `.vue`，Node 无法解析。改为**读源码文本**做断言。
  - 断言组 A（侧栏契约）：从 `apps/desktop/src/renderer/router.ts` 文本里解析 `SIDEBAR_ITEMS` 数组块，断言 id 序列**恰为** `['search','library','folders','word-stats','gojuuon','tokenize','settings']`，且 label 序列为 `['搜词','歌曲','文件夹','歌词统计','五十音','分词','设置']`。
  - 断言组 B（路由契约）：断言 `router.ts` 文本含 `redirect: '/search'` 且**不含** `name: 'home'`、`name: 'playlists'`、`name: 'playlist-detail'`、`name: 'import'`、`component: HomeView`、`path: '/playlists'`、`path: '/import'`。
  - 断言组 C（`ViewId` 契约）：解析 `types/ui.ts` 的 `ViewId` 联合，断言集合 = 上面 7 个。
  - 断言组 D（死符号清扫）：遍历 `apps/**`、`packages/**/*.ts`、`tests/**`、`scripts/**`（跳过 `node_modules`、`dist`、`.map`），断言**零命中**：`RecentlyPlayed` / `recently-played` / `useRecentlyPlayed` / `usePlaylists` / `useImport` / `MOCK_RECENTLY_PLAYED` / `MOCK_PLAYLISTS` / `MOCK_IMPORT_` / `HomeView` / `ImportView` / `PlaylistListView` / `PlaylistDetailView` / `PlaylistCard` / `CoverCard` / `MockBadge` / `'playlist-detail'` / `'home'`（**`'home'` 只对 `apps/desktop/src/**` 生效**，且注意别把 `'playlist'`（词频统计 scope）匹配进去 —— 用带引号的精确串，不要用裸 `playlist`）。
  - ⚠️**自证抓得住 bug**：先按「旧行为对拍」验证 —— 在临时分支/stash 外把 `router.ts` 的 SIDEBAR_ITEMS 加回一个 `home` 项，脚本应变红；撤除后变绿。把这次对拍写进脚本头注释。
  - 头注释写明：本脚本**替代不了**实机验收（`.vue` 类型不被门禁覆盖），元素层验收见 `AGENTS.md`。
- [ ] 7.6 根 `package.json` 加脚本入口：`"check:prototype-pages": "node --test \"tests/check-prototype-pages-removed.mjs\""`。**`version` 字段不动**（保持 `0.9.3`）。

## 8. 静态验证（全绿才能进步骤 9）

```bash
# 1) 类型 + 构建（build 内含 typecheck）
pnpm --filter @okashi/desktop build

# 2) 新增脚本
pnpm check:prototype-pages

# 3) 既有回归脚本（确认未受牵连）
pnpm check:playback-interlude
pnpm check:library-roots
pnpm check:theme-tokens

# 4) 死符号人工复核（脚本之外的兜底）
rg -n "RecentlyPlayed|recently-played|usePlaylists|useImport|MOCK_IMPORT|MOCK_PLAYLISTS|MOCK_RECENTLY|HomeView|ImportView|PlaylistListView|PlaylistDetailView|PlaylistCard|CoverCard|MockBadge" apps packages test scripts -g '!node_modules' -g '!dist'

# 5) 禁区未被误伤（应仍命中，命中即正确）
rg -n "'playlist'" apps/desktop/src/shared/types/wordStats.ts apps/desktop/src/main/handlers/queryHandlers.ts apps/desktop/src/renderer/composables/useDerivedDataRefresh.ts apps/desktop/src/renderer/composables/useWordStats.ts apps/desktop/src/renderer/views/WordStatsView.vue
```

**评审门 G1**：`build` 通过 + 步骤 4 零命中 + 步骤 5 有命中。

## 9. 实机验证（不可省 —— `.vue` 类型不被门禁覆盖）

前置：用户已在交互式终端起 `pnpm dev:desktop`（dev 下 `main.ts` 开 CDP `127.0.0.1:9222`）。助手**直连 WebSocket** 自取真值，不采信实现者自述；改了 `.vue` 后先 `location.reload()`。

- [ ] 9.1 **AC1** 侧栏项数与顺序：取 `aside nav button` 的 `textContent` 序列。
- [ ] 9.2 **AC2** 清 hash + 清 `okashi:desktop-nav` 后重载 → `location.hash === '#/search'`；标题栏中段 = 「搜词」；侧栏选中态那一项带 `aria-current="page"`。
- [ ] 9.3 **AC3** 依次把 hash 设为 `#/home`、`#/import`、`#/playlists`、`#/playlists/1` 后重载 → 每次都收敛到 `#/search`，且 `window.onerror` / console error 计数为 0。
- [ ] 9.4 **AC4** 预置 localStorage 后再 reload：`{"hash":"/home"}`、`{"hash":"/playlists/1"}`、`{"currentView":"playlists"}` 三种都直接落在 `#/search`；`{"hash":"/folders?dir=<真实目录>"}` 仍能恢复到文件夹页并选中该目录（ADR-0035 不回归）。
- [ ] 9.5 **AC5** 进「歌词统计」：统计范围切「整个曲库」与「当前播放队列」各取一次，两次都返回非空或给出正确空态文案（后者的空态文案必须是「当前播放队列还没有可统计的内容」，不是「这个口径下没有…」）。
- [ ] 9.6 **AC7** 7 个视图逐个切换，全程 console 零错误。
- [ ] 9.7 **AC9** 三条交叉边：① 搜一个词 → 点命中条目 = 单句试听且播完自停；② 点「入队播放」= 装队列 + 定位该句 + 打开面板；③ 点卡片标题行的 ▶ = 从 0 秒播整曲、**不**开面板、**不**选中命中。
- [ ] 9.8 **AC10** 全屏面板开/关、底栏播放条、队列面板正常；面板内左栏默认落点行为不变（有歌在播 → 分词，否则 → 播放队列）。

**评审门 G2**：9.1–9.8 全绿。任何一项红 → 回到对应步骤修，不要在实机层打补丁。

## 10. 交付收尾

- [ ] 10.1 **Phase 3.3 / `trellis-update-spec`**：同步 `.trellis/spec/frontend/index.md`（删歌单词条；两条交叉边描述里的「记最近播放」去掉）、`.trellis/spec/frontend/state-management.md`（localStorage 键清单里去掉「歌单 / 最近播放」两项）、必要时 `directory-structure.md`。
- [ ] 10.2 **Phase 3.4 / commit**：一次提交。提交前做「失效陈述扫描」——全文检索本次动过的文档，确认没有留下指向已删页面的现在时陈述（历史 ADR **不改**）。
- [ ] 10.3 `python ./.trellis/scripts/task.py archive 09-23-remove-prototype-pages`。

## 回滚点

| 点 | 位置 | 手段 |
| --- | --- | --- |
| R1 | 步骤 1 之后 | `git checkout -- apps/desktop/src/renderer/types/ui.ts` |
| R2 | 步骤 2–5 之后 | `git checkout -- apps/desktop/src/renderer/`（文档与删除文件都还没动） |
| R3 | 步骤 6 之后 | `git checkout -- .` **不足以**恢复已 `git rm` 的文件 → 用 `git reset HEAD -- <paths> && git checkout -- <paths>`；已 commit 则 `git revert` |
| R4 | 全部完成后 | `git revert <commit>`；**无数据迁移**，localStorage 旧数据不受影响 |
