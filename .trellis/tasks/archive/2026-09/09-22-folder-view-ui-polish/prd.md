# 文件夹视图 UI 优化：左右层级 / 左栏字号 / 全部展开合上

## Goal

提升「文件夹」视图（0.33.0 新增）的可读性与可操作性，三件事：
① 建立左右两侧的**主次层级**（内容为主、导航为辅）；② 放大左栏目录字号到**正文档可读性**；
③ 新增**全部展开 / 全部合上**，让多层目录不必逐层点箭头。

用户价值：当前两栏同面、同色、同字号，读起来像一整块；左栏 12px 挤在 260px 里既小又难扫；
目录层级一深就只能一层层点三角。

## Background（已由仓库证据确认）

| 事实 | 证据 |
| --- | --- |
| 两栏都是"裸"内容，无表面与边界 | `FolderTreePanel.vue:2` 根是 `aside.flex h-full w-[260px] shrink-0 flex-col gap-3`（无背景/边框）；`FoldersView.vue:16` 的 `<section>` 同样无背景；两者都直接落在页面 base 上 |
| 左栏字号偏小 | 目录名 `text-xs`（12px）、计数 `text-[11px]`、面板标题 `text-sm` |
| **两侧标题同档，无法表达主次** | 左栏标题 `text-sm font-medium`（`FolderTreePanel.vue:4`）与右栏面包屑主文案 `text-sm font-medium`（`FoldersView.vue:19`）完全同级 |
| 亮色下两栏本就接近 | `DESIGN.md §2.3`：light `--ok-base #FAFAFA` / `--ok-surface-1 #FFFFFF` ⇒ 页面底（近白）与歌曲卡片（白）几乎同色，这是"糊在一起"的量化原因 |
| 右栏卡片背景**属共享组件** | `SongListPanel.vue:108` 行卡片 `bg-[var(--ok-surface-1)]`；同一组件服务「歌曲」页 ⇒ 不得为本视图改它 |
| 展开态已是单点状态 | `useLibraryFolders.ts` 的 `expandedIds: Set<string>` + `toggleExpand` / `resetExpansion`；树行是"箭头按钮 + 主体按钮"两个并列按钮 |
| 表面阶梯的既定用途 | `DESIGN.md §2.1`：`--ok-surface-1` 明确用于「面板、侧栏、标题栏外壳」⇒ 左栏正是这个语义 |

两条来自 `craft-floor` 的硬约束（决定了备选与否决）：
**卡片不能套卡片**（右栏已是卡片列，再包容器就是嵌套卡片）；**elevation 只能声明一次**（边框或阴影，不能既有 1px 边框又有宽阴影）。

## Requirements

- **R1 左栏成为有边界的导航面**：`--ok-surface-1` 底 + 1px `--ok-border` + **10px** 容器圆角
  （`DESIGN.md §5` 容器档）+ 内边距；右栏**不新增容器**，歌曲卡片继续直接铺在 base 上。
  层级来自「有边界的导航面 vs 开放的内容区」，而不是给右栏再套一层壳。
- **R2 左栏字号**：目录名 12 → **14px**（`text-sm`，正文档 14–16），计数 11 → **12px**（`text-xs`，说明档）。
  左栏宽度 260 → **280px**（字号变大后需要补偿，避免目录名过早截断）。
- **R3 右栏头部建立主次**：当前目录名升为 **16px semibold**（`text-base font-semibold`）；
  绝对路径与「本层 N 首 · 含子目录 M 首」保持 12px muted。左栏标题保持 14px semibold
  ⇒ 内容侧（16px）明显重于导航侧（14px），一眼读得出主次。
- **R4 左栏新增「全部展开」「全部合上」**：两个**次级图标按钮**（ghost，非品牌填充）。
  ⚠️ `DESIGN.md` 规定每视图最多一个品牌填充主操作 —— 本视图当前没有，也不得因此新增。
- **R5 语义（已由用户裁定）**：**全部合上 = 连根一起折叠**（只剩顶层可见）；
  **全部展开 = 每一层都打开**；进页面默认仍是「只展开根」。
- **R6 不碰**：`SongListPanel.vue`（共享组件）、右栏行样式/列头/排序筛选、数据层与 `/api/songs`、
  播放与队列、`song_state` schema。
- **R7 视觉一律走既有 token 与字号阶梯**：禁渐变、发光、彩色阴影、彩色侧边竖条；
  动效走 `--ok-motion-quick` / `--ok-motion-base`，不写内联时长。

## Acceptance Criteria

- [ ] **AC1** 亮/暗两种主题下，左栏都是可辨识的独立面板（有底、有 1px 边、有 10px 圆角），
      右栏**无新增容器**（不出现卡片套卡片）。
- [ ] **AC2** 目录名 14px、计数 12px；长目录名在 280px 内以省略号收尾、不换行、不撑破面板。
- [ ] **AC3** 右栏当前目录名 16px semibold 与左栏标题 14px semibold 形成明确档差。
- [ ] **AC4** 两个按钮可点击，带 `aria-label` 与 `title`（「全部展开」/「全部合上」）；
      全部展开后**每一层**都可见，全部合上后**只剩顶层**。
- [ ] **AC5** 点这两个按钮**不改变当前选中的目录**（右栏内容一行不动）；
      离开视图再回来仍是「只展开根」（既有 `resetExpansion` 行为不回归）。
- [ ] **AC6** 两个按钮键盘可达（Tab 顺序在树之前）、焦点环可见、hover 走 `--ok-motion-quick`。
- [ ] **AC7** 门禁：`pnpm check:renderer`、`pnpm check:library-roots`、`pnpm typecheck`、
      `pnpm --filter @okashi/desktop build`、eslint 全过；实机走查用 `scripts/cdp-eval.mjs` 逐条取证。
- [ ] **AC8** 若 `useLibraryFolders` 新增方法，`apps/desktop/tests/library-folders.test.mjs` 补断言
      （环境无关），并做一次退化对拍证明新断言可判别。

## Out of Scope

- 右栏行样式、列头、排序/筛选工具栏（共享组件，属「歌曲」页）。
- 左栏虚拟化与树内搜索框（v1 已明确不做）。
- 左栏头部「N 个目录」的语义（含未归属哨兵、含未展开层）—— 用户尚未裁定，本轮不动。
- 数据层、API、播放与队列、schema。

## Key Decisions

| 决策 | 选择 | 备选与否决理由 |
| --- | --- | --- |
| 层级手段 | 左栏成面板（surface-1 + 边框 + 圆角），右栏不包 | 右栏已是卡片列，再包容器 = **卡片套卡片**（craft-floor 明令禁止）；"只加分隔线"仍读作同一块面，改善有限 |
| 左栏字号 | 目录名 14px + 计数 12px | 13px 提升不明显；15px 会让导航侧压过内容侧，与"内容为主"相悖 |
| 「全部合上」语义 | **连根一起折叠** | 折到"只展开根"与"全部展开"不是镜像关系，且与"离开视图自动复位"重复，会让人分不清按钮到底做了什么 |
| 右栏头部 | 目录名升 16px semibold | 两侧标题同为 14px 时，无论怎么调颜色都表达不出主次 |
| 按钮形态 | 次级 ghost 图标按钮（`ChevronsDownUp` / `ChevronsUpDown`） | 品牌填充按钮会占掉本视图唯一的 CTA 名额（而本视图按设计**不该**有 CTA） |

## Notes

- 交付形态：`change-log/0.33.1.md`（UI 优化 → 修订号）。
- 实施前先给用户过一张视觉方向图（层级这种东西口头描述否决不准）。
- 落点：`components/FolderTreePanel.vue`、`views/FoldersView.vue`、
  `composables/useLibraryFolders.ts`（新增 `expandAll` / `collapseAll`）、
  `apps/desktop/tests/library-folders.test.mjs`。
