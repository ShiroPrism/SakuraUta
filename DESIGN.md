---
name: SakuraUta
description: A restrained, local-first Japanese lyric learning workbench.
colors:
  base: "#111113"
  surface-1: "#18181b"
  surface-2: "#202024"
  surface-3: "#27272a"
  surface-active: "#303035"
  divider: "#212124"
  border: "#27272a"
  border-strong: "#3f3f46"
  border-emphasis: "#52525b"
  text-primary: "#f4f4f5"
  text-secondary: "#a1a1aa"
  text-muted: "#8f8f98"
  text-disabled: "#52525b"
  brand: "#ed2d7a"
  brand-hover: "#f04e8f"
  brand-active: "#d01e67"
  brand-text: "#f06a9c"
  brand-subtle: "rgba(237, 45, 122, 0.12)"
  brand-muted: "rgba(237, 45, 122, 0.45)"
  brand-foreground: "#ffffff"
  danger: "#e5484d"
  pos-noun: "#56b4e9"
  pos-verb: "#ff8a65"
  pos-adjective: "#4fd1a5"
  pos-modifier: "#e39ad0"
  pos-function: "#f5c04a"
  pos-other: "#9a9aa3"
typography:
  display:
    fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif'
    fontSize: "38px"
    fontWeight: 700
    lineHeight: 1.1
  headline:
    fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif'
    fontSize: "24px"
    fontWeight: 600
    lineHeight: 1.25
  body:
    fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif'
    fontSize: "16px"
    fontWeight: 400
    lineHeight: 1.65
  label:
    fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif'
    fontSize: "12px"
    fontWeight: 500
    lineHeight: 1.4
rounded:
  sm: "6px"
  md: "8px"
  lg: "10px"
  full: "9999px"
spacing:
  micro: "4px"
  sm: "8px"
  md: "16px"
  lg: "24px"
components:
  button-primary:
    backgroundColor: "{colors.brand}"
    textColor: "{colors.brand-foreground}"
    rounded: "{rounded.md}"
    padding: "0 16px"
    height: "36px"
  button-secondary:
    backgroundColor: "{colors.surface-2}"
    textColor: "{colors.text-primary}"
    rounded: "{rounded.md}"
    padding: "0 16px"
    height: "36px"
  button-quiet:
    backgroundColor: "{colors.surface-2}"
    textColor: "{colors.text-secondary}"
    rounded: "{rounded.md}"
    padding: "0 12px"
    height: "32px"
  input:
    backgroundColor: "{colors.surface-2}"
    textColor: "{colors.text-primary}"
    rounded: "{rounded.md}"
    padding: "0 12px"
    height: "36px"
  card:
    backgroundColor: "{colors.surface-2}"
    textColor: "{colors.text-primary}"
    rounded: "{rounded.lg}"
    padding: "12px 10px"
  token-block:
    backgroundColor: "{colors.surface-2}"
    textColor: "{colors.text-primary}"
    rounded: "{rounded.sm}"
    padding: "4px 8px"
  tab-active:
    backgroundColor: "{colors.brand-subtle}"
    textColor: "{colors.brand-text}"
    rounded: "{rounded.md}"
    padding: "4px 8px"
  current-track:
    backgroundColor: "{colors.surface-1}"
    textColor: "{colors.brand-text}"
    rounded: "{rounded.md}"
---

# Design System: SakuraUta

## Overview

**Creative North Star: "The Quiet Listening Desk"**

SakuraUta 看起来应该像一张为反复听歌、查词和做笔记而整理好的桌面：歌词是正在被阅读的纸面，播放器、分词和语法信息只是随手可取的参考层。它不试图制造舞台感，也不把学习变成一套奖惩界面；克制的平面表面、稳定的节奏和准确的强调，让注意力留在声音与句子上。

系统以中性锌灰表面阶梯为底，只用一种品牌粉标记“现在正在发生的事”——当前播放、当前句、选中、焦点和主操作。高密度内容依靠间距、边框、字号与字重分层，而不是装饰。暗色是默认工作环境，亮色是等价推导的日间模式。

**Key Characteristics:**

- 平面、低噪声的中性界面，1px 边框与表面阶梯承担分层。
- 单一品牌色只做状态点缀，不铺满大面积区域。
- 歌词与文本优先，罗马音、译文和元数据逐级降权。
- 词性色只出现在词性标签上，是唯一允许的分类色板；词形与正文保持中性。
- 8px 节奏、三档圆角、三档动效，状态稳定且可预测。
- 当前状态同时用颜色、图标、位置或文案表达。

## Colors

色板是克制的锌灰工作台，加一支明确的 CureIdol Pink 作为唯一品牌强调。

### Primary

- **CureIdol Pink** (`{colors.brand}`): 唯一品牌填充色。只用于播放主键、进度条、Primary 按钮、滑杆与 Logo。填充上使用 `{colors.brand-foreground}`；不要把它扩展成第二套强调色。
- **CureIdol Pink Text** (`{colors.brand-text}`): 品牌色的可读文本变体，用于当前歌词行、当前播放标题、激活页签、链接和命中词。正文必须用它而不是原始 `brand`。
- **CureIdol Pink Subtle** (`{colors.brand-subtle}`): 选中与激活的低强度洗层；与 `{colors.brand-muted}` 的 1px 边框搭配，而不是彩色侧边条。

### Neutral

- **Ink Base** (`{colors.base}`): 应用页面底色，平面单色。
- **Desk Surface** (`{colors.surface-1}`): 面板、侧栏、标题栏、对话框内容底与阅读面外壳。
- **Raised Surface** (`{colors.surface-2}`): 卡片、输入底、对话框内控件、菜单 / popover 与底栏。
- **Hover Surface** (`{colors.surface-3}`): hover、菜单与 raised 状态。
- **Pressed Surface** (`{colors.surface-active}`): active / pressed 状态。
- **Quiet Divider** (`{colors.divider}`): 比默认边框更弱的分隔线。
- **Standard Border** (`{colors.border}`): 默认边框，保持最弱一档。
- **Control Border** (`{colors.border-strong}`): 输入与可交互控件边框。
- **Disabled Border** (`{colors.border-emphasis}`): 禁用控件边框与聚焦辅助。
- **Primary Text** (`{colors.text-primary}`): 主阅读文本、标题、主要内容。
- **Secondary Text** (`{colors.text-secondary}`): 罗马音、翻译、解释、辅助信息。
- **Muted Text** (`{colors.text-muted}`): 时间戳、计数与最低一级可读说明。
- **Disabled Text** (`{colors.text-disabled}`): 仅用于禁用态；不要用它承载正常阅读内容。

### Semantic

- **Clear Warning Red** (`{colors.danger}`): 删除、破坏性操作与错误文本。不得从品牌粉推导危险语义。
- **Clear Warning Red Strong** (`--ok-danger-strong`, `#dc2626`): 破坏性实心按钮的填充色；高饱和亮红，白字在明暗两套主题均达到 4.5:1 以上（4.83:1）。

### Semantic POS Palette

词性标签的 5 个语义色相 + 1 个中性色。它是**分类数据色板**，不是品牌强调色，也不属于状态色；只用于词性标签 / 徽标的冗余编码。词性文字始终显示，颜色不能单独传义。

| 色组 | 暗色 token 值 | 亮色 token 值 | 语义 |
| --- | --- | --- | --- |
| 名詞 `--ok-pos-noun` | `#56b4e9` | `#00629b` | 指称、稳定 |
| 動詞 `--ok-pos-verb` | `#ff8a65` | `#b33f00` | 动作、谓语 |
| 形容詞系 `--ok-pos-adjective` | `#4fd1a5` | `#006b4f` | 性质、状态 |
| 修飾 `--ok-pos-modifier` | `#e39ad0` | `#8e3a6d` | 次级修饰 |
| 付属語 `--ok-pos-function` | `#f5c04a` | `#8a5a00` | 语法胶水、高频 |
| その他 `--ok-pos-other` | `#9a9aa3` | `#5f5f69` | 展示残差 |

- **Where:** 只挂在词性标签 / 徽标上；词形统一 `{colors.text-primary}`，读音继续 `{colors.brand-text}`。不得把分类色铺到词形、行背景、边框或正文（播放面板分词词元流的行内底线与交互态实心胶囊例外见下节）。
- **Chip:** 徽标背景是文字色 8% 与 `{colors.surface-2}` 的实底混色；锚定 surface-2 而不是透明，避免卡片 hover 到 `{colors.surface-3}` 时对比度下降。文字与背景对比度必须在明暗两套主题都 ≥ 4.5:1。交互实心胶囊使用 `--ok-pos-*` 填充配 `--ok-pos-solid-fg`（暗色 `#111113` / 亮色 `#ffffff`）。
- **Scope:** 词块、词卡弹窗、播放面板单行和段落共用词元流、分词调试页词表、词频表统一同一映射；同一词性不得在两个视图出现两种颜色。
- **No Customization:** v1 不提供逐类自定义、8+1 或完整词性色；8 色以上会超过 10px 标签的可辨识预算。
- **Token Registration:** `--ok-pos-*` 不注册到 `globals.css` 的 `@theme inline`；用 `text-[var(--ok-pos-*)]` arbitrary value，避免 0.33.4 的 `--color-*` 撞名事故。

### Named Rules

**Dialog / Modal.** 复用 `components/ui/dialog`（reka-ui 封装）：`surface-1` 内容底、1px `border-strong`、12px 圆角、带偏移的柔和阴影；内部输入 / 次级按钮用 `surface-2`；footer 的非主操作使用 `secondary`，不用 `ghost`。内容进场为 200ms 淡入 + 8px 上移（`--ok-motion-base` / `--ok-ease`），关闭键 28px、使用 `--ok-text-muted` → `--ok-text-primary` 的 hover；破坏性实心按钮用 `--ok-danger-strong`。组件复用与扩展规则见 [.trellis/spec/frontend/ui-component-contract.md](.trellis/spec/frontend/ui-component-contract.md)。

**The Control-Surface Contrast Rule.** 交互控件不得与其直接容器同色。对话框内容底是 `{colors.surface-1}`，其输入、次级按钮与可交互行至少用 `{colors.surface-2}`；不得把 `secondary`（`surface-2`）按钮或输入直接放在 `surface-2` 对话框 / 卡片上而不加可辨识边框。`ghost` 只用于工具栏、图标动作与低强调菜单项；设置 / 列表行里的常规文字动作使用 `quiet`（`surface-2` 底、无边框，形状可见）；对话框 footer 的取消 / 返回 / 新建与其它常规次级动作使用 `secondary`。

**The One Accent Rule.** `{colors.brand}` 是唯一品牌色。它只标记状态与主要动作，不承担大面积背景、正文或装饰；每视图最多一个品牌填充 CTA。

**The Readable Pink Rule.** 品牌填充用 `{colors.brand}`，品牌正文用 `{colors.brand-text}`。不要用 `#ED2D7A` 直接写长文本。

**The Solid Text Rule.** 文本颜色使用实心 token，不用低透明度白色或灰色直接叠在背景上。半透明品牌色只用于洗层和边框。

## Typography

**Display Font:** `"Segoe UI Variable Text", "Segoe UI", -apple-system, BlinkMacSystemFont, "Microsoft YaHei UI", "PingFang SC", "Microsoft JhengHei UI", "PingFang TC", "Yu Gothic UI", "Hiragino Sans", sans-serif`

**Body Font:** 同一系统无衬线栈

**Character:** 字体本身保持中性、低干扰；个性来自字号、字重和留白，而不是第二套展示字体。日文、罗马音、译文与时间戳在同一家族中形成稳定的阅读层级。

### Hierarchy

- **Display** (700, 38px, 1.1): 少量页面标题与大型数字；不用于列表正文。
- **Headline** (600, 24px, 1.25): 页面主标题、歌单 hero 标题与重要卡片标题。
- **Title** (600, 14–16px, 1.4–1.5): 面板标题、歌曲标题、分组标题。
- **Reading Body** (400, 16px, 26px): 连续阅读并承担语义的正文——歌词原文、整段意思、语法解释、词典释义、搜索命中歌词与 Anki 选句歌词。
- **Supporting Text** (400, 14px, 1.5–1.65): 译文、罗马音、时间、计数、设置说明与字段提示等辅助说明；保持小一号，不随阅读正文升到 16px。
- **Label / Control** (500, 12px, 1.4): 时间戳、元数据、计数、页签、节标题、按钮与状态标签；紧凑元数据允许 11px，但默认标签层级是 12px，不得升到阅读正文。
- **Lyric Supporting** (400, 0.56–0.6em relative, 1.4): 罗马音、译文、注音统一降一级并使用 `{colors.text-secondary}`。

数字（时间、偏移、统计、播放位置）使用 `tabular-nums`，避免播放过程中宽度跳动。

### Named Rules

**The Inheritance Rule.** 16px 正文基准由 body 继承得到；不要写 `text-base`。该 Tailwind 类曾与 `--color-base` 撞名并把文字涂成页面底色。

**The Reading Body Pixel Rule.** Windows 100% / 125% / 150% / 175% / 200% 缩放下，16px 阅读正文分别落在 16 / 20 / 24 / 28 / 32 个整数设备像素；15px 在 125% 等缩放下会落在半设备像素。阅读正文不得用 15px，也不得用字号 hack 换取紧凑。

**The No Font Trick Rule.** 不用第二套衬线字体、手写字体或字体特效制造“学习感”；层级由字号、字重和颜色完成。

**The Locale-Stable Font Rule.** `html.lang` 只表达语言语义，不得让浏览器按界面语言另选 CJK 字族。界面固定使用上面的显式系统字体栈，`Microsoft YaHei UI` 先于 `Microsoft JhengHei UI`；切换简体、繁体或英语时，日语歌名、歌手名与中文正文保持同一字形来源和字重。

## Layout

桌面界面采用固定的侧栏 / 主内容 / 84px 底栏三段结构。主内容外边距为 16px，面板之间通常 24px，面板内分组 16/12px，控件之间 8px；4px 只用于图标与文字、内边距补偿等微调。

页面外层负责滚动，内部面板各自锁定 `min-h-0` / `min-w-0` 和滚动容器。高密度列表优先使用固定行高、虚拟滚动或稳定的滚动槽，避免播放时布局跳动。歌词、语法和播放队列列表都必须在窄容器中继续可读：长文本使用 `minmax(0, 1fr)`、`overflow-wrap: anywhere` 与换行策略，不用横向滚动兜底。

响应式优先看容器宽度而不是窗口宽度。语法详情在 640px 容器以上切为原文 / 整段意思双列；在线歌单顶行按内容区宽度逐级让位。底部播放条固定 84px 高，其顶边由全宽进度条承担。

## Elevation & Depth

默认是平面系统。层次主要由 base → surface-1 → surface-2 → surface-3 的色阶、1px 边框、分隔线与内边距建立，而不是阴影或发光。大多数卡片在静息态没有阴影。

阴影只用于确实浮在内容之上的功能性层：菜单、popover、悬浮时间提示与少量浮层，使用中性黑透明阴影帮助分离。禁止彩色阴影、玻璃拟态和装饰性模糊。

### Shadow Vocabulary

- **Popover Lift** (`0 10px 30px rgba(0, 0, 0, 0.45)`): 播放器倍速 / 音量浮层。
- **Time Hint** (`0 4px 14px rgba(0, 0, 0, 0.28)`): 进度条悬浮时间提示。
- **Cover Control** (`0 4px 12px rgba(0, 0, 0, 0.24)`): 底栏封面按钮。

### Named Rules

**The Flat-By-Default Rule.** 表面静息时是平的。阴影只响应真实浮层或状态，不用于让卡片“更高级”。

**The Halo Exception Rule.** `--ok-progress-halo` 是唯一许可的发光，只属于底栏顶边进度条 hover / 拖动状态；将 token 设为 `transparent` 应能整套退回无发光。

**The Bounded Overflow Rule.** 面板 / 对话框中的可变长列表必须有明确的最大高度并在内部滚动；固定摘要、主操作与 footer 不得随列表增长被顶出、覆盖或裁切。可变长内容不要用 `shrink-0` 与 `flex-1` 主体争夺同一高度；优先固定外层高度，把剩余空间交给主滚动区。

**The No Redundant Path Rule.** 面包屑已经承载当前位置时，不再在底部重复一行会被截断的完整路径；底部只保留决策需要的摘要（数量、角色分布、草稿状态）。路径本身留在面包屑的 tooltip / 导航中。

## Shapes

形状语言是克制的圆角矩形：小元素 6px，控件与行卡片 8px，容器与卡片组 10px，播放主键、圆形图标按钮与进度条使用全圆 9999px。边框统一 1px，避免同时叠加粗边框与阴影。

当前播放曲目行允许使用 3px 圆角状态条作为结构线索，但它是绝对定位元素，不是 `border-left`，也不改变行高。段落分词译文使用 2px 左侧锚线，只有当前句的译文锚线使用品牌色。

## Components

### Buttons

- **Shape:** 控件级圆角 (8px)；图标按钮可为方形或全圆。
- **Primary:** `{colors.brand}` 填充、`{colors.brand-foreground}` 图标与文字、36px 高；每视图最多一个。
- **Hover / Active:** hover 用 `{colors.brand-hover}`，pressed 用 `{colors.brand-active}`；不加彩色阴影。
- **Secondary:** `{colors.surface-2}` 底、1px `{colors.border}`、`{colors.text-primary}`；用于对话框 footer、卡片 footer 与明确的次级动作。
- **Quiet:** `{colors.surface-2}` 底、无边框、`{colors.text-secondary}`；hover 转 `{colors.surface-3}` + `{colors.text-primary}`，active 转 `{colors.surface-active}`。用于设置 / 列表行内的常规文字动作（重下、删除、编辑、刷新、退出等），保留低强调但控件形状可见；选择类动作（如「选用」）用 `secondary`，删除类可在 quiet 上叠加 danger 文字。
- **Ghost / Icon:** 静息透明或中性表面，hover 转 `{colors.surface-3}`，active 转 `{colors.surface-active}`；仅用于工具栏、面包屑、图标按钮与低强调菜单项，不用于列表行常规文字动作。
- **Focus:** 2px `{colors.brand}` 焦点环；正文控件 offset 1px，圆形播放键与进度头可放宽到 2–3px。
- **Danger:** 仅删除或破坏性操作使用 `{colors.danger}`。

### Inputs

- **Style:** `{colors.surface-2}` 底、1px `{colors.border-strong}`、8px 圆角、36px 高、左右 12px 内边距。
- **Focus:** 保留 1px 边框并加 2px `{colors.brand}` 焦点环；不使用发光。
- **Clear:** 文本输入框有内容时在右侧显示清空按钮（28px 圆形靶区、右缘 8px）；静息透明底 + `{colors.text-secondary}` 图标（75% opacity），hover / 键盘聚焦时浮现 `{colors.surface-3}` 圆底并提亮到 `{colors.text-primary}`；点击清空并保持输入焦点，空值时隐藏。
- **Disabled:** `{colors.text-disabled}` 文本与 `{colors.border-emphasis}` 边框。
- **Placeholder:** `{colors.text-muted}`，仍须满足可读性。

### Tabs

- **Style:** 页签条位于中性表面内，单个触发器 8px 圆角、12px 标签字。
- **Inactive:** `{colors.text-secondary}`，透明底。
- **Hover:** 文本转 `{colors.text-primary}`。
- **Active:** `{colors.brand-subtle}` 底 + `{colors.brand-text}` 文本；可用顶部 2px 品牌指示线，但不要同时做整块品牌填充。
- **Focus:** 2px `{colors.brand}` 环，保持在触发器内可见。

### Cards

- **Corner Style:** 容器 10px；列表行与内层卡片 8px。
- **Background:** 外层 `{colors.surface-1}`，内层卡片 `{colors.surface-2}`，命中行 / hover 可用 `{colors.surface-3}`。
- **Border:** 默认 1px `{colors.border}`；输入与需要更强边界时用 `{colors.border-strong}`。
- **Shadow:** 静息无阴影；浮层使用 Elevation 中的功能性阴影。
- **Internal Padding:** 列表卡片横向 24px；紧凑卡片 10–16px；分组间距 8/12/16px。

### Chips & Labels

- **Style:** 小标签使用 6px 圆角，11–12px 字，1px 弱边框或透明底。
- **Accent:** 选中 / 命中可用 `{colors.brand-subtle}` 底 + `{colors.brand-text}`；普通标签使用中性表面与 `{colors.text-secondary}`。
- **Rule:** 标签不能只靠颜色区分状态；配合文案、图标、位置或字重。

### Navigation

- **Sidebar:** 展开 220px、折叠 71px；`{colors.surface-1}` 底 + 右侧 1px 边框。
- **Inactive:** `{colors.text-secondary}`；hover 用 `{colors.surface-3}`。
- **Active:** `{colors.brand-subtle}` 底、`{colors.brand-text}` 文本、可选 `{colors.brand-muted}` 边框，并带 `aria-current`。
- **Logo:** `{colors.brand}` 方块 + `{colors.brand-foreground}` Lucide 图标。
- **Title Bar:** 中段只显示当前页面名；窗口控制保持固定宽度与同高点击区。

### Global Task Toast

- **Placement:** 顶部居中浮层（`top-12`），`max-w-[420px]`，宽度随视口收缩；不得使用全宽横幅。
- **Surface:** `{colors.surface-2}` 底 + 1px `{colors.border-strong}` + 10px 圆角 + **Popover Lift**；禁止 `backdrop-blur`。
- **Layout:** 单行；任务名 13px semibold，1px `{colors.divider}` 分隔，消息 12px `{colors.text-secondary}` 截断，进度 11px `tabular-nums` 右对齐；失败数用 `{colors.danger}`。
- **Behavior:** 纯展示、无动作；`role="status"` + `aria-live="polite"`，容器 `pointer-events-none`。

### Lyrics

- **Current Line:** `{colors.brand-text}` + 加粗，无光晕；使用 `aria-current`。
- **Other Lines:** `{colors.text-muted}`；需要阅读的长句可用 `{colors.text-secondary}`。
- **Romaji / Translation:** `{colors.text-secondary}`，比原文低一级，不抢主句注意力。
- **Focus:** 点击行与键盘焦点必须有稳定可见的 2px 品牌环。
- **Stability:** 当前句、试听状态与标签不能改变行高或让歌词横向位移；状态文字放在预留槽位。

### Lyrics Metadata Tokens

- **Reading Surface:** 歌词元信息面板的歌词区域使用 `{colors.surface-1}` 纸面；顶部工具条仍是 `{colors.surface-2}`。不要再把阅读面做成 `surface-2`，否则词块与背景同色。
- **Token Block:** 所有词块统一 `{colors.surface-2}` 底、6px 圆角、**无边框**；hover 转 `{colors.surface-3}`，键盘焦点用 2px `{colors.brand}` outline（offset 1px）。不得用背景或边框区分词性。词形为阅读正文 16px / 26px；纯文本回退与词块模式同字号、同行高。同一展示行只要有一个词有读音，整行词块保留读音槽；整行无读音（如英语歌词）收起，不得强制留白。
- **Hierarchy by Type:** 词形统一 `{colors.text-primary}`；词性标签按 Semantic POS Palette 的 `--ok-pos-*` 色组着色；读音继续 `{colors.brand-text}`。不再用词形三档文字色表达 content / particle / other。
- **Shared Surface:** 元信息面板与侧栏分词调试页共用同一平铺词块。播放面板左栏分词页签使用下面定义的行内词元流，继承相同的词性色组。
- **State:** 命中行用 `{colors.brand-subtle}` 洗层 + `{colors.brand-muted}` 边 + 「命中」文字标记；不要把命中做成词块背景分档。

### Playback Tokenization

- **Toolbar:** 48px 工具条包含「单行 / 段落」分段切换。段落可用性随右栏段落解析状态。单行与段落都在右侧显示译文、罗马音独立开关。
- **Shared Token Flow:** 单个词元自然占宽，按句序横向换行。上层含 12px 注音、词形和 12px 词级罗马音，中层为 2px 词性横线，下层为 11px 词性胶囊。词形在单行使用 24px，在段落使用 22px。标点和空白为不可点击的句内纯文本。
- **Token State:** 悬停、键盘焦点或选中使用词性浅底、3px 横线和实心词性胶囊。释义弹窗打开期间标记触发词元。
- **Single Line:** 词元流与译文按面板宽度自然换行。句尾以弱分隔线连接译文和右侧按「重播」「朗读」排列的两个图标加文字胶囊。空闲时以 `RotateCcw` 显示「重播」，重播进入等待或播放后改为 `Square` 并显示「停止」；朗读空闲时以 `Volume2` 显示「朗读」，合成中改为 `LoaderCircle animate-spin` 并继续显示「朗读」、播放中改为 `Square` 并显示「停止」。单行底栏不显示当前句徽标，完整动作语义同时由 `title` / `aria-label` 提供。译文与动作可独立显示，超高内容使用阅读区滚动。释义弹窗开合时歌词布局和已显示的内容保持稳定。
- **Paragraph:** 词元流使用整句可用宽度。译文位于本句底栏左侧，2px 锚线为中性弱色，当前句用品牌色。底栏右侧先显示无图标、透明底、`{colors.brand-text}` 文字和 `{colors.brand-muted}` 1px 边框的「当前句」指示，随后固定排列两个图标加文字动作胶囊。三个控件共用 24px 高、8px 横向内边距、6px 圆角、11px 中等字重、紧凑图标间距且不换行的几何契约，宽度由图标与文字自然决定；两个动作的活跃行用 `{colors.surface-1}` 底，非活跃行用 `{colors.surface-2}` 底，沿底栏垂直居中，窄栏内可整组换行。行容器用 `aria-current` 表达当前句。动作状态映射与单行一致，图标和文字在控件内垂直居中；朗读合成中不显示「朗读中…」文案。单行底栏不显示「当前句」，但两个动作复用同一几何与状态映射。整句高亮按照最新布局尺寸在滚动列中居中。
- **Disclosure:** 罗马音、注音和译文在正常布局中展开与收起，带动相邻内容连续移动。罗马音使用 GSAP 单词语元时间线，先移动词形与词性、再打开占位，最后淡入罗马音。关闭时按同等时长先淡出，再由词形与词性的移动时间线收起空间。罗马音开关不得触发段落自动回中，滚动容器禁用浏览器滚动锚定。显隐时长取自既有动效令牌，尊重系统减少动态效果及用户手动滚动。跨栏切换继续使用 ADR-0081 的编排。

- **Replay Ownership:** 单行重播按钮在跨栏退场的活动页签中间态仍保持原有几何，直到退场子树实际卸载。左栏段落行重播使用 `paragraph-token-line:${songId}:${lineId}` 自有 key，按该展示行时间与句尾边界直接调用影子播放。右栏「听本段」继续使用自己的 `grammar-block:${blockId}` key，两侧同 key 再次触发均切换为停止，状态不串到对方的标题或行。

### Word Detail Content and Popup

- **Header:** 词形/读音居左（`min-w-0 flex-1`），右上只放**圆形音频图标按钮**（TTS，无文字标签；离线置灰 + tooltip 引导到设置页）；词性 / 辞书形 chips 在下一行。词性 chip 使用 Semantic POS Palette；辞书形 chip 保持中性。
- **Anki Action:** 「Anki」是 brand 填充的小号主按钮（Layers +「Anki」），固定在词性 / 辞书形 chips 行的最右侧（音频图标下方）；只有 `canCreateCard` 时出现，不做整宽 footer。
- **Containers:** 点击词元打开浮动词典，点击遮罩或 Esc 关闭。
- **Loading:** 头部、音频与 chips 在词典结果加载期间保持可见，只有正文显示加载态。
- **Body:** 词典结果分组，空结果显示提示。正文在弹窗内部滚动。沙箱释义文档由宿主提供 16px / 1.65 基础排版（阅读正文的字号下限），词典自带 CSS 仍可覆盖具体样式。
- **Match State:** 精确匹配词条沿用既有匹配态，外框使用品牌弱边框，标题行使用品牌弱底并显示「一致」标记。

### Search Results

- **Card:** `{colors.surface-2}` 底、10px 圆角、1px `{colors.border}`；标题 `{colors.brand-text}`。
- **Media Kind Badge:** 文字与边框按媒体类型区分：音频 `#4060ef`、视频 `#a74eff`，字重 700；背景仍为 `{colors.surface-2}`。
- **Hit Row:** 默认 `{colors.surface-3}` 或 `{colors.surface-2}` 的弱层；命中词用 `{colors.brand-subtle}` 底 + `{colors.brand-text}` + 1px 内描边。
- **Active Hit:** `{colors.brand-subtle}` 底 + `{colors.brand-muted}` 边，同时显示 `Volume2` 与 `aria-current`。
- **Song Play:** 24×24 次级图标按钮，不用品牌填充；必须有 `aria-label` / `title`。
- **Large Result Sets:** 搜索数据由后端按歌组查询分页；首屏请求目标 200 条命中，页尾整组带入（单页可能略多）。底部用 Secondary「显示更多」请求下一页并追加，显示 `已显示 X / Y 条命中`，其中 `Y` 来自后端总数。renderer 不得本地切片全量结果；已加载页在切换顶层视图后保留。
- **Filtered Empty:** 媒体筛选非「全部」且零结果时，结果区先说明「当前仅搜索视频 / 音频，没有找到结果。」并提供「搜索全部媒体」；该分支不显示「切换到原文搜索」。筛选回到「全部」后仍为零结果，才走既有模式空态。

### Top-Level View State

- **KeepAlive:** 所有 sidebar 顶层视图切页只 deactivate，不重建；本地滚动 / 排序 / 筛选 / 页签 / 目录展开 / 未保存表单跨页面保留。浮层、播放队列、底栏在 RouterView 外，不受影响。
- **Scroll Restore:** 隐藏 DOM 的 `scrollTop` 会归零；每个滚动容器通过 `useScrollRestore` 在 deactivated 前保存、activated 时先同步恢复一次，必要时再有界重试。不得只依赖 KeepAlive 本身保留滚动；也不得只用延迟恢复（会先画顶部再跳回）。
- **Folder Expansion:** 目录展开态属于用户浏览上下文，进入 `folders` 不再复位；只有显式「全部合上 / 展开」与 toggle 改变它。
- **Data Refresh:** 曲库版本 / 词典选项刷新只更新数据，不重建视图、不清本地状态；列表 `contextKey` 仍只在显式切换目录 / 歌单时复位。

### Search Input & History

- **Composition:** 一个 `{colors.surface-1}` 面板，不拆成模式条 / 输入行 / 历史卡三张同权卡片。模式控制在最上方，输入是唯一主焦点，历史在分隔线下方作为次级层。
- **Mode Control:** 紧凑分段控件（高 28px、11px 标签）；静息 `{colors.surface-2}` 轨道，激活 `{colors.brand-subtle}` 底 + `{colors.brand-text}` 文本；右侧 11px `{colors.text-muted}` 解释当前模式（如「词根 · 读音 · 汉字变体」），不另加标题或 kicker。
- **Media Filter:** 顶部模式行右侧的紧凑下拉，属于 11px 辅助层；触发器为 `Funnel` +「全部媒体 / 仅音频 / 仅视频」，菜单为「全部 / 音频 / 视频」。它是搜索条件，不是搜索模式；窄宽度先隐藏模式说明，保留下拉。Enter 打开，方向键 / Home / End 选择，Escape 关闭后焦点回到触发器。
- **Input:** 高 44px、`{colors.surface-2}` 底、1px `{colors.border-strong}`、8px 圆角，左侧 16px Search 图标；清空按钮遵循 Inputs 规则。搜索动作与输入同高、13px semibold，使用 `{colors.brand}` 填充 + `{colors.brand-foreground}` 白字（本视图唯一的品牌填充 CTA）；hover `{colors.brand-hover}`，pressed `{colors.brand-active}`。保持紧凑尺寸，不扩成第二个大面积品牌块。
- **History:** 与输入之间只用 1px `{colors.divider}` 分隔，不再套第二层卡片；标签 11px「最近搜索 · 词汇/原文」，展开 / 清空为 `text-muted` 的文本动作（hover 提亮，清空 hover 用 `danger`）。历史 chip 用 6px 圆角、透明底 + 1px `{colors.border}`、11px `{colors.text-secondary}`；hover 转 `surface-2` + `text-primary`，不使用品牌填充。删除按钮保持在 chip 右上角（允许 4px 外溢）；收起态用 `overflow: clip` + 6px `overflow-clip-margin` 放宽裁切边界，不得用 chip 内部预留空白来换可见性。
- **History Collapse:** 收起态的可见条数按历史 chip 行的实际宽度计算；用 `ResizeObserver` 跟踪容器宽度，窗口最大化 / 还原的外壳缓动结束后也必须重算，不能只依赖 `window.resize`。
- **Query Meta:** 不为「原形 / 读音 / 词性」单独做卡片。仅当输入发生归一化或词形变化时，在结果区顶部显示一行 11px `原形 … · 读音 · 词性`；输入本身就是词典形时隐藏。原文模式不重复说明条，交给模式切换与辅助文字。
- **Rule:** 模式与历史都不得与输入争夺视觉权重；每增加一个控件，先问它是否应该降到 11px 的辅助层。

### Current Track Row

这是已登记的强调例外：列表行可以使用 `--ok-current-track-bg` 的实心品牌混色底（暗色 22% / 亮色 10%）、1px `{colors.brand-muted}` 边、`{colors.brand-text}` 半粗标题、3px 圆角状态条、`Volume2` 与 `aria-current`。hover 只加深同一品牌混色，不退回中性 hover。底栏播放条不整行染色。

### Grammar Block Overview

- **Shape:** 单行概览使用 68px 行高、透明或 `{colors.surface-2}` hover 底、1px `{colors.divider}` 分隔。
- **Structure:** 左侧固定 88px 段号与时间范围，中间单行截断的语义预览，右侧只放当前段 / 重叠 / 箭头等短状态。
- **Active:** `{colors.brand-subtle}` 底 + `{colors.brand-muted}` 边 + `{colors.brand-text}` 预览文字；仍保留 `当前段` 文本与 `Volume2`，不能只靠洗层。
- **Rule:** 概览是索引，不是详情。不要在这里堆整段原文、完整译文、语法解释或多个 disclosure；点击进入独立详情面。

### Grammar Block Detail

- **Header:** 返回、段号 / 时间、固定宽度的试听状态槽与「听本段」按钮；状态切换不得推动标题或歌词。
- **Reading Grid:** 640px 容器以上分原文与整段意思双列；窄容器单列。
- **Source Lines:** 16px、行高 26px、长文本强制换行；原文行与「整段意思」同字号、同行高、首行基线一致。行尾保留固定 56px 状态列，状态文案与原文按基线对齐；当前句出现 / 消失 / 切换都不得改变正文起点、可用宽度、行高或行顶位置。单行内换行使用 1em 悬挂缩进；相邻歌词行使用 8px 组间距，不得用同一行高冒充两句歌词。当前句用 `{colors.brand-text}` + `Volume2`。
- **Body Text:** 语法解释、释义、备注、替代理解、跨行来源、语法说明、补充信息与关系解释同为阅读正文 16px / 26px；节标题、时间、语法点、重叠与当前句等标签保持 12px 或既有更小层级。
- **Section Labels:** 「原文」「整段意思」「语法结构」「语法说明」「补充信息」使用 `{colors.brand-text}` 的小号 semibold 标签，与正文 `{colors.text-primary}` / `{colors.text-secondary}` 拉开层级。
- **Scroll:** 只让详情正文滚动；头部固定，返回与试听动作不随滚动消失。

### Player

- **Play Button:** 54px 全圆、`{colors.brand}` 填充、白色图标；hover `{colors.brand-hover}`，active `{colors.brand-active}`。
- **Transport:** 36px 圆形图标按钮；静息透明，hover `{colors.surface-3}`，pressed `{colors.surface-active}`。
- **Top Progress Bar:** 与底栏顶边框为同一元素，横贯窗口全宽。静息 2px、`{colors.border}` 轨道；hover 5px；拖动 7px。焦点环画在播放头而不是条体上。hover / 拖动提示是紧凑的章节标记：`{colors.surface-2}` 底、1px `{colors.border-strong}` 边、8px 圆角；第一行以 5px `{colors.brand}` 圆点 + `{colors.text-secondary}` 时间建立层级，第二行用 `{colors.text-primary}` 13px 半粗原文承担主阅读层级。原文最多两行、超出省略，气泡最大约 420px 且不得越出窗口；译文、罗马音与注音不进入提示。
- **Rate / Volume:** 触发器常驻；悬浮或聚焦时在上方展开滑杆浮层。浮层外壳是透明桥接层，间隙包含在自身盒内。
- **Timestamps:** 两侧最小宽度 44px、tabular-nums；已播放用 `{colors.text-secondary}`，总时长用 `{colors.text-muted}`。

### Bottom Player Bar

- **Shape:** 固定 84px 高，`{colors.surface-2}` 底、左右 20px 内边距，顶边由进度条承担。
- **Identity:** 56px 封面 / 媒体图标、`{colors.brand-text}` 标题与 `{colors.text-secondary}` 艺人。标题前不显示媒体类型徽标；无封面时的 `Video` / `Music` 图标与视频标题两行截断保持不变。
- **Controls:** 居中传送带；左右分别保留倍速与音量 / 队列动作。
- **Queue Toggle:** 40px 全圆图标按钮；点击导航到全屏播放面板的「播放队列」页签（不是抽屉开关，右侧不新增信息）。激活态 = 面板打开且停在该页签：`{colors.brand-subtle}` 底 + `{colors.brand-text}`。

### Data-Dense Lists

- **Row Rhythm:** 曲库与队列使用 72px 行高、48px 专辑封面，行卡片横向 24px 内边距；虚拟列表步长 80px 必须与行高成对评估。底栏当前媒体封面为 56px，与列表封面刻意不同，不要为「统一」互相改动。
- **Alignment:** 滚动条槽、列表容器 `px-1` 与表头 `ml-[15px] / mr-[15px]` 是一组配套值；只改一边会让表头与行文字错位。
- **Word Stats:** 表头在滚动容器外时，用 `--ok-scrollbar-size` 补齐 `ok-scroll` 的 `stable both-edges` 槽宽，表头与行共用同一 `grid-template-columns`；编号列定宽 4.5rem，容纳 5 位数。
- **Word Stats Toolbar:** 语言 / 范围是上下文组，词性 / 排序 / 首字 / 单次词是筛选组，两组用 16px 间距。菜单触发器统一 36px `surface-2` + `border-strong` + 主文字；切换型筛选保持 `secondary` 表面，激活时转 `brand-subtle` / `brand-muted` / `brand-text` 并更换图标。
- **Word Stats Initial Picker:** 弹窗宽 264px；`全部` / `其他` 是标题行右侧的 32px 紧凑 chips，不占整行；五十音 / A-Z 保持 5 / 6 列网格，方向键顺序与视觉顺序一致。
- **Sorting:** 「默认排序」始终是原始顺序，并作为音乐库 / 文件夹 / 在线歌单的初始排序；降序只是原始顺序倒置。
- **Current Track:** 当前播放行使用 Current Track Row 的已登记例外；点击当前播放行切换暂停 / 继续，不重新起播；曲目队列按队列下标识别同曲重复项。列表点击与播放状态变化遵循各自的滚动纪律，用户点行时不额外滚动。

### Tokenizer Debug

- **Page Topology:** 与文件夹 / 在线歌单页同构的「输入栏 + 结果区」。页面内容宽 ≥1100px 时左右分栏：左栏固定 360px、右栏 `flex-1 min-w-0`；宽容器下两栏占满页面高度，页面本身不滚动。
- **Input Rail:** 标题行左侧是标题 + Info 说明图标（两者紧邻），右侧是「分词词典」标签 + 下拉（只列一个当前项，触发器显示当前/所选词典名；下拉不重复列出当前词典）；标题行不换行，长词典名在最大 190px、可收缩的触发器内省略，完整名保留在 tooltip / 下拉中。说明收进 Info 的悬停/键盘聚焦浮层（surface-2 底、1px border-strong、Time Hint 阴影、260px 宽可换行），不占布局；计数在标题下方使用 11px meta；文本域 `flex-1`（最小 160px、禁用手动 resize）；footer 只放动作行。填入示例 / 清空使用 Secondary 表面（surface-2 + 1px 边框），「分析」是本视图唯一品牌填充 CTA。
- **Results:** 页签容器使用 `{colors.surface-2}`（比默认 `bg-muted` / surface-3 更轻），激活页签仍用 brand-subtle + brand-text；摘要与提示固定，分词流 / 词表只在右栏内部滚动；分词流同一行词块按底边对齐（无读音词块不上浮）；词表在右栏约 700px 宽以上保持 8 列可读。
- **Toolbar Actions:** 右栏顶部「隐藏符号/未知词」「复制 JSON」使用 Secondary（surface-2 + 1px border）；隐藏开关激活时用 brand-subtle 底 + brand-muted 边 + brand-text 并切换为「已隐藏…」文案；复制成功同一品牌弱态，失败保留 danger 图标与「复制失败」文案。
- **Narrow:** 页面内容宽 <1100px 回退上下堆叠；文本域固定 160px，结果区 `flex-1 min-h-0` 内部滚动。该阈值保证中宽窗口不会把词表挤成换行。

### Full-Screen Playback Panel

- **Chrome:** 面板标题栏与主标题栏共享 38px 高度、表面、边框和右侧 46px 等宽窗口控制；关闭面板是可逆动作，不使用 `{colors.danger}`。
- **Window State:** 最大化 / 全屏状态来自模块级单例 `useWindowControls`，两个标题栏只读同一份状态；写入只经过 `minimize` / `maximize` / `toggleFullscreen` / `exitFullScreen` / `close` 五个原语。
- **Full-Screen Semantics:** 全屏是纯用户态，面板开闭不得改变当前全屏状态；面板入场完成后标题栏才淡入，入场期间使用 `inert` 与 `pointer-events: none`。
- **Left Rail:** 播放队列与分词两个页签；命中队列复用搜索结果卡片，曲目队列复用曲库列表口径。队列来源必须显示在列表上方，当前项使用 `Volume2`、`aria-current` 与 3px 状态条。
- **Empty State:** 使用一行 `{colors.text-muted}` 说明如何入队或开始播放，不新增第二套全局空态组件。
- **Portrait / Tall:** 面板宽高比 ≤ 1 时，左右两栏改为上下两行并保持 DOM 顺序；两行等分可用高度，页签不拉满整行，间距与页边距降为 12px，底部仍留 100px 给播放条。不得用缩小字号或横向滚动换取并排。
- **Large Queues:** 曲目队列是本地列表的全量快照，按固定行高虚拟列表渲染：表头固定在滚动容器外，72px 行 / 80px 步长，spacer 撑出全量高度，只挂载视口 ± 6 行 overscan —— 不出现「显示更多」。命中队列仍是 200 条 DOM 前缀：底部「显示更多」每次 +200，并显示 `已显示 X / Y 条`；当前播放项必须强制包含在可见前缀内。
- **Hit Queue Growth:** 命中队列只装已加载命中；末尾「下一条」按队列自持游标取下一页，追加完整歌组并播放第一条新命中；`hasMore` 时队列计数显示 `已加载 X / Y`，取页不改变搜索页结果。当前项越过 200 条 DOM 渲染前缀时自动揭示整页已加载条目，不得只补当前项（否则会误读为逐条请求）。队列底部「显示更多」：仍有 DOM 隐藏条目时揭示一页；全部已加载条目可见且仍有 `hasMore` 时请求完整下一页并追加，带加载态与错误提示。
- **Queue List Scroll Memory:** 全屏播放面板的队列列表不在 KeepAlive 子树；切左栏页签 / 关闭重开面板时必须按「队列世代 + 模式」恢复滚动。命中队列同时恢复 DOM 渲染上限，曲目队列只恢复 `scrollTop`（虚拟窗口由位置推出）。替换不沿用旧队列位置；有当前项时定位当前项，无当前项时回顶（首开无快照同此口径）。

### Online Playlists and Import

- **Page Topology:** 在线歌单页与文件夹页同构：左栏列表、右栏当前歌单；页面本身不滚动，左右面板各自滚动。
- **Import Progress:** 导入 / 同步进度只在一个 420px 浮层或当前打开的弹窗中出现，不重复叠加；两个弹窗互斥，不做嵌套 Dialog。
- **Unified List:** 导入预览、在线结果与落盘结果投影为同一张卡片、一个列表；预览曲目是稳定脊梁，结果按 `平台:id` 就地覆盖，不按完成顺序插入新行。
- **Status Colors:** 只有失败使用 `{colors.danger}`；缺歌词、平台标 VIP、已跳过等属于内容事实，使用中性或品牌弱提示，不染成错误。

### Netease Login Dialog

- **Structure:** 弹窗正文只有一张 `{colors.surface-1}` 账号卡：账号行（头像 / 昵称 / 会员或失效状态 + 右侧动作）与扫码区用 1px `{colors.divider}` 分隔；扫码区**不再套第二张卡片**（无底色、无边框）。
- **Account Row:** 已登录时昵称为主行、会员标签为副行；未登录主行为「网易云账号」、副行为登录收益。扫码进行中隐藏「连接账号」，动作只留在扫码区（取消 / 刷新二维码）。
- **QR:** 176px 白色二维码砖（160px QR、8px 圆角、1px 弱边框）；右侧说明列与 QR **同高**：15px semibold 指引、13px 状态行（图标 + 文案 + 颜色三重编码：等待 / 已扫码 / 已过期）、12px muted 流程提示，动作固定在列底部。窄容器下说明列换行到二维码下方，二维码保持可扫尺寸。

### Settings Page

- **Topology:** 固定高度双列：内容列在左、分区导航在右，整体限宽 1120px 居中、列间距 24px、页面内边距 16px。设置页外层不滚动，只显示当前分区；每个分区只有正文一个纵向滚动容器。
- **Optical Centering:** 全局侧栏宽度 220px / 收起 71px 只在 `useAppNavigation` 维护；`App.vue` 向根节点输出半宽差 74.5px 的 `--ok-sidebar-collapse-shift`。设置布局仅在设置容器 ≥ 1270px 时应用该位移：宽窗口下侧栏开合不改变内容光学中心，低于门槛保持 0 并保留可用内容宽度。
- **Sidebar Motion:** 设置布局永久声明 `transform var(--ok-motion-base) var(--ok-ease)` 过渡，默认 `translateX(0)`；仅设置容器 `min-width: 1270px` 时应用 `translateX(var(--ok-sidebar-collapse-shift, 0px))`。侧栏宽度与光学补偿在同一 CSS 更新中启动，无 JS 计时器；窄容器保持 0 以免溢出，`prefers-reduced-motion` 经 motion token 自动归到 0.01ms。
- **Navigation Card:** 右侧导航卡片高度贴合五项内容，不使用整列高度；卡片在设置可用高度内垂直居中。
- **Sections:** 固定五项，顺序为媒体库 → 词典 → 语音 → Anki → 通用。媒体库含音乐文件夹、本地视频 / 字幕文件夹、WebDAV 连接（连接下的视频根 / 字幕根）与保存操作；词典含释义 / 分词词典；语音含语音合成；Anki 含连接、牌组、笔记类型与字段映射；通用含主题、搜索历史、无结果记录与完整三路音量补偿。
- **Navigation & Responsive:** 右侧导航常驻，宽容器为 184px 图标 + 文字列表；设置视图容器 ≤ 900px 时折叠为 48px 图标栏（按钮保持约 36×40px 命中区）。每项始终有 `aria-label` 与 tooltip，活动项使用 `aria-current`；媒体库有未保存修改时显示 6px 品牌圆点，并把状态写入无障碍名称。
- **Section Frame:** 分区标题 `h2` 18px semibold、说明 13px muted；卡片内标题继续用 `h3` 16px，子组标题 13px medium secondary。分区切换不弹窗、不保存、不重建。
- **State & Scrolling:** 分区首次选中才挂载，`KeepAlive` 保留组件实例、异步结果、未保存表单与各自滚动位置；切到其他顶层视图再返回仍保持活动分区，重启回到媒体库。
- **Source Cards:** 音乐文件夹卡内音频 / 歌词在宽容器分两栏、窄容器上下堆叠；本地视频文件夹卡内视频根 / 字幕文件夹同样双栏；WebDAV 连接独立成卡，视频根与字幕根是同一连接下的两类角色，不把网络连接伪装成本地路径。
- **Hierarchy:** 行标签 14px primary、行描述 12px muted；按钮 13px、输入 / 下拉 14px；元信息保持 10–12px。
- **Rows:** 标签左、控件右，`divide-y` 分隔；音量行右簇是「滑杆 + 读数列」，读数与滑杆拇指同水平线居中；「已到上限」提示在读数列下方绝对定位出流、恒渲染 + `invisible`（不得 `v-if`、不得占位——否则读数值被顶离滑杆中心线，或拖动时滑杆位移）。
- **Copy:** 分区描述只写面板内部没有的事实；空态不引导可见按钮；复选框不重复标签语义。
- **CTA:** 全页唯一品牌填充是媒体库分区底部固定的「保存并索引」操作条；footer 不进入正文滚动区，其他分区不出现该 CTA。全量重建收口在分词词典卡片底部的低强调 footer（上分隔线、secondary 动作），不与保存并排；词典待生效时由顶部待重建横幅提供唯一「应用词典并重建索引」动作。切换分区不弹窗、不自动保存或重建；保存成功或重新读取后端设置后清除未保存圆点。

### Sliders & Switches

- **Slider:** `ui/slider`（reka-ui Slider）：4px 轨道 `surface-3`、填充段 `brand`、14px 圆 thumb `brand` + 2px `surface-1` 内描边；hover `brand-hover`，focus 2px 品牌环（offset 1px）；滑杆全区域 `cursor-pointer`。设置页音量补偿 / 朗读语速共用；a11y 属性挂在 thumb（`role=slider`）上。播放器浮层的竖滑杆保持既有形制。
- **Switch:** `ui/switch`（reka-ui Switch，受控 API 为 `modelValue` / `update:modelValue`）：36×20 轨道，关 `surface-3` + `border-strong`、开 `brand`；14px thumb 关 `surface-1`、开 `brand-foreground`，120ms 位移。布尔设置行（记录无结果的搜索 / 添加后同步 AnkiWeb / 词典启用）统一用它，不用原生 checkbox。

### Token Aliases and Deprecations

- **Core Tokens:** `--ok-base`、`--ok-surface-1/2/3`、`--ok-border*`、`--ok-text-*`、`--ok-brand-*`、`--ok-danger`、`--ok-danger-strong`、`--ok-motion-*` 与 `--ok-ease` 是唯一规范来源。
- **Compatibility Aliases:** `--ok-shell-*`、`--ok-chip-*`、`--ok-control-*`、`--ok-token-*`、`--ok-entry-card-bg`、`--ok-badge-accent-bg`、`--ok-context-menu-bg` 与 `--ok-scrollbar-*` 仍被未迁移组件消费；它们只通过 `var()` 引用核心 token，随组件迁移逐步删除。
- **Deprecated:** `--ok-accent*`、`--ok-cta`、`--ok-on-cta`、`--ok-paper*` 与 `--colorCure*` 禁止新引用；品牌语义统一走 `--ok-brand*`。

### Contrast and Motion Evidence

- **Contrast:** 稳定阅读面以 WCAG AA 为目标：正文 ≥ 4.5:1，非文本控件 ≥ 3:1。`--ok-text-disabled` 仅用于禁用态；品牌填充上的小字不得依赖 3.99:1 的白字对比。
- **Motion:** hover / press 120ms，状态切换 200ms，面板进出 320ms；统一使用 `{colors.brand}` 焦点环与 `--ok-ease`。`prefers-reduced-motion: reduce` 下全部降为 0.01ms。
- **Allowed Layout Motion:** 仅允许已登记的绝对定位进度元素、disclosure 开合（含分词的罗马音、注音和译文）、侧栏折叠、窗口离散尺寸跳变，以及段落分词切换时的 GSAP 跨栏飞行与分词词元 GSAP 时间线编排（`ADR-0081`）；前四类各自有独立边界，不能把 `height` / `all` 用于普通卡片或 hover；GSAP 飞行仅作用于顶层 `fixed` 替身与「整段意思」容器尺寸过渡，只飞视口内可见句；词元时间线只能作用于当前可见词元，并在快速反向、换句、卸载时立即 `kill()` 和清理内联属性。两类 GSAP 动效在 `prefers-reduced-motion: reduce` 下均直接瞬切。使用点与完整判据见 `docs/adr/0033-per-token-romaji-and-subtitle-translation-display.md` 决策 4、`docs/adr/0036-shell-size-transitions.md` 与 `docs/adr/0081-paragraph-tokenization-and-gsap-flight-motion.md`。

## Do's and Don'ts

### Do

- **Do** 用表面阶梯、1px 边框与间距表达层次。
- **Do** 使用 `--ok-*` token，并为暗色与亮色模式各保留等价语义。
- **Do** 让当前歌词、当前播放与焦点一眼可见，同时提供图标、文案或位置作为非颜色线索。
- **Do** 保持 8px 网格、三档圆角与 120 / 200 / 320ms 的动效节奏。
- **Do** 让高密度面板各自滚动，并给固定头部、状态槽和长文本换行留出稳定空间。
- **Do** 让概览负责定位、详情负责完整语义；不要在同一层重复提供同一能力。
- **Do** 使用 Lucide 图标并给图标按钮提供 `aria-label` / `title`。

### Don't

- **Don't** 引入装饰性渐变、光斑、glow、彩色阴影或玻璃拟态。唯一例外是底栏进度条的 `--ok-progress-halo`。
- **Don't** 引入第二品牌色，或用 Tailwind 默认 `pink-*` / `rose-*` 代替 `--ok-brand-*`。
- **Don't** 大面积铺品牌粉、用品牌粉写长正文，或让每个列表项都变成品牌填充 CTA。
- **Don't** 用低透明度文本色直接叠加；对比度必须可控。
- **Don't** 只用颜色表达播放、选中、命中或错误状态。
- **Don't** 使用 emoji 作为图标。
- **Don't** 把 `--color-base` 注册到 Tailwind；它会与 `text-base` 字号档位撞名。
- **Don't** 在语法概览行内展开整段详情，或用会改变行高的状态文字制造播放时的位置跳动。
- **Don't** 为浏览器开发模式新增产品能力或第二套实现；产品验收以 Electron 桌面壳为准。
