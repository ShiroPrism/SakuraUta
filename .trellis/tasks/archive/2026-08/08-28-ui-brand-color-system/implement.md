# Implement — 执行计划（父任务总览）

执行顺序：A → B → C → D，逐任务提交。每个子任务在自身目录下有 `prd.md` 验收标准；技术细节统一以父任务 `design.md` 为准。

## 阶段 0：契约先行（子任务 A，`08-28-color-system-tokens`）

- [x] 写 ADR-0014（取代/修订 ADR-0012 决策 1–2；原计划编号 0013 被词频统计占用，顺延）
- [x] 修订 DESIGN.md（token 表、组件规范、Don't、§8 对比度表按最终色值计算回填，运行实测复核留待阶段 3 终版）
- [x] `App.vue` 重定义 `--ok-*`：中性锌色板（暗/亮）+ `--ok-brand*` 家族 + danger/overlay/阴影中性化 + `--ok-text-disabled`、`--ok-surface-active`、`--ok-border-strong/emphasis`、`--ok-divider` 新档
- [x] 全库 `--ok-accent*` → `--ok-brand*` 改名（含别名层引用），删除 `--ok-cta/--ok-on-cta`（迁移 4+4 处消费点）
- [x] `globals.css`：`:root` 语义变量改引用 `--ok-*`，删除独立亮色块，`@theme inline` 扩展 `brand*/surface*` 工具类
- [x] 清理 `useLyricsDisplay.ts` `#ff4d4f` → token；`rgba(8,5,18,…)` → `rgba(0,0,0,…)`
- [x] 验证：`pnpm typecheck`；`pnpm --filter @okashi/desktop build`；grep 零残留（`--ok-accent`、`#655cae`、`#a9a1dd`、`#0e0c16`、`#171423`、`pink-`、`rose-`）；DESIGN.md §8 已按计算值回填，CDP 运行实测复核并入阶段 3 终版
- **提交点 / 回滚点**：单提交「feat(desktop): 品牌色系统 token 重建」

## 阶段 1：外壳与侧栏（子任务 B，`08-28-layout-sidebar`）

- [x] App 外壳、CustomTitleBar、SidebarNav 视觉核对：表面阶梯正确、无旧紫残留观感（App 外壳审计后无需改动）
- [x] 侧栏选中态 = `brand-subtle` 底 + 主文本 + `brand-muted` 弱边；补齐 hover/active/focus/selected/disabled 六状态（附 `aria-current`）
- [x] 滚动条、窗口控件对比核对（标题栏底边框降弱档，菜单触发器键盘可达，关闭键 hover 走 danger）
- [x] 验证：CDP forcePseudoState 六状态实测（亮/暗）+ 截图；构建通过
- **提交点**：`1fc78e8`「feat(desktop): 外壳与侧栏接入新品牌色系统——导航六状态补齐」

## 阶段 2：列表与播放栏（子任务 C，`08-28-songlist-playerbar`）

- [x] SongListPanel：当前播放行 `brand-text` 标题 + 指示图标（去整行染粉，并修复条件类级联失效）；行悬停/按下状态核对；降视点 `opacity-40/50` 提到 60
- [x] QueuePanel：当前曲目品牌标识同步 + 行/按钮焦点环
- [x] BottomPlayerBar + PlayerControls：播放主键 `brand` 圆形填充（六状态）、进度条填充/拖柄 `brand`（实测 #ED2D7A）、音量/倍速控件对齐、当前标题 `brand-text`
- [x] NowPlayingOverlay / AlbumCoverView：封面遮罩经 `--ok-overlay` 新值实测无紫调（无需改文件）
- [x] 验证：播放全流程 50/50 + 歌词联动 21/21（CDP 自动化）+ 截图；遗留 4 项人工复核（字号抖动、真实右键体感、拖动手感、翻译数据歌曲）
- **提交点**：`ac45639`「feat(desktop): 歌曲列表与播放栏品牌色落位——播放键六状态、当前行仅标题染色」

## 阶段 3：组件与页面收尾（子任务 D，`08-28-components-pages`）

- [x] shadcn 原语状态补齐：Button 五变体六状态（禁用中性化）、Input 聚焦品牌环、Tabs 激活洗层、Dialog 遮罩、Dropdown/Card/Badge/Skeleton/Separator 对齐
- [x] 日语学习：TokenizationPanel、WordDetailPopup（✕→Lucide X）、AnkiCardModal（emoji→Lucide）、Gojuuon/KanaTile（hover 中性化）核对通过
- [x] 设置/统计/搜索/导入页：表单对比度、主题切换两模式、搜索结果词卡降粉、三处 `hover:opacity-90` 主按钮改品牌档
- [x] 全视图截图回归（暗 9 张）+ 亮色抽查（5 张）；DESIGN.md §8 实测终版（37 组复算一致）；红线清单全数通过；附加修复：全局兜底焦点环（替换浏览器默认橙环）
- **提交点**：`466cd4b`「feat(desktop): 基础组件状态补齐与页面收尾——品牌色重构完成 (0.13.0)」

## 阶段 4：完结（父任务）

- [x] 全量 `pnpm typecheck` + 构建 + 冒烟（启动、搜索「食べる」→ 命中播放、歌词联动）
- [x] change-log 新建 `0.13.0`（`c022b33`）；AGENTS.md 验证要求无新增（不涉及索引/搜索行为）；桌面端版本 0.12.1 → 0.13.0
- [x] 父任务整合评审（D 轮检查按父任务红线全范围核对）→ `task.py` 归档全部任务

## 验证命令汇总

```bash
pnpm typecheck
pnpm --filter @okashi/desktop build
pnpm dev:desktop:browser        # 或 dev:desktop + CDP 9222 无头验证管线
```

对比度测量沿用 DESIGN.md §8 方法：CDP `Runtime.evaluate` 注入 `getComputedStyle` + WCAG 相对亮度公式。

## 评审门

- 每个子任务 `task.py start` 前：其 `prd.md` 验收标准已与父 `design.md` 对齐。
- 阶段 0 完成后：人工确认「品牌粉 + 中性灰」基调正确，再进入组件层。
- 阶段 2 完成后：播放交互回归必须通过才能进入 D。
