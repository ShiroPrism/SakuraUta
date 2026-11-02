# UI 组件复用检查

> 事实源：`.trellis/spec/frontend/ui-component-contract.md`。本文件只写「怎么查」，不重复契约正文。

## 检查项

1. **原语复用**
   - 新增 / 修改 dialog、select、tabs、scroll-area、dropdown、popover 等交互控件时，先确认 `apps/desktop/src/renderer/components/ui/**` 是否已有对应组件。
   - 缺样式变体应在原组件上用 CVA / Tailwind 扩展，不得 fork 出第二份等价组件。
   - `components/ui/*` 未覆盖时，用 `reka-ui` 原语组合；确认 import 只出现在合理位置，不引入第二套封装。

2. **可访问性**
   - 键盘可用：Tab / Shift+Tab 能进出，Escape 能关闭浮层，方向键符合控件语义。
   - 焦点正确：打开后焦点进入内容，关闭后返回触发元素；不得出现焦点丢失。
   - ARIA：`aria-pressed` / `aria-expanded` / `aria-selected` / `role` 与状态同步；图标按钮有 `aria-label`。

3. **样式与 token**
   - 不新增全局样式文件；样式走 Tailwind 与 `--ok-*` token。
   - 每个承载文字的元素自带颜色类，不依赖继承（判据见 `component-guidelines.md` §Styling）。
   - 亮 / 暗主题、hover、focus-visible、disabled 四种状态都实测；focus 环不得缺失或重复。

4. **图标与依赖**
   - 图标只用 `@lucide/vue`，不得出现 emoji 图标或第二图标库。
   - 不得新增第二 UI 组件库；`pnpm check:architecture` 的 `ui-stack-single` 门禁必须绿。

5. **证据**
   - 用 DOM / `getComputedStyle` 实测值或截图路径作为证据；不要只写「看起来正常」。
   - 键盘与焦点检查要写明操作序列与观察到的元素 / 属性。

## 常见误判

- 领域组件手写 `<button>` 不一定违规：若它只是布局容器内的普通按钮且无需原语行为，可保留；但已有 `ui/button` 可用时应优先使用。
- `reka-ui` 直接 import 不必然违规：契约允许在 `components/ui/*` 之外组合原语，前提是确有需要且保持 a11y。
