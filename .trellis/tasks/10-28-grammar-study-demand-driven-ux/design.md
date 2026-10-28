# 段落总览与段落详情设计

## 1. 结构结论

右栏采用明确的两层界面，而不是在一个长列表里混合总览与阅读：

```text
段落解析
├─ 总览
│  ├─ 歌曲信息行
│  └─ 第 N 段行 × n
└─ 详情
   ├─ 返回 / 标题 / 时间 / 状态 / 听本段
   ├─ 原文歌词组 │ 整段意思
   └─ 语法结构 / 语法说明 / 补充信息
```

关键边界：

- 总览负责**扫描与选择**；
- 详情负责**完整阅读**；
- 播放负责**位置提示与块试听**；
- 左栏负责**逐句语言学习与播放上下文**；
- Sidecar 仍是唯一块数据来源。

## 2. 组件与状态

### GrammarSidecarPanel

- 保留 `loading / error / idle / invalid / stale / ready` 状态分支。
- 拥有 `view: 'overview' | 'detail'` 与 `selectedBlockId`。
- 生成 `metadataBlocks / learningBlocks / activeBlockIds`。
- 管理 `grammar-block:${blockId}` 影子试听与 pending ownership。
- 不复制块数据，不新增 API/store/缓存。

### GrammarBlockListPanel

- 只渲染总览；不渲染详细语法内容。
- 学习行和元数据行都是单按钮导航项。
- 拥有当前行自动跟随与手动滚动抑制。
- 向外发出 `select-block(blockId)`。

### GrammarBlockDetailPanel

- 接收用户选中的一个块、是否元数据、是否为当前 active、试听状态与动作。
- 渲染固定头部、单一滚动正文、并排阅读区和完整语法 section。
- 无 disclosure 状态。
- 发出 `back`、`toggle-preview`。

### 删除

- 删除 `GrammarBlockSection.vue` 的行内完整块 + 下拉模型。
- 不恢复旧歌词句列表或单句精读组件。

## 3. 总览行

### 3.1 学习行结构

单行原生 button，约 68px，使用连续分隔线而非每行卡片：

```text
第 4 段        追いかけるだけの                         当前段  >
0:45–1:27      8 行 · 3 个语法点
```

- 起始槽固定宽度，不随文案抖动：`第 N 段` + tabular time。
- 主槽 `min-w-0 flex-1`：
  - 第一有效歌词行只显示一行预览，可 `line-clamp-1`；
  - 第二行是真实元信息：source 行数、grammar point 数；没有详情时省略语法点计数。
- 尾部只配置：
  - `当前段`（`Volume2` + 文字）；
  - `重叠`（`Layers` + 文字）；
  - `ChevronRight`。
- active 行：
  - `rounded-lg bg-[var(--ok-brand-subtle)] border border-[var(--ok-brand-muted)]`；
  - 文本状态包含 `当前段`；
  - 高亮盒就是行盒，不允许选中祖先 section。
- hover 使用 `--ok-surface-2`；focus 使用 2px brand ring。
- 行 `w-full max-w-full min-w-0`，不允许负边距或横向扩展。

### 3.2 元数据行

- 起始槽显示 `Info` +「歌曲信息」，不编号。
- 主槽可取第一条元数据原文作为单行预览，不伪造概括。
- 不显示当前段、重叠、语法点数与试听。
- 点击进入同一个详情面。

### 3.3 空态

- 无任何块：「暂无语法段落」。
- 有元数据、无学习块：保留元数据行，学习列表为空态。

## 4. 详情页

### 4.1 页面骨架

```text
┌ header（固定，不随正文滚走）────────────────────────────┐
│ [← 返回段落]  第 4 段  0:45–1:27  当前段/重叠  [听本段] │
├ scroll body ────────────────────────────────────────────┤
│ 原文（完整歌词组）           │ 整段意思（完整 meaning）  │
│ 追いかけるだけの             │ 胸中激荡着……              │
│ 二人じゃいられない           │                           │
│ ...                          │                           │
├─────────────────────────────────────────────────────────┤
│ 语法结构                                                 │
│ 短语/说明/角色/替代理解                                  │
├─────────────────────────────────────────────────────────┤
│ 语法说明 / 补充信息                                      │
└─────────────────────────────────────────────────────────┘
```

- 头部与正文分开：header 固定，body 是唯一 `overflow-y-auto`。
- header 使用 `--ok-surface-1` + 底部 1px divider，不用大卡片。
- 动态状态不进标题下方的文档流：header 右侧保留固定 76px 状态槽，再放固定 88px 的
  「听本段 / 停止试听」按钮；两者都 `shrink-0`。当前段、准备试听、试听中只替换槽内内容，
  不允许改变 header 高度或标题位置。
- 返回按钮在 DOM 顺序中先于标题。
- 进入详情后把焦点放到详情 heading（`tabindex=-1`）。

### 4.2 并排阅读区

- 外层容器使用 container query：`@container` 标记由右栏组件提供。
- 布局：
  - `grid min-w-0 grid-cols-1 gap-5`
  - 容器 ≥640px：`@min-[640px]:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)]`
  - 两列顶部对齐，列间用 1px divider 或 spacer 表达关系，不套两张卡片。
- 左列：
  - 标题「原文」；
  - 完整 `sourceLines`，`whitespace-pre-wrap break-words [overflow-wrap:anywhere]`；
  - 每行固定为 `minmax(0, 1fr) 56px` 两列并垂直居中；尾部状态列始终占位；
  - 当前 active 行在状态列显示 `aria-current` + `Volume2`/「当前句」；
  - 行正文/当前行字重恒为 400；cue 单元固定 `height: 16px; line-height: 16px`；
  - cue 的出现/移动不得改变任何行的正文起点、可用宽度、行高或 top；
  - 不显示逐行译文、罗马音、箭头或点击控件。
- 右列：
  - 标题「整段意思」；
  - 完整 `meaning`；
  - 不得 clamp/truncate/固定高度。
- 窄容器下先原文、后整段意思；视觉和 DOM 顺序一致。
- 原文和 meaning 没有内部滚动条。

### 4.3 详细语法

所有详情直接显示，无 `aria-expanded`：

1. block labels / register（有可读内容才显示）；
2. 「语法结构」：phrases + explanation + gloss + notes + alternatives + readable labels；
3. 「语法说明」：block notes 与 grammar notes；
4. 「补充信息」：uncertainties 与 relations。

- 每个 phrase/note/relation 用标题、正文和 divider 分组；不做下拉、popover 或嵌套卡片。
- 空 section 不渲染。
- 所有长文本可换行。
- confidence 与 canonical machine label 不显示。

### 4.4 元数据详情

- 标题「歌曲信息」。
- 阅读区与学习块一致；如果有 block notes/uncertainties 也直接显示。
- 不显示编号、当前段、重叠与「听本段」。

## 5. 导航与焦点

- 点击总览行：
  - `selectedBlockId = blockId`；
  - `view = detail`；
  - detail 正文 `scrollTop = 0`；
  - focus 详情 heading。
- 「返回段落」：
  - `view = overview`；
  - 总览列表不卸载、不重算，保留 `scrollTop`；
  - focus 原块行；若已不可见，focus 列表首项或列表容器。
- 新 song / 新 analysis object / invalid/stale：
  - 停止本面板试听；
  - `selectedBlockId = null`；
  - `view = overview`。
- 播放 activeBlockIds 变化：
  - overview 只移动/更新行 cue；
  - detail 内若当前块仍 active，保持当前块（重叠块场景）；
  - 否则切到文档顺序第一个 active 学习块，正文滚回顶部；
  - 自动切换不聚焦标题，只通过 header polite live region 宣告变化；
  - metadata 不是跟随目标。

## 6. 自动跟随

- 总览自动滚动只由 `activeBlockIds` 变化触发；详情自动换段也只看该集合，不读播放时间。
- 任何一个 active 行与滚动容器相交时，不滚动。
- 全部离屏时取文档顺序第一个 active 行：
  - 行完整可见时用最近边缘使其完整进入；
  - 超出视口时顶部对齐；
  - 不居中。
- 用户 wheel/pointerdown/touchstart 后 1500ms 抑制；scroll 只续期已有抑制。
- 用户接管时取消在飞平滑滚动。
- prefers-reduced-motion 下用同一目标位置瞬时定位。
- 详情页不执行总览跟随。

## 7. 试听

- 只在详情页头部显示「听本段」。
- key 为 `grammar-block:${blockId}`；起止时间来自 Sidecar。
- pending 状态优先使用 `shadowPendingKey`，本地 key 只用于离场取消。
- 试听失败、被取代或超过 5 秒无提交：
  - 释放 pending；
  - 主音频保持；
  - 按钮恢复「听本段」。
- active 试听时：
  - 详情头部显示「试听中」；
  - 原文词组中的整曲「当前句」cue 暂时隐藏。
- 返回总览、换块、切歌、失效、关闭页签或卸载时停止本面板试听。
- 无效区间显示「时间范围无效」并禁用按钮。
- 试听请求必须同步驱动分词面板：
  - `useShadowReading` 在设置 `src`、等待 metadata 之前发布
    `shadowRequestedSegmentStart`；
  - `useShadowReading` 同时发布 `shadowPlaybackTime`，`timeupdate` 驱动当前歌唱行；
  - 行解析统一使用“最后一个 `time <= 播放时间` 的行”，块试听再限制在该块 `sourceLines` 内；
  - 点击后左栏与右侧原文立即切到块起点对应的第一句，不能等 `loadedmetadata`；
  - 播放期间 raw shadow time 优先：`shadowPlaybackTime → 实际 segment start →
    requested start → 最近钉住行`；时间先量化为歌词行起点，再驱动取数；
  - 右栏当前句 marker 与 phrase active 高亮使用同一个预览行 id；
  - cleanup / 失败清除 shadow time，但已钉住的最后一行保留到整曲播放推进或切歌。

## 8. 视觉与尺寸

- 总览行目标高度：68px；最小 56px、最大 80px（正常单行预览）。
- 总览列表 `overflow-y-auto`，没有横向滚动。
- 详情 header 约 56–72px；阅读区两列在宽容器并排、窄容器堆叠。
- 正文 measure 不强制窄栏，但长解释可控制在容器内自然换行。
- 总览 active 洗层只在行内；详情不使用 active 洗层铺满背景。
- 文字颜色必须显式使用 `--ok-*` token。
- 列表 divider 与 section divider 使用 `--ok-divider`；控件边框使用 `--ok-border*`。
- 不使用彩色侧边条、渐变、glass、glow、emoji。
- 固定层级颜色：
  - 原文 / 整段意思 / 语法结构 / 语法说明 / 补充信息的标题使用 `--ok-brand-text`；
  - phrase kind「短语 / 从句 / 词 / 篇章」使用 `--ok-brand-subtle` 底 + `--ok-brand-text` 字的轻量标签；
  - surface 保持 primary，explanation / gloss / note body 使用 secondary，机器/辅助信息使用 muted；
  - 颜色差异必须配合字号/字重，不能仅用颜色。

## 9. 响应式与极端内容

- 右栏约一半窗口宽，必须用 container query 而不是 viewport 断点判断阅读区布局。
- 900×700 最小窗口下允许阅读区堆叠，但 header 动作可换行。
- 500 字符无空格 token 必须可在 source/meaning/explanation/relation 中断行。
- 10 行歌词与长 meaning 只增加详情页高度，不产生固定内容盒或内层滚动。
- 总览预览允许单行省略，详情正文不允许。

## 10. 验证策略

### 纯函数/静态

- metadata 分区、序号、overlap、preview range、active 多块不回归。
- overview 不包含 meaning/详细语法。
- 学习行是唯一 button，无嵌套 button。
- detail 包含完整 source 与 meaning，无 `aria-expanded`/语法下拉。
- detail 使用 `minmax(0, ...)`、`min-w-0`、可断行规则和 container query。
- 代码不存在 `GrammarBlockSection`、`展开语法`、`收起语法`。
- HTML-looking Sidecar 字符串仍只作文本绑定。

### Electron 几何

- 1920×1030 与 900×700、亮/暗：
  - 总览每行宽不超过 reader 内容宽；
  - active 行高度 ≤80px，洗层不超出行；
  - list/detail `scrollWidth <= clientWidth + 1`；
  - 宽容器两列顶部差距 ≤4px；窄容器 meaning 在 source 下方；
  - 500 字符无空格 token 不造成横向溢出；
  - 返回恢复 scrollTop 与焦点；
  - 播放跨到新块时替换详情并滚到顶部，同一块/重叠保持不跳，且不抢键盘焦点；
  - 试听成功、失败、停止与返回取消。
