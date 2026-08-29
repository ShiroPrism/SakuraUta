# PRD — UI 视觉重构：CureIdol Pink 品牌色系统（父任务）

- 状态：planning
- 开发者：makeinu
- 日期：2026-08-28
- 子任务：`08-28-color-system-tokens`（A）→ `08-28-layout-sidebar`（B）→ `08-28-songlist-playerbar`（C）→ `08-28-components-pages`（D）

## 背景

0.11.0「设计系统克制化」（ADR-0012）把三枚高饱和主题色收敛为单一低饱和紫强调色 + 高对比中性 CTA，紫夜底色。用户现给出新的品牌决策：项目名与《キミとアイドルプリキュア♪》主角「咲良うた」谐音，核心品牌色必须恢复为 **CureIdol Pink `#ED2D7A`**，并把整体视觉从「紫夜自习室」转向 **Dark Music Player / Modern Japanese Aesthetic** 的中性深色体系。

本任务是对 ADR-0012 决策 1–2 的**有意识反转**（保留其决策 3–7：平面无渐变、AA 对比度、8px 网格、动效三档），需要新 ADR 承接。

## 需求源（用户指令要点）

1. **品牌色锁定**：`#ED2D7A` 不可替换、不可淡化、不可换成默认粉/紫；允许围绕它推导色阶（hover/active/muted/subtle/foreground）。
2. **品牌色 ≠ 界面底色**：中性色构建界面，品牌色只强调交互与状态，语义色表达成功/警告/错误。比例约 70% 中性 / 20% 文本边框 / 10% 品牌语义，可更克制。
3. **中性色板**（用户给定基准值）：
   - background `#111113`、surface `#18181B`、surface-elevated `#202024`、surface-hover `#27272A`、surface-active `#303035`
   - border-subtle `#27272A`、border `#3F3F46`、border-strong `#52525B`
   - text-primary `#F4F4F5`、text-secondary `#A1A1AA`、text-tertiary `#71717A`、text-disabled `#52525B`
4. **可读性优先**：正文 ≥ 4.5:1（延续 ADR-0012 标准）。日文歌词、歌名、歌手名、词汇、翻译、设置、表单、Tooltip 必须清晰。用户给定的三级文本值需经对比度校验，不达标者按「可读性优先」原则微调到达标（记录推导）。
5. **品牌色使用场景（白名单）**：当前播放歌曲、选中导航项、Primary Button、播放键、进度条、Slider、Active Tab、Focus Ring、Selected State、重要交互反馈。禁止用于普通正文、大面积背景、全部图标/边框/卡片。
6. **组件状态完整性**：所有交互组件需有 Default / Hover / Active / Focus / Selected / Disabled，不得只靠「颜色变浅」表达状态。
7. **双模式**：保留暗/亮切换（暗为默认与主目标；亮色为等价推导，品牌色在亮色下需派生达标的深色文本变体）。
8. **契约同步**：DESIGN.md 是设计契约，必须先修订契约再改组件；新写 ADR；禁止条款「不要恢复三色体系」需改写为「三色体系已废止；`#ED2D7A` 为唯一品牌色」。
9. **执行顺序**：Color System / Tokens → Layout → Sidebar → Song List → Player Bar → Button/Input/Tabs → 其余页面。每步检查对比度、层级、状态、品牌过量、日文可读性。

## 禁止事项（验收红线）

- 不得修改 `#ED2D7A` 本身；不得引入 Tailwind 默认 `pink-*` / `rose-*` 作品牌色。
- 不得大面积粉色背景 / 粉色正文 / 全粉按钮边框卡片。
- 不得使用低对比正文（实测 < 4.5:1 的稳定文本色）。
- 不得恢复渐变、光斑、glow、彩色阴影（豁免：专辑封面图片背景）。
- 不得让所有卡片都有明显边框。
- 不得新增无设计理由的 Accent。

## 范围

### 包含

- `apps/desktop/src/renderer/App.vue` 全局 `--ok-*` token 重定义（暗/亮）。
- `apps/desktop/src/renderer/styles/globals.css` shadcn 语义 token 对齐 + Tailwind v4 `@theme` 扩展（`bg-brand`、`text-brand`、`bg-surface` 等语义工具类）。
- `--ok-accent*` → `--ok-brand*` 全库改名与语义迁移；`--ok-cta` 中性主操作退役并入品牌。
- DESIGN.md 修订 + 新 ADR（取代/修订 ADR-0012）+ 对比度实测表更新。
- 各组件/页面的状态完整性补齐与品牌落位（Sidebar 选中、Song List 当前播放、Player Bar 播放键/进度条、Tabs、Focus Ring 等）。
- 硬编码清理：`useLyricsDisplay.ts` 的 `#ff4d4f`、紫调功能阴影 `rgba(8,5,18,…)`。

### 不包含

- Anki 导出卡片 CSS（导出物，非应用 UI）。
- packages/* 核心逻辑、搜索/索引行为。
- 布局结构重排、动效时长体系变更（沿用三档）。

## 任务地图与验收边界

| 子任务 | 交付物 | 独立验收 |
|--------|--------|----------|
| A color-system-tokens | 新 token 体系（暗/亮）、全库改名落地、DESIGN.md + ADR 修订、globals.css 对齐 | 构建通过；无 `--ok-accent` / 旧紫值残留；契约与实现一致；对比度表更新 |
| B layout-sidebar | 外壳/标题栏/侧栏视觉迁移；侧栏选中态品牌洗层 | 截图比对；选中/悬停/聚焦状态可见 |
| C songlist-playerbar | Song List 当前播放品牌标识、Queue、播放栏播放键/进度条品牌落位、#ff4d4f 清理 | 播放全流程交互回归 + 截图 |
| D components-pages | shadcn 原语状态补齐、日语学习/设置/统计/搜索等页面收尾、全视图回归 | 全部主视图截图 + 对比度复测 + 亮色抽查 |

## 跨子任务验收标准（父任务层级）

1. 一眼可识别品牌色为 `#ED2D7A`；去掉粉色元素后仍是完整、现代的深色音乐播放器。
2. 所有稳定文本色对所在表面实测 ≥ 4.5:1（暗/亮双模式），非文本控件 ≥ 3:1。
3. 品牌色仅出现在白名单场景；无品牌色过量（大面积粉、粉正文、粉边框堆叠）。
4. 核心交互组件六状态（Default/Hover/Active/Focus/Selected/Disabled）齐备。
5. 日文歌词、注音、罗马音、词汇卡片在暗色下长时间阅读舒适。
6. `pnpm typecheck`、`pnpm --filter @okashi/desktop build` 通过；无 `pink-` / `rose-` Tailwind 类、无遗留旧紫十六进制。
