# 调整「正在播放」播放器 UI 与交互

## Goal

精简「正在播放」覆盖层的视觉重量，并把播放器从参考图风格向 Spotify/Apple Music 风收拢：

1. 把「正在播放」覆盖层的标题搬进窗口标题栏中部，不再单独占 38px header。
2. 覆盖层展开期间，在底部播放栏左上的专辑封面上叠加一个持续缓动的向下箭头，作为「点击收起」的可视提示。
3. 重构 `PlayerControls` 控件 UI：底部播放栏与「正在播放」覆盖层共用，参考图风格。

## Background

- 现有 NowPlayingOverlay 在 38px 高的顶部 header 上显示了 ChevronDown 关闭按钮和「正在播放」文案。该 header 与窗口顶部 CustomTitleBar 的中部 pageTitle 视觉上重复，且占据了 38px 的纵向空间。
- 用户希望把标题下沉到 CustomTitleBar 的中部文案区域，保持覆盖层的展开状态可识别，同时腾出纵向空间。
- BottomPlayerBar 中专辑封面是「正在播放」展开的入口；展开时没有「再次点击可收起」的视觉提示。
- PlayerControls 目前用 `1.0x` 速率按钮 + Popover 的形式占据中部空间，与主流音乐客户端差异较大，需要对齐参考图。

## Requirements

### 通用

- 所有改动只触及 renderer 侧（`apps/desktop/src/renderer/**`），不改动 main / preload / IPC、不触碰 `packages/*`。
- 保持 shadcn-vue + Lucide 图标约束（`apps/desktop/AGENTS.md`）。
- 不引入新的全局 CSS 框架；动画用 Tailwind 内置 keyframes + 自定义 `@keyframes`（仅在 scoped 样式内）。
- 修改完成后须使用 playwright-electron MCP 在 `http://127.0.0.1:9222` 端到端验证：
  - 默认态标题栏不显示「正在播放」。
  - 展开覆盖层后标题栏中部显示「正在播放」，无遮挡。
  - 关闭覆盖层后标题栏中部恢复 pageTitle。
  - 专辑视图箭头动画仅在覆盖层展开时存在。
  - 进度条细线 → hover 变粗并出现拖动 Thumb。

### 子任务 1：移除 NowPlayingOverlay 顶部标题并接入 CustomTitleBar

- 删除 NowPlayingOverlay 中 38px 高的 header bar（含 `ChevronDown` 关闭按钮 + 「正在播放」文本）。
- 该 header 仅做样式与 DOM 移除；进入/离开动画、关闭事件 `emit('close')`、`data-theme`、背景色类仍保持。
- NowPlayingOverlay 占满从标题栏（`top-[38px]`）到屏幕底部全高。
- App.vue：`pageTitle` 在 `isNowPlayingOpen.value === true` 时返回字符串「正在播放」；否则沿用现有 `PAGE_TITLES` 逻辑。
- CustomTitleBar 中部文案占位保持 `Okashi / 当前页面 / 正在播放`，不引入新国际化文案。

### 子任务 2：BottomPlayerBar 专辑视图向下箭头缓动动画

- 抽屉状态：当 `isNowPlayingOpen === true` 时，专辑封面按钮右上角叠加一个向下箭头（`ChevronDown`，lucide-vue-next），覆盖层关闭时该箭头不渲染。
- 动画：在覆盖层可见期间，箭头持续 `translateY` 在 0 → 4px → 0 之间循环（推荐 1.6s `ease-in-out` `infinite`），动画中断要求做到 `prefers-reduced-motion: reduce` 时静止。
- 位置要求：箭头置于封面图右上角 6px 内边距处，半径 `9999px`，背景透明或半透明 + `var(--ok-shell-strong)` 模糊。
- 行为：箭头本身只负责展示，不拦截点击事件；点击封面按钮依旧触发 `open-now-playing` 的关闭逻辑。
- 该动画与 state 不依赖 store，只读 prop `isNowPlayingOpen` 即可。

### 子任务 3：PlayerControls 控件 UI 重构

- 调整后的 PlayerControls 采用：
  - 顶栏：播放进度条 + 时间戳（左：`currentPlayTimeLabel`；右：`durationLabel`）。
    - 默认进度条细线（height 4px，半径 9999px），背景 `var(--ok-control-bg)`，已播放段 `var(--colorCurewink)`。
    - hover 时进度条整体渐粗到 6px，并暴露一个 12px 圆形 Thumb（`var(--colorCurewink)`）。
    - 滚动 thumb（mousedown + 拖动）时临时更高（14px）便于对齐。
  - 底栏：均匀分布的图标：shuffle、上一首、播放 / 暂停（中央大圆）、下一首、repeat。最右侧浮动一个 `currentPlayTime` 数字（7s 静态展示，例如参考图右上「2:48」）。
  - **移除** `1.0x` 速率按钮 + 其 Popover（保留速率功能：shift + 滚轮 / cmd+, 调整，但暂不引入 UI）。
- 默认控件背景使用 `var(--ok-control-bg)`；hover 提升到 `var(--ok-control-hover)`，中央播放按钮沿用现有渐变。
- 控件在 BottomPlayerBar 与 NowPlayingOverlay 下半部分均使用；布局自适应宽度。
- `playbackRateDisplay` / `playbackRate` / `playback-rate-change` props/emits 先保留以便回滚，但 UI 不再使用。

### Cross-cutting Decisions

- 所有动画的「关闭」隐喻必须与覆盖层一致：箭头 + 「正在播放」中部标题同时进/出。
- 主题：浅色 / 深色两套变量需继续生效，进度条色彩用 `var(--colorCurewink)`，不要硬编码颜色。
- 不引入新依赖；图标沿用 `lucide-vue-next` 与 `@lucide/vue` 已引入的组件。

## Acceptance Criteria

- [ ] 顶部 NowPlayingOverlay 不再渲染 38px header；覆盖层从标题栏下沿直接展开。
- [ ] 覆盖层关闭时 CustomTitleBar 中部显示当前 view 的 pageTitle；覆盖层打开时显示「正在播放」。
- [ ] BottomPlayerBar 专辑视图仅在 `isNowPlayingOpen === true` 时显示向下箭头，并呈现 1.6s `ease-in-out` 持续上下循环动画；`prefers-reduced-motion: reduce` 时静止。
- [ ] PlayerControls 默认进度条为细线、hover 变粗并暴露 Thumb；点击或拖动 Thumb 可改变 `currentPlayTime`。
- [ ] PlayerControls 不再渲染 `1.0x` 速率按钮与对应 Popover。
- [ ] 播放 / 暂停、上一首、下一首、shuffle、repeat 功能仍可点击（shuffle / repeat 当前为占位，单击不报错即可）。
- [ ] `pnpm --filter @okashi/desktop build` 通过。
- [ ] 标题栏中央文案不发生重叠、覆盖层动画仍然存在。

## Out of Scope

- 播放队列、设备选择、歌词右侧浮动按钮。
- 速率 1.0x 的可点击 UI 入口（保留 shift+滚轮 / cmd+, 键盘调整）。
- 主 / preload / 后端的任何接口变更。
- `packages/*` 内任何修改。

## Rollback

每个子任务独立提交 commit；任何一个子任务出现回归，可仅回滚该子任务的 commit，不影响其他两个交付。
