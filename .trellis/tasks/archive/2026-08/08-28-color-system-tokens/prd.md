# 子任务A：颜色系统与设计契约

- 父任务：`08-28-ui-brand-color-system`（技术细节见父任务 `design.md`）
- 依赖：无（首发）

## Goal

以 `#ED2D7A` 为唯一品牌色、中性锌色板重建 `--ok-*` token 体系（暗/亮双模式），完成 `--ok-accent*` → `--ok-brand*` 全库改名与 `--ok-cta` 退役，修订 DESIGN.md 契约并新写 ADR（编号顺延为 0014，0013 已被词频统计占用），对齐 shadcn `globals.css` 语义层。

## Requirements

1. 先文档后代码：ADR-0014 与 DESIGN.md 修订先行，实现与新契约逐项一致。
2. 中性色板、品牌色家族、语义色取值以父任务 `design.md`「色板设计」为准（推导值以 CDP 实测对比度复核，临界则微调并回填）。
3. 改名零残留；兼容别名层（`--ok-control-*` 等）保留、引用值自动跟随，不新增重复定义。
4. `globals.css` 语义变量改引用 `--ok-*`，删除其独立亮色块；`@theme inline` 产出 `bg-brand / text-brand-text / bg-surface-2` 等工具类。
5. 清理两处硬编码：`useLyricsDisplay.ts` 的 `#ff4d4f` → token；`rgba(8,5,18,…)` 阴影 → 中性黑。

## Acceptance Criteria

- [ ] ADR-0014 已写入 `docs/adr/`（原计划编号 0013 被占用，顺延），明确取代/修订 ADR-0012 决策 1–2、保留 3–7
- [ ] DESIGN.md §1/§2/§7/§9/§10 已更新；§8 对比度表按最终色值以 WCAG 公式计算回填并独立复核（暗全项达标，文本 ≥4.5:1、非文本 ≥3:1；亮模式同；运行实测复核留待父任务阶段 3 终版）
- [ ] `pnpm typecheck` 与 `pnpm --filter @okashi/desktop build` 通过
- [ ] grep 零残留：`--ok-accent`、`--ok-cta`、`#655cae`、`#a9a1dd`、`#766dbd`、`#0e0c16`、`#171423`、`#1e1a2e`、`#262138`、`pink-`、`rose-`、`#ff4d4f`、`rgba(8,5,18`
- [ ] 渲染进程目视确认：整体呈中性深色 + 粉色强调（播放/选中/聚焦可见品牌色），无紫色残留观感
- [ ] `#ED2D7A` 在填充场景保持原值（不被提亮/变淡）

## Notes

- 本子任务结束后应用即呈现新基调；B–D 只做组件级补齐，不再改 token 值（如发现对比度不达标，回到本任务修正并记录）。
