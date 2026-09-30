# 技术设计：文件夹视图 UI 优化

配套 `prd.md`（R1–R7 / AC1–AC8）。逐元素规格 —— 这是一次纯表现层收敛，没有数据流变化。

## 1. 逐元素规格

### 1.1 `views/FoldersView.vue`

| 元素 | 改前 | 改后 |
| --- | --- | --- |
| 根容器 | `flex h-full min-h-0 gap-4 p-4` | **不变**（页面主内容 16px 外边距是契约） |
| 右栏 `<section>` | `flex min-h-0 min-w-0 flex-1 flex-col` | **不变，且刻意不加背景/边框/圆角** —— 右栏是卡片列，再包一层就是"卡片套卡片"（craft-floor 明令禁止） |
| 面包屑主文案 | `text-sm font-medium`（14px） | **`text-base font-semibold`**（16px） |
| 绝对路径 | `text-xs text-[var(--ok-text-muted)]` + `title` | 不变 |
| 「本层 N 首 · 含子目录 M 首」 | `text-xs text-[var(--ok-text-muted)]` | 不变 |

### 1.2 `components/FolderTreePanel.vue`

**根元素**（唯一一处分层改动）：

```
改前  aside: flex h-full w-[260px] shrink-0 flex-col gap-3
改后  aside: flex h-full w-[280px] shrink-0 flex-col gap-3
             rounded-[10px] border border-[var(--ok-border)] bg-[var(--ok-surface-1)] p-3
```

- 圆角取 **`rounded-[10px]`**：`DESIGN.md §5` 的「容器」档（新代码不得用 12/16px）。
- 宽度 260 → 280：字号升到 14px 后必须补偿，否则目录名过早截断。
- **elevation 只声明一次**：只用 1px 边框，不加阴影（craft-floor：边框与宽阴影不可并存）。
- 暗色下 `--ok-surface-1` 是 `#18181B`（比 base 亮）、亮色下是 `#FFFFFF`（比 base `#FAFAFA` 亮）
  ⇒ 两种主题里左栏都读作「抬起的面板」，结论不依赖主题。

**头部**改为两行（给按钮腾位置，且让标题与计数分属两档）：

```
第一行： 「文件夹」                        右侧两个图标按钮
         text-sm font-semibold            ml-auto flex items-center gap-1
第二行： 7 个目录 · 1838 首
         text-xs text-[var(--ok-text-muted)]   mt-0.5
```

**两个按钮**（次级 ghost，非品牌填充 —— 本视图按设计**不该**有 CTA）：

- 图标：**全部展开 `ChevronsUpDown`**、**全部合上 `ChevronsDownUp`**（已实测 `@lucide/vue` 两个导出都存在）。
  语义方向：`ChevronsUpDown` 的两枚人字向外 ⇒ 展开；`ChevronsDownUp` 向内 ⇒ 合上。
- 类名：`flex h-6 w-6 cursor-pointer items-center justify-center rounded-md text-[var(--ok-text-muted)] transition-colors duration-[var(--ok-motion-quick)] ease-[var(--ok-ease)] hover:bg-[var(--ok-control-hover)] hover:text-[var(--ok-text-primary)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ok-brand)]`
- `aria-label` 与 `title` 均为「全部展开」/「全部合上」。
- emits 新增 `expandAll: []` / `collapseAll: []`（父级 → `App.vue` 绑定 → composable）。

**树行**：

| 项 | 改前 | 改后 |
| --- | --- | --- |
| 主体按钮字号 | `text-xs`（12px） | **`text-sm`**（14px） |
| 计数 | `text-[11px]` | **`text-xs`**（12px） |
| 行高 | `py-1`（约 24px） | **`h-8`（32px）** —— 字号变大后需要更大的触达面积 |
| 缩进 | `8 + depth * 12` px | 不变（保持与字号无关的几何节奏） |
| 选中态 | `--ok-brand-subtle` 底 + `--ok-brand-text` 字 + `aria-selected` | 不变 |

### 1.3 `composables/useLibraryFolders.ts`

```ts
/** 展开每一层（只作用于有子节点的节点，与 rows 的 hasChildren 判据同源）。 */
const expandAll = () => {
  const next = new Set<string>();
  for (const [id, node] of nodeIndex.value) {
    if (node.children.length > 0) next.add(id);
  }
  expandedIds.value = next;
};

/** 合上每一层：连根一起折叠，只剩顶层可见（R5）。 */
const collapseAll = () => {
  expandedIds.value = new Set();
};
```

两者与既有 `toggleExpand` / `resetExpansion` 一样是纯展开态操作，**不触碰** `requestedId`、路由、
选中节点与 `knownTopLevelIds`；返回值新增这两个方法（`useViewBindings` 的 `folders` case 透传）。

## 2. 交互与状态

- 两个按钮**只改展开态**：不导航、不改选中、不发请求（AC5）。
- `resetExpansion()` 语义不变（进页面 = 只展开根），仍由 `useViewEntryEffects` 在进入 `/folders` 时触发。
- `watch(topLevelIds)` 的重播种逻辑不变：`expandAll` 之后若曲库刷新，仍按"保留仍存在的 id + 补新顶层"处理。

## 3. 测试（`apps/desktop/tests/library-folders.test.mjs`）

补两条断言（环境无关，沿用既有合成 fixture）：

1. `expandAll()` 后：`rows` 包含最深一层（`A/sub`），且**每个** `hasChildren` 的行 `isExpanded === true`。
2. `collapseAll()` 后：`rows` 只剩顶层（`['Root']`），且 `selectedNode` 与两步之前**完全相同**。

并做一次退化对拍：把 `expandAll` 实现成只加顶层 id ⇒ 第 1 条应变红；把 `collapseAll` 实现成
`resetExpansion()`（只展开根）⇒ 第 2 条应变红。

## 4. 兼容、回滚与风险

- 纯表现层 + 一个 composable 的方法新增；**无 API / schema / 偏好变更**，回滚 = 常规 revert。
- 风险 1：`.vue` 不被 `typecheck` / `build` 检查类型 ⇒ 必须实机走查（AC7）。
- 风险 2：`SongListPanel.vue` 是「歌曲」页共享组件 —— 本任务**不碰它**（R6），所以「歌曲」页零回归。
- 风险 3：`expandAll` 在目录极多时会把整棵树展开（左栏无虚拟化）。属于既有已接受的范围
  （v1 不做虚拟化），但要在实机上看一眼 1838 首库的展开行数是否可接受。

## 5. 明确不做

右栏行样式与列头（共享组件）、左栏虚拟化与树内搜索框、「N 个目录」的语义（用户未裁定）、
数据层与播放链路。
