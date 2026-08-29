# Implement — PlayerControls 控件 UI 重构

## 执行清单

1. 编辑 `apps/desktop/src/renderer/components/PlayerControls.vue`
   - 重写 `<template>`：引入 `Shuffle`、`Repeat`、`ChevronDown` 之外，移除 `PlaybackRate` 相关 DOM。
   - 用 track + fill + thumb 自定义进度条。
   - `<script setup>`：
     - 移除 `playbackRateControlRef`、`isPlaybackRatePopoverVisible`、`togglePlaybackRatePopover`、`onPlaybackRateWheel`。
     - 保留 `playbackRateDisplay`、`playbackRate`、`playback-rate-change`、`volume`、`volume-input`、`volume-change` props/emits，逻辑仅保留至变量不再使用 UI 元素。
     - 进度条事件：onTrackPointerDown / onTrackPointerMove / onTrackPointerUp。
   - `<style scoped>`：添加 track、fill、thumb 样式 + hover/drag 状态。

2. 编辑 `apps/desktop/src/renderer/App.vue`
   - 如果还在使用 `setVolume` / `setPlaybackRate` 通过 PlayerControls，请确认改由快捷键 / BottomPlayerBar 直接调用 composable。

3. 验证
   - `pnpm --filter @okashi/desktop build` 通过。
   - playwright-electron MCP 验证：
     - 进度条默认细线，hover 后变粗并出现 Thumb。
     - 点击 / 拖动 Thumb 后实际播放位置随之调整。
     - shuffle / repeat 单击不报错。
     - 中央播放按钮维持渐变。

4. 提交
   - commit message: `refactor(desktop): PlayerControls 重构为顶栏进度条 + 中部图标栏（去 1.0x Popover）`

## 验证命令

```bash
pnpm --filter @okashi/desktop build
```

## 回滚点

- revert 对应 commit，PlayerControls 与 App.vue 同时回滚。
