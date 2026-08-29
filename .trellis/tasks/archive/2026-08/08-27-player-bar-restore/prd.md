# 底部播放栏控件补全

父任务：`08-27-desktop-ui-restraint`。依赖：子任务 A 完成（使用新 `--ok-*` token）。

## Goal

修复底部播放栏的样式异常并找回上一次重构（34ea8b9）中被删除的倍速与音量控件，恢复完整桌面播放器控制集，同时把播放栏视觉纳入新设计系统。

## Requirements

- **恢复倍速控件**：位于按钮行（上一首左侧）。沿用被删除前的交互形态——药丸按钮显示 `{{ rate }}x`，点击向上弹出 Popover（竖向滑杆 0.5–2.0、step 0.1，顶部显示当前值），按钮上滚轮 ±0.1 调速，范围钳制 0.5–2.0。
- **恢复音量控件**：位于按钮行（下一首右侧）。图标按钮（按音量切换 `VolumeX/Volume1/Volume2` 三态），点击向上弹出 Popover（竖向滑杆 0–1、step 0.01，顶部显示百分比），滚轮 ±0.05。
- Popover 支持点击外部关闭与 Esc 关闭（恢复 34ea8b9 删除的 document 监听注册/注销逻辑）。
- **移除游离的 `0:00` 浮动时间**（`PlayerControls.vue` L65 的 `__floating-time`）——它与进度条行时间标签重复。
- **播放栏与控件样式全面套用新 token**：播放键从粉→紫渐变 + 发光改为 `--ok-cta` 亮面圆键（图标 `--ok-on-cta`）；进度条填充从渐变改为 `--ok-accent-text` 单色；其余圆形控件用 `--ok-text-secondary` 图标 + hover 洗层。
- **播放栏右侧新增队列图标按钮**（`ListMusic`，Lucide）：本任务只负责按钮、`isQueuePanelOpen` prop 与 `toggle-queue-panel` emit 的接线；面板本体归子任务 C。按钮在面板打开时呈激活态（`--ok-accent-wash` 底 + `--ok-accent-text` 图标）。
- 状态管线不动：`useAudioPlayer` 的 volume/playbackRate 管线已存在，复用 `onVolumeChange/onPlaybackRateChange`（注意其为 input 事件形态）或 `setVolume/setPlaybackRate` 数值形态。

## Acceptance Criteria

- [ ] 倍速：按钮显示当前倍率；点击弹竖向滑杆可拖调；滚轮 ±0.1；边界钳制 0.5/2.0；音频实际倍率变化。
- [ ] 音量：图标三态随音量切换；滑杆可拖调；滚轮 ±0.05；边界 0/1；音频实际音量变化。
- [ ] 两个 Popover：点击外部关闭、Esc 关闭、同时只开一个。
- [ ] 界面上不再有游离 `0:00`；进度条行时间标签正常。
- [ ] 播放键为无渐变亮面圆键；整栏无渐变无发光，符合新 token。
- [ ] 队列图标存在于播放栏右侧，点击发出 `toggle-queue-panel`，激活态样式正确（面板本体此时可不出现，由子任务 C 接续）。
- [ ] `pnpm --filter @okashi/desktop build` 通过；播放/暂停、上下首、进度拖拽、歌词联动回归正常。

## Out of Scope

- 队列面板本体（子任务 C）。
- 随机播放/单曲循环按钮的占位逻辑实装（维持现状，不在本次需求内）。
