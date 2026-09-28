# 继承取证：最小尺寸布局（源自 09-23-min-size-layout，planning 未启动，2026-09-28 并入本任务）

> 原件归档后位于 `.trellis/tasks/archive/2026-09/09-23-min-size-layout/`（prd.md / design.md）。本文是自足摘录。

## 1. 当前事实

- 窗口配置（`apps/desktop/src/main/windows/mainWindow.ts`）：`width:1200, height:800, minWidth:900, minHeight:700, frame:false, titleBarStyle:'hidden'` ⇒ 最小尺寸 = **900×700**（layout viewport，frame:false 下内容即窗口）。
- **缺陷从未复现**：2026-09-23 用 CDP `Emulation.setDeviceMetricsOverride({900×700, dontSetVisibleSize:true})` 扫描全部 7 个顶层路由 × {侧栏收起, 展开}：
  - 页面级横向溢出 = 0（全部路由）；
  - 硬裁剪仅 `App.vue:4` 背景层（`transform: scale(1.08)` 被自己的 `overflow-hidden` 裁掉 = **预期**）；
  - 被遮挡交互元素 = 0。
- 补充已测：词卡弹窗（`fixed w-[360px] max-w-[90vw]`）完全在视口内；底栏三段 223/382/223px 无溢出；播放面板（`fixed inset-0`，两列 422+422）无溢出；`ok-sentence-collapse` 折叠态裁剪 = 预期行为。
- **唯一「紧」但非缺陷**：`GojuuonView.vue:3` 左栏固定 `w-[420px] shrink-0`，侧栏展开时右栏仅 183px（needW=182，未溢出）。
- 未覆盖的可能盲区（当次扫描时列表可能为空）：{空态, 有数据态} 的「有数据态」未系统性覆盖 —— 探针必须补上。

## 2. 机制清单（判红后对号入座，勿凭猜改）

| # | 机制 | 判别式 | 候选修法（视觉变化需用户裁定） |
|---|---|---|---|
| M1 | 固定 px 宽的 `shrink-0` 列 | 兄弟列 `getBoundingClientRect().width` vs 自身 `scrollWidth`，差 > 阈值 | `w-[clamp(280px,40%,420px)]` 或 `min-w-0` + `max-w-[420px]` |
| M2 | 固定像素表格/网格列 | computed `grid-template-columns` 实际 px vs `scrollWidth` | `minmax()` 下限收窄或响应式减列 |
| M3 | `nowrap` 且无 truncate/横向滚动兜底 | `white-space:nowrap` 且 `scrollWidth > clientWidth` 且祖先 `overflow-x:hidden` | 补 `truncate` 或 `overflow-x:auto`（二选一都需裁定） |
| M4 | 矮窗下固定高度块（标题栏 38 + 底栏 84 = 122px，内容区仅 578px） | 容器 `clientHeight` vs `scrollHeight` 且祖先链无 `overflow-y:auto/scroll` | 补滚动容器或压低固定块 |
| M5 | 浮层 `max-w-[…vw]` + 触发点靠边、夹边只看 `window.innerWidth` | 浮层 rect 相对视口四边越界量 | 夹边计入浮层自身尺寸（纯 bug 修，一般无需裁定） |

**已排除**（别再查）：① 「`grid-cols-2` 缺 `minmax(0,1fr)` 被撑破」——错，Tailwind `grid-cols-N` 即 `repeat(N,minmax(0,1fr))`，实测 `scrollWidth === width`；判 grid 要读 computed 值不要读 class 猜。② 「main 内容被底栏遮住」——`App.vue:41` 在 flex 列里有 `h-[84px]` 占位。

## 3. 探针设计要求（→ R6 / probe-36）

- 驱动：`Emulation.setDeviceMetricsOverride({ width:900, height:700, dontSetVisibleSize:true })`。
  ⚠️ `dontSetVisibleSize:true` **不可省**——否则真的改用户窗口尺寸，且 `clear` 还原到「启用那一刻」的尺寸（0.35.0 探针踩过）。
- 扫描范围：7 顶层路由 × {侧栏收起, 展开} × {空态, 有数据态}。
- 四类断言：
  - **硬裁剪**：取**最近的**裁剪祖先；祖先 `auto/scroll` ⇒ 可滚动看到，不算缺陷（第一次测量曾因此报 35470 条假阳性）；`hidden/clip` 且元素与视口相交却超出该祖先 padding box ⇒ 判缺陷。
  - **被遮挡**：元素在其全部裁剪祖先可视区内、且 `elementFromPoint` 命中**别的子树**才判；播放面板 `fixed inset-0` 盖住侧栏是设计如此 ⇒ 面板打开时测量范围收窄到面板内部。
  - **页面级溢出**：`documentElement.scrollWidth - clientWidth` 与 `scrollHeight - clientHeight`。
  - **被挤压**：M1/M2/M3 判别式。
- 交互元素选择器：`button / a[href] / input / select / textarea / [role=button|tab|option|menuitem|switch|checkbox]`。

## 4. 测量假阳性三陷阱（AC9 出处）

① 别把「滚动出屏」当「被裁剪」；② 别把「浮层有意遮盖」当「被遮挡」；③ 别按属性名扫描过渡而漏掉 `transition-property: all`（`all` 是布局属性的超集，必须显式当超集处理）。
