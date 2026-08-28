# ADR-0014: CureIdol Pink 品牌色系统——单一品牌色 #ED2D7A、中性锌底色、主操作品牌化

- 状态：已接受（2026-08-28）
- 相关任务：`.trellis/tasks/08-28-ui-brand-color-system`（父）、`.trellis/tasks/08-28-color-system-tokens`（子任务 A）
- 取代/修订：ADR-0012 决策 1、2（本 ADR 为其有意识反转）；保留 ADR-0012 决策 3–7（平面无渐变、AA 对比度、8px 网格、圆角三档、动效三档、封面背景豁免）
- 编号说明：原计划编号 0013 已被 `0013-word-stats-content-words.md` 占用，顺延为 0014。

## 背景

0.11.0「设计系统克制化」（ADR-0012）把三枚高饱和主题色收敛为单一低饱和紫强调色 `--ok-accent #655cae` + 高对比中性 CTA，底色为紫夜阶梯（`#0e0c16 → #262138`）。

用户随后给出品牌决策：项目名 Sakura_Uta 与《キミとアイドルプリキュア♪》主角「咲良うた（CureIdol）」谐音，核心品牌色必须恢复为 **CureIdol Pink `#ED2D7A`**，整体视觉从「紫夜自习室」转向 **Dark Music Player / Modern Japanese Aesthetic** 的中性深色体系。品牌色锁定：不可替换、不可淡化、不得用 Tailwind 默认 `pink-*` / `rose-*` 替代；允许围绕它推导色阶（hover/active/text/subtle/muted/foreground）。

## 决策

1. **恢复单一品牌色 `#ED2D7A`**，承担白名单场景：当前播放歌曲、选中导航项、Primary Button、播放键、进度条、Slider、Active Tab、Focus Ring、Selected State、重要交互反馈。禁止用于普通正文、大面积背景、全部图标/边框/卡片。比例约束约 70% 中性 / 20% 文本边框 / 10% 品牌语义，可更克制。
2. **中性锌底色取代紫夜底色**：`--ok-base #111113`、`--ok-surface-1/2/3 #18181B / #202024 / #27272A`、新增 `--ok-surface-active #303035`；边框改为实色锌阶（默认 `--ok-border #27272A`、`--ok-border-strong #3F3F46`、`--ok-border-emphasis #52525B`）；阴影与遮罩去紫改中性黑。保留暗/亮双模式（暗为主验收面）。
3. **主操作品牌化，取代中性 CTA**：`--ok-cta / --ok-on-cta` 退役，播放键、搜索、保存、导入等主操作改为 `--ok-brand` 填充 + `--ok-brand-foreground`（白）图标文本，每视图 ≤1 个。
4. **命名重建**：`--ok-accent*` 家族整体改名 `--ok-brand*`（accent→brand、accent-hover→brand-hover、on-accent→brand-foreground、accent-text→brand-text、accent-wash→brand-subtle），并新增 `--ok-brand-active`、`--ok-brand-muted`、`--ok-text-disabled`、`--ok-surface-active`、`--ok-border-strong/emphasis`。shadcn 层 `globals.css` 的 `:root` 语义变量改为引用 `--ok-*`，删除其独立亮色块；shadcn `--accent` 保留「hover 表面」中性语义，品牌语义一律走 `brand` 词。
5. **两处推导修正**（相对用户给定基准值）：
   - **修正 1（文本第三级）**：用户给定 `#71717A` 对 `#18181B` 实测约 3.6:1，不满足「正文 ≥4.5:1」。采用中性无紫的 `--ok-text-muted #8F8F98`（5.53:1 @surface-1、5.06:1 @surface-2）。
   - **修正 2（边框档位分配）**：默认 `--ok-border` 采用最弱档 `#27272A`（对应原「subtle」档），避免所有卡片边框整体变重；输入/控件边框在后续子任务逐点升级到 `--ok-border-strong`。
6. **语义色修正**：`--ok-danger` 由 `#d96a73` 改为偏正红 `#E5484D`（暗）/ `#D03B3B`（亮），避免与品牌粉邻近混淆；颜色不单独承载语义，配合图标/文案。
7. **文本与填充拆分延续**：`#ED2D7A` 直接作文本对 surface-1 约 4.4:1，临界不达标，故文本语义用提亮变体 `--ok-brand-text`（暗 `#F06A9C` / 亮 `#C71E60`）；填充场景（按钮/进度条/播放键）一律原值 `#ED2D7A`，亮色模式不褪色。

## 后果

- `DESIGN.md` 契约先行修订（§1/§2/§7/§8/§9/§10），token 表以 ADR-0014 色板为准；`#ED2D7A` 原值在填充场景一字不改。
- 全库约 90 处 `--ok-accent*` 消费点一次性机械改名；`--ok-cta` 消费点（约 4 处主按钮）迁移到品牌填充后删除定义。兼容别名层（`--ok-control-*`、`--ok-chip-*`、`--ok-scrollbar-*` 等）保留，引用值自动跟随新色板，其中紫色引用（滚动条 `rgba(169,161,221,*)` 等）改中性锌。
- 品牌粉与危险红邻近的风险：由决策 6 的正红 danger + 「颜色不单独承载语义」规则缓解。
- 回滚：纯前端样式与文档变更，按子任务独立提交，`git revert` 即可；无数据/索引迁移，无需 `rebuild`。
