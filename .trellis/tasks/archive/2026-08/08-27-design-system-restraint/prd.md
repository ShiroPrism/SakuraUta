# 设计系统克制化：DESIGN.md 重写与主题实现

父任务：`08-27-desktop-ui-restraint`。执行顺序：最先（无依赖）；B、C 使用本任务产出的新 token。

## Goal

以 ADR-0012 的决策为准，重写根目录 `DESIGN.md` 为可执行的设计契约，并把新设计落到渲染进程的主题变量与全部相关组件，消除装饰性渐变、光斑、发光，修复文本对比度。

## Requirements

- DESIGN.md 重写：保留紫夜底色与明暗双模式；单一低饱和紫系强调色；平面表面 + 边框分层；8px 间距网格；动效三档（120/200/320ms）；含 token 总表、对比度实测表、Do/Don't、术语表（队列/歌单区分）。
- 主题变量重构（`App.vue` 全局 style）：旧 `--colorCurewink/--colorCureidol/--colorCurekyunkyun` 体系移除，替换为新 `--ok-*` token；暗色与亮色覆盖块同步重写。
- 移除页面背景三向光斑与渐变底（`DARK_BACKGROUND` / `LIGHT_BACKGROUND`），改为平面单色底；保留专辑封面背景模式（真实图片）。
- 去渐变组件清单（不含 PlayerControls/BottomPlayerBar——那是子任务 B 的文件范围）：
  - `--ok-shell-strong` 渐变 token 及其消费者：`CustomTitleBar.vue`、`NowPlayingOverlay.vue`、`SongListPanel.vue`、`SearchView.vue`、`WordStatsView.vue`
  - `navigation/SidebarNav.vue` Logo 渐变块
  - `AnkiCardModal.vue` 发送按钮渐变
  - `TokenizationPanel.vue` 头卡与词条卡片渐变
- 对比度：正文 ≥ 4.5:1、大字与非文本控件 ≥ 3:1；DESIGN.md 附主要「文本/表面」组合的实测比值。
- 全站文本颜色引用迁移到新 text token，消灭低透明度文字直接叠加导致的不可控对比。

## Acceptance Criteria

- [ ] `grep -rn "linear-gradient\|radial-gradient" apps/desktop/src/renderer` 仅剩：专辑封面图片背景相关、以及 design.md 中书面声明的豁免项；无任何按钮/卡片/背景装饰渐变残留。
- [ ] `grep -rn "colorCurewink\|colorCureidol\|colorCurekyunkyun" apps/desktop/src` 为空（含样式与脚本）。
- [ ] 主要文本组合实测对比度达标（用渲染进程内脚本计算验证），结果写入 DESIGN.md。
- [ ] `pnpm --filter @okashi/desktop build` 通过。
- [ ] 运行中桌面端目视：暗/亮两模式下壳层、侧栏、搜索页、分词面板、Anki 弹窗、正在播放覆盖层均为平面单色风格，无渐变发光；可读性明显改善。
- [ ] 歌词联动、搜索、右键菜单等既有行为不受影响（样式任务，行为回归抽查）。

## Out of Scope

- PlayerControls.vue / BottomPlayerBar.vue 的任何改动（归子任务 B）。
- 队列面板（归子任务 C）。
- 组件结构调整、交互逻辑变化（本任务只做视觉层）。
