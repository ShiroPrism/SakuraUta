# ADR-0036: 外壳尺寸过渡 —— 外壳禁用 `transition-property: all`、侧栏折叠与窗口离散跳变各立一条例外、拖拽连续缩放**不**缓动

- 状态：已接受（2026-09-23）
- 相关：ADR-0012/0014（设计系统克制与品牌体系）、ADR-0022（组合根）、ADR-0033（例外 2 的判据来源：disclosure 开合）、ADR-0035（同一批任务卡的姊妹任务）
- 关联任务：`.trellis/tasks/09-23-resize-smooth/`（`prd.md` / `design.md` / `implement.md` / `research/`）、父任务 `.trellis/tasks/09-23-window-resize-ux/`
- 交付：`change-log/0.35.0.md`
- 契约修订：`DESIGN.md §6` 新增**例外 3（侧栏折叠）**与**例外 4（窗口离散尺寸跳变）**
- 回归网：`scripts/probe-35-window-resize.mjs`（`pnpm probe:window-resize`）

## 背景

### 现象与已确认的根因（实机取证，非推断）

用户描述「窗口改变尺寸时内部界面瞬间卡顿后跳变到当前尺寸」。实机 `127.0.0.1:9222` 读数：

```text
aside transition-property = "all"          ← 外壳声明了全属性过渡
aside transition-duration = "0.2s"
aside transition-timing-function = "cubic-bezier(0.4, 0, 0.2, 1)"   ← Tailwind ease-in-out，不是 --ok-ease
aside height = 703.2  vs  documentElement.clientHeight = 703         ← 过渡期内已经不同步
```

`SidebarNav.vue:3` 的 `aside` 同时是 `h-screen` **和** `transition-all duration-200`。
`transition-property: all` 把 `height` 也纳入了过渡 ⇒ 窗口高度一变：

- 兄弟内容区（`main` / 右侧主列 / `fixed` 底栏）**同帧**跳到新尺寸；
- 侧栏高度却要用 200ms 缓动追上去。

过渡期内两层尺寸不一致 ⇒ 侧栏底缘 / 右缘（`border-r`）与内容区错开，随后「啪」地对齐。

**为什么 `all` 比写错属性名更糟**：任何**未来**新增的、会随窗口变化的属性都会被自动纳入过渡。
按属性名扫描的检查（`/width|height/`）**匹配不到字符串 `"all"`** —— 0.34 的手写脚本就是这么漏掉它的，
所以本条的判据必须把 `all` 显式当作布局属性的**超集**（探针 `AC2_SCAN` 里 `LAYOUT` 数组的第一项）。

### 三个必须分开回答的问题

用户的一句话里其实压着三个互不相同的决定，混在一起就会得出互相矛盾的结论：

1. 侧栏折叠动画（`width` / `max-width` / `opacity`）要不要保留？
2. 窗口尺寸变化要不要加缓动？
3. 如果加，**哪些**尺寸变化加？

## 决策

### 1. 外壳**不得**用 `transition-property: all`：把过渡收窄到它真正要动画的那一个属性

| 位置 | 现状（缺陷） | 改为 |
| --- | --- | --- |
| `SidebarNav.vue:3`（`aside`） | `transition-all duration-200 ease-in-out` | `transition-[width] duration-[var(--ok-motion-base)] ease-[var(--ok-ease)]` |
| `SidebarNav.vue:14`（Logo 标签容器） | 同上 | `transition-[max-width,opacity] duration-[…] ease-[…]` |
| `SidebarNav.vue:38`（导航项标签） | 同上 | 同上 |
| `SidebarNav.vue:26`（导航按钮） | `transition duration-150`（内联时长，不在三档表内） | `transition duration-[var(--ok-motion-quick)]` |

原理：**只有被声明的属性才会滞后**。`height` 不在列上之后，窗口高度变化时侧栏与兄弟内容区同帧；
而侧栏折叠（`w-[71px] ↔ w-[220px]`）仍按原样动画。顺带把内联时长与自定义缓动换成 token
（时长数值不变：`--ok-motion-base` = 200ms），于是 `prefers-reduced-motion` 下**自动**归零 —— 原先不会。

> ⚠️ 这一条不是「设计偏好」，是**结构性**的：外壳是全部内容的祖先，它声明了哪些布局属性过渡，
> 就等于替整棵子树的**跟随节奏**做了决定。`all` 把这个决定交给了"以后谁加了什么属性"。

### 2. 侧栏折叠**保留**，登记为 `DESIGN.md §6` **例外 3**（不并入例外 2）

- 判据与例外 2（disclosure 开合）**同源**：布局变化**就是**语义本身 ——「侧栏收起来了」，
  瞬间跳变会让用户丢失"刚才那块去哪了"的位置感。
- 但例外 2 的边界③（过渡期 `overflow: hidden`，**把重排锁在该面板的滚动容器内**）对它**不成立**：
  侧栏折叠**必然**推动整个内容区。硬把它塞进例外 2 会削弱一条已经写得很细的既有例外。
- 例外 3 因此另立，其**新增硬边界**是：**被过渡的属性只随折叠状态变化、不得随窗口尺寸变化**
  —— 这正是决策 1 把 `all` 收窄成 `transition-[width]` 的根本原因（两条决策是同一件事的两面）。

### 3. 窗口的**离散**尺寸跳变登记为 `DESIGN.md §6` **例外 4**：在**根容器**上缓动一次

- **触发信号**：既有的 `window-maximized-state`（`maximize` / `unmaximize` 都推）与
  `window-fullscreen-state`（进出全屏同样是离散跳变）。**不用 `resize`**。
- **形状**：新增 `renderer/composables/useShellResizeEasing.ts`（模块级 `ref` + 引用计数订阅，
  与 `useWindowControls` 同款单例理由 —— 见 `DESIGN.md` 的「窗口状态的唯一来源」），
  对外只给只读投影 `shellEasing`；`App.vue` 把它绑到**根元素**的 class 上。
- **CSS**（`App.vue` 全局 style，走 token）：

  ```css
  .ok-shell-easing {
    transition:
      width var(--ok-motion-base) var(--ok-ease),
      height var(--ok-motion-base) var(--ok-ease);
  }
  ```

- **窗口期**：收到事件后挂类，`--ok-motion-base` + 80ms 余量后摘类。一次跳变只有一个 `setTimeout`
  —— **没有** `setInterval` / 常驻轮询 / `ResizeObserver` 几何同步。
- **拖拽天然无过渡**：不带类就没有 transition 声明 ⇒ 内容始终与光标同帧。
- **不加 `will-change`**：长期挂在根容器上会常驻一个合成层，得不偿失。

### 4. 拖拽连续缩放**不做**缓动（本 ADR 最重要的一条）

不是"暂时没做"，而是**结构性的不该做**：内容永远慢于光标 = 橡皮筋感，比跳变更差。
所以"只在过渡窗口内声明过渡"不是省事的实现技巧，而是把这条判断**从运行时判断变成结构性事实**：
拖拽路径上根本不存在过渡声明，不需要（也无法）在代码里判断"这是不是拖拽"。

## 后果

### 正面

- 「窗口缩放时内部界面是否跟手」第一次成为**结构性**性质：外壳链路里不存在 `all`，
  探针的硬判据（`AC1` / `AC1-b` / `AC4` / `AC2-a`）把它钉住。
- 三档 token 与实际行为对齐：外壳上再没有内联 `transition-duration`，`prefers-reduced-motion` 下全部归零。
- 最大化 / 还原 / 全屏切换获得一次受控缓动，而拖拽路径**在结构上**不可能被它拖慢。

### 负面 / 需要接受

1. **例外 4 让整棵子树逐帧重排**（这正是当初设条件门的原因）。代价已实测：
   一次**全量强制重排**（每轮先抖一个无害样式使布局失效，再读 `documentElement` / `main` /
   `main.scrollHeight` / 最深命中元素的几何）median **0.1ms**（max 2.5ms，`#/search` 2004 节点）；
   按 `--ok-motion-base` 200ms ≈ 12 帧估算，累计约 **1.2ms**，远低于"结构性吃掉主线程"的量级。
   ⇒ 条件门**通过**，落地。（原先「会很贵」的担忧**未被实测支持**，按证据修正判断。）
2. 该测量只覆盖 **style + layout**，**不含 paint / composite**；且窗口被遮挡时 Chromium 不产帧，
   所以「缓动期间的**实际帧率**」在本机**无法**用帧采样验证 —— 只能实机肉眼复核（见「已知债」）。
3. `DESIGN.md §6` 从**两条例外**变成**四条例外**。后来者看到 `width` / `max-width` / 根容器尺寸过渡时，
   应当先读对应例外的边界（例外 3 / 例外 4 的判据**不同**，不要互相照抄）。

### 未受影响（显式确认）

- **不动** `useWindowControls` 一行代码：`reconcileWindowState` 的轮数 / 最短观测窗口 / 世代守卫
  （0.32.2 的既定机制）一字未改。`useShellResizeEasing` 只**消费**窗口状态事件，是**另一个关注点**。
- 全屏仍是**纯用户态**（0.32.1）：本版没有把新逻辑挂到任何面板的开关生命周期上。
- 队列 / 播放 / 搜索 / 索引 / schema / 路由：一行未动。不需要重建索引。

## 备选方案与为何否决

| 方案 | 否决理由 |
| --- | --- |
| 删掉 `aside` 的过渡（把折叠动效一并砍掉） | 砍掉既有的交互反馈，超出本任务必要范围；折叠的布局变化就是语义本身（决策 2） |
| 把侧栏折叠并入 `DESIGN.md §6` 例外 2 | 例外 2 的边界③要求重排被锁在**该面板的滚动容器内**，对"必然推动整个内容区"的侧栏不成立 —— 会削弱一条写得比它细的既有例外 |
| 保留 `transition-all`，只在窗口 resize 期间用 JS 摘掉过渡 | 引入 JS 驱动的几何状态；与 `prefers-reduced-motion` / 声明式常量冲突；且本任务明文禁止新增尺寸轮询 |
| 把 `h-screen` 换成 `h-full` 来绕开 | 父容器同样 `h-screen`，滞后点只是被挪走而没消失；且 `flex` 子项在 `h-full` 下可能失去 stretch 语义 |
| **全量**（含拖拽）缓动 | 内容永远慢于光标 = 橡皮筋感，结构性负收益，不是调参能救（决策 4） |
| 用 `transform: scale()` 假缩放整页 | 文字与视频画面会糊；与 `fixed` 底栏、"按 `h-screen` 求值的视口"冲突；缩放不是尺寸过渡，剪辑与命中测试都会歪 |
| 过渡**真实尺寸**的选择（本 ADR 采纳的方案） | 代价已实测（决策 3 的 `0.1ms` / 2004 节点），远低于条件门；且与 `fixed` 底栏、`100vh` 求值天然一致 |
| 给 `aside` 与 `main` **各自**加 width 过渡 | 多层过渡必然**不同钟** —— 正是本次要消灭的病因；只有一个元素（根容器）在过渡，子树逐帧重排 |
| 监听 `resize` 并**启发式**判断"这是不是拖拽" | 判不准（拖拽与最大化都会连续多次 `resize`）；而 `maximize` / `unmaximize` / `full-screen` 是**现成的精确信号**，事件通道在 0.32.2 里已经存在 |
| 用 JS 在 resize 时插值写内联 `width` | 引入 JS 驱动的几何状态与常驻开销，且与 token 体系冲突 |
| 把 `.ok-shell-easing` 的过渡声明常驻在根容器上（靠改 timing 来"关掉"） | 常驻声明意味着拖拽路径上也有过渡 —— 正是决策 4 要排除的东西 |

## 证据

1. **`aside` 的 `transition-property: all`**（实机 computed style）：`all` / `0.2s` /
   `cubic-bezier(0.4, 0, 0.2, 1)`；同帧 `aside.height 703.2` vs `clientHeight 703`（已不同步）。
2. **一次全量强制重排 median 0.1ms**（max 2.5ms，`#/search`，2004 节点，18 次样本）——
   例外 4 的条件门依据。取法见 `design.md §4.1`。
3. **旧行为对拍**（探针 `AC7`，两轮独立复现）：把旧声明原样注回 `aside`（+ 主标题栏 + 两处标签元素）
   ⇒ `AC1` / `AC1-b` / `AC4` / `AC2-a` **全红**（`同步首读 aside=703.20 client=943`，差 **239.80px**，
   5 次相邻变化里 `aside` 一次都没跟上）；撤除即**全绿**。采样口径与两轮输出见
   `.trellis/tasks/09-23-resize-smooth/research/probe-对拍记录.md`。
4. 探针新增的两条断言（`AC5-a` / `AC5-b`）把本 ADR 的决策 3 / 4 变成可复现判据：
   `AC5-a` 证明「挂类才声明 `width`+`height` 过渡、摘类后不再声明（拖拽路径天然无过渡）」（**默认运行**里跑）；
   `AC5-b` 用 `MutationObserver` 证明「类确实由离散事件驱动，而不是只写了个 CSS 类」。
   ⚠️ `AC5-b` 会**真的**最大化 / 还原用户的窗口（主进程真值实测：最大化期间 `{x:-7,y:-7,1552×840, max:true}`，
   随后**原样复原**），且窗口被遮挡时页面读数会长时间停在最大化尺寸 ⇒ 它是**显式开关**（`--window-toggle`），
   默认**跳过**（理由见 0.35.0 的 change-log 与 `research/probe-对拍记录.md` §9）。

## 已知债 / 待办

1. **「缓动看起来是否自然」没有被自动化判据覆盖**，也不该被覆盖：`document.hidden === true` 时
   Chromium **不产帧**、CSS 过渡**根本不推进**（实测 rAF 1.28s 内 0 帧、过渡冻在 `currentTime = 0`）。
   自动化只判「声明了过渡 / 没声明过渡」与几何是否同帧；**视觉自然度必须由人在前台复核**。
2. **例外 4 的成本测量不含 paint / composite**（见「负面」第 2 条）。若实机复核发现最大化时掉帧，
   第一步是缩到 `--ok-motion-quick`（120ms）或退回不缓动，而不是改判据。
3. `components/ui/button/index.ts`、`components/ui/accordion/AccordionTrigger.vue` 仍带源码级
   `transition-all`（同一反模式，但尺寸不被窗口驱动）。本任务明文「不扩大范围」，未改；
   探针把外壳链路**之外**的命中只作透明报告，避免在打开分词页 Button / 五十音词卡时假红。
4. **亮色用户的首帧窗口底色仍是 `#111113`**（0.35.0 的决策二）：`createMainWindow` 的初值写死暗色，
   亮色主题要等渲染层挂载后经 `window-set-background-color` 覆写。要真正"创建时即当前主题色"，
   需要主进程能读到持久化主题 —— 另一条数据通道，超出本版范围。
5. **决策 3 的「缓动真的推进了」仍未被自动化验证**（`AC5-a` / `AC5-b` 只证「声明了过渡 / 类被离散事件挂上」，
   **没有采样任何一帧**）。原本还有一条**时序风险**：过渡要在属性变化前就声明才启动，而
   `window-maximized-state` 是主进程在 `maximize` **之后**异步推来的事件 —— 若渲染层先应用新视口、
   再收到事件，这一步就**不会**缓动。
   **已据此加固**：三个变更原语（`maximize` / `toggleFullscreen` / `exitFullScreen`）现在都在第一个
   `await` **之前**调用 `armShellEasing()`，把类提前挂上（`useShellResizeEasing` 里写了完整理由）。
   这消除了**按钮路径**（本应用最常见的入口）的全部不确定性，并写入 `DESIGN.md §6` 例外 4 的边界⑤。
   ⚠️ **仍存边界**：OS 侧发起的跳变（`Win+↑`、贴靠、双击标题栏、系统手势）无法提前布置 ——
   那些路径上事件仍会挂类，但**不保证**有缓动。不要在文档或断言里假装它成立。
   ⚠️ 另一个无法在本机测的事实：**窗口被遮挡时渲染层视口根本不更新**（实测 `windowMaximize()` 后
   `isMaximized` 变 `true`，而 `innerHeight` 恒为 658、`resize` 事件 0 次），所以
   「事件与视口变化的先后」在这里**测不出来** —— 只能人眼复核，别用自动化结论替代。
