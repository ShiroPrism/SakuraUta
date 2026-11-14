# 根因与方案证据（视频播放表面，0.70.0）

## 1. 视频命中行抢占全局播放

- `App.vue` 的 `selectSearchHit` 视频分支调用 `video.previewVideoLine`。
- 旧 `useVideoPlayer.previewVideoLine` 与 `playVideoLine` 共用 `startVideoPlayback`，并写 `currentVideoHit` / `videoCurrentTime`；底栏 `currentMediaIsVideo` 只判 `!audio.currentPlayingHit && video.currentVideoSongId`，于是落点即变成全局媒体。
- 音频侧影子播放只写自己的实例、不碰全局身份，所以音频命中行不会抢底栏。
- 结论：试听必须有独立的会话状态，不能复用全局身份（ADR-0061 决策 2）。

## 2. 舞台固定高度 + 内部黑边

- `VideoPlaybackPanel.vue`：舞台 `h-[56%]`、`<video class="max-h-full max-w-full object-contain">`。
- 盒子比例固定、素材比例可变：竖屏（9:16）与超宽（>16:9）都会在盒内补黑边；窗口变化只改变盒子尺寸，不按素材比例重新分配。
- 结论：盒子尺寸必须由「可用区域 + 素材宽高比」计算，`object-contain` 只作为首帧兜底（ADR-0061 决策 3）。

## 3. 开关全屏面板重载 / 丢时间轴

- 两个宿主各渲染一份 `<video>`；`attachVideoElement` / `detachVideoElement` 交换 owner。
- `detachVideoElement`：`removeElementListeners` + `pause()` + `removeAttribute('src')` + `load()` + `videoCurrentTime = 0`。
- 面板打开时搜索页 `canHost: false` → 卸载 `<video>` 并显示「在此播放」；面板关闭再反向重建。
- 因此每次开关面板都是「销毁元素 → 新元素从零跑载入算法 → 等元数据 → seek」，表现为黑屏与偶发 0 秒起点。

## 4. DOM 搬运实测（关键可行性）

Playwright Chromium 对一个正在播放的 `<video>` 执行 `appendChild` 到另一个容器：

- `currentTime` 连续：5.693 → 6.496s；
- `paused` 保持 `false`，`readyState` / `networkState` 不变；
- 事件捕获无 `emptied` / `loadstart` / `pause`。

结论：单元素 + 舞台插槽搬运是安全的（ADR-0061 决策 1）。

## 5. 自测发现的回填 bug（同源起播时长 0）

- 试听已把 `activeVideoUrl` 指向该视频；「入队播放」同源 → 不重设 `src` → 元素不重跑载入算法 → 不再发 `loadedmetadata`。
- 试听期间 `handleElementLoadedMetadata` 刻意不写全局 `videoDuration`（底栏应显示挂起的全局视频）。
- 于是全局 `videoDuration` 停在 0：底栏总时长 `0:00`、进度条 `max=0`、fill 不移动；元素自身 `duration` 正常（实测 1421.984s）。
- 修复：`captureLoadedMetadata(element)` 在 `loadedmetadata`、同源全局起播、恢复挂起全局源的两条分支各调用一次；试听期间仍不覆盖全局时长。
- 实测：试听 `@2:09` → 入队播放 → 底栏 `2:10 / 23:41`，`aria-valuemax=1421.984`，fill 10.83% → 10.94%；直接入队同样 `2:11 / 23:41`。

## 参考

- `docs/adr/0061-video-playing-surface-single-element.md`
- `change-log/0.70.0.md`
- `apps/desktop/src/renderer/composables/useVideoPlayer.ts`
- `apps/desktop/src/renderer/components/VideoPlaybackPanel.vue`
- `apps/desktop/src/renderer/utils/videoStageBox.ts`
