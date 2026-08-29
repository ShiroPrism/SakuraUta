# PlayerControls 控件 UI 重构

## Goal

将 PlayerControls 由「Popover + 圆形按钮」重构为「顶栏细线进度条 + hover 变粗 Thumb + 中部图标按钮栏」，对齐参考图（Spotify/Apple Music 风格）。

## Requirements

- 顶栏进度条：
  - 默认 `height: 4px`，背景 `var(--ok-control-bg)`，已播放段 `var(--colorCurewink)`。
  - hover 状态：进度条高度渐增至 `6px`，Thumb 出现（12px 圆形，颜色 `var(--colorCurewink)`）。
  - 拖动 / 抓取状态：Thumb 短暂放大到 14px；松开回 12px。
  - 时间戳：`currentPlayTimeLabel` 在左侧、`durationLabel` 在右侧，字号 12px，颜色 `var(--ok-text-secondary)`。
- 中部图标按钮栏：
  - shuffle（左）、上一首、播放 / 暂停（中央渐变大圆）、下一首、repeat（右）、最右侧浮动 `currentPlayTime` 数字（参见参考图）。
  - shuffle / repeat 仅作占位，单击不报错即可。
  - 中央播放按钮维持现有 `linear-gradient(135deg, var(--colorCureidol), var(--colorCurekyunkyun))`。
- **删除** `1.0x` 速率按钮与对应 Popover；`playbackRateDisplay` prop / `playback-rate-change` emit 仍保留，便于后续接入键盘快捷键。
- 引用方：BottomPlayerBar 与 NowPlayingOverlay（`PlayerControls`）应同时使用同一组件，自适应宽度。

## Design

### 组件结构

```vue
<template>
  <div class="ok-player-controls" :class="{ 'ok-player-controls--compact': compact }">
    <div class="ok-player-controls__progress">
      <span class="ok-player-controls__time">{{ currentPlayTimeLabel }}</span>
      <div
        class="ok-player-controls__progress-track"
        :class="{ 'is-hover': isProgressHover, 'is-dragging': isProgressDragging }"
        @mouseenter="isProgressHover = true"
        @mouseleave="endProgressHover"
        @pointerdown="onPointerDown"
        @pointermove="onPointerMove"
        @pointerup="endProgressDrag"
        @pointercancel="endProgressDrag"
        ref="progressTrackRef"
      >
        <div class="ok-player-controls__progress-fill" :style="{ width: `${progressPercent}%` }"></div>
        <div class="ok-player-controls__progress-thumb" :style="{ left: `${progressPercent}%` }"></div>
      </div>
      <span class="ok-player-controls__time">{{ durationLabel }}</span>
    </div>

    <div class="ok-player-controls__buttons">
      <button class="ok-player-controls__btn" :disabled="!hasShuffle" aria-label="随机播放">
        <Shuffle :size="16" />
      </button>
      <button class="ok-player-controls__btn" :disabled="!canPlayPrevious" aria-label="上一首" @click="emit('previous')">
        <SkipBack :size="20" />
      </button>
      <button class="ok-player-controls__btn ok-player-controls__btn--primary" aria-label="播放 / 暂停" @click="emit('toggle-play')">
        <Pause v-if="isPlaying" :size="26" />
        <Play v-else :size="26" />
      </button>
      <button class="ok-player-controls__btn" :disabled="!canPlayNext" aria-label="下一首" @click="emit('next')">
        <SkipForward :size="20" />
      </button>
      <button class="ok-player-controls__btn" :disabled="!hasRepeat" aria-label="单曲循环">
        <Repeat :size="16" />
      </button>
      <span class="ok-player-controls__time-floating">{{ currentPlayTimeLabel }}</span>
    </div>
  </div>
</template>
```

### 样式要点（`<style scoped>`）

- 默认进度条细线 4px，track 自身即可作为容器。
- 拖动时计算 `progressPercent = (currentPlayTime / max(duration, 1)) * 100`；点击 / 拖动时根据 `clientX` 反算时间，调用 `emit('seek', event)`。
- 中央播放按钮维持 `linear-gradient(135deg, var(--colorCureidol), var(--colorCurekyunkyun))`、`shadow-[0_12px_28px_rgba(237,45,122,0.34)]`、`border: none`。

### 兼容性

- `playbackRateDisplay`、`playbackRate`、`playback-rate-change`、`volume`、`volume-input`、`volume-change` 等 prop / emit 暂时保留（不绑定 UI），方便后续通过快捷键回接。

## Acceptance Criteria

- [ ] 默认进度条为细线 4px；hover 状态渐变 6px 并显示 Thumb。
- [ ] 拖动 / 点击进度条可改变 `currentPlayTime`。
- [ ] 中央播放按钮渐变色不变；上一首 / 下一首正确禁用。
- [ ] shuffle / repeat 占位按钮存在，点击不报错。
- [ ] 不再渲染 `1.0x` 速率按钮与对应 Popover。
- [ ] BottomPlayerBar 与 NowPlayingOverlay 中均能正确渲染，不出现布局抖动。
- [ ] `pnpm --filter @okashi/desktop build` 通过。
