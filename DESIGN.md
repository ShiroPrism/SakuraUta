# Okashi Design System

## 1. Visual Theme & Atmosphere

Okashi 的界面不是通用播放器，也不是词典工具台。它应该更像一间夜间自习室里的听歌工作台，用户戴着耳机，在偏暗环境中反复听一句歌词、看清一个词根、决定是否继续跟读或做卡。界面基调因此选择深色，但不是冷硬的科技蓝黑，而是偏紫的深夜底色，配合三枚明确的主题色做层次和引导。

整体氛围关键词是：沉静、发光、专注。

页面背景采用深靛紫到黑紫的渐变底，并在三个方向投放低透明度的彩色光斑，让界面有音乐感和流动感，但不抢歌词和结果列表的注意力。左侧任务面板保持更清晰的阅读对比，右侧播放与歌词区承担更强的沉浸感，两块区域在气质上一致，但层级明显。

## 2. Color Strategy

### Strategy

采用一套双模式三色语义系统。暗色模式是默认工作模式，用于夜间听歌、逐句跟读和沉浸式操作；亮色模式是并行的日间工作模式，用于长时间设置、搜索、整理和阅读。两种模式共享同一组主题色语义，不改变品牌识别，只改变中性色地基和表面对比方式。

### Theme Colors

- **Cure Wink** `#4060ef`
  - 用途：焦点、时间轴、滑杆、输入聚焦、信息型强调
  - 角色：冷静、可信、精确

- **Cure Idol** `#ed2d7a`
  - 用途：主操作按钮、提交动作、当前播放动作、强提示
  - 角色：能量、决断、舞台感

- **Cure Kyunkyun** `#a74eff`
  - 用途：选中态、歌词高亮光晕、面板切换激活态、辅助强调
  - 角色：情绪、余韵、记忆点

### Neutral Foundation

#### Dark Mode Foundation

- **Base Night** `#0d0b18`
  - 页面最深背景，提供整体安静感

- **Stage Surface** `rgba(26, 18, 44, 0.72)`
  - 左侧面板外壳和半透明容器

- **Stage Surface Strong** `linear-gradient(180deg, rgba(26, 18, 44, 0.9), rgba(12, 10, 25, 0.97))`
  - 右侧播放器和歌词主舞台

- **Paper Surface** `rgba(252, 248, 255, 0.94)`
  - 搜索结果、设置、输入区域等高可读区域

- **Paper Text** `#352c49`
  - 浅色面板主文本

- **Primary Text** `#f7f2ff`
  - 深色区域主文本

- **Secondary Text** `rgba(231, 221, 248, 0.72)`
  - 深色区域辅助文本

- **Muted Text** `rgba(216, 204, 238, 0.6)`
  - 次弱信息、时间戳、说明文案

#### Light Mode Foundation

- **Base Day** `#fff9ff`
  - 日间背景，保持柔和偏紫，不做冷白界面

- **Stage Surface** `rgba(255, 255, 255, 0.68)`
  - 左侧工作面板，依然保留轻微透明感

- **Stage Surface Strong** `linear-gradient(180deg, rgba(255, 255, 255, 0.82), rgba(247, 239, 255, 0.94))`
  - 右侧内容舞台，转为亮底高可读层

- **Paper Surface** `rgba(255, 253, 255, 0.96)`
  - 表单、输入和浅色工作面板的主底色

- **Paper Text** `#352c49`
  - 亮色面板主文本

- **Primary Text** `#352c49`
  - 亮色模式主文本

- **Secondary Text** `rgba(74, 59, 107, 0.72)`
  - 亮色模式辅助文本

- **Muted Text** `rgba(109, 99, 136, 0.72)`
  - 亮色模式次弱说明文本

### Application Rules

- Cure Wink 负责“可操作的精度”，比如滑杆、输入焦点、时间和信息型标签。
- Cure Idol 只给主动作和最强确认点，不拿来做大面积装饰。
- Cure Kyunkyun 用在选中、激活、当前歌词和正在进行中的状态，形成更柔和的视觉记忆。
- 错误、锁定、告警优先从 Cure Idol 或 Cure Kyunkyun 的低透明度变体中推导，避免再引入第四种陌生强调色。
- 中性色全部向紫色调轻微倾斜，不使用纯黑和纯白大面积铺底。

## 3. Typography

### Font Family

- 主字体使用系统无衬线栈：`-apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif`
- 原因：这是任务型桌面产品，标签、按钮、表单、歌词元信息需要更稳定和更低摩擦的阅读体验。

### Type Scale

| Role | Size | Weight | Line Height | Notes |
|------|------|--------|-------------|-------|
| Now Playing Title | 38px | 700 | 1.1 | 右侧当前歌曲主标题 |
| Section Surface Title | 24px | 600 | 1.3 | 分词主句、弹窗词头 |
| Panel Heading | 14px | 600 | 1.4 | 小节标题、卡片标题 |
| Body | 14px to 16px | 400 to 500 | 1.5 to 1.65 | 结果、设置、说明文案 |
| Caption | 11px to 12px | 400 to 500 | 1.4 | 标签、时间、状态、辅助说明 |

### Typography Rules

- 歌词正文优先读感，不做过度紧缩或夸张字距。
- 结果列表、设置页、元信息面板使用稳定的小比例层级，不使用营销式大标题。
- 罗马音、翻译、注音统一降一级显示，并依赖颜色减弱而不是额外字体花样。

## 4. Surfaces & Components

### App Shell

- 页面背景是多层渐变与光斑的组合，不用纯色背景。
- 左侧是较轻的工作区外壳，用于搜索、设置、歌曲列表和分词面板。
- 右侧是内容舞台，用于当前播放、滚动歌词与控制条。
- 暗色模式下右侧舞台更沉浸，亮色模式下右侧舞台转为高可读亮底，但保留三色光斑与品牌语气。

### Navigation & Toggles

- 顶部面板切换按钮默认透明，仅在 hover 时给轻微白色洗层。
- 激活态使用 Cure Kyunkyun 的低透明背景和完整边框，不用侧边高亮条。
- 歌词区的翻译、罗马音、元信息模式切换沿用同一套 toggle 语言。

### Inputs

- 输入框和设置表单位于浅色 Paper Surface 上。
- 聚焦时使用 Cure Wink 的柔和 focus ring。
- 表单轮廓线使用低对比紫灰色边框，不用偏蓝灰旧色。

### Primary Buttons

- 主按钮默认使用 Cure Idol。
- 重要提交操作允许使用 Cure Idol 到 Cure Kyunkyun 的渐变，仅用于单点高优先级动作，例如播放主按钮、Anki 制卡按钮。

### Search Results

- 结果列表使用浅色高可读表面，与深色外壳形成工作区对比。
- 歌曲标题使用 Cure Wink，建立“可跳转可定位”的信息感。
- 命中词高亮使用 Cure Idol 的低透明背景，而不是黄色荧光。
- Anki 操作按钮使用 Cure Kyunkyun 的轻量块面，避免与主搜索按钮争抢层级。

### Lyrics

- 当前歌词用高亮文本加 Cure Kyunkyun 光晕，不做夸张描边。
- 非当前歌词保留足够可读性，但明显退到 muted 层。
- 罗马音和翻译与主歌词同列显示，用 secondary text 表达陪衬关系。

### Player Controls

- 上一首、下一首、音量、倍速都是同一套半透明圆形控件。
- 主播放按钮是唯一允许更高饱和度的控制器，采用 Cure Idol 到 Cure Kyunkyun 的渐变。
- 滑杆统一使用 Cure Wink，传达“时间与控制精度”的语义。

### Popups & Modals

- 词详情弹窗、歌词右键菜单、Anki 制卡弹窗全部使用深色浮层体系。
- 浮层边框是 1px 完整边界，配合低透明背景和柔和阴影，不使用 glassmorphism 装饰化模糊。
- 任何选中态都用完整边框或背景洗层，不用左侧 2px 或更粗的彩色竖条。

## 5. Layout Principles

- 两栏布局保持桌面优先，左侧负责查找和设置，右侧负责沉浸播放与歌词。
- 搜索结果、设置表单、元信息列表都应优先保证阅读节奏，而不是追求卡片堆叠感。
- 间距需要有层次：面板之间更松，面板内部更紧，状态切换控件最紧。
- 避免无意义的嵌套卡片。信息分区优先靠背景层级、边框和标题，不靠层层包裹。

## 6. Motion & Feedback

- 交互动效控制在 150ms 到 220ms。
- 允许的动效类型：hover 提升、阴影变化、背景透明度变化、按钮亮度变化。
- 不对布局属性做动画，不做开场编排式动效。
- 当前歌词高亮、面板切换、hover 抬升都应表达状态，而不是装饰。

## 7. Accessibility & States

- 所有深浅文本组合都要保持 WCAG AA 级别可读性。
- 颜色不能单独承担语义，当前播放、选中、多选、命中仍需依赖文案、图标或位置关系。
- 表单聚焦、歌词当前行、搜索命中、Anki 反馈必须有颜色之外的结构差异。
- 深色界面中减少纯高饱和大面积铺色，避免长时间使用带来的视觉疲劳。

## 8. Do & Don't

### Do

- 用三枚主题色承担稳定、可复用的语义职责。
- 让搜索区更清晰，让播放区更沉浸。
- 让当前歌词和当前歌曲状态一眼可见。
- 让浅色工作区和深色舞台区形成明确分工。

### Don't

- 不要回到冷蓝玻璃拟态配色。
- 不要重新引入黄色主高亮或琥珀色主播放键。
- 不要把三枚主题色平均涂满每个控件。
- 不要使用彩色侧边条、渐变文字、或大面积装饰性 blur 卡片。

## 9. Theme Modes

### Dark Mode

- 默认模式，用于夜间、沉浸、听感优先的工作流。
- 强调对比依赖亮字与深底，主题色主要作为点亮和交互反馈。

### Light Mode

- 辅助模式，用于日间、阅读、设置和长时间整理。
- 强调对比依赖深字与浅底，主题色保持相同语义，但透明度和覆盖面积更克制。

## 10. Token Summary

### Core Tokens

- `--colorCurewink: #4060ef`
- `--colorCureidol: #ed2d7a`
- `--colorCurekyunkyun: #a74eff`
- `--ok-overlay: rgba(12, 8, 22, 0.44)`
- `--ok-shell: rgba(26, 18, 44, 0.72)`
- `--ok-shell-strong: linear-gradient(180deg, rgba(26, 18, 44, 0.9), rgba(12, 10, 25, 0.97))`
- `--ok-paper: rgba(252, 248, 255, 0.94)`
- `--ok-paper-text: #352c49`
- `--ok-text-primary: #f7f2ff`
- `--ok-text-secondary: rgba(231, 221, 248, 0.72)`
- `--ok-text-muted: rgba(216, 204, 238, 0.6)`

### Semantic Mapping

- `Wink = precision, focus, time`
- `Idol = primary action, commit, playback energy`
- `Kyunkyun = selection, lyric emphasis, emotional afterglow`