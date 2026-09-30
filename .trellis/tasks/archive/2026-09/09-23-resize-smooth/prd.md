# 窗口缩放平滑：跟手对齐 + 离散跳变缓动

> 父任务：`.trellis/tasks/09-23-window-resize-ux`。变更号：`0.35.0`。

## Goal

让窗口尺寸变化时**内部界面与窗口边框同帧收敛**，消除「瞬间卡顿后跳变到当前尺寸」的观感；把过渡期露底区域的颜色收敛到当前主题底色；并在**最大化 / 还原**这类离散跳变上提供一次受控缓动（拖拽连续缩放**不加**缓动）。若缓动一项的实测代价不可接受，允许只交付前两项并记录理由 —— 见 §R3 的条件门。

## 已确认的根因（实机取证，非推断）

实机 `127.0.0.1:9222` 实测：

```
aside transition-property = "all"     ← 外壳声明了全属性过渡
aside transition-duration = "0.2s"
aside height = 703.2  vs  documentElement.clientHeight = 703   ← 已经不同步
```

`SidebarNav.vue:3` 的 `aside` 同时是 `h-screen` **和** `transition-all duration-200`。
`transition-property: all` 把 `height` 也纳入了过渡 ⇒ 窗口高度变化时：

- 兄弟内容区（`main`、右侧主列、底栏）**同帧**跳到新尺寸；
- 侧栏高度却要用 200ms 缓动追上去。

过渡期内两层尺寸不一致 ⇒ 侧栏底缘/右缘（`border-r`）与内容区错开，随后「啪」地对齐 —— 这正是用户描述的
「瞬间卡顿后直接跳变」。**注意 `transition-property: all` 是最危险的一种写法：任何未来新增的、会随窗口变化的
属性都会自动被纳入过渡**，且按属性名扫描的检查很容易漏掉它（写检查时必须把 `all` 显式当作布局属性的超集）。

## Requirements

- **R1 同帧收敛**：窗口尺寸变化时，外壳各层（`aside` / 右侧主列 / `main` / fixed 底栏）必须在**同一帧**跟随视口尺寸；
  不得因外壳声明了布局属性过渡而滞后。
- **R2 无露底异色**：`frame:false` 窗口在尺寸变化过渡期露出的区域必须呈现**与当前主题一致的底色**
  （亮 `#fafafa` / 暗 `#111113`），不得出现默认白闪或异色闪。
- **R3 离散跳变缓动**：**最大化 / 还原 / 进入退出全屏**可获得一次走 motion token 的尺寸缓动；
  **拖拽连续缩放不得缓动**（内容滞后于光标 = 橡皮筋感，比跳变体验更差）。
  ⚠️ 本条原设**条件门**（外壳是全内容祖先，对其尺寸做过渡会让整棵子树逐帧重排）。
  2026-09-24 实测：一次全量强制重排 median **0.1ms**（max 2.5ms，2004 节点）⇒ 200ms 约 12 帧累计约 1.2ms，
  **远低于**「吃掉主线程」量级 ⇒ **条件门通过，本条落地**。详见 `design.md §4.1`。
- **R4 契约合规**：新增动效必须走 motion token；`transition-property` 不得为 `all`；
  若要为布局属性开新例外，必须在 `DESIGN.md §6` 登记**并**写 `docs/adr/` 一篇。
- **R5 回归网**：交付一个可复现探针，并经「旧行为对拍」证明它能抓住 R1 的缺陷。

## Constraints

- **不得破坏**全屏纯用户态（change-log/0.32.1）与窗口状态模块级单例 + 主进程真值收敛（change-log/0.32.2）。
- **不得**新增 JS 尺寸轮询 / 常驻 timer / `ResizeObserver` 驱动的几何同步。
- **不得**改动 `useWindowControls` 的收敛机制（`reconcileWindowState` 的轮数、最短观测窗口、世代守卫）。
- 不得改动队列、播放、搜索上下文的任何行为（本任务是纯外壳与窗口壳改动）。
- 最小尺寸布局问题**不属于**本任务（见 child `09-23-min-size-layout`）。

## Acceptance Criteria

- [ ] **AC1** 视口高度连续变化后，**同一帧**内 `aside.getBoundingClientRect().height` 与
      `document.documentElement.clientHeight` 之差 ≤ 1px；且 `aside` 的 `transition-property` 不包含 `height`/`all`。
- [ ] **AC2** **外壳链路**（根 → 第二层 → `aside` / 右侧主列 / `main` / 主标题栏 / 底栏，共 21 个元素）
      内不存在 `transition-property: all` 的元素；且 duration 非 0、**会被窗口尺寸驱动**的几何属性过渡
      仅 `DESIGN.md §6` 明列的两条例外（`ok-progress` 的 `height`、分词面板的 `grid-template-rows`）。
      ⚠️ 判据刻意收窄成「外壳链路 + 会被窗口尺寸驱动」两条限定，理由见下方「已知偏差」第 2 条。
- [ ] **AC3-d** 探针收尾时窗口底色必须已复原成当前主题底色（**断言**，不是信息项）。
- [ ] **AC3** 主进程窗口 `backgroundColor` 等于当前主题的 `--ok-base`（亮 `#fafafa` / 暗 `#111113`），
      **创建时即为当前主题色**，并在主题切换后跟手更新；断言取「页面内读到的实时值」与「主进程真值」两侧一致。
- [ ] **AC4** 拖拽语义下无缓动：连续多次相邻尺寸变化，每次变化后**首帧**几何即等于目标尺寸（不经过中间值）。
- [ ] **AC5** 离散跳变缓动已落地：`DESIGN.md §6` 出现**例外 3（侧栏折叠）**与**例外 4（窗口离散尺寸跳变）**，
      `docs/adr/0036-*` 存在；且探针能**区分**「离散跳变（带 `ok-shell-easing` ⇒ 声明了尺寸过渡）」
      与「拖拽语义（无该类 ⇒ 无过渡）」两条路径。
- [ ] **AC2-c** `SidebarNav.vue:26` 不再有内联 `transition-duration`（改用 `var(--ok-motion-quick)`）。
- [ ] **AC6** `pnpm --filter @okashi/desktop build` 通过；`pnpm lint` 0 problem。
- [ ] **AC7** 探针通过「旧行为对拍」：把 `SidebarNav.vue` 的 `transition-all` 放回 → AC1/AC2 断言变成红的 → 再撤除。

## Out of Scope

- 最小尺寸（`900×700`）下的布局溢出 / 裁剪 / 不可点 —— 见 child `09-23-min-size-layout`。
- 面板入场动画、歌词区动效、进度条动效的既有实现。
- 窗口控制按钮的状态同步逻辑（0.32.2 已确立）。

## 已知偏差（**如实登记，不是通过**）

> 2026-09-24 更新：原第 1、3 条已在同一版本内**收口**（见下），保留记录以便追溯当初为什么它们是偏差。

1. ~~侧栏折叠的布局属性过渡无例外覆盖~~ → **已收口为 `DESIGN.md §6` 例外 3（侧栏折叠）**。
   它确实是布局属性动画（`aside` 的 `width`、标签 `max-width` / `opacity`），且必然推动整个内容区，
   所以**不能**并入例外 2（例外 2 的边界③要求重排被锁在该面板的滚动容器内，对侧栏不成立）。
   例外 3 另立判据，其**新增硬边界**是：被过渡的属性**只随折叠状态变化、不得随窗口尺寸变化**
   —— 这正是本版把 `transition-all` 收窄成 `transition-[width]` 的根本原因。
2. **AC2 判据的两条限定是刻意的**：① 只对外壳链路硬判 —— 仓库另有
   `components/ui/button/index.ts`、`components/ui/accordion/AccordionTrigger.vue` 带 `transition-all`，
   同一反模式但**尺寸不被窗口驱动**，把它们判红会让探针在打开分词页 Button / 五十音词卡时**假红**，
   那样的回归网会被人为忽略，比没有更糟；② 只判「会被窗口尺寸驱动」的属性 —— 否则 AC2 会与本任务
   自己收窄出来的 `transition-[width]`（见偏差 1）自相矛盾。其余命中一律**透明报告**（`ⓘ`），不判失败。
3. ~~`SidebarNav.vue:26` 的 `duration-150` 内联时长~~ → **已收口**（`AC2-c`：改用 `var(--ok-motion-quick)`）。
4. **`docs`：例外 4（窗口离散尺寸跳变）与例外 3 必须分开写**，判据不同；合并会削弱既有例外 2。

## Notes

- 判据一律取**实测几何 / computed style / 主进程真值**，不看截图猜、不看图标。
- 探针放 `scripts/probe-35-window-resize.mjs`，根 `package.json` 加 `probe:window-resize` 入口。
- ⚠️ **窗口被遮挡（`document.hidden`）时 Chromium 不产帧**，缓动/过渡**根本不会推进**。
  因此「缓动看起来是否自然」这类判断**只能**在窗口切到前台后由人复核；自动化判据只覆盖
  「声明了过渡 / 没声明过渡」与几何是否同帧，不要试图让脚本去判视觉自然度。
