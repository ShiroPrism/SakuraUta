# UI Component Contract

> 适用范围：`apps/desktop/src/renderer/**`。本文是 UI 组件复用与扩展的事实源；AGENTS 只留一行硬约束 + 链接。

## 1. 组件层级

- `components/ui/*` 是 shadcn-vue 生成的原语封装，底层是 `reka-ui`。
- 业务组件组合 `components/ui/*`，不得重造已覆盖的交互原语（dialog、select、tabs、scroll-area、separator、badge、button 等）。
- shadcn-vue 是代码拷贝约定，不是运行时依赖；底层原语库是 `reka-ui`（`apps/desktop/package.json` 的直接依赖）。

## 2. 新增或修改交互控件

1. 先查 `components/ui/` 是否已有对应组件；有则直接使用。
2. 缺样式变体时，在现有组件上用 CVA / Tailwind 扩展，不 fork、不复制出第二份等价组件。
3. `components/ui/` 未覆盖时，用 `reka-ui` 原语组合；必须保留键盘、焦点与 ARIA 语义。
4. 以上都不可行才自建组件；必须在 PR 描述或 change-log 记录「为什么没有复用」，并实现同等的可访问性。

## 3. 样式

- 使用现有 Tailwind 体系与 `--ok-*` 设计 token；不新增全局样式文件。
- 每个承载文字的元素必须自带颜色类，不依赖继承（排查口径见 `component-guidelines.md` §Styling）。
- 亮 / 暗主题、hover、focus-visible、disabled 状态都要可辨识。
- 每个视图最多一个品牌填充 CTA；次要动作按形制选择 `secondary` / `quiet` / `ghost`（`DESIGN.md` 的 Buttons 规则）：列表行常规文字动作用 `quiet`，footer / 明确次级动作用 `secondary`，工具栏 / 面包屑 / 图标 / 菜单用 `ghost`。
- **Surface Contrast:** 交互控件不得与所在容器同色。对话框内容底用 `surface-1`，其输入 / secondary 按钮用 `surface-2`；不得把 `surface-2` 控件直接放在 `surface-2` 对话框中而不加可辨识边框。设置 / 列表行内的常规文字动作用 `quiet`（`surface-2` 无边框，形状可见）；`ghost` 仅限工具栏 / 图标 / 菜单。见 `DESIGN.md` 的 Control-Surface Contrast Rule。
- **Bounded Overflow:** 面板 / 对话框中的可变长列表必须有 `max-height` + 内部滚动；固定操作栏不得被列表顶出或覆盖。面包屑已显示当前路径时，不再在 footer 重复完整路径行。见 `DESIGN.md` 的 Bounded Overflow Rule / No Redundant Path Rule。

## 4. 图标与依赖

- 图标只用 `@lucide/vue`；禁止 emoji 图标。
- 禁止引入第二 UI 组件库（如 element-plus、vuetify、naive-ui、ant-design-vue、primevue、@headlessui/vue、radix-vue、@radix-ui/*）。
- 禁止引入第二图标库（如 @heroicons/vue、@tabler/icons-vue、@fortawesome/*、lucide-vue-next）。
- 可判定的部分由 `pnpm check:architecture` 的 `ui-stack-single` 门禁执行；不可判定的部分（是否该复用某原语）由本契约 + 验证 skill 的人工检查兜底。

## 5. 验证

- 交互控件必须验证：Tab / Shift+Tab 进出、Escape 关闭、方向键语义、焦点进入与返回、ARIA 状态同步。
- 证据用 DOM / `getComputedStyle` 实测值或截图，不用「看起来正常」。
- 详细检查项见 `.agents/skills/project-verify/references/ui-components.md`。

## 6. 与历史记录的关系

2026-11-02 考古确认「优先复用 reka-ui 组件」这条规则从未在 AGENTS / spec 中存在过；现存的是 `apps/desktop/AGENTS.md` 的 shadcn-vue 规则（2026-08-28 引入，原 L53）。本文把它升级为可执行契约，不恢复已废弃的 `DESIGN.md §7`。证据与决策见 ADR-0053 与 `change-log/0.60.1.md`。
