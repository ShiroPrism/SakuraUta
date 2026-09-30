# 实现计划与验证（folder-view）

配套 `prd.md`（R1–R12 / AC1–AC12）与 `design.md`（§1 落点表 / §3 契约 / §4–§6 算法与状态）。

## 0. 改这条线前必须知道的四件事

1. **包间解析走 `dist`**：本任务不动 `packages/*`，所以**不需要 `pnpm build`**；但 `apps/desktop` 的
   `main/**` 改动**必须重启 dev** 才生效，`.vue` / composable 改动后先 `location.reload()`
   （HMR 承不住 composable 签名变更）。
2. **有效前端门禁 = `pnpm --filter @okashi/desktop build`**，它与 `pnpm typecheck` **都不检查 `.vue` 类型**
   ⇒ 凡 `.vue` 里的类型/形状错误，唯一可信验收是实机走一遍（AC1–AC10）。
3. **索引库不需要重建**：本任务不碰 `song_state` schema 与索引器。若实现中发现自己要动 schema —— 说明走错了路，
   回到 `design.md` §3.1 重对契约。
4. **git 提交用普通 `git commit` 即可**（`.husky/pre-commit` 已是 `--no-stash` 版，实测零删除）。
   ⚠️ **不要** `git commit -F /tmp/...` —— 本机原生 git.exe 不认 git-bash 的 `/tmp` 映射，钩子跑完后会
   `fatal: could not read log file`。

## 1. 执行顺序

### A. 主进程（先做，可独立验、可独立回滚；renderer 对此无感）

1. **新增 `apps/desktop/src/main/services/libraryRoots.ts`**：`normalizeRoot()` / `resolveLibraryRoot()` /
   `dedupeRoots()`，按 `design.md` §4 的六条规则实现。**不 import Electron / DB / Vue**。
2. **新增 `tests/check-library-roots.mjs`**（`node --test`，纯字符串、环境无关，真实路径只作参数）：
   六条规则共 **9 条**断言 —— ① 大小写不敏感；② 目录边界（`F:\Music` **不**吞 `F:\Music2`）；
   ③ 嵌套根取最长；④ 尾分隔符；⑤ 正斜杠与反斜杠混用等价；⑥ 重复根去重且保留首次拼写；
   ⑦ 重复根在 `roots` 与逐条归属中**同源**；⑧ 根下直存得 `relativeDir === ''`；⑨ 无归属返回 `null`。
   同步在根 `package.json` 加
   `"check:library-roots": "node node_modules/tsx/dist/cli.mjs --test \"tests/check-library-roots.mjs\""`。
   ▶ 跑：`pnpm check:library-roots`
3. **改 `main/services/songLibraryService.ts`**：`handleAllSongs(roots: string[])` →
   `Promise<{ songs: SongListItem[]; roots: string[] }>`；每条歌曲附 `rootPath` / `relativeDir` / `dirPath`
   （`dirPath` 用 `path.dirname(media_path)`，`relativeDir` 用 `resolveLibraryRoot()` 的结果把分隔符转 `/`）。
   既有字段与 `ORDER BY song_id ASC` 一行不改。
4. **改 `main/handlers/mediaHandlers.ts`**：`handleSongsRequest` 的取数回调签名改为返回 `{ songs, roots }`，
   响应体原样 `JSON.stringify`（不再包一层 `{ songs }`）。
5. **改 `main/server/apiServer.ts`**：注册处先 `await workspaceConfig.getWorkspacePaths()` 取 `audioDirs`，
   **一次读取**同时用于 `roots` 与逐条归属（`design.md` §3.1 的"同源"要求）。
6. **重启 dev 并直查响应**：`pnpm dev:desktop` 后
   `curl -s http://localhost:3001/api/songs | head -c 400`，确认顶层有 `roots`，每条有
   `rootPath` / `relativeDir` / `dirPath`，且 `roots` 与设置页显示一致。
   ✅ 到这一步可以停：**这是回滚点 A**（纯增量，旧 renderer 忽略新字段）。

### B. renderer 数据层

7. **改 `composables/useSongList.ts`**：`SongMeta` 补 `rootPath` / `relativeDir` / `dirPath`；
   `SongListItem` 补同名字段；返回新增 `roots: Ref<string[]>`。
   加存在性兜底（`design.md` §8）：`roots` 非数组 → `[]`；`relativeDir` 非字符串 → `null`；
   `dirPath` 非字符串 → `''`。
8. **新增 `composables/useLibraryFolders.ts`**：按 `design.md` §5 的 7 步建树 + §6 的回落链。
   入参 `{ songs, roots, requestedId }`，输出 `design.md` §5 表里的七个派生值 + `rows` / `toggleExpand`。
   **索引化**：内部 `Map` 累积、自底向上求 `songCount`、只在叶子 `directCount++`（别沿路加，那是最易错处）。
9. **改 `components/SongListPanel.vue`**（三处，**默认值全部不变**）：
   ① `Props.emptyHint?: string`，模板 `SongListPanel.vue:87` 的写死文案改为 `props.emptyHint ?? '请在设置中配置音乐文件路径'`；
   ② `SortField`（`:212`）加 `'path'`，`SORT_OPTIONS`（`:221`）加「文件路径」项，
      `sortedSongs`（`:268`）加 `'path'` 分支 = `songId` **码点序**；
   ③ `Props.initialSortField?: SortField`，`sortField` ref（`:233`）初值改用它（缺省 `'title'`）。
   ▶ 此时**立刻**回「歌曲」页走一遍：排序默认仍是「歌曲名」、空态文案不变、下拉多一项不影响既有四项。

### C. 接线与视图

10. **`types/ui.ts`**：`ViewId` 加 `'folders'`。
11. **`router.ts`**：`SIDEBAR_ITEMS` 在 `library` 之后插 `{ id: 'folders', label: '文件夹', icon: FolderTree }`
    （⚠️ 先确认 `@lucide/vue` 导出 `FolderTree`；无则退 `Folder`）；加路由
    `{ path: '/folders', name: 'folders', component: FoldersView }`；顶部 import 该 view。
12. **`composables/useAppNavigation.ts`**：`PAGE_TITLES` 加 `folders: '文件夹'`；
    新增 `currentFolderId`（读 `route.query.dir`，非字符串则 `null`）与 `navigateToFolder(id)`（`router.replace`）。
13. **新增 `components/FolderTreePanel.vue`**：props `rows` / `selectedId` / `isLoading` / `error` / 计数；
    emits `select(id)` / `toggle(id)`。按 `design.md` §7 —— **展平 `v-for`、不递归组件、不嵌套 `<button>`**、
    选中态用 `--ok-brand-subtle` + `--ok-brand-text` + `aria-selected`、**无彩色侧边竖条**、左栏独立滚动。
14. **新增 `views/FoldersView.vue`**：左右分栏容器 + 头部（面包屑相对/绝对 + 「本层 N 首 · 含子目录 M 首」）
    + 右栏 `<SongListPanel :initial-sort-field="'path'" :empty-hint="…">`。**零业务规则**（只转发 props/emit）。
15. **`composables/useViewBindings.ts`**：`ViewBindingContext` 若不满足则在 `App.vue:1112` 的装配处补依赖；
    新增 `case 'folders'` 按 `design.md` §2 的绑定返回。
16. **`App.vue`**：装配 `useLibraryFolders`（依赖 `songLibrary.songs/roots` 与 `nav.currentFolderId`）
    并注入绑定表。**模板一行不改**。
17. `location.reload()` 后进 `/folders` 走 AC1–AC10。

### D. 收尾产物（Phase 3.3/3.4）

18. **spec 同步**（两处，**必改**）：
    - `.trellis/spec/frontend/library-list-contract.md`：§2 Signatures 补 `roots` 与三个新字段；
      §4 错误矩阵加一行"`roots` / `relativeDir` 缺失时退化"。
    - `.trellis/spec/frontend/directory-structure.md`：Views 补 `FoldersView.vue`、Components 补
      `FolderTreePanel.vue`、Composables 补 `useLibraryFolders.ts`。
19. **新增 `docs/adr/0035-*.md`**：建树基准为什么用 `media_path` 而不是就在手边的 `songId`
    （正本；`prd.md` Notes 已挂指针）。
20. **新增 `change-log/0.33.0.md`**（新特性 → 提 minor；下一个号是 **0.33.0**，当前最新 0.32.5）。
    `package.json` 版本号**不动**。
21. 提交：普通 `git commit`（见 §0.4）。commit 前做一次「失效陈述扫描」—— 检查本任务是否让
    `library-list-contract.md` 里任何既有陈述变成假话。

## 2. 门禁命令

```bash
pnpm check:library-roots                                  # 步骤 2 新增，纯函数回归
pnpm typecheck
pnpm --filter @okashi/desktop build                       # 有效前端门禁
pnpm exec eslint <本任务改动文件>                          # 零输出
pnpm dev:desktop                                          # 实机（见 §3）
```

⚠️ `typecheck` / `build` 都**不覆盖 `.vue` 类型**，§3 不可省。

## 3. 实机验收（AC 走查，判据取真值不看图标）

> ⚠️ **本机数据限制（检查阶段实测）**：`data/settings.json` 只有**一个**根 `F:\Music\jp`，
> 而库内 1357 首音频**全部直接躺在该根下**（`song_id` 无层级、distinct 目录数 = 1）。
> 因此实机只会出现单个节点 `jp(1357)`——**AC2（多根 / 0 首根 / 剪枝）、AC3 的「本层 vs 含子目录」
> 分叉、AC8 的展开折叠子目录、AC9 的相对路径面包屑在本机数据上走不出来**。
> 走查前**临时加第二个含子目录的根**（并在其下留一个 0 首目录），走完再恢复设置。
> 另：`getWorkspacePaths` 依赖 `process.cwd()` 找 workspace root；打包启动后的 cwd 是否仍命中
> 未验证 —— 退化后果是全部进「未归属」（可见、不致命）。这是既有机制，不是本任务引入的。

| AC | 怎么验 |
| --- | --- |
| AC1 | 侧栏出现「文件夹」；点进 `/folders`；窗口标题栏中段显示「文件夹」 |
| AC2 | 左栏顶层 = 设置页那几个音频文件夹（含 0 首的）；对比磁盘：**没有**"有目录但 0 首"的节点 |
| AC3 | 选一个多子目录的根：左栏数字、右栏头部「本层 / 含子目录」、右栏组件行「N 首歌曲」三处**必须自洽** |
| AC4 | DevTools Network 面板：切目录期间**无新请求** |
| AC5 | 点右栏一行 → 该曲播放、行呈选中态；底部条的上一条/下一条状态与点击前一致（未被装队列） |
| AC6 | 切目录后滚动回顶；筛选/排序可用；进一个 0 首目录 → 文案是「此目录下暂无已入库歌曲」而非「请在设置中配置」 |
| AC7 | 选中后刷新（`Ctrl+R`）→ 选中保持；在设置页删掉该目录并重建 → 回首页再进 `/folders` → 回落到第一个有歌目录、不空 |
| AC8 | 首次进入只展开根；折叠/展开后切页面再回来 → 复位到只展开根；左栏独立滚动不与右栏联动 |
| AC9 | 头部面包屑 = 相对路径 + 绝对路径（绝对那条是次级/hover） |
| AC10 | 配了视频目录时，树与右栏都不出现视频条目 |
| 回归 | 「歌曲」页：默认排序仍是「歌曲名」、空态文案不变、点行仍播放、虚拟滚动正常 |

## 4. 风险文件与回滚点

| 风险文件 | 为什么危险 | 回滚点 |
| --- | --- | --- |
| `components/SongListPanel.vue` | **「歌曲」页共享**，三处扩展都可能回归它 | 步骤 9 之后立刻回「歌曲」页走查；三处**全可选 + 默认值不变**是唯一保障 |
| `views/FoldersView.vue` / `components/FolderTreePanel.vue` | 新 `.vue` —— `typecheck`/`build` **查不到** | 实机 AC1–AC10 |
| `main/services/songLibraryService.ts` | `/api/songs` 是「歌曲」页数据源 | 步骤 1–6 是**回滚点 A**：纯增量，可整体 revert 且 renderer 无感 |
| `composables/useViewBindings.ts` / `App.vue` | 绑定表错一处会让**别的视图**拿错 props | 只新增 case，不改既有 case；改完把每个既有页点一遍 |
| `router.ts` / `types/ui.ts` | `ViewId` 是联合类型，漏改会让 `PAGE_TITLES`/侧栏失配 | `pnpm typecheck` 会抓（这两个是 `.ts`） |

## 5. `task.py start` 前的自检

- [x] `prd.md` 无 Open Questions；`design.md` / `implement.md` 已就位（本文件）。
- [x] `implement.jsonl` / `check.jsonl` 已把 `_example` 换成真实的 spec 条目。
- [x] 最终规划摘要已呈现，且用户**在摘要之后**明确批准。

## 6. 收尾阶段留下的遗留（**不要顺手做**，需单独决策）

1. ~~**AC3 的树断言无法固化成回归脚本**~~ → **已解决（2026-09-22 实机复核那轮）**：
   在 `apps/desktop/tests/` 下建了 renderer 层测试入口（`pnpm check:renderer`），
   `library-folders.test.mjs` 8 条断言覆盖 AC2/AC3/AC8 + 选中回落 + 未归属 + 空态文案，并做过退化对拍。
   根因是根 `node_modules` 无 `vue`，故入口必须落在 `apps/desktop`。
2. **`directoryCount` 把「未归属」哨兵节点算作一个"目录"**（有未归属时多 1）；
   且它数的是全部节点（含未展开的第三层），所以可能大于可见行数（实测「7 个目录」/ 6 行可见）。
   产品语义未定，未改。
