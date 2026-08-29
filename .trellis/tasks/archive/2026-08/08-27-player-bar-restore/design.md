# 技术设计：底部播放栏控件补全（子任务 B）

## 边界

- 文件范围：`PlayerControls.vue`、`BottomPlayerBar.vue`、`App.vue`（仅播放栏相关接线）。
- 前提：子任务 A 已完成，新 `--ok-*` token 与动效变量可用。
- 不碰：队列面板本体（C）、`useAudioPlayer` 状态管线（已具备，直接复用）。

## 参考实现来源

`git show 34ea8b9` 中被删除的旧实现（恢复对象）：

- 倍速：药丸按钮 `min-w-[52px]` 显示 `1.0x`；Popover `absolute bottom-[calc(100%+10px)]`，顶部速率文本 + 110px 原生 range 旋转 -90° 的竖向滑杆；`onPlaybackRateWheel` ±0.1 钳制 0.5–2.0。
- 音量：46×46 圆形图标按钮，`VolumeX/Volume1/Volume2` 三态；Popover 顶部百分比 + 同构竖向滑杆（0–1、step 0.01）；`onVolumeWheel` ±0.05。
- 脚本：`isVolumePopoverVisible/isPlaybackRatePopoverVisible`、组件 ref、`closePopovers`、document `pointerdown` 点击外部关闭、`Escape` 关闭、挂载/卸载监听。

恢复时不得原样照抄旧样式：颜色一律走新 token，`accent-[#4060ef]` 等旧色替换为 `--ok-accent-text`/`--ok-accent`，圆角/边框走 `--ok-border`/`--ok-radius`，过渡时长用 `--ok-motion-base`。

## 布局

按钮行从左到右：`[倍速] [随机] [上一首] [播放 54×54] [下一首] [单曲循环] [音量]`。
底部栏右侧占位（BottomPlayerBar L53-55）→ 队列图标按钮（`ListMusic`）。

## PlayerControls 变更

- 模板：
  - 删除 `__floating-time` span（L65）及其样式（L329-337）。
  - 按钮行加入倍速按钮 + Popover、音量按钮 + Popover（恢复结构，样式新做）。
  - 播放键：去渐变去发光 → 背景 `--ok-cta`、图标 `--ok-on-cta`、hover 亮度提升；尺寸维持 54×54 圆形。
  - 进度条填充：渐变 → `--ok-accent-text` 单色；track 用 `--ok-surface-3`。
- 脚本：恢复 popover 可见性状态、外部点击与 Esc 监听（Esc 处理保持简单：一次 Esc 同时关闭所有打开的 popover，不做层级裁决）；事件走已有 `onPlaybackRateChange/onVolumeChange`（input 事件形态）或 `setPlaybackRate/setVolume`（数值形态），以管线现状为准。
- Props/emits 现有保留项不删。

## BottomPlayerBar 变更

- 右侧占位 → `ListMusic` 图标按钮：
  - prop：`isQueuePanelOpen: boolean`；emit：`toggle-queue-panel`。
  - 样式：40×40 圆形图标按钮；默认 `--ok-text-secondary`；hover 洗层；打开时 `--ok-accent-wash` 底 + `--ok-accent-text` 图标；`aria-pressed` 绑定开关态；`aria-label="播放队列"`。
- 封面/标题区、`toggle-now-playing` 逻辑不动。

## App.vue 接线

- 新增 `isQueuePanelOpen = ref(false)` 与 toggle 处理；传给 BottomPlayerBar（面板本体由 C 消费该状态）。
- rate/volume 的既有 props/事件接线保持不变。

## 验证要点

- 倍速/音量实际作用于 `<audio>`（听感 + `audio.playbackRate/volume` 值断言可走 browser_evaluate）。
- Popover：点外关闭、Esc 关闭、两个不同时展开（打开其一时关闭另一个）。
- 滚轮调节仅在按钮/弹层范围内生效，不干扰页面滚动。
- 歌词联动、进度拖拽、上下首回归。
