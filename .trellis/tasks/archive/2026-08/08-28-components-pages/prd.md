# 子任务D：基础组件与其余页面收尾

- 父任务：`08-28-ui-brand-color-system`（技术细节见父任务 `design.md`）
- 依赖：`08-28-color-system-tokens`（A）、`08-28-layout-sidebar`（B）、`08-28-songlist-playerbar`（C）完成

## Goal

shadcn ui 原语对齐新 token 并补齐交互状态；日语学习、设置、统计、搜索、导入等页面收尾；全视图回归，交付父任务整合评审。

## Requirements

1. Button：default(brand)/outline/secondary/ghost/destructive 六状态；Primary/CTA 每视图 ≤1 个。
2. Input/Textarea/Select：聚焦 = `border-strong` + 品牌环；禁用 = `text-disabled` + `border-emphasis`。
3. Tabs：激活项 `brand-subtle`/`brand-text` 或 2px 品牌指示。
4. Dialog/Dropdown/Badge/Card/Skeleton/Tooltip：表面阶梯与边框档位正确，无「卡片套卡片」与全边框堆叠。
5. 日语学习（TokenizationPanel/WordDetailPopup/AnkiCardModal/Gojuuon）：词性/读音徽章随品牌洗层，观感克制；不引入第二 Accent。
6. 设置/统计/搜索/导入：表单 label、时间戳、空态文本对比度达标；主题切换两模式验证。
7. 终版对比度实测回填 DESIGN.md §8（暗/亮）。

## Acceptance Criteria

- [ ] 全部主视图截图（暗）+ 亮色抽查无样式破损
- [ ] 父任务红线清单逐项通过（无粉色过量、无低对比正文、无渐变/发光）
- [ ] `pnpm typecheck` + 构建 + 冒烟（启动/搜索「食べる」/点击播放/歌词联动）
- [ ] DESIGN.md §8 终版；AGENTS.md 无需变更（不涉及索引/搜索行为）
