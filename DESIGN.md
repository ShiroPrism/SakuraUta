# Okashi Design System（克制版）

> 本文件是设计契约。UI 变更以本文件的 token 表为准；实现位于
> `apps/desktop/src/renderer/App.vue` 全局 `<style>`（`--ok-*` 变量，暗色为默认、`[data-theme='light']` 覆盖）。
> 决策依据：[ADR-0012](doc/adr/0012-design-system-restraint.md)。

## 1. 主题与氛围

Okashi 是一间夜间自习室里的听歌工作台：用户戴着耳机反复听一句歌词、看清一个词根、决定是否跟读或制卡。

- 保留**紫夜底色**与**明暗双模式**；暗色是默认工作模式，亮色是日间阅读模式。
- **单一低饱和紫系强调色**承担焦点、滑杆、激活、当前高亮语义；不再使用三枚高饱和主题色。
- **平面表面 + 边框分层**：不使用装饰性渐变、光斑、发光（glow）、彩色阴影。层次由表面阶梯（surface ladder）与 1px 边框表达。
- 主操作（播放、搜索、保存、导入）使用**高对比中性 CTA**（暗色模式亮面深字，亮色模式深面亮字），代替原来的「主操作粉」。
- 唯一例外：**专辑封面背景模式**基于真实图片（模糊 + 遮罩），属于内容而非装饰，予以保留。

氛围关键词：沉静、平面、专注、可读。

## 2. 颜色体系

### 2.1 表面阶梯（Dark，默认）

| Token | 值 | 用途 |
|-------|-----|------|
| `--ok-base` | `#0e0c16` | 页面底色（平面单色，无渐变） |
| `--ok-surface-1` | `#171423` | 面板、侧栏、标题栏外壳 |
| `--ok-surface-2` | `#1e1a2e` | 卡片、输入底、浮层 |
| `--ok-surface-3` | `#262138` | hover/raised、菜单、激活底 |
| `--ok-border` | `rgba(235,231,246,0.10)` | 常规边框（1px） |
| `--ok-divider` | `rgba(235,231,246,0.06)` | 分隔线 |

### 2.2 文本与强调（Dark）

| Token | 值 | 用途 | 实测对比度 |
|-------|-----|------|-----------|
| `--ok-text-primary` | `#f1eef8` | 主文本 | 15.79:1 @surface-1（16.92:1 @base） |
| `--ok-text-secondary` | `#b6b0c6` | 辅助文本、歌词副文 | 8.63:1 @surface-1 |
| `--ok-text-muted` | `#8d87a0` | 次弱文本、时间戳 | 5.26:1 @surface-1 |
| `--ok-accent` | `#655cae` | 强调填充（按钮、滑杆填充、Logo 块） | — |
| `--ok-accent-hover` | `#766dbd` | 强调填充 hover（瞬态） | — |
| `--ok-on-accent` | `#ffffff` | 强调填充上的文字/图标 | 5.68:1 @accent |
| `--ok-accent-text` | `#a9a1dd` | 强调文字、链接、当前歌词、进度填充 | 8.15:1 @base（7.61:1 @surface-1） |
| `--ok-accent-wash` | `rgba(169,161,221,0.12)` | 选中/激活背景洗层 | — |
| `--ok-cta` | `#f1eef8` | 主操作填充（播放、搜索、保存） | — |
| `--ok-on-cta` | `#171423` | CTA 上的图标/文字 | 15.79:1 @cta |
| `--ok-danger` | `#d96a73` | 破坏性操作、错误文本 | 5.78:1 @base |
| `--ok-overlay` | `rgba(12,8,22,0.44)` | 封面背景模式遮罩（非装饰，保留） | — |

### 2.3 表面与文本（Light 覆盖）

| Token | 值 | 用途 / 实测对比度 |
|-------|-----|------|
| `--ok-base` | `#faf9fc` | 页面底色 |
| `--ok-surface-1` | `#ffffff` | 面板、侧栏外壳 |
| `--ok-surface-2` | `#f3f1f8` | 卡片、输入底、浮层 |
| `--ok-surface-3` | `#e9e6f2` | hover/raised、菜单 |
| `--ok-border` | `rgba(23,20,38,0.10)` | 常规边框 |
| `--ok-divider` | `rgba(23,20,38,0.06)` | 分隔线 |
| `--ok-text-primary` | `#1d1930` | 17.02:1 @surface-1 |
| `--ok-text-secondary` | `#55506a` | 7.66:1 @surface-1 |
| `--ok-text-muted` | `#6f6a85` | 5.15:1 @surface-1 |
| `--ok-accent` / `--ok-accent-hover` | `#564d99` / `#4a4187` | 强调填充；白字 7.20:1 @accent |
| `--ok-on-accent` | `#ffffff` | 7.20:1 @accent |
| `--ok-accent-text` | `#564d99` | 7.20:1 @surface-1（6.43:1 @surface-2） |
| `--ok-accent-wash` | `rgba(86,77,153,0.08)` | 选中/激活洗层 |
| `--ok-cta` / `--ok-on-cta` | `#1d1930` / `#ffffff` | 亮色 CTA 反转为深底白字，17.02:1 |
| `--ok-danger` | `#c0392b` | 5.44:1 @白 |
| `--ok-overlay` | `rgba(255,248,255,0.34)` | 封面遮罩（亮色） |

### 2.4 应用规则

- 文本颜色**只使用实心色**（不再用低透明度白/紫直接叠加），保证对比度可控、双模式一致。
- 强调色只做**点缀**：焦点、当前态、滑杆填充、激活指示；禁止大面积铺色。
- 错误/破坏性一律走 `--ok-danger`，不得从强调色推导。
- 非文本控件（图标、边框、填充轨道）对比度 ≥ 3:1；正文 ≥ 4.5:1；大字 ≥ 3:1（WCAG AA）。
- 选中/激活 = `--ok-accent-wash` 背景 + `--ok-accent-text` 文本（可选 1px 强调色边框），不用彩色侧边竖条。

## 3. 排版

- 字体：系统无衬线栈 `-apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif`。
- 字号阶梯：38/24（展示）、14–16（正文）、11–12（说明/时间戳）；行高 1.1–1.65。
- 罗马音、翻译、注音统一降一级（0.56em–0.6em）并用 `--ok-text-secondary` 表达陪衬关系，不做字体花样。
- 数字使用 `tabular-nums`（时间、偏移、统计）。

## 4. 间距：8px 网格

- 基准单位 8px。面板间 24/16，面板内分组 16/12，控件间 8。
- 4px 仅用于控件内部微调（图标与文字、内边距补偿）。
- 页面主内容外边距 24px（`p-6`），底部播放栏高度 84px + 8px 网格对齐。

## 5. 圆角：三档 + 圆

| 档位 | 值 | 用途 |
|------|----|------|
| 小 | 6px | 徽章、标签、菜单内小按钮 |
| 控件 | 8px | 输入框、按钮、列表卡片 |
| 容器 | 10px | 卡片组、下拉、弹窗、面板壳 |
| 圆 | 9999px | 播放主键、圆形图标控件、进度条 |

（历史代码中存在 12/16px 圆角，随后续任务逐步收敛到上表；新代码一律使用三档。）

## 6. 动效：三档

| Token | 值 | 场景 |
|-------|-----|------|
| `--ok-motion-quick` | 120ms | hover、按压 |
| `--ok-motion-base` | 200ms | 状态切换、toggle、popover 开合 |
| `--ok-motion-slow` | 320ms | 面板滑入滑出 |

- 统一缓动 `--ok-ease: cubic-bezier(0.32, 0.72, 0, 1)`。
- `prefers-reduced-motion: reduce` 时全部降为 0.01ms。
- 允许的动效：背景色/透明度变化、轻微位移（≤4px）、按压缩放。禁止：布局属性动画、开场编排、循环背景动效、发光脉冲。

## 7. 组件规范

### 按钮

- **主操作（CTA）**：`--ok-cta` 填充 + `--ok-on-cta` 文本；悬停用亮度/不透明度微调，不加彩色阴影。例：搜索、保存并重建、解析导入、新建歌单。
- **强调按钮**：`--ok-accent` 填充 + `--ok-on-accent`；hover 用 `--ok-accent-hover`。例：应用、制卡。
- **次级按钮**：透明/`--ok-surface-2` 底 + 1px `--ok-border` + `--ok-text-primary`。
- **危险**：`--ok-danger`（文本或填充），仅用于删除/破坏。

### 输入

- 底 `--ok-surface-2`，1px `--ok-border`，聚焦时边框换 `--ok-accent-text` + 3px `--ok-accent-wash` 环；不使用发光。

### 浮层与弹窗

- 底 `--ok-surface-2`/`--ok-surface-3`（菜单），1px `--ok-border`，允许功能性投影（单色深阴影）帮助分层，禁止彩色阴影与 glassmorphism 模糊。

### 歌词

- 当前行：`--ok-accent-text` + 加粗，**无光晕**；非当前行 `--ok-text-muted`；罗马音/翻译 `--ok-text-secondary`。

### 搜索结果

- 容器 `--ok-surface-1`，歌曲卡 `--ok-surface-2`，命中行 `--ok-surface-3`；命中词高亮 = `--ok-accent-wash` 底 + `--ok-accent-text` 字。
- 歌曲标题用 `--ok-accent-text`（可跳转的信息语义）。

### 导航

- 侧栏项：默认 `--ok-text-secondary`；hover `--ok-surface-3` 洗层；激活 `--ok-accent-wash` + `--ok-text-primary`。Logo 为 `--ok-accent` 单色块 + `--ok-on-accent` 图标。

### 底部播放栏

- 平面表面 + 顶边框；进度填充与控件细节由子任务 B 按本契约补全。

## 8. 对比度实测表

测量方法：在运行中的 Electron 渲染进程内（CDP `Runtime.evaluate` 注入）用
`getComputedStyle` 读取各 token 的解析色值，按 WCAG 相对亮度公式
（`0.2126R + 0.7152G + 0.0722B`，sRGB 反伽马）计算；测量日期 2026-08-27；
实测值与按色值直接计算的结果逐项一致。

### Dark

| 组合 | 比值 | 达标（AA） |
|------|------|-----------|
| primary @surface-1 | 15.79:1 | ✅（≥4.5） |
| primary @base | 16.92:1 | ✅ |
| secondary @surface-1 | 8.63:1 | ✅ |
| secondary @surface-2 | 8.06:1 | ✅ |
| muted @surface-1 | 5.26:1 | ✅ |
| muted @surface-2 | 4.91:1 | ✅ |
| accent-text @base | 8.15:1 | ✅ |
| accent-text @surface-1 | 7.61:1 | ✅ |
| on-accent @accent | 5.68:1 | ✅ |
| on-cta @cta | 15.79:1 | ✅ |
| danger @base | 5.78:1 | ✅ |

### Light

| 组合 | 比值 | 达标（AA） |
|------|------|-----------|
| primary @surface-1 | 17.02:1 | ✅ |
| secondary @surface-1 | 7.66:1 | ✅ |
| secondary @surface-2 | 6.84:1 | ✅ |
| muted @surface-1 | 5.15:1 | ✅ |
| muted @surface-2 | 4.60:1 | ✅ |
| accent-text @surface-1 | 7.20:1 | ✅ |
| accent-text @surface-2 | 6.43:1 | ✅ |
| on-accent @accent | 7.20:1 | ✅ |
| on-cta @cta | 17.02:1 | ✅ |
| danger @white | 5.44:1 | ✅ |

> 瞬态说明：`--ok-accent-hover` 为 hover 过渡态（暗 `#766dbd` 白字 4.48:1），不作为稳定阅读面。

## 9. Do / Don't

### Do

- 用表面阶梯 + 1px 边框表达层次。
- 用 `--ok-*` token，双模式各写一份覆盖。
- 让当前歌词、当前播放一眼可见（强调色点缀 + 结构差异）。
- 保持动效三档与统一缓动。

### Don't

- 不要引入任何装饰性 `linear-gradient` / `radial-gradient`、光斑、glow、彩色阴影（唯一豁免：专辑封面真实图片背景）。
- 不要恢复 `--colorCurewink / --colorCureidol / --colorCurekyunkyun` 三色体系。
- 不要用低透明度文本色直接叠加（对比度不可控）。
- 不要用颜色单独承载语义；配合图标、文案或位置。
- 不要使用 emoji 图标，一律 Lucide。

## 10. Token 总表（实现清单）

核心：`--ok-base`、`--ok-surface-1/2/3`、`--ok-border`、`--ok-divider`、`--ok-text-primary/secondary/muted`、
`--ok-accent`、`--ok-accent-hover`、`--ok-on-accent`、`--ok-accent-text`、`--ok-accent-wash`、
`--ok-cta`、`--ok-on-cta`、`--ok-danger`、`--ok-overlay`、
`--ok-motion-quick/base/slow`、`--ok-ease`。

兼容别名（值已重建到新色板，供未迁移组件消费，最终将随组件迁移删除）：
`--ok-shell`、`--ok-shell-strong`（过渡平面值，待子任务 B 重写 BottomPlayerBar 后删除）、
`--ok-shell-border`、`--ok-shell-divider`、`--ok-chip-hover/active-bg/active-border`、
`--ok-control-bg/hover/border/text`、`--ok-token-reading/romaji/pos-bg/pos-text`、
`--ok-entry-card-bg`、`--ok-badge-accent-bg`、`--ok-rebuild-card`、`--ok-context-menu-bg`、`--ok-scrollbar-*`。

已废弃（禁止新引用）：`--ok-paper*`（纸面概念取消，并入表面阶梯）、`--colorCure*` 三色（仅保留过渡别名供子任务 B 前的 PlayerControls 消费）。

## 11. 术语表

- **播放队列（queue）**：实际播放的有序命中序列（搜索命中展平）。子任务 C 后为自有状态。
- **歌单（playlist）**：用户歌集（`usePlaylists`），与队列是两套概念；界面文案不得混用。
- **表面阶梯（surface ladder）**：base → surface-1 → surface-2 → surface-3 的平面分层体系，越靠前越深/越底层。
- **洗层（wash）**：低透明度强调色背景，用于选中/激活态。
- **CTA**：主操作按钮（高对比中性填充），每个视图最多一个。
