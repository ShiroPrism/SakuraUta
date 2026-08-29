# Design — BottomPlayerBar 专辑视图向下箭头缓动动画

## 背景

BottomPlayerBar 顶部专辑封面是「正在播放」覆盖层的入口，但覆盖层展开时用户缺少视觉提示「再次点击可以收起」。需要叠加一个持续缓动的向下箭头作为引导。

## 设计决策

### 1. 渲染时机

`v-if="isNowPlayingOpen"` 控制是否渲染：

- 渲染覆盖层展开时，动画立即启动。
- 关闭覆盖层时，DOM 立刻被移除，动画一并停止。

可避免覆盖层离场后还残留徽标的问题。

### 2. 动画规格

| 项 | 值 |
|---|---|
| 元素 | 箭头徽标 `<span>` |
| 动画名 | `ok-now-playing-bounce` |
| 关键帧 | `0%/100% transform: translateY(-2px)`；`50% translateY(2px)` |
| 时长 | `1.6s` |
| 缓动 | `ease-in-out` |
| 循环 | `infinite` |
| Reduced motion | `prefers-reduced-motion: reduce` 时 `animation: none` |

### 3. 位置与样式

- 相对按钮父级 `position: relative`（按钮已有 `relative` 因为用了 `z-` class 不需要；但现状无 relative，需补充）。
- 徽标 `absolute right-1 top-1`，圆形（`rounded-full`），背景半透明 `var(--ok-shell-strong)`，12px 阴影。
- `pointer-events: none`：徽标不接收点击，覆盖层收起/展开完全依赖父按钮。
- z-index 不需要：徽标默认在父按钮堆栈内，已经浮在封面图之上。

### 4. App.vue 注入

App.vue 已管理 `isNowPlayingOpen`。仅需要在 BottomPlayerBar 用到 props 中新增 `isNowPlayingOpen: boolean`，并在模板传入。

## Rollback

只回滚 BottomPlayerBar.vue 与 App.vue 调用方的 prop 注入即可。
