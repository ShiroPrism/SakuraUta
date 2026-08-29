# BottomPlayerBar 专辑视图增加向下箭头缓动动画

## Goal

当 NowPlayingOverlay 处于展开状态时，在 BottomPlayerBar 左侧的专辑封面上叠加一个持续缓动的向下箭头，作为「再次点击收起」的可视提示。

## Requirements

- 抽屉状态：仅 `isNowPlayingOpen === true` 时渲染箭头；其他时刻不渲染（避免空 DOM）。
- 箭头选用 `ChevronDown`（`lucide-vue-next`），尺寸 ~16px，色彩 `var(--ok-text-primary)` 或 `var(--ok-text-secondary)`。
- 位置：相对按钮父级绝对定位在右上角 6px。
- 动画：自身 Y 方向位移 0 ↔ 4px 循环；动画在 `prefers-reduced-motion: reduce` 下静止。
- 行为：箭头仅展示，停止 `pointer-events` 穿透到下方按钮；点击专辑按钮仍触发原 `open-now-playing` 关闭逻辑（沿用现有 App.vue 行为：若已展开则关闭）。
- 动画在覆盖层进入（`.ok-np-enter`）开始，在覆盖层离场（`.ok-np-leave`）停止。

## Design

### 渲染

```vue
<button class="relative h-12 w-12 ..." @click="...">
  <img v-if="coverUrl" ... />
  <Music v-else ... />
  <span
    v-if="isNowPlayingOpen"
    class="ok-now-playing-hint pointer-events-none absolute right-1 top-1 inline-flex h-4 w-4 items-center justify-center rounded-full bg-[var(--ok-shell-strong)] text-[var(--ok-text-primary)] shadow"
    aria-hidden="true"
  >
    <ChevronDown :size="12" />
  </span>
</button>
```

### 动画

在 BottomPlayerBar.vue `<style scoped>` 中加入：

```css
@keyframes ok-now-playing-bounce {
  0%, 100% { transform: translateY(-2px); }
  50%      { transform: translateY(2px); }
}

.ok-now-playing-hint {
  animation: ok-now-playing-bounce 1.6s ease-in-out infinite;
}

@media (prefers-reduced-motion: reduce) {
  .ok-now-playing-hint {
    animation: none;
  }
}
```

### Props 扩展

```ts
interface Props {
  // ... 既有
  isNowPlayingOpen: boolean;
}
```

App.vue 需将 `isNowPlayingOpen` 作为 prop 传给 BottomPlayerBar。

## Acceptance Criteria

- [ ] 覆盖层未展开时，专辑视图无箭头。
- [ ] 覆盖层展开后立即出现 ChevronDown 圆形徽标；1.6s `ease-in-out` 持续上下位移 4px。
- [ ] `prefers-reduced-motion: reduce` 下动画停止。
- [ ] 点击专辑按钮仍可收起覆盖层（与现有一致）。
- [ ] 不阻塞点击事件；z-index 与现有 `z-50` 兼容。
- [ ] `pnpm --filter @okashi/desktop build` 通过。
