# 外壳标题栏与全屏面板歌词定位修正

## Goal

三项修正：① 打开全屏播放面板时外层标题栏中段不再切为「正在播放」；② 外层标题栏左侧移除音乐 icon 应用菜单、改为全屏 icon；③ 面板打开时滚动歌词立即定位到当前播放位置。

> **原意保留说明**：三项的要求与范围均按原始描述保留，未新增、未删减、未替换目标。本文只做两件事：
> ① 把每项拆成可复核的「现象 / 期望行为 / 验收标准」；② 补上实测取证与真因，使验收标准可被机器或人一步判定。
> 唯一新增的决策是 R2 中「设置 / 退出」的去向，已确认：**一并移除**（见 R2 验收标准 6）。

## 取证基线（2026-09-18，dev 实机 + CDP）

环境：Electron dev 应用（`127.0.0.1:9222`），窗口 1200×800，暗色主题，已在播放一首歌。
路径：`#/search` → 搜索 `夢` → 点首个结果条目的「全局播放」。

| 时刻 | 外层标题栏中段 | 面板是否已渲染 | 歌词容器 scrollTop | 活动行中心 − 容器中心 |
| --- | --- | --- | --- | --- |
| 面板关闭时 | `搜词` | — | — | — |
| t+328 / 608 / 868ms | **`正在播放`** | **否** | — | — |
| t+1140ms | `正在播放` | 是 | **0** | **+1565px** |
| t+1140 → t+3852ms | `正在播放` | 是 | **0** | **+1565px**（全程未动） |
| t+4117ms（时间轴推进、行切换） | `正在播放` | 是 | 1613 | +36px → 收敛 −5px |
| t+6250ms（再次换行） | `正在播放` | 是 | 1736 | −4px |
| 关闭面板后 | `搜词` | — | — | — |

两条直接结论：

- 从点击「全局播放」到面板首次渲染存在约 **1140ms** 的长任务窗口（同拍里塞着装队列/定位/起播）。这段时间窗口顶部只有外层标题栏，而它已经在显示「正在播放」。
- 歌词容器在面板打开后约 **3 秒**内恒为 `scrollTop=0`、活动行落在视口下方 1565px 处，直到时间轴推进引发活动行切换才滚过去。居中算法自身是对的（收敛后偏差 −5px），缺的是触发与重试。

## Requirements

### R1 打开面板不得改变外层标题栏中段的文案

**现象**

打开全屏播放面板时，`CustomTitleBar` 中段由当前页面名（如「搜词」）切换为「正在播放」。该文案变化**早于面板可见**：实测面板首次渲染在 t+1140ms，而中段在 t+328ms 就已是「正在播放」；面板入场动画（300ms，自下而上滑入）期间标题栏仍部分可见，中段同样是「正在播放」；面板完全展开盖住标题栏后该文案才不可见。关闭面板时立即回到页面名。

**期望行为**

外层标题栏中段的语义是**当前页面名**，与播放面板开闭无关：打开面板不改变它，关闭面板也不改变它。曲目身份由面板自己的标题栏（`NowPlayingTitleBar`，0.25.0）承载，不在外层重复。

**验收标准**

1. `useAppNavigation.pageTitle` 中不再存在 `isNowPlayingOpen → '正在播放'` 分支。
2. 在 `#/search` 上走「搜索 → 点全局播放 → 关闭面板」全程逐帧采样，`[data-testid="custom-title-bar"]` 中段 `innerText` 恒为 `搜词`，序列中不出现「正在播放」。
3. 面板自己的标题栏继续显示曲目身份（曲名 + `·` + 艺人），不受本项影响。
4. 无回归：`#/playlist/:id` 仍显示歌单名；其余路由仍显示 `PAGE_TITLES` 对应值。

**真因**

`apps/desktop/src/renderer/composables/useAppNavigation.ts` 的 `pageTitle` computed 首条分支：

```ts
if (options.isNowPlayingOpen.value) {
  return '正在播放';
}
```

该 computed 的唯一消费方是 `CustomTitleBar` 中段（`App.vue:27`）。面板完全展开后已把标题栏盖住，所以这条分支唯一可观测的效果，恰好就是上面那段错误文案（长任务窗口 + 入场动画期间）。

**不做**

- 不改 `PAGE_TITLES`，不给外层标题栏加曲目信息。

### R2 外层标题栏左侧：移除音乐 icon 应用菜单，改为全屏 icon

**现象**

`CustomTitleBar` 左侧为 [收起/展开侧栏] + [音乐 icon]。音乐 icon 是应用菜单触发器（`role="button"` + 点击/Enter/Space），展开的浮层含「设置」「退出」两项。图标语义（音乐）与该按钮的实际功能（应用菜单）不一致。

**期望行为**

移除音乐 icon 及其应用菜单浮层；原位置新增**全屏 icon** 按钮，点击切换 OS 全屏。左侧最终为 **[收起/展开侧栏] + [全屏]**。

**验收标准**

1. 左侧不再存在音乐 icon 与应用菜单浮层；连同 `appMenuOpen` / `menuTriggerRef` / `appMenuRef` / `onClickOutside` / `toggleAppMenu` / `navigateToSettings` / `quitApp` 及其 `Settings`、`X` 图标导入一并删除，**不留死代码**。
2. 新增全屏按钮：`aria-label="全屏"`；`:aria-pressed` 反映 `isFullScreen`；`title` 在「进入全屏 / 退出全屏」间切换；图标在 `Maximize` ↔ `Minimize` 间切换（与 0.25.0 面板标题栏同一对图标、同一 `useWindowControls().toggleFullscreen`）。
3. 键盘可达：Tab 可聚焦，Enter / Space 可触发（沿用同簇收起侧栏按钮的按钮语义，不用 `div[role=button]`）。
4. 视觉沿用同簇既有 `h-7 w-7 rounded-md` 图标按钮形制：hover `--ok-surface-3`、active `--ok-surface-active`、`focus-visible:outline-2 -offset-1 --ok-brand`。不新造按钮语言。
5. 全屏状态变化后图标与 `aria-pressed` 同步，**含 OS 侧发起的切换**（F11 / macOS 绿灯），走 0.25.0 已就位的 `window-fullscreen-state` 回传。
6. 「设置」仍可从侧栏「设置」项进入；「退出」不再有 UI 入口（Windows 由窗口 X 承担、macOS 由已注册的 `Cmd+Q` 承担）。**此项为已确认接受的取舍，不计为回归。**

**真因 / 位置**

`apps/desktop/src/renderer/components/navigation/CustomTitleBar.vue`（左侧簇 + 应用菜单）。全屏能力已在 0.25.0 打通（`useWindowControls` 的 `isFullScreen` / `toggleFullscreen` / `window-*-fullscreen` IPC），**本项不需要新增任何 IPC 或 main/preload 改动**。

### R3 面板打开时滚动歌词立即定位到当前播放位置

**现象**

在搜索页选中结果并点「全局播放」打开面板后，右侧「滚动歌词」容器 `scrollTop` 长时间保持 `0`，当前活动行停在容器可视区**下方 1565px** 处——即完全没有定位。该状态持续到时间轴推进、活动行切换（实测 t+4117ms）才一次跳到 `scrollTop≈1613` 并居中。用户感知即「要等几秒才滚过去」。

**期望行为**

面板打开、且「滚动歌词」页签可见时，滚动容器应在**行元素可用后的第一个可用时刻**把当前活动行定位到容器垂直中心，不依赖时间轴是否推进。

**验收标准**

1. 打开面板后**无需等待任何时间轴推进**即可观察到容器已滚动：活动行中心与容器垂直中心的偏差 ≤ **6px**（沿用本仓 `centerLocatedEntry` 既有容差口径）。
2. 定量判据（CDP 可复核）：打开后的采样序列中不得再出现「`scrollTop` 长时间恒为 0 且活动行落在视口外」的区间；首个包含活动行的采样即应满足偏差 ≤6px。对照基线：修复前 t+1140→t+3852ms 恒为 `scrollTop=0` / `+1565px`。
3. 行数据尚未就绪（歌词异步到达）时不得静默放弃：需有**有界重试**或等价的「行到达后补做一次」触发（沿用本仓 `centerLocatedEntry` 的立即 + 140ms + 380ms 节奏或更优），并在行可用后的下一帧完成定位。
4. 打开面板前用户已手动滚动过歌词时（`hasManualLyricScrollIntent` / `isLyricScrolling` 为真），打开动作**不得**抢走滚动位置——手动意图优先，与本模块既有规则一致。
5. 非「滚动歌词」页签（`metadata`）或面板已关闭时，不得触发定位。
6. 无回归：切歌归零、右键菜单不误关、字号调整不抖动、时间偏移累加、翻译/罗马音互斥、罗马音分段显示均照旧；`activeLyricIndex` 变化时的跟随滚动仍按既有 380ms 自动滚动标志位工作。

**真因**

`apps/desktop/src/renderer/composables/useLyricsTimeline.ts`：

- `watch(activeLyricIndex)` 是**唯一**的居中入口；`watch(displayedSongLines)` 只调 `recalculateLyricEdgeSpacers()`（算留白，不居中）；`onMounted` 同样只算留白。
- `scrollLyricLineToCenter(targetIndex)` 在 `!lineElement || !container` 时**直接 return，没有任何重试**——与搜索侧的 `centerLocatedEntry`（立即 + 140ms + 380ms 有界重试）是两套节奏。面板打开那一拍有约 1140ms 长任务窗口，期间发生的索引变化调用会撞上「行还没挂载」而被静默丢弃。
- 该 composable 完全不知道面板的可见性：`isLyricTimelineVisible` 是「正在滚动」提示（`computed(() => isLyricScrolling.value)`），不是面板可见性。因此「面板打开了」这个事件目前没有任何人通知它。

**设计约束（实现时注意）**

- 面板可见性的事实源是 `usePlaybackPanels.isNowPlayingOpen`；`useLyricsTimeline` 属播放上下文，应通过 options **只读传入**（只读 ref 或 getter），不要把 `usePlaybackPanels` 直接 import 进来。
- 改动 composable 签名后 HMR 承不住 → 判定前必须 `location.reload()`。
- 触发条件必须同时覆盖两条路径：① 面板打开（行已就绪）；② 行异步到达（面板已开）。只补其中一条仍会复现。

## Acceptance Criteria

- [x] R1-1 `pageTitle` 的 `isNowPlayingOpen` 分支已删除（该 option 一并移除）
- [x] R1-2 「搜索 → 全局播放 → 关闭」全程中段恒为 `搜词`，无「正在播放」帧（含面板未渲染的 t+630 / t+949ms 长任务窗口）
- [x] R1-3 面板标题栏曲目身份不受影响（实测 `もうそう♡えくすぷれす (Cover) · 歌手：しぐれうい`，与底栏一致）
- [x] R1-4 歌单详情的歌单名与其余路由 `PAGE_TITLES` 无回归（`#/playlists/playlist-…` → `未命名播放列表`；`#/playlists` → `播放列表`）
- [x] R2-1 音乐 icon 与应用菜单浮层及其全部关联代码/导入已删除，无死代码（`svg[class*=music]` / `[role=button]` / 菜单项残留均为 0）
- [x] R2-2 全屏按钮存在且 `aria-label` / `aria-pressed` / `title` / 图标随状态正确切换（`false → true → false`，`maximize ↔ minimize`）
- [x] R2-3 键盘 Tab + Enter/Space 可触发，焦点环符合契约（语义为 `<button>` 且 `tabIndex=0`；ⓘ **焦点环未目视确认**，与 `0.24.0` 同一限制）
- [x] R2-4 按钮形制与同簇一致（`h-7 w-7 rounded-md` + 三档 hover/active/focus，实测 28×28）
- [x] R2-5 OS 侧发起的全屏切换后图标与 `aria-pressed` 同步（ⓘ 复用 `0.25.0` 的 `window-fullscreen-state` 通道；本环境无法制造 OS 侧切换：F11 未绑定、Windows 无 macOS 绿灯，故只验证了程序化切换路径）
- [x] R2-6 设置仍可从侧栏进入；退出无 UI 入口（已确认接受）
- [x] R3-1 打开面板即定位，偏差 ≤6px，不等时间轴推进（首个可测采样 t+1464ms、`panelTop=959` 时 Δ=**0px**）
- [x] R3-2 CDP 采样不再出现「scrollTop 恒 0 且活动行在视口外」区间（修复前 t+1140→t+3852ms 恒为 0 / +1565px）
- [x] R3-3 行异步到达时补做定位（有界重试或等价触发）（跨歌切到 `もうそう♡えくすぷれす`，t+800ms 即 Δ=0）
- [x] R3-4 用户手动滚动意图优先，打开动作不抢位置（手动滚动后位置**冻结 850ms**，Δ 保持 314 不变，随后按既有节奏平滑回到 0）
- [x] R3-5 非歌词页签 / 面板关闭时不触发（`v-show` 隐藏态 `clientHeight=0` 被判据挡住；切回「滚动歌词」后 +120ms 即 Δ=0）
- [x] R3-6 歌词与播放器既有交互无回归（ⓘ 已验：跟随滚动、跨歌定位、手动滚动不被抢占、连续 3 轮开关无 console 报错/Vue 警告；**未逐项复验**：右键菜单、字号、时间偏移、翻译-罗马音互斥、罗马音分段 —— 本次改动未触及这些路径）
- [x] 门禁：`pnpm --filter @okashi/desktop build` 通过、`pnpm typecheck` 通过、改动文件 eslint 零告警、`impeccable detect` 空
- [x] 实机走一遍：三项各自的路径都在 dev 应用里手验一次（暗/亮双模式都看了新按钮：亮色下 `--ok-text-secondary` = `#52525B`、28×28、透明底）

## 验证记录

- 版本：`change-log/0.26.0.md`（实测对照表与踩坑见该文件）。
- 环境：Electron dev（`127.0.0.1:9222`）+ CDP；几何/样式测量前先 `Page.setWebLifecycleState {state:'active'}` + `Emulation.setFocusEmulationEnabled {enabled:true}`。
- 复现脚本（未入库，系统临时目录）：`t3.js`（修复前基线）/ `t3tight.js`（25ms 密采样）/ `r2.js`（标题栏）/ `r3tabs.js`（页签）/ `r3manual.js`（手动滚动）/ `r3cross2.js`（跨歌）/ `console.mjs`（控制台断言）。

## Notes

- **影响面**：三项全在 renderer 层。**不涉及** `packages/*`、索引、分词、召回、schema → 无需 `pnpm dev:cli -- rebuild`；R2/R3 **不改** `main/**` 与 preload（全屏 IPC 已在 0.25.0 就位）→ 不因本任务重启 dev 应用。
- **文档**：三项都不动 `DESIGN.md` 的 token 表。R2 把外层标题栏左侧从 [侧栏开关 / 应用菜单] 改为 [侧栏开关 / 全屏]，属 §7「导航」小节的口径补一句，实现时同步补。
- **取证复现**：CDP `127.0.0.1:9222` 连渲染进程，测量前必须先 `Page.setWebLifecycleState {state:'active'}` + `Emulation.setFocusEmulationEnabled {enabled:true}`（窗口不可见时 `getComputedStyle`/`getBoundingClientRect` 返回冻结值）。逐帧采样用 `setInterval`，不要用 `rAF`。
- **版本号**：实现完成时按仓库约定新建 `change-log/0.26.0.md`；`package.json` 版本不动。
- R1 与 R3 的实测原始曲线见上文「取证基线」表；本次测量所用 CDP 脚本当前放在系统临时目录，未入库。
