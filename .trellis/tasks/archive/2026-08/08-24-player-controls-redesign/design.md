# Design — PlayerControls 控件 UI 重构

## 背景

现有 PlayerControls 用 `1.0x` 速率按钮 + 弹出 Popover 控制播放速率，并保留原生的 `<input type="range">` 进度条。整体与 Spotify / Apple Music 等主流音乐客户端差距较大，需要重构。

## 设计决策

### 1. 顶层结构

```
┌────────────────────────────────────────┐
│ 0:00 ━━━━━━━━●─────────  3:36          │
│                                          │
│ [shuffle] [⏮] [▶] [⏭] [repeat]   2:48    │
└────────────────────────────────────────┘
```

- **Top row**: 左当前时间 + 进度条 + 右总时长。
- **Bottom row**: shuffle / 上一首 / 播放 / 下一首 / repeat / 浮动时间。

### 2. 进度条交互

| 状态 | 高度 | Thumb | 备注 |
|---|---|---|---|
| 默认 | 4px | 不可见 | 完整细线 |
| hover | 6px | 12px 圆形可见 | 仅当鼠标悬停在 track 上 |
| drag / seek | 6px | 14px | `pointerdown` 起，进入中 |
| `prefers-reduced-motion: reduce` | 4px / 6px | 静态 | 不强制禁用 hover |

实现：
- 自己实现 track、fill、thumb 三层 div，不依赖原生 `<input type="range">`。
- 监听 `pointerdown` / `pointermove` / `pointerup` / `pointercancel` 实现点击 / 拖动。
- 传入 `currentPlayTime`、`duration`、`emit('seek', event)` 兼容原 API。

### 3. 中央播放按钮

继承现有 54x54 圆按钮 + 渐变 + 阴影；图标放大至 26px，提升视觉权重。

### 4. shuffle / repeat 占位

两个图标按钮，目前为占位，不绑定事件。点击不应报错，也不修改 prop。

### 5. 1.0x Popover 移除

- 移除 `<div ref="playbackRateControlRef"> ... </div>` 整块。
- 移除 `playbackRateDisplay` / `playbackRate` / `playback-rate-input` / `playback-rate-change` 在 UI 中的使用，但 props 与 emits 仍保留，便于后续通过快捷键接入。

### 6. 兼容性

| 调用方 | 影响 |
|---|---|
| BottomPlayerBar | 通过 :is-... prop 接收现有接口；新增 `isNowPlayingOpen` 不影响 |
| NowPlayingOverlay | 已不直接使用 PlayerControls，需确认 |

## Rollback

仅回滚 PlayerControls.vue 即可，调用方无破坏性变更（emits / props 全部沿用）。
