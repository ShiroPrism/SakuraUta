# SakuraUta Design System（克制版）

> 本文件是设计契约。UI 变更以本文件的 token 表为准；实现位于
> `apps/desktop/src/renderer/App.vue` 全局 `<style>`（`--ok-*` 变量，暗色为默认、`[data-theme='light']` 覆盖）。
> 决策依据：[ADR-0012](docs/adr/0012-design-system-restraint.md)（决策 3–7 仍有效）+
> [ADR-0014](docs/adr/0014-cureidol-pink-brand-system.md)（取代 ADR-0012 决策 1–2）。

## 1. 主题与氛围

SakuraUta 是一台**中性深色音乐播放器**：用户戴着耳机反复听一句歌词、看清一个词根、决定是否跟读或制卡。

- **中性锌底色** + **明暗双模式**：暗色是默认工作模式与主验收面，亮色是等价推导的日间模式。
- **唯一品牌色 `#ED2D7A`（CureIdol Pink）**：只点缀交互与状态——当前播放、选中、焦点、播放键、进度条、主操作按钮；禁止大面积铺色、粉色正文。
- **平面表面 + 边框分层**：不使用装饰性渐变、光斑、发光（glow）、彩色阴影。层次由表面阶梯（surface ladder）与 1px 边框表达。
- 主操作（播放、搜索、保存、导入）使用**品牌填充**（`--ok-brand` + 白色图标/文本），每个视图最多一个。
- 唯一例外：**专辑封面背景模式**基于真实图片（模糊 + 遮罩），属于内容而非装饰，予以保留；
  以及**底栏顶边进度条**在 hover / 拖动态的品牌心晕（`--ok-progress-halo`，见 §7 播放器），它是单 token 可撤回的。

氛围关键词：中性、平面、专注、可读、品牌点缀。

## 2. 颜色体系

### 2.1 中性色板（Dark，默认）

| Token | 值 | 用途 |
|-------|-----|------|
| `--ok-base` | `#111113` | 页面底色（平面单色，无渐变） |
| `--ok-surface-1` | `#18181B` | 面板、侧栏、标题栏外壳 |
| `--ok-surface-2` | `#202024` | 卡片、输入底、浮层 |
| `--ok-surface-3` | `#27272A` | hover/raised、菜单 |
| `--ok-surface-active` | `#303035` | active/pressed（新增） |
| `--ok-divider` | `#212124` | 分隔线（比边框更弱，推导值） |
| `--ok-border` | `#27272A` | **默认边框 = 最弱档**（见下方修正 2） |
| `--ok-border-strong` | `#3F3F46` | 输入/控件边框（新增） |
| `--ok-border-emphasis` | `#52525B` | 聚焦辅助/禁用边框（新增） |
| `--ok-text-primary` | `#F4F4F5` | 主文本 |
| `--ok-text-secondary` | `#A1A1AA` | 辅助文本、歌词副文 |
| `--ok-text-muted` | `#8F8F98` | 次弱文本、时间戳（见下方修正 1） |
| `--ok-text-disabled` | `#52525B` | 禁用文本（WCAG 豁免，新增） |

**修正 1（文本第三级）**：用户给定 `#71717A` 对 `#18181B` 实测约 3.6:1，不满足正文 ≥4.5:1；
取中性无紫的 `#8F8F98`（5.53:1 @surface-1、5.06:1 @surface-2），达标且保持锌灰阶气质。

**修正 2（边框档位分配）**：默认 `--ok-border` 采用最弱档 `#27272A`，避免所有卡片边框整体变重；
输入/控件类逐点升级到 `--ok-border-strong`。

### 2.2 品牌色家族与语义色（Dark）

| Token | 值 | 用途 |
|-------|-----|------|
| `--ok-brand` | `#ED2D7A` | **锁定**。填充：播放键、进度条、Primary 按钮、Slider、Logo |
| `--ok-brand-hover` | `#F04E8F` | 品牌填充 hover（瞬态） |
| `--ok-brand-active` | `#D01E67` | 品牌填充 active/pressed |
| `--ok-brand-text` | `#F06A9C` | 品牌**文本**：当前歌词行、链接、当前播放标题 |
| `--ok-brand-subtle` | `rgba(237,45,122,0.12)` | 选中/激活洗层 |
| `--ok-brand-muted` | `rgba(237,45,122,0.45)` | 品牌弱边框/徽章边 |
| `--ok-brand-foreground` | `#FFFFFF` | 品牌填充上的图标/大字（3.99:1，非文本 ≥3:1；小字禁用） |
| `--ok-danger` | `#E5484D` | 破坏性操作、错误文本（由 `#d96a73` 改偏正红，避免与品牌粉混淆） |
| `--ok-overlay` | `rgba(0,0,0,0.50)` | 封面背景模式遮罩（中性黑，非装饰） |
| `--ok-progress-halo` | `rgba(237,45,122,0.34)` | **发光唯一豁免**：底栏顶边进度条 hover / 拖动时的品牌心晕，见 §7 播放器；置 `transparent` 即整套退回「无发光」 |

> `#ED2D7A` 直接作文本对 surface-1 约 4.4:1，临界不达标，故文本语义用 `--ok-brand-text`
> 提亮变体（同色相）；填充场景一律原值 `#ED2D7A`，亮色模式不褪色。

### 2.3 Light 覆盖（等价推导，品牌不褪色）

| Token | 值 | 用途 |
|-------|-----|------|
| `--ok-base / surface-1/2/3` | `#FAFAFA / #FFFFFF / #F4F4F5 / #E4E4E7` | 锌白阶 |
| `--ok-surface-active` | `#D4D4D8` | active/pressed |
| `--ok-divider` | `#ECECEF` | 分隔线（亮色阶梯取值：介于 surface-2 与 surface-3 之间） |
| `--ok-border / strong / emphasis` | `#E4E4E7 / #D4D4D8 / #A1A1AA` | 边框三档 |
| `--ok-text-primary / secondary` | `#18181B / #52525B` | 主/辅文本 |
| `--ok-text-muted` | `#6B6B73` | 次弱文本（`#71717A` 在 surface-2 上 4.45 临界，压暗一档） |
| `--ok-text-disabled` | `#A1A1AA` | 禁用文本 |
| `--ok-brand` | `#ED2D7A` | 填充保持原值（白字图标 3.99:1 ≥3:1） |
| `--ok-brand-hover / active` | `#D92068 / #C21A5D` | 亮色下 hover/active 加深 |
| `--ok-brand-text` | `#C71E60` | 品牌文本（5.55:1 @白，亮色文本必须加深） |
| `--ok-brand-subtle` | `rgba(237,45,122,0.08)` | 选中/激活洗层 |
| `--ok-brand-muted` | `rgba(237,45,122,0.45)` | 品牌弱边框（与暗色同值） |
| `--ok-danger` | `#D03B3B` | 4.80:1 @白 |
| `--ok-overlay` | `rgba(255,255,255,0.40)` | 封面遮罩（亮色，中性白酌定） |

### 2.4 应用规则

- 文本颜色**只使用实心色**（不用低透明度白/灰直接叠加），保证对比度可控、双模式一致。
- 品牌色只做**点缀**（白名单见 ADR-0014 决策 1）：焦点、当前态、滑杆填充、激活指示；禁止大面积铺色。
- 错误/破坏性一律走 `--ok-danger`，不得从品牌色推导。
- 非文本控件（图标、边框、填充轨道）对比度 ≥ 3:1；正文 ≥ 4.5:1；大字 ≥ 3:1（WCAG AA）。
- 选中/激活 = `--ok-brand-subtle` 背景 + `--ok-text-primary`/`--ok-brand-text` 文本（可选 1px `--ok-brand-muted` 边框），不用彩色侧边竖条。
  例外是**当前播放曲目行**：为了让正在播放的整曲在密集列表中一眼可见，可用
  `--ok-current-track-bg` 的实心品牌洗层（暗色 22% / 亮色 10%）、1px
  `--ok-brand-muted` 边、品牌色半粗标题，以及行内左侧 3px 圆角状态条（绝对定位元素，
  **不是** `border-left`）；悬停也只加深同一品牌混色，不得退回中性 hover 表面。

## 3. 排版

- 字体：系统无衬线栈 `-apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif`。
- 字号阶梯：38/24（展示）、14–16（正文）、11–12（说明/时间戳）；行高 1.1–1.65。
- 罗马音、翻译、注音统一降一级（0.56em–0.6em）并用 `--ok-text-secondary` 表达陪衬关系，不做字体花样。
- 数字使用 `tabular-nums`（时间、偏移、统计）。

## 4. 间距：8px 网格

- 基准单位 8px。面板间 24/16，面板内分组 16/12，控件间 8。
- 4px 仅用于控件内部微调（图标与文字、内边距补偿）。
- 页面主内容外边距 16px（`p-4`），底部播放栏高度 84px + 8px 网格对齐。
  底栏的**顶边框就是播放进度条**（横贯窗口全宽），不再有独立的进度条元素，见 §7 播放器。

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
  （例外 1：底栏顶边进度条 2→5→7px 的 `height` 过渡。该元素 `position: absolute` 且无内容，不触发兄弟节点重排，等价于纯视觉变化。
  判据即这条：**绝对定位、无内容、不推动兄弟**。使用点清单（三处，不得再有未登记项）：
  ① `PlayerProgressBar.vue` 的 `.ok-progress__track`：`height` + `margin-top` ——
     margin-top 是「绕 1px 轴线对称变粗」实现的另一半（任意时刻恒满足 margin-top = −height/2），
     不是独立的布局动画，与 height 视作同一对；
  ② `PlayerProgressBar.vue` 的 `.ok-progress__thumb`：`width` + `height` ——
     同为绝对定位的无内容圆点，且两值在三态（静息 / hover / 拖动）下恒定、实际不会变化，
     过渡声明只是与 track 同源书写；
  ③ `TokenizerDictionaryPanel.vue` 的下载进度填充条：`width` ——
     与 `ok-progress` 同族语义：**值驱动**（下载百分比上行）、非窗口尺寸驱动，且外层轨道 `overflow-hidden` 锁定重排。
  共同边界：被过渡属性不得随窗口尺寸变化；时长必须走 motion token（自动继承 `prefers-reduced-motion` 归零）。）
  （例外 2：**可折叠内容块的开合**（`grid-template-rows: 1fr ↔ 0fr`，当前唯一使用点：分词面板「查看/隐藏原句」控件）。
  与例外 1 的判据不同 —— 它**确实**触发一个兄弟节点（token 网格）重排，而那个重排**就是语义本身**：
  "这块内容已移出文档流、下面的东西上移"。瞬间跳变会让用户丢失"刚才那块去哪了"的位置感。
  边界四条，缺一不可：① 只用于 **disclosure 型开合**，不得用于 hover、装饰或入场编排；
  ② 时长固定 `--ok-motion-base`（**仅指开合本体**；控件自身的 hover 文字色变化仍属本表第一档
  `--ok-motion-quick`，不在本例外范围内）；③ 过渡期 `overflow: hidden`，
  把重排锁在该面板的滚动容器内、不牵动面板外布局；④ 必须走动效 token（不写内联时长），
  从而自动继承 `prefers-reduced-motion` 的归零覆写。见 ADR-0033 决策 4。）
  （**例外 3：侧栏折叠**（`SidebarNav` 的 `aside` 宽度、标签的 `max-width` / `opacity`）。
  判据与例外 2 同源 —— 布局变化**就是**语义本身（"侧栏收起来了"），但它**必然推动整个内容区**，
  所以例外 2 的边界③（把重排锁在该面板的滚动容器内）对它**不成立**，故单列一条。边界三条，缺一不可：
  ① 只用于**侧栏折叠 / 展开**，不得用于 hover、装饰或入场编排；
  ② 时长固定 `--ok-motion-base`、缓动 `--ok-ease`（走 token ⇒ 自动继承 `prefers-reduced-motion` 归零）；
  ③ ⚠️ **被过渡的属性必须只随折叠状态变化，不得随窗口尺寸变化**。这是硬边界：
     `transition-property` 里一旦出现 `height` 或 `all`，侧栏就会在窗口缩放时滞后于兄弟内容区
     —— 0.35.0 修的正是这个，外壳是否同帧跟手由 `probe-35` 的 AC1 / AC4 把守）。

  （**例外 4：窗口的离散尺寸跳变**（最大化 / 还原 / 进入·退出全屏）在**根容器**上的 `width` / `height` 过渡。
  它**确实**让整棵子树逐帧重排，代价已实测：一次全量强制重排 median 0.1ms（2004 节点），
  `--ok-motion-base` 200ms 约 12 帧 ≈ 1.2ms，故允许。边界四条，缺一不可：
  ① 只用于**离散**跳变（最大化 / 还原 / 全屏切换）；**不得**用于**拖拽连续缩放**（内容追不上光标 = 橡皮筋感）、
     hover、装饰或入场编排；
  ② 只能由**离散事件**驱动（`window-maximized-state` / `window-fullscreen-state`），
     **不得**由 `resize` 事件启发式推断「这是不是拖拽」；
  ③ 只在过渡窗口内挂类、窗口外不声明过渡 ⇒ 拖拽路径**天然**没有动画；
  ④ 必须走 motion token（自动继承 `prefers-reduced-motion` 归零），不写内联时长；
  ⑤ ⚠️ **由本应用自己发起的那几条路径必须「提前布置」**：CSS 过渡只在 `transition-property`
     已在**上一次样式重算**中生效时才会启动。而 `window-maximized-state` 是窗口**已经变大之后**
     才推过来的事件 —— 等它到达再挂类，尺寸的「变化前后」两个值已跨过同一次重算，**过渡不会启动**。
     所以三个变更原语（`maximize` / `toggleFullscreen` / `exitFullScreen`）都必须在第一个 `await`
     **之前**调用 `armShellEasing()`。OS 侧发起的跳变（Win+↑、贴靠、双击标题栏）无法提前布置，
     那些路径上**不保证**有缓动 —— 这是机制的已知边界，不要假装它成立。见 ADR-0036。）

## 7. 组件规范

### 按钮

- **主操作（Primary/CTA）**：`--ok-brand` 填充 + `--ok-brand-foreground` 图标/文本；每视图最多一个；
  hover 用 `--ok-brand-hover`（亮色 `#D92068`），active 用 `--ok-brand-active`；不加彩色阴影。
  例：搜索、保存并重建、制卡提交。
- **强调按钮**：保持填充语义，值随 `--ok-brand` 家族；与主操作同视图冲突时降为次级。例：应用。
- **次级按钮**：透明/`--ok-surface-2` 底 + 1px `--ok-border` + `--ok-text-primary`。
- **危险**：`--ok-danger`（文本或填充），仅用于删除/破坏。

### 输入

- 底 `--ok-surface-2`（业务输入可用 `--ok-control-bg` 低透明底），1px `--ok-border-strong`；
  聚焦保持 `--ok-border-strong` 边 + 2px `--ok-brand` 焦点环（shadcn 原语），或边框换
  `--ok-brand-text`（业务输入）；禁用 = `--ok-text-disabled` 字 + `--ok-border-emphasis` 边。不使用发光。

### 浮层与弹窗

- 底 `--ok-surface-2`/`--ok-surface-3`（菜单），1px `--ok-border`，允许功能性投影
  （中性黑阴影 `rgba(0,0,0,…)`）帮助分层，禁止彩色阴影与 glassmorphism 模糊。

### 歌词

- 当前行：`--ok-brand-text` + 加粗，**无光晕**；非当前行 `--ok-text-muted`；罗马音/翻译 `--ok-text-secondary`。

### 搜索结果

- 容器 `--ok-surface-1`，歌曲卡 `--ok-surface-2`，命中行 `--ok-surface-3`；
  命中词高亮 = `--ok-brand-subtle` 底 + `--ok-brand-text` 字。
- 歌曲标题用 `--ok-brand-text`（可跳转的信息语义）。
- 卡片与命中行的 markup **只有一处实现**（`SongHitsCard.vue`），搜索页与全屏播放面板左栏的「播放队列」
  共用它——两处外观必须一致，而"一致"由同一个组件保证（ADR-0024）。两处差异只有：**点行的语义**
  （搜索页 = 单句试听；面板队列 = 从该行播到曲末）与**行尾按钮**（面板队列无「全局播放」）。
- **歌曲标题行右侧的歌级播放按钮 ▶**：从 0 秒播放整曲，两处语义相同（搜索页会顺带装载队列，ADR-0025）。
  形制为 24×24 的次级图标按钮（`--ok-border` 边 + `--ok-text-secondary` 图标，hover 转 `--ok-brand-subtle`
  底 + `--ok-brand-text`）——**不得**做成品牌填充，否则一个列表里会出现 N 个 CTA。必须带 `aria-label`/`title`
  （「从开头播放 <songId>」）。
- 卡片标题本身（歌名文字）不是播放入口；标题过长走 `truncate`，不换行挤走按钮。

### 曲库列表（歌曲页 / 文件夹页）

两块界面共用同一批排版口径 —— 右栏列表由**同一个组件** `SongListPanel.vue` 保证两页一致，左栏目录树 `FolderTreePanel.vue` 同批：

- 字号：表头 14、行号与标题 16、专辑/时长/大小/歌手 14；目录树：目录名 16、计数 14。
  16px 一律**由继承得到**（body 基准），**不写** `text-base`（撞名史见 `globals.css`）。
- 目录树面板**没有标题**（左栏顶行 = 「N 个目录 · M 首」计数 + 右侧「全部展开 / 全部合上」两枚 icon，同行；0.41.3）。
- 内边距：行卡片横向内边距 **24px**（`px-6`，表头同值）；卡片外的对称留白 = 滚动条槽
  （`ok-scroll` 的 `scrollbar-gutter: stable both-edges`，thin ≈10.5px）+ 列表容器 `px-1`（4px）≈ 14.5px；
  表头用 `ml-[15px] mr-[15px]` 对齐行文字。
  ⚠️ 容器 `px-1` 与表头 `ml-[15px]` 是**一对**，只改一边会让表头与行文字错位。
- 数值列（时长 / 大小）左对齐，**表头与数值同左**；`大小` 列宽 60px 贴住内容（常见值 50.4–58px），
  该单元格 `whitespace-nowrap`（极端的 4 位 MB 值溢出到列外空档，不换行）。定宽列留太多空档会把
  表格右缘的留白撑大（曾达 42.4px vs 左缘 10.8px），过窄则换行/溢出。
  验收判据取**文字实际落点**（Range rect），不是盒子 rect —— 盒子边缘的对称会掩盖列内空档。
- **排序**：菜单首项「默认排序」= 列表**原始顺序**，且是三页的**初始**排序项 —— 曲库 / 文件夹 = 后端按
  `first_seen_at`（首次入库时间）升序返回的顺序，在线歌单 = 创作者顺序（`remote_playlist_tracks.position`）；
  降序 = 原始顺序倒置。其余项 歌曲名 / 歌手 / 时长 / 文件大小 / 修改时间 / 文件路径（远程变体收窄到
  默认排序 / 歌曲名 / 歌手 / 时长）。
- 行高 72px（虚拟列表步长 80 是配套常量，改动需成对评估）。
- **当前播放行**：背景使用主题 token `--ok-current-track-bg`（暗色 = 22% 品牌混色，
  亮色 = 10% 品牌混色；hover 分别为 26% / 14%），
  1px `--ok-brand-muted` 边；标题 `--ok-brand-text` + 半粗，行内保留 `Volume2` 与
  `aria-current="true"`。左侧 3px 品牌圆角状态条是绝对定位元素，不占列、不改变 72px 行高，
  也不使用彩色 `border-left`。当前行 hover 用 `--ok-current-track-bg-hover`（暗色 26% /
  亮色 14%），仍保持活跃态。真正承载语义的非颜色线索是 3px 状态条与 `Volume2`，
  不得只靠洗层深浅表达当前播放。
- 列表工具行（数量 / 筛选 / 排序 / 刷新）使用与行卡片相同的左右 `24px` 内边距和对称 `8px` 上下内边距；
  **不用外边距制造与列表的间隔**。搜索框、排序和刷新按钮共享同一横向内边距基准。

### 在线歌单弹窗（`NeteaseLoginDialog` / `AddOnlinePlaylistDialog`）

两个弹窗**互斥**，不做嵌套 Dialog：

- `NeteaseLoginDialog`（`网易云账号`，`sm:max-w-[560px]`）：账号状态、扫码、刷新、退出，以及登录后的
  「我的歌单」「我喜欢的音乐」导入 / 同步。
- `AddOnlinePlaylistDialog`（`添加在线歌单`）：未登录时给一句「先登录网易云」引导（点击关闭本弹窗并打开登录弹窗）；
  下方是链接 / ID 导入与运行中进度，**不承载账号歌单**。

账号歌单依赖登录态，与账号资料同属登录弹窗；不要在导入弹窗重复同一份列表。任一弹窗打开时进度只在弹窗内显示，
只有弹窗全部关闭后，右下任务浮层才接管 —— 避免浮层与弹窗进度同时出现、压在模态遮罩上。两弹窗外层
`overflow-hidden`，仅内容区纵向滚动，禁止横向滚动条。

**一份列表，不是三份。** 导入入口此前（独立导入页时期）同时存在「预览曲目列表」「在线逐曲结果列表」「落盘逐曲结果列表」
三份近似实现，导入过程中同一份歌单会上下出现两次。现合并为**一张卡片、一个列表**：

- **行的脊梁是预览曲目**（顺序稳定），结果按 `平台:id` 就地覆盖状态。用预览当脊梁而非
  「结果按完成序追加」是刻意的：后者每来一条就把行往下插，用户正在看的那一行会被顶走。
  ⇒ 未出结果的行**仍占位**（显示「待导入」），行序号恒定。
- 三种数据源（预览 / 在线结果 / 落盘结果）投影成同一个行形状，逻辑在
  `renderer/composables/importRows.ts`（纯数据变换，可直接单测；`apps/desktop/tests/import-unified-list.test.mjs`
  锁住「行数不翻倍 + 行序不移动 + 模板只有一处逐曲循环」）。
- **行的语义色调只有四档**：`brand`（歌词已收）/ `ok`（已导入）/ `muted`（待导入、无歌词、
  平台标 VIP、已跳过）/ `fail`（取源失败、写盘失败）。**只有 `fail` 用 `--ok-danger`** ——
  缺歌词的曲目仍进目录、可播放，是内容事实而非错误，不该染成告警色。
- ⚠️ **「平台标 VIP」不等于「不可取源」**：平台标 VIP 只说明原平台只给试听片段
  （实测恒定 30 秒 / 481,115 字节），换解析通道仍能拿到完整音源（ADR-0043 决策 1）。
  故预览期文案是「平台标 VIP」/「平台标记受限」，**不是**旧版的「不可取源」。
- 行高固定 52px ⇒ 用定高虚拟滚动（与 `SongListPanel` 的 `ROW_HEIGHT` 同族做法），
  长歌单也不卡。
- 进度区的三个计数（歌词已收 / 无歌词 / 取源失败）**只渲染一处**，取源失败可展开成因明细
  （ADR-0043 决策 5）。
- 确定性进度条：宽度由轮询数值驱动，**不加宽度过渡** —— §6 例外 1 只登记了三处带过渡的
  进度元素，本条不属其列。

### 在线歌单页（`PlaylistView`）

形制对齐「文件夹」页：左栏歌单列表 + 右栏当前歌单；顶层拓扑同为 `flex h-full min-h-0 gap-4 p-4`，
**页面级不出滚动条**（只有左右两块内部滚动）。

- 左栏 `PlaylistListPanel`：与 `FolderTreePanel` 同构的面板壳（`w-[280px]`、圆角边框、`p-3`、
  `ok-scroll` 内部滚动），顶部「N 个歌单 · M 首」+ 右侧「刷新列表」icon；行 = 封面缩略图（40px）
  + 歌名（16px）+ 平台·曲目数·同步时间（12px），行内边距收紧到 6/8px，选中用 `--ok-brand-subtle` 洗层。
- 页面身份、账号状态 chip 与唯一品牌 CTA「添加在线歌单」收在右栏内容壳的**紧凑顶行**（约 40px 高），
  不再占一整条全宽页头；无歌单时该顶行仍显示，空态正文复用同一入口。
- 紧凑顶行**不换行**：说明文案与账号昵称按**容器宽度**（不是视口宽度）逐级让位 —— 内容区 ≤620px
  隐藏说明、≤430px 账号 chip 只留图标（`title` / `aria-label` 仍带全称）。判据是右栏实际可用宽度，
  所以用 container query，不用 viewport 断点。
- 右栏 hero 头部（固定不滚动）：封面 64px、歌名 24px（`text-2xl`，展示档）、平台·曲目数·上次同步、
  描述（`line-clamp-1`）、「同步 / 下载全部」动作与进度；**无「返回歌单列表」**（选中恒有落点）。
  hero 与内容壳顶行共用 8px 网格节奏，顶部不留额外空白。
  该头部允许 `flex-wrap`：最小窗口宽度下动作整组换到标题下一行，不把标题压成省略号。
- 曲目表 = **复用 `SongListPanel` 的 `variant='remote'`**（不是第二份实现）：列 = `# / 歌曲 / 专辑 /
  时长 / 歌词 / 音频 / 缓存 / 操作`，排序项收窄到 默认排序 / 歌曲名 / 歌手 / 时长，行尾「下载」经 `#row-action`
  作用域插槽注入（行点击 = 播放整曲，与「歌曲」/「文件夹」同一语义）。歌词/音频/缓存三列的展示态
  由视图从远程曲目映射后放进行数据（面板不引入远程领域类型）。计数文案「N 首歌曲」；**远程变体无
  「刷新」按钮**（曲目刷新由头部「同步」承担，列表不重复暴露）。`context-key` 传选中歌单 id ⇒ 切歌单回顶。
- 选中歌单：路由 query（`?id=`）**只承载用户显式选择**；进入时无有效 query → 本地回落到记忆
  （localStorage `okashi:playlist-selection`，仍存在才用）→ 否则列表第一个（**兜底不写回 query**，
  裸 `#/playlists` 保持裸 —— 与「文件夹」页回落链同形制）。离开/重启后选中不变。
- 空态：一个在线歌单都没有时，右栏给导入引导。
- 导入 / 同步任务状态：`OnlinePlaylistTaskStatus` Teleport 到 body，固定在`right: 16px`、
  `bottom: 100px`（84px 播放条上方 16px）的 420px 浮层里；不占文档流高度、不推动内容。
  **仅在两个弹窗都关闭时显示**；任一弹窗打开时进度只在弹窗内。
  浮层层级 `z-20`：高于页面内容，低于底栏 / 队列 / 全屏面板 / 弹窗（`z-50`）。
  运行中、完成、取消、失败都保留；运行中可取消，终态可关闭。无第二套全局 toast 系统。

### 导航

- 侧栏项：默认 `--ok-text-secondary`；hover `--ok-surface-3` 洗层；
  激活 `--ok-brand-subtle` 底 + `--ok-text-primary`（可选 1px `--ok-brand-muted` 边）。
  Logo 为 `--ok-brand` 单色块 + `--ok-brand-foreground` 图标。
- **主标题栏中段的语义只有「当前页面名」**（`useAppNavigation.pageTitle`）：`PLAYER` 面板开闭、
  播放状态、队列状态一律不影响它。曾经在 `isNowPlayingOpen` 时返回「正在播放」，但面板展开后
  会盖住整条标题栏，该分支的可观测效果只剩「长任务期 + 面板入场动画期」的错文案，故废止。
- **左侧簇 = [收起/展开侧栏] + [全屏]**（`h-7 w-7 rounded-md` 图标按钮，同簇同形制）：
  全屏按钮 `aria-label="全屏"` + `aria-pressed`，图标 `Maximize` ↔ `Minimize`，`title` 随态切换。
  它与面板标题栏左侧那枚是**同一个控件语义**：只切换当次状态，不参与任何生命周期补偿
  （「全屏是纯用户态」的规则见下「全屏播放面板标题栏」）。
  这里**不再有应用菜单**（原「音乐 icon」是设置/退出的触发器，图标语义与功能不符，已移除）：
  设置走侧栏，退出走窗口 X（Windows）或 Cmd+Q（macOS 已注册）。
- 右侧簇 = [最小化 / 最大化·还原 / 退出应用]，`h-full w-[46px]` 等高按钮，
  三者均带 `aria-label` 与 `title`；只有「退出应用」的 hover 走 `--ok-danger`。

### 全屏播放面板标题栏（`NowPlayingTitleBar.vue`）

全屏播放面板铺满窗口、盖住主标题栏，所以窗口控制必须随它一起出现。这块栏**刻意复刻主标题栏的
几何与表面**（`h-[38px]` + `bg-[--ok-surface-1]` + `border-b border-[--ok-divider]`，`38px` 等高，
右侧按钮 `w-[46px]` 等高），读起来是「同一套窗口 chrome 被搬进了面板」，而不是另起一套按钮语言。

- **两簇分置**：左侧是**视图模式**控件（全屏，`h-7 w-7` 圆角图标按钮，同主标题栏左侧簇）；
  右侧是**窗口控制**（最小化 / 最大化·还原 / 关闭，`h-full w-[46px]`，同主标题栏右侧簇）。
  顺序、尺寸、hover 档位（`--ok-surface-3` / `--ok-surface-active`）与主标题栏逐项一致，
  「最右侧 = 关闭」不需要重新学。**关闭**在这里指**关闭播放面板**，不是退出应用。
- 中段承载曲目身份（曲名 `--ok-brand-text` + `·` + 艺人 `--ok-text-muted`，均 `text-xs`，
  truncate）并作为**窗口拖拽区**（`-webkit-app-region: drag`，两簇 `no-drag`）：面板打开时
  这是窗口唯一可拖的地方。
- **关闭按钮不用 `--ok-danger`**：这里与主标题栏不同，关闭面板是可逆的非破坏操作，
  而 `--ok-danger` 按 §2.1/§7 仅保留给删除/破坏。语义由 X 图标与「最右侧」位置承载。
- 图标状态必须变体可见：全屏 `Maximize` ↔ `Minimize`，最大化 `Square` ↔ `Copy`，
  并带 `aria-pressed` 与随态文案（`进入全屏`/`退出全屏`、`最大化`/`还原窗口`）。
  ⚠️ **两栏的这四个显示位必须是同一份状态的投影**：状态归 `useWindowControls` 的**模块级单例**
  （不是每个调用者一份 ref），两栏都只是读者，写路径只有三条变更原语。
  「两处显示偶尔不一致」不是显示层 bug，而是状态副本分叉 —— 修的地方在状态归属，不是在各栏补同步。
  见下「窗口状态的唯一来源」。
- **入场闸门**：面板入场动画**完整播完**之后，标题栏才把透明度从 0 过渡到 1（`--ok-motion-base`
  + `--ok-ease`，纯 opacity，不带位移）。闸门信号取自面板动画自己的 `animationend`
  （scoped 样式会重命名关键帧，须前缀匹配 `ok-np-slide-in`），不取自计时器——实测面板动画的
  起点会比「插入 DOM」晚约 167ms，固定计时器会让淡入早于动画终点约 150ms 开始。
  动画未播期间标题栏 `opacity: 0` + `inert` + `pointer-events: none`，不可点、不可 Tab 到。
- **全屏是纯用户态，面板的开关生命周期不参与**：内外两个全屏按钮都只是「即时切换当次状态」，
  谁点的谁负责 —— 面板无论以何种方式打开或关闭，都**不得**改变当前全屏状态；要退出全屏就点
  当前可见的那枚全屏按钮（面板盖住主标题栏时即本栏这枚），而不是靠关面板。
  （0.25.0 曾规定「全屏是面板自己申请的状态，面板退场后必须归还」，其前提是「全屏只可能是
  本面板申请的」；0.26.0 给主标题栏也加了全屏按钮后该前提不再成立，规则已于 0.32.1 废止 ——
  否则在全屏下关面板会连带归还**不是面板申请的**那次全屏。）

### 窗口状态的唯一来源（`useWindowControls`，0.32.2）

主标题栏与面板标题栏**会同时挂载**，两处的「全屏 / 最大化」四个显示位必须恒等。

- **一份状态，模块级单例**：`isMaximized` / `isFullScreen` 是模块作用域的 ref，`useWindowControls()`
  只提供只读投影 + 变更原语。**不要**退回「每次调用新建一对 ref」的工厂写法 —— 那等于让同一份
  窗口状态存在多份副本，写入来源一旦不同（被点击的那枚写 `invoke` 返回值，另一枚写 IPC 事件）
  就会分叉且无法自愈。消费/退订按引用计数：首个标题栏挂载时订阅，最后一个卸载时退订。
- **事件通道本身不完备**：Electron 的两个窗口状态事件不等价、也不互补。`enter/leave-full-screen`
  **只在真实过渡时发**；实测在 Windows 上「全屏态下点最大化」这条路径里窗口会静默退出全屏
  （`windowIsFullscreen()` 约 110ms 后翻转为 false），而 **`leave-full-screen` 一次都不发**；
  `window-maximize` 在主进程又是 toggle 语义。所以「只靠事件 + 点击侧乐观写」在结构上就不完备。
- **因此必须有收敛校验**（`reconcileWindowState`）：以主进程真值收敛本地状态，**连续两次读数相同、
  且已跨过最短观测窗口（400ms）才收工**（单次回读可能落在过渡前的值上，而那条路径上事件是哑的，
  写错就再也没人纠正；慢机器上两次读数还可能**同为**过渡前的值，所以下限不能省）。
  每轮受**世代守卫**保护：期间出现过更新的写入就整轮放弃。触发点 = 首个消费者挂载 / 任一变更原语
  之后（合并连点）/ 收到任一窗口状态事件之后 / 窗口 resize（过渡必然改尺寸，比 full-screen 事件可靠）
  / 窗口重新获得焦点。
- **写路径唯一**：只有 `minimize` / `maximize` / `toggleFullscreen` / `exitFullScreen` / `close`
  五个窗口控制原语，其中**改状态的只有三条**（`maximize` / `toggleFullscreen` / `exitFullScreen`），
  它们一律「乐观写或不写 → 打世代 → 排一次收敛」，没有第四条改状态的路；
  `minimize` / `close` 不改状态、不参与校验。两个标题栏都不许直接写状态。
- 收敛循环**有界**（≤4 轮、每轮间隔 180ms）：这是「动作之后短时间内反复对齐」，**不是常驻轮询**，
  不许改成定时器轮询，也不许把轮数调成无限或把最短观测窗口删掉。

### 全屏播放面板左栏（播放队列）

左栏两页签 `[播放队列, 分词]`；**专辑图不在产品里**（`AlbumCoverView` 已于 ADR-0024 删除）。

- 当前播放队列有两种模式，左栏按模式分支（ADR-0049）；列表上方一律显示当前的**队列来源**：
  `搜索结果 · <查询词>` / `歌曲 · 整个曲库` / `文件夹 · <目录>` / `在线歌单 · <歌单名>`。
- **命中队列** = 搜索结果全部命中按 `songId` 分组的卡片，复用 `SongHitsCard`（见上「搜索结果」）。
  **视觉与搜索页一致，点击语义刻意不同**：面板内点命中行 = 全局播放器**从该行播到曲末**
  （`playQueueItem`）；搜索页点行 = 单句试听。当前命中行用 `--ok-brand-subtle` 底 + 1px
  `--ok-brand-muted` 边 + 时间戳转 `--ok-brand-text` + 行内 `Volume2` + `aria-current`。
  **卡片不做整卡高亮**，也不用彩色侧边竖条；命中队列保留 Anki 与歌级 ▶。
- **曲目队列** = 复用曲库列表视觉口径的四列表格，表头固定为 `# / 歌曲 / 专辑 / 时长`，**不增加第五列放来源**。
  行高 72px、`px-6`、`rounded-lg` + 边框 + `--ok-surface-1` 卡片底，hover/focus 与 `SongListPanel` 一致。
  「歌曲」单元格含 **40px 专辑封面 + 歌名（medium、可截断）+ 下方 muted 歌手名**；封面统一走
  `getSongCoverUrl(songId)`，加载失败退化为 `Music` 图标。编号从 `1` 开始；专辑缺失显示 `—`，
  时长未知显示 `--:--`。当前行使用与 `SongListPanel` 完全相同的主题化品牌混色底
  + 1px `--ok-brand-muted` 边 + 半粗品牌标题 + 行内 `Volume2` + 左侧 3px 圆角状态条 +
  `aria-current`；当前行 hover 用加深后的主题 token。行点击 = 从 `0:00` 播放该曲。
  曲目队列**只读**，不渲染移除按钮或命中行时间戳。
- 曲目队列右下角固定一个 36×36 的圆形「定位当前播放歌曲」按钮（`Crosshair`），几何与
  `SongListPanel` 的定位控件一致：control 边框/底色/文字、中性投影、hover、品牌 focus ring；
  当前项不在队列中（游标 `-1` 或越界）时置灰。点击属于显式用户动作，使用 `smoothScrollTo`
  把当前行平滑居中，并先取消未完成的定位重试与上一段平滑滚动；列表底部留出 `pb-14` 安全区，
  按钮不得遮住最后一行。命中队列不渲染该按钮。
- 两种模式的行/命中点击都遵循同一条**滚动纪律**（ADR-0025/0049）：只有打开页签、底栏上/下一条、
  自动推进、队列被整体替换等非用户列表点击引起的变化才让当前项居中；用户点行/▶ 一律不滚动。
  抑制值仍是展平下标，游标 `-1` 中间态不消费它；模式切换即使条目数相同，也必须按 mode/source/首项身份/队列长度重新落位。
- 「播放队列」页签被激活时把当前命中行**瞬时**滚入视野（手写 `scrollTop`，不用平滑滚动）；
  容器尚不可量（`clientHeight === 0`）时走有界重试 0 / 140 / 380ms。
- 空态一行居中 `--ok-text-muted`：「播放队列为空：在搜索结果里点「入队播放」，或从列表点击歌曲开始播放。」
- 左栏默认落点：**有歌在播 → 分词，否则 → 播放队列**。因此从搜索结果点「全局播放」打开面板时第一眼是
  「分词」（此时已有歌在播）——这是被明确接受的行为，不要"顺手修正"（ADR-0024 决策 6）。
- 底栏滑出的队列面板（`QueuePanel`）是同一队列的**另一个呈现面**：命中队列保持平铺命中行与移除；
  曲目队列用紧凑的编号 + 标题/专辑 + 时长行，显示来源、无移除按钮。曲目当前项与全屏曲目队列使用同一套
  主题化品牌混色、半粗品牌标题、`Volume2`、3px 左侧圆角状态条与 `aria-current`，使两个队列呈现面一致。
- 播放失败的全局提示固定坐在底栏上方（`bottom: 96px`），`role="alert"`、可关闭；不遮挡底栏控件，
  不引入新的全局 toast 栈。

### 播放器

- 播放主键：`--ok-brand` 圆形填充 + 白图标，hover→`--ok-brand-hover`，active→`--ok-brand-active`。
- **顶边进度条**（`PlayerProgressBar.vue`）：底栏的顶边框与进度条是同一个元素，横贯窗口全宽、贴窗口上沿。

  | 状态 | 高度 | 轨道 | 填充 | Thumb |
  |------|------|------|------|-------|
  | 静息 | 2px | `--ok-border` | `--ok-brand` | 透明 |
  | hover | 5px | `--ok-border-strong` | `--ok-brand-hover` | 12px `--ok-brand` |
  | 拖动 | 7px | `--ok-border-strong` | `--ok-brand-hover` | 14px `--ok-brand-active` |
  | 键盘焦点 | 5px | `--ok-border-strong` | — | 12px + 2px `--ok-brand` 环（offset 2px） |

  另有**悬浮时间提示**：指针在条内移动时，条体上方 6px 处浮现跟随指针的 `m:ss` 气泡（`--ok-surface-3` 底 + 1px 边 + 中性投影，6px 圆角，11px tabular-nums），左右各留 40px 夹边；`pointer-events: none`，`duration <= 0` 时不出现。

  硬约束：① 静息态必须与 `--ok-border` **同色同高**（它就是那条顶边框，不是"一条很像边框的进度条"）；② 无切换开关，`--ok-progress-halo` 是本组件唯一被许可的发光；③ 指针命中区可高于视觉条（现为 14px），但视觉高度一律走上表；④ **焦点环画在 Thumb 上，不画在条体上** —— 条体横贯整窗，任何描边都会退化成一条贯穿全屏的横线；⑤ **圆点锚在静态轴线上，不挂在条体内**（`--ok-bar-axis`，相对根节点的 `top`），条体加粗绕同一轴线**对称生长**：用 `height` + `margin-top`（= −height/2）这一对**主线程布局属性**，既不能只朝下长（会把条体中心一并带下去），也不能写成 `height` + `transform`（长度型 `transform` 交给合成器插值，与主线程的 `height` 不同钟，实测过渡中条体中心会摆动 0.41px）；⑥ `duration <= 0` 时填充恒为 0（否则一次空拖动会在窗口顶边留下"正在播放"的假象）。
- 进度条填充：`--ok-brand`；缓冲/轨道保持中性。Slider（音量/字号等）：`--ok-brand`。
- **倍速 / 音量：触发器常驻，上方滑杆浮层随悬浮/聚焦出现**。指针进入该区域（含浮层自身）或键盘焦点落在其中时，按钮上方展开一块可滚轮调节的滑杆浮层。
  - **浮层外壳必须是透明桥接层**：底边贴住按钮上沿（`bottom: 100%`），用 `padding-bottom` 造出 10px 视觉间隙。间隙必须落在浮层自己的盒子里，否则指针从按钮走向浮层时先离开悬浮区，浮层会在够到之前收起。
  - **触发器要 `@mousedown.prevent`**：不让鼠标点击把焦点留给自己，否则点一下浮层就被焦点钉住、鼠标移开也不收（键盘焦点不受影响）。
  - **键盘路径**：Tab 到触发器即展开 → Tab 进滑杆；`focusout` 须判 `relatedTarget` 是否仍在悬浮区内（同区内平移不算离开），Escape 让焦点离开即收起。
  - 滚轮处理挂在**悬浮区**上（而非按钮/滑杆各挂一份），于是指针停在浮层任意位置都能调节。
- 底部条时间戳分列传送带两侧（`min-width: 44px` 居中 + `tabular-nums`）：已播放 `--ok-text-secondary`，总时长 `--ok-text-muted`。
- 当前播放歌曲：标题/指示用 `--ok-brand-text`。**当前播放曲目行**（歌曲 / 文件夹 / 在线歌单列表及两个
  曲目队列呈现面）是已登记例外，允许整行使用 `--ok-current-track-bg` 实心混色底 + 1px `--ok-brand-muted` 边 +
  3px 圆角状态条；底栏播放条仍只染标题/指示，不整行染色。
- Focus ring：2px `--ok-brand`；正文控件 offset 1px，圆形播放键/进度条的 offset 可放宽至
  2–3px 保可见。Active Tab：`--ok-brand-subtle` + `--ok-brand-text`
  或顶部 2px `--ok-brand` 指示。
- 平面表面 + 顶边框；细节由子任务 B–D 按本契约补全。

## 8. 对比度实测表（终版）

测量方法：在运行中的 Electron 渲染进程内（CDP `Runtime.evaluate` 注入）用
`getComputedStyle` 读取各 token 的解析色值，按 WCAG 相对亮度公式
（`0.2126R + 0.7152G + 0.0722B`，sRGB 反伽马）计算；半透明洗层先按
alpha 合成到目标表面再计算。

> 下表为 **2026-08-28 运行实测终版**（子任务 D，暗/亮双模式各实测一次）；
> 实测值与子任务 A 的计算值完全一致，未出现需要回填修正的偏差。

### Dark

| 组合 | 比值 | 达标（AA） |
|------|------|-----------|
| primary @surface-1 | 16.12:1 | ✅（≥4.5） |
| primary @base | 17.16:1 | ✅ |
| secondary @surface-1 | 6.91:1 | ✅ |
| secondary @surface-2 | 6.33:1 | ✅ |
| muted @surface-1 | 5.53:1 | ✅ |
| muted @surface-2 | 5.06:1 | ✅ |
| muted @surface-3 | 4.65:1 | ✅ |
| brand-text @base | 6.51:1 | ✅ |
| brand-text @surface-1 | 6.11:1 | ✅ |
| brand-text @surface-2 | 5.60:1 | ✅ |
| brand-text @surface-3 | 5.14:1 | ✅ |
| brand-text @brand-subtle 洗层(surface-2) | 5.05:1 | ✅（命中高亮/徽章） |
| primary @brand-subtle 洗层(surface-1) | 14.54:1 | ✅（侧栏选中） |
| brand-foreground @brand | 3.99:1 | ✅（非文本 ≥3:1；小字禁用） |
| danger @base | 4.82:1 | ✅ |
| danger @surface-1 | 4.53:1 | ✅ |
| brand 填充 @surface-1（非文本） | 4.44:1 | ✅（≥3:1） |
| text-disabled @surface-1 | 2.29:1 | ⚪（禁用态，WCAG 豁免） |

### Light

| 组合 | 比值 | 达标（AA） |
|------|------|-----------|
| primary @surface-1 | 17.72:1 | ✅ |
| primary @base | 16.97:1 | ✅ |
| secondary @surface-1 | 7.73:1 | ✅ |
| secondary @surface-2 | 7.03:1 | ✅ |
| muted @surface-1 | 5.28:1 | ✅ |
| muted @surface-2 | 4.81:1 | ✅ |
| brand-text @base | 5.32:1 | ✅ |
| brand-text @surface-1 | 5.55:1 | ✅ |
| brand-text @surface-2 | 5.05:1 | ✅ |
| brand-text @brand-subtle 洗层(surface-2) | 4.53:1 | ✅（命中高亮/徽章） |
| primary @brand-subtle 洗层(surface-1) | 15.83:1 | ✅（侧栏选中） |
| brand-foreground @brand | 3.99:1 | ✅（非文本 ≥3:1；小字禁用） |
| danger @surface-1（白） | 4.80:1 | ✅ |
| brand 填充 @surface-1（非文本） | 3.99:1 | ✅（≥3:1） |
| text-disabled @surface-1 | 2.56:1 | ⚪（禁用态，WCAG 豁免） |

> 瞬态说明（不作为稳定阅读面）：暗 `--ok-brand-hover` 白字 3.39:1、亮 4.82:1；
> 暗 `--ok-brand-active` 白字 5.17:1、亮 5.83:1（均为填充按钮瞬态）。
> 亮色 `--ok-text-muted` 对 `--ok-surface-3` 为 4.16:1、`--ok-brand-text` 对
> `--ok-surface-3` 为 4.37:1，仅出现在亮色菜单/悬停等瞬态表面；稳定阅读面
> （surface-1/2）全部达标。亮色为次级验收面，不再进一步压暗以免伤灰阶层次。

## 9. Do / Don't

### Do

- 用表面阶梯 + 1px 边框表达层次。
- 用 `--ok-*` token，双模式各写一份覆盖。
- 让当前歌词、当前播放一眼可见（品牌色点缀 + 结构差异）。
- 保持动效三档与统一缓动。

### Don't

- 不要引入任何装饰性 `linear-gradient` / `radial-gradient`、光斑、glow、彩色阴影（唯一两处豁免：专辑封面真实图片背景；底栏顶边进度条的 `--ok-progress-halo` hover 心晕，见 §7 播放器，且必须保持可用单个 token 撤回）。
- 三色体系（`--colorCurewink / --colorCureidol / --colorCurekyunkyun`）已废止；
  `#ED2D7A` 为唯一品牌色，禁止引入第二 Accent，也禁止用 Tailwind 默认 `pink-*` / `rose-*` 作品牌色。
- 不要大面积粉色背景 / 粉色正文 / 全粉按钮边框卡片；品牌色只出现在白名单场景（ADR-0014 决策 1）。
- 不要用低透明度文本色直接叠加（对比度不可控）。
- 不要用颜色单独承载语义；配合图标、文案或位置。
- 不要使用 emoji 图标，一律 Lucide。

## 10. Token 总表（实现清单）

核心：`--ok-base`、`--ok-surface-1/2/3`、`--ok-surface-active`、`--ok-divider`、
`--ok-border`、`--ok-border-strong`、`--ok-border-emphasis`、
`--ok-text-primary/secondary/muted/disabled`、
`--ok-brand`、`--ok-brand-hover`、`--ok-brand-active`、`--ok-brand-text`、
`--ok-brand-subtle`、`--ok-brand-muted`、`--ok-brand-foreground`、
`--ok-danger`、`--ok-overlay`、`--ok-motion-quick/base/slow`、`--ok-ease`。

兼容别名（全部以 `var()` 引用核心值，自动跟随新色板，供未迁移组件消费，最终将随组件迁移删除）：
`--ok-shell-border`、`--ok-shell-divider`、`--ok-chip-hover/active-bg/active-border`、
`--ok-control-bg/hover/border/text`、`--ok-token-reading/romaji/pos-bg/pos-text`、
`--ok-entry-card-bg`、`--ok-badge-accent-bg`、`--ok-rebuild-card`、`--ok-context-menu-bg`、
`--ok-scrollbar-thumb/thumb-hover/track`（紫色引用已改中性锌：暗 `rgba(161,161,170,0.30)` / hover `0.48`、
亮 `rgba(24,24,27,0.22)` / hover `0.36`，track 为低透明中性白/黑）。

已废弃（禁止新引用）：`--ok-accent*` 家族与 `--ok-cta / --ok-on-cta`（ADR-0014 废止，由 `--ok-brand*` 取代）、
`--ok-paper*`（纸面概念取消，并入表面阶梯）、`--colorCure*` 三色（三色体系已废止）。

## 11. 术语表

- **播放队列（queue）**：全局播放器当前唯一的活动队列，会话内存在、每次装载整体替换，带来源且有
  `hits` / `tracks` 两种模式（ADR-0049）。命中队列按命中句行走且不自动前进；曲目队列是列表可见
  快照，逐曲移动并在自然结束后自动前进。两个呈现面：底栏 `QueuePanel` 与全屏播放面板左栏
  `PlaybackQueueList`；两者消费同一份 entries、mode、source 与游标。命中行/曲目行在面板内的点击
  都是从该项播到曲末/从 0:00 播该曲；与搜索页结果项"同名不同交互"，别混淆。
- **在线歌单（remote playlist）**：用户从外部平台接入的歌单（ADR-0042），在「歌单」页按本地目录的形制浏览；与**播放队列**是两个概念（前者是用户收藏的曲目集合，后者是当前活动播放队列）。
  历史：0.34.0 曾随纯 mock 原型页一起移除「歌单」，0.42.0 起 `playlist` 重新指「在线歌单」。
  ⚠️ 词频统计的 `scope: 'playlist'` 与界面文案「当前播放队列」仍指**播放队列** —— 别按字面把它读成在线歌单，更不要顺手改名或删除。
- **表面阶梯（surface ladder）**：base → surface-1 → surface-2 → surface-3 的平面分层体系，越靠前越深/越底层。
- **洗层（wash）**：低透明度品牌色背景（`--ok-brand-subtle`），用于选中/激活态。
- **CTA**：主操作按钮（品牌填充 `--ok-brand`），每个视图最多一个。
