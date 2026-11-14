# 视频播放表面单元素化、局部试听与真实比例舞台

## Goal

修复三个用户可感知的视频播放问题，并补齐 0.70.0 自测发现的时长回归：

1. 点搜索结果里的视频命中行会**直接变成全局播放**（底栏被切成该视频），与音频命中行的局部试听不一致。
2. 视频舞台**固定高度 + `object-contain`**，盒子与素材比例不一致时内部补黑边，窗口变化也不重新分配空间。
3. 搜索页右栏与全屏播放面板**各渲染一份 `<video>`**，开关面板时元素被销毁重建、清源、`currentTime` 归零：黑屏一会儿、偶尔从头播。

## 背景 / 复现

- **问题 1**：`App.vue` 的视频命中分支调用 `previewVideoLine`，而它与 `playVideoLine` 共用 `currentVideoHit` / `videoCurrentTime`，落点即把「当前媒体」改成该视频。
- **问题 2**：`VideoPlaybackPanel.vue` 舞台是 `h-[56%]`，`<video>` 为 `max-h-full max-w-full object-contain`；竖屏 / 超宽素材必有内部留白。
- **问题 3**：两个宿主各渲染 `<video>`，通过 `attachVideoElement` / `detachVideoElement` 交换 owner；detach 会 `pause()` + `removeAttribute('src')` + `load()` + `videoCurrentTime = 0`。面板打开时搜索页 `canHost: false` 卸载元素，关闭后再重建。
- **实测**：`appendChild` 搬运正在播放的 `<video>` 不会重置 `currentTime` / `paused` / `readyState`，也不触发 `emptied` / `loadstart` / `pause`（Playwright Chromium：5.693 → 6.496s）。

## Requirements

### R1 局部试听不抢全局媒体

- 视频命中行 = 只播该句并自停，**不写** `currentVideoHit` / `videoCurrentTime` / `videoDuration`。
- 开始试听时挂起全局视频（暂停、保留位置/时长）；底栏继续显示原全局媒体。
- 结束出口：离开搜索页 / 打开全屏面板 / 选中音频命中 / 试听起播失败；恢复全局源与位置但**保持暂停**。
- 互斥：试听只暂停别路、**不清音频身份**（`silenceOtherPlayback`）；全局起播才清。

### R2 舞台真实比例

- 舞台盒 = 可用宽度 × 素材宽高比；高度超过可用高度 56% 时压到上限、宽度反算。
- 比例未知按 16:9 兜底；窗口 / 面板尺寸变化由 `ResizeObserver` 重算；盒子内部零留白。
- 56% 上限保留（字幕区可见行数）。

### R3 单元素常驻

- 全应用只有一个由 `useVideoPlayer` 创建的 `<video>`；无舞台时停在离屏 Dock（保持连接）。
- 宿主只注册舞台插槽（全屏面板 2 > 搜索页 1）；换宿主只 `appendChild`，不重建、不清源、不重置进度。
- 搜索页 KeepAlive：`onDeactivated` 注销、`onActivated` 重新注册。
- 删除 `canHost` / `attach/detach` / 「在此播放」占位。

### R4 同源起播补时长（自测回归）

- 试听 → 入队播放常常同源，不再触发 `loadedmetadata`；全局 `videoDuration` 必须由 `captureLoadedMetadata` 在同源起播 / 恢复全局源时补一次，否则底栏总时长 0:00、进度条 `max=0`。

## Non-goals

- 不引入 Teleport 搬 `<video>`；不保留双元素方案。
- 不改成按原始像素尺寸渲染；不取消 56% 上限。
- 不改音频 / 影子播放、队列模型、字幕结束时间、分词同步。

## Acceptance Criteria

- [x] 点视频命中行只播该句，底栏媒体不切换；同 key 再点 = 停止。
- [x] 全局视频在搜索页右栏与全屏面板间切换不黑屏、不重载、`currentTime` 连续；关面板回搜索页同样不重载。
- [x] 试听结束时恢复被挂起的全局源与位置（暂停），底栏播放按钮可从原位置续播。
- [x] 16:9 / 竖屏 / 超宽素材舞台盒内部无黑边；窗口缩放重算；比例未知 16:9 兜底。
- [x] 试听 → 入队播放后底栏显示 `当前 / 总时长`，进度条 `aria-valuemax` = 元素 duration 且随播放推进。
- [x] `pnpm --filter @okashi/desktop typecheck` / `test:renderer`（459 tests）/ `check:architecture` / `build` 通过；CDP 实测三条。

## Resolved Decisions

- 问题 1：对齐音频试听（只播一句、播完自停、不写全局身份）。
- 问题 2：真实比例自适应（保留 56% 上限、16:9 兜底）。
- 问题 3：单元素常驻 + 舞台插槽（面板 2 > 搜索页 1）。
- 依赖决策：试听开始时全局视频挂起并保留位置；无舞台时继续播放并停靠 Dock；离开搜索页 / 打开面板 = 结束试听。

## Notes

- 轻量任务：PRD + 根因研究；实现与验证见 `change-log/0.70.0.md`、`docs/adr/0061-video-playing-surface-single-element.md`。
- 版本 0.70.0；main 直开发；归档用 `--skip-branch-validation`。
