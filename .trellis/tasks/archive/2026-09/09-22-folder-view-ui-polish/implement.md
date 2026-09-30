# 实现计划与验证（folder-view-ui-polish）

配套 `prd.md`（R1–R7 / AC1–AC8）与 `design.md`（§1 逐元素规格）。

## 0. 前置认知

1. 本任务全是 `.vue` + 一个 composable ⇒ **`typecheck` / `build` 都不检查 `.vue` 类型**，
   唯一可信验收是实机（`scripts/cdp-eval.mjs` 直连 `127.0.0.1:9222`）。改 `.vue` 后先 `location.reload()`。
2. 不碰 `SongListPanel.vue`（共享组件）、不碰数据层与 API ⇒ **不需要重建索引库**。
3. 提交用普通 `git commit`（`pre-commit` 已是 `--no-stash` 版）；**不要** `git commit -F /tmp/...`。

## 1. 执行顺序

1. **`composables/useLibraryFolders.ts`**：新增 `expandAll()` / `collapseAll()`（见 `design.md §1.3`），
   并加入返回值。
2. **`components/FolderTreePanel.vue`**：
   ① 根元素换表面（`w-[280px]` + `rounded-[10px]` + 1px 边框 + `bg-[var(--ok-surface-1)]` + `p-3`）；
   ② 头部拆两行、加两个图标按钮（`ChevronsUpDown` / `ChevronsDownUp`，实测导出存在）；
   ③ 树行 `text-xs → text-sm`、计数 `text-[11px] → text-xs`、行高 `py-1 → h-8`；
   ④ emits 新增 `expandAll` / `collapseAll`；props 无需变化。
3. **`views/FoldersView.vue`**：面包屑主文案 `text-sm font-medium → text-base font-semibold`；
   把 `@expand-all` / `@collapse-all` 往上传；**右栏 `<section>` 不动**。
4. **`composables/useViewBindings.ts`**：`folders` case 透传 `onExpandAll` / `onCollapseAll`。
   （`App.vue` 模板一行不改 —— `RouterView` 已通用。）
5. **`apps/desktop/tests/library-folders.test.mjs`**：补两条断言 + 退化对拍（见 `design.md §3`）。
6. **门禁 + 实机走查**（见 §2/§3）。
7. **文档**：`change-log/0.33.1.md`；若 spec 需要，补 `directory-structure.md`
   （本任务不新增文件，预计无需改 spec）。
8. **提交**：普通 `git commit`；commit 前做「失效陈述扫描」。

## 2. 门禁命令

```bash
pnpm check:renderer                                        # 前端回归（含新增断言）
pnpm check:library-roots                                   # 确保没连带改坏主进程侧
pnpm typecheck
pnpm --filter @okashi/desktop build                        # 有效前端门禁
pnpm exec eslint apps/desktop/src/renderer/components/FolderTreePanel.vue \
  apps/desktop/src/renderer/views/FoldersView.vue \
  apps/desktop/src/renderer/composables/useLibraryFolders.ts \
  apps/desktop/src/renderer/composables/useViewBindings.ts \
  apps/desktop/tests/library-folders.test.mjs
```

## 3. 实机走查（判据取元素真值 + 计算样式，不看图标）

用 `node scripts/cdp-eval.mjs --file <临时探针>`（探针用完即删，不进仓库）：

| AC | 取证方式 |
| --- | --- |
| AC1 | `getComputedStyle` 读左栏 `aside` 的 `backgroundColor` / `borderTopWidth` / `borderRadius`；读右栏 `section` 的 `backgroundColor` 应为 `rgba(0,0,0,0)`（未加壳）；切换 `document.documentElement.dataset.theme` 两种主题各读一次 |
| AC2 | 读目录名元素的 `fontSize`（应 14px）与计数的 `fontSize`（应 12px）；读一个长目录名的 `scrollWidth > clientWidth`（证明是省略号而非撑破） |
| AC3 | 读右栏面包屑主文案 `fontSize`（应 16px）+ `fontWeight`（应 600）与左栏标题（14px）对比 |
| AC4 | 点「全部展开」→ `ul[role=tree]` 行数 = 全部节点数（与 `/api/songs` 独立算出的节点总数一致）；点「全部合上」→ 行数 = 顶层节点数 |
| AC5 | 记录两步前后的 `aria-selected` 行名与右栏首行 `aria-label`，应完全不变；`location.hash` 不变 |
| AC6 | 两个按钮 `tabIndex` 可达、`aria-label` 存在；`focus()` 后 `document.activeElement` 是它 |
| 回归 | 切目录仍 0 请求；刷新后仍恢复选中；「歌曲」页排序/空态文案不变 |

## 4. 风险文件与回滚点

| 文件 | 风险 | 处置 |
| --- | --- | --- |
| `FolderTreePanel.vue` | 唯一承载全部视觉改动；`.vue` 无类型保护 | 实机逐条读计算样式（§3） |
| `Views/FoldersView.vue` | 右栏**不得**新增容器 —— 一旦加上即"卡片套卡片" | AC1 显式断言右栏背景为透明 |
| `useLibraryFolders.ts` | 新增方法与 `resetExpansion` 语义混淆 | 测试断言 + 退化对拍 |
| 回滚点 | 全部改动可整体 revert；无数据/契约副作用 | — |
