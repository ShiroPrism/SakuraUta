# 子任务B：外壳布局与侧栏导航

- 父任务：`08-28-ui-brand-color-system`（技术细节见父任务 `design.md`）
- 依赖：`08-28-color-system-tokens`（A）完成

## Goal

App 外壳、标题栏、侧栏导航在新中性色板下完成视觉校准；侧栏选中态落位品牌洗层；导航项六状态（Default/Hover/Active/Focus/Selected/Disabled）齐备。

## Requirements

1. 表面阶梯正确：base → surface-1（侧栏/标题栏）→ surface-2 → surface-3（hover）→ surface-active（按下）。
2. 侧栏选中 = `brand-subtle` 底 + `text-primary`（可选 1px `brand-muted` 边），不用彩色侧竖条。
3. Focus-visible 使用品牌色环（2px，offset 1px），键盘可达。
4. 滚动条（`.ok-scroll`）、窗口控件（`CustomTitleBar`）对比度与观感核对。
5. 禁止：整块粉色侧栏、粉色图标默认色、多余卡片边框。

## Acceptance Criteria

- [ ] 侧栏截图覆盖：默认 / hover / 选中 / 键盘聚焦状态
- [ ] 标题栏与外壳边框层级清晰（默认边框保持弱档，输入类才用强档）
- [ ] 构建通过；无新增硬编码色值
- [ ] 暗/亮两模式下侧栏均可读（亮色抽查）
