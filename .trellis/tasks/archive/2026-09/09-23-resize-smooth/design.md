# 技术设计 — 窗口缩放平滑

## 1. 作用域与边界

**改动面**

| 文件 | 改动 |
|---|---|
| `apps/desktop/src/renderer/components/navigation/SidebarNav.vue` | 过渡属性收窄 + token 对齐（3 处）+ `:26` 的内联 `duration-150` 换 token |
| `apps/desktop/src/renderer/composables/useShellResizeEasing.ts`（新增） | 离散跳变的「过渡窗口」开关（模块级 ref + 引用计数订阅） |
| `apps/desktop/src/renderer/App.vue` | 根元素绑 `ok-shell-easing` class + 全局 style 里声明该类的尺寸过渡 |
| `apps/desktop/src/main/windows/mainWindow.ts` | `backgroundColor` 初值 + `window-set-background-color` handler |
| `apps/desktop/src/preload/preload.ts` | 暴露 `windowSetBackgroundColor` |
| `apps/desktop/src/renderer/composables/useAppearance.ts` | 主题 watch 内同步窗口底色 |
| `scripts/probe-35-window-resize.mjs`（新增） | 探针 |
| `package.json` | `probe:window-resize` 入口 |
| `DESIGN.md` + `docs/adr/0036-shell-size-transitions.md` | §6 新增例外 3（侧栏折叠）与例外 4（窗口离散尺寸跳变） |
| `change-log/0.35.0.md`（新增） | 交付记录 |

**不改**：状态归属（`useWindowControls` / `usePlaybackQueue` / …）、路由、IPC 既有语义、队列与播放、数据库 / schema。
本任务**不涉及** `.vue` 之外的类型契约变化，但**改的正是 `.vue`** ⇒ `typecheck` 与 `build` 都看不见它，
唯一可信验收是实机（见 §5）。

## 2. 决策一：把 `transition-all` 收窄到具体属性（而不是删掉过渡）

**动因**：`aside` 的过渡是为「侧栏折叠」服务的 —— 折叠时宽度 `w-[71px] ↔ w-[220px]`、
内部标签 `max-width: 0 ↔ 140px/150px` 需要有动画。直接删掉过渡会砍掉既有的交互反馈。

**修法**

| 位置 | 现状 | 改为 |
|---|---|---|
| `SidebarNav.vue:3`（`aside`） | `transition-all duration-200 ease-in-out` | `transition-[width] duration-[var(--ok-motion-base)] ease-[var(--ok-ease)]` |
| `SidebarNav.vue:14`（标签容器） | `transition-all duration-200 ease-in-out` | `transition-[max-width] duration-[var(--ok-motion-base)] ease-[var(--ok-ease)]` |
| `SidebarNav.vue:38`（标签文本） | `transition-all duration-200 ease-in-out` | 同上 |

**原理**：只有被声明的属性才会滞后。`height` 不在列上 ⇒ 窗口高度变化时侧栏与兄弟内容区**同帧**跳到新尺寸。
`transition-property: all` 是最危险的写法 —— 任何**未来**新增的、会随窗口变化的属性都会被自动纳入过渡，
所以修掉它本身也是防回归。

**顺路对齐 token**：`duration-200` / `ease-in-out` 是内联时长与自定义缓动，违反
`DESIGN.md §6`（「统一缓动 `--ok-ease`」「任何动效都必须走 motion token，禁止内联 `transition-duration`」）。
时长数值不变（`--ok-motion-base` = 200ms），仅缓动曲线对齐契约；`prefers-reduced-motion` 下自动归零（原先不会）。

**已否决的替代方案**

| 方案 | 否决理由 |
|---|---|
| 删掉 `aside` 的过渡 | 砍掉侧栏折叠的既有动效反馈，超出本任务必要范围 |
| 把 `h-screen` 换成 `h-full` | 父容器同样 `h-screen`，滞后点只是被挪走而没消失；且 `flex` 子项在 `h-full` 下可能失去 stretch 语义 |
| 保留 `transition-all`，只在窗口 resize 期间用 JS 摘掉过渡 | 引入 JS 驱动的几何状态，且与 `prefers-reduced-motion` / 声明式常量冲突；本任务明确禁止新增尺寸轮询 |

## 3. 决策二：窗口底色由主题驱动（新增一条 IPC）

**问题**：`frame: false` 且未设 `backgroundColor` ⇒ 尺寸过渡期露出的区域回落到 Electron 默认底色（白）。
亮色主题下几乎看不出，**暗色主题下会闪白**。（`--ok-base`：亮 `#fafafa`、暗 `#111113`，定义在 `App.vue` 的主题块。）

**修法**：窗口底色成为**派生自主题**的值，而不是常量。

- 主进程 `createMainWindow` 给 `backgroundColor` 初值 `#111113`（与 `useAppearance` 的默认 `themeMode = 'dark'` 一致，保证首帧不闪）。
- 新增 IPC `window-set-background-color`：渲染层在主题变化时把当前 `--ok-base` 交给主进程。
- **为什么必须要 IPC**：主题是渲染层持有的持久化偏好（`useUiPreferences`），主进程不知道；仓内没有现成通道
  （`preload.ts` 目前只有 window 控制、搜索 / 曲库 / Anki）。
- **入参校验**：白名单只接受 `#fafafa` / `#111113`，其余忽略并保持原值 —— 不让任意字符串到达
  `setBackgroundColor`（Electron 对非法颜色串会抛）。
- **可断言性**：handler 返回**实际生效值**（主进程回读 `win.getBackgroundColor()`），探针据此比对
  「渲染层认为的底色」与「主进程真值」两侧一致，无需新增读接口。
- 通道形状沿用仓内既有惯例：`ipcMain.handle` + `ipcRenderer.invoke`。

## 4. 决策三：离散跳变的缓动（条件门**已通过**，落地）

### 4.1 代价实测（2026-09-24，实机 `127.0.0.1:9222`）

原设计给这一步设了条件门：外壳是全内容的祖先，对它做尺寸过渡会让整棵子树逐帧重排，必须先量代价。
实测方式：在页面内**强制全量重排**（每轮先抖一个无害样式使布局失效，再读 `documentElement` /
`main` / `main.scrollHeight` / 最深命中的几何），取 18 次样本：

```
route #/search   nodes 2004
reflowMs  min 0    median 0.1    max 2.5
```

⇒ **一次全量重排 median 0.1ms**。按 `--ok-motion-base` = 200ms（60fps 约 12 帧）估算，
12 帧累计重排成本约 1.2ms —— **远低于**「结构性吃掉主线程」的量级。
⇒ **条件门通过，缓动落地**。（原先「会很贵」的担忧**未被实测支持**，按证据修正判断。）

⚠️ 该测量覆盖 style+layout，**不含** paint/composite；且窗口被遮挡时 Chromium 不产帧，
所以「缓动期间的实际帧率」无法在本机用帧采样验证 —— 只能靠实机肉眼复核（见 §8 风险表）。

### 4.2 实现

**机制：给根容器加一个「过渡窗口」类，只有带类时才声明尺寸过渡。**

- **触发信号**：既有的 `window-maximized-state`（`maximize` / `unmaximize` 都会推）与
  `window-fullscreen-state`（进入/退出全屏同样是离散跳变）。
  **不用 `resize`** —— 它无法区分「拖拽」与「最大化导致的跳变」，而这两个事件是精确的离散信号。
- **形状**：新增 `renderer/composables/useShellResizeEasing.ts`（模块级 ref + 引用计数订阅，与
  `useWindowControls` 同款做法），暴露只读的 `shellEasing: Ref<boolean>`；
  `App.vue` 把它绑到**根元素**的 class 上。
- **CSS**（`App.vue` 全局 style，走 token）：
  ```css
  .ok-shell-easing {
    transition:
      width var(--ok-motion-base) var(--ok-ease),
      height var(--ok-motion-base) var(--ok-ease);
  }
  ```
  `prefers-reduced-motion` 下 token 被 `App.vue` 归零成 0.01ms ⇒ 自动等效于无动画，无需额外分支。
- **窗口期**：收到事件后挂类，`--ok-motion-base` + 余量后摘类。**不用定时器轮询**。
- **拖拽天然无过渡**：不带类就没有 transition 声明 ⇒ 内容始终与光标同帧（R3 / AC4 的语义）。

> **交付后修订（2026-09-24 末轮复核，以 `change-log/0.35.0.md` 为准）**：
> 探针里证「类由**离散事件**挂上」的 `AC5-b` 会**真的**最大化 / 还原用户的窗口，已改为**显式开关**
> （`--window-toggle`，默认跳过；实测窗口外框会短暂变成 `{x:-7,y:-7,1552×840}` 再原样复原，
> 且窗口被遮挡时页面读数会长时间停在最大化尺寸）。默认运行 = 12 通过 / 1 跳过。
> 另：AC5 的「代价采样（帧间隔 / longtask）」本版**未实现**（窗口被遮挡时 Chromium 不产帧，
> 采样无意义）；代价证据是 §4.1 的强制重排测量。

### 4.3 已否决的替代方案

| 方案 | 否决理由 |
|---|---|
| 给 `aside` 与 `main` 各自加 width 过渡 | 多层过渡必然不同钟 —— 正是本次要消灭的病因 |
| 用 `transform: scale()` 假缩放整页 | 文字与视频画面会糊；与 `fixed` 底栏、`h-screen` 的视口计算冲突 |
| 用 JS 在 resize 时插值写内联 width | 引入 JS 驱动的几何状态与常驻开销，且与 token 体系冲突 |
| 全量（含拖拽）缓动 | 内容永远慢于光标 = 橡皮筋感，结构性负收益，不是调参能救 |
| 监听 `resize` 并启发式判断「是不是拖拽」 | 判不准；而 `maximize`/`unmaximize` 是现成的精确信号，且事件通道已存在 |

### 4.4 契约修订（与代码同批交付）

- `DESIGN.md §6` 新增**两条例外**，各自有**不同的判据**，不要合并：
  - **例外 3（侧栏折叠）**：`aside` 的 `width`、标签的 `max-width` / `opacity`。
    判据比照例外 2（布局变化**就是**语义本身 ——「侧栏收起来了」），
    但**额外的硬边界**是：被过渡的属性**只随折叠状态变化**，**不得随窗口尺寸变化**
    —— 这正是本版把 `transition-all` 收窄成 `transition-[width]` 的根本原因。
  - **例外 4（窗口离散尺寸跳变）**：仅**最大化 / 还原 / 进入退出全屏**，`width` / `height` 于根容器。
    **不用于**拖拽连续缩放、hover、装饰、入场编排。
- `docs/adr/0036-shell-size-transitions.md`：记录「为什么拖拽不缓动、离散跳变缓动」的权衡，
  以及「为什么外壳不能用 `transition-property: all`」。

⚠️ 例外 2 的边界③（`overflow: hidden` 把重排锁在**该面板的滚动容器内**）**不适用**于例外 3：
侧栏折叠必然推动整个内容区。所以**不能**把侧栏折叠并入例外 2 —— 那会削弱一条已经写得很细的既有例外。


## 5. 时序与数据流

**窗口尺寸变化**
```
OS / 用户 → 窗口 frame 变化 → Chromium 更新 layout viewport
        → 100vw/100vh 求值变化 → 外壳同帧重排（无布局过渡属性）→ 同一帧几何一致
```
（R3 落地时，最大化 / 还原这条路径多一步：root 带 `ok-shell-resizing` ⇒ root 尺寸缓动 ⇒
但**只有一个元素**在过渡，子树仍逐帧重排 —— 这正是条件门要量代价的原因。）

**主题变化**
```
useAppearance.themeMode watch
  ├─ document.documentElement.dataset.theme = mode      （既有）
  └─ window.okashi.windowSetBackgroundColor(baseHex)    （新增，取主题的 --ok-base）
        → main: setBackgroundColor(白名单校验后) → 返回 win.getBackgroundColor()
```

## 6. 验收手段（探针）

`scripts/probe-35-window-resize.mjs`，根 `package.json` 加 `probe:window-resize`。
判据取**实测几何 + computed style + 主进程回读值**，不看截图猜、不看图标。

- **视口驱动**：用 CDP `Emulation.setDeviceMetricsOverride` 改变 layout viewport（`100vw/100vh` 随之变化）。
  选它而不是 OS 级改窗口大小的理由：可复现、可脚本化、不依赖窗口管理器行为；而本任务要判的
  「外壳是否同帧跟随」正是布局视口层的性质。
- **AC1 采样法**：改 viewport 高度 → **在同一帧内**同时读 `aside` 高度与 `documentElement.clientHeight`，
  断言差值 ≤ 1px。⚠️ 关键点：必须在**变化后立刻**读（不能等 200ms），否则过渡已经跑完、断言恒真
  —— 旧代码必须变红才算这条断言有效（AC7 对拍）。
- **AC2**：遍历外壳元素，断言不存在 `transition-property: all`；布局属性过渡白名单只允许两条例外元素。
- **AC3**：主题切换后比对「页面内 `--ok-base` 的实时值」与「`windowSetBackgroundColor` 的返回值」。
- **AC4**：连续多次相邻尺寸变化，断言每次变化后首帧几何即等于目标（无中间值）。
- **AC5**：R3 落地与否都输出代价数据（帧间隔 / longtask）。

## 7. 兼容性与回滚

- 无数据迁移、无 schema 改动、无状态归属变更、无路由变更。
- 回滚 = `git revert <commit>`。新增 IPC 是**纯增面**，移除后旧行为逐字恢复。
- 已知代价：主题切换多一次 IPC 往返（一次主题切换 = 一次），可忽略。

## 8. 风险

| 风险 | 缓解 |
|---|---|
| 收窄过渡属性时误删折叠动效 | 实机折叠侧栏复核（探针覆盖不到视觉流畅度） |
| `Emulation.setDeviceMetricsOverride` 与真实 OS 缩放行为有差 | 结论只用于「布局是否同帧跟随」；真实的窗口边框滞后由用户实机复核 |
| R3 落地后反而更卡 | 条件门 + 探针代价数据；不达标即否决 |
| 新 IPC 被误用于其他用途 | 入参白名单 + 注释写明「只服务窗口底色」 |
