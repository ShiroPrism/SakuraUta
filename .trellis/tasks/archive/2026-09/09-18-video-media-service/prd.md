# C2 · 视频媒体服务与内置播放能力

> Trellis 子任务：`.trellis/tasks/09-18-video-media-service`
> 父任务：`.trellis/tasks/09-18-subtitle-video-support`
> 复杂度：复杂（`prd.md` + `design.md` + `implement.md`）
> **契约来源**：父 `design.md` §2.5–§2.7 / §4.5 / §4.6（冻结）。
> 前置：只依赖「给定 `songId` 能解析出视频路径」与「设置项有 `videoDirs`」两件事 → **可与 C1 并行**。C1 未落地前，用一条手工插入的 `song_state` 行（`media_kind='video'`）做自测。

## Goal

让应用能就地播放本地视频文件：主进程按 Range 提供视频流，渲染进程有一个遵守 ADR-0026 播放互斥的内置视频播放器，解码失败时给用户明确反馈而不是静默失败。

## Requirements

### R1 服务端：视频流端点
- R1.1 `GET /api/video-file?songId=`：与既有 `/api/audio-file`（`main/handlers/mediaHandlers.ts:31`）**同形状** —— 支持 `Range`（`206` + `Content-Range` + `Accept-Ranges`）、无 Range 时 `200` + `Content-Length`、用 `createReadStream` 流式响应。
- R1.2 `GET /api/video-path?songId=`：返回 `{ videoPath }`（调试用），与 `/api/audio-path` 同形。
- R1.3 MIME 按扩展名：`.mkv → video/x-matroska`、`.mp4 → video/mp4`、`.webm → video/webm`；未知扩展名 → `application/octet-stream`。**不得**复用 `getAudioMimeType`（它对 `.mkv` 会返回 `application/octet-stream`）。
- R1.4 解析视频路径：`resolveVideoPath(dbPath, songId)` 只对**视频条目**生效 —— 查 `song_state` 的 `audio_path`（父 `design.md` §2.2 的语义重载：视频条目下它存视频路径）+ `media_kind='video'`。对音频 `songId` 调该端点必须 **404**，不得把音频文件当视频返回。
- R1.5 路由注册位置与既有端点一致（`main/server/apiServer.ts` 的分派链 + `main/index.ts` 的依赖注入形状）。
- R1.6 播放互斥需要的 `pauseVideo()` 必须能被主进程之外的约定方调用（即渲染侧的播放器暴露它，见 R3）。

### R2 渲染侧 URL 规则
- R2.1 新增 `renderer/utils/mediaUrl.ts` 的 `getSongVideoUrl(songId)`，形状与 `utils/audioUrl.ts` 的 `getSongAudioUrl` 一致（唯一拼接点，禁止第二处手写 `localhost:3001`）。
- R2.2 不新增自定义协议、不改 `webPreferences`、不动 `apiServer` 的 CORS 白名单（父 `design.md` §2.6）。

### R3 渲染侧播放器（`useVideoPlayer`）
- R3.1 模块级单例状态（与 `useLibraryRevision` 同形的模块级 `ref` 模式）：持有 `videoElement`、`currentVideoHit`（`{songId, time}`，与音频侧 `currentPlayingHit` 同形）、派生 `currentVideoSongId`、`isVideoPlaying`、`videoCurrentTime`、`videoDuration`、`videoError`、`videoDecodeFailed`。
- R3.2 宿主注册协议：宿主组件挂载时 `attachVideoElement(el)` 成为 owner；卸载时 `detachVideoElement(el)`。**同一时刻只有一个 owner**：新 owner 注册时必须让旧 owner `pause()`。
- R3.3 `playVideoLine(songId, time)`：设目标源 → 就绪后 `currentTime = time` → `play()`。**必须**在第一个 `await` **之前**调用互斥（`stopOtherPlayback()`，与 `useAudioPlayer.playResult:93` 同形）。
- R3.4 **世代号**：`videoPlayGeneration`，跨挂起点后写任何播放状态前必须判自己是否仍是最新请求（理由与 ADR-0026 一致：陈旧请求会写回旧 `currentTime`，且其 `AbortError` 会被误报成「播放失败: The play() request was interrupted by a new load request.」）。
- R3.5 `pauseVideo()` / `stopVideo()`：前者只暂停，后者清源与状态。二者都必须让 `stopOtherPlayback` 可被注入（组合根接线）。
- R3.6 `videoDecodeFailed` 的判据**只能是真实 `error` 事件**（`MediaError.code`/`message`），**不得**用 `canPlayType`（父 `design.md` §2.5 的第 1 条：mkv 返 `"maybe"`、`codecs="hvc1"` 返空串，而实际都能播）。
- R3.7 `loadedmetadata` 后按既有约定回写时长：`PUT /api/song-duration`（与 `useAudioPlayer` 同形），使底栏进度可用。
- R3.8 owner 卸载（组件被销毁）时：停止视频并清 `videoCurrentTime`，但**保留** `currentVideoHit`（全局播放器的「当前媒体」仍是它，底栏仍显示，队列游标仍能对齐）；不自动恢复播放（与「单句播放播完不自动恢复」的既定风格一致）。

### R4 播放互斥：三路扩到四路
- R4.1 组合根（`App.vue`）接线：三路音频各自的 `stopOtherPlayback` 增加 `video.pauseVideo()`；视频的 `stopOtherPlayback` 调用三路的停止函数。
- R4.2 视频开始播放 → 主 `<audio>`、影子实例一（搜索/歌词单句）、影子实例二（五十音单句）**全部静默**。
- R4.3 任一路音频开始播放 → 视频暂停。
- R4.4 互斥调用必须都在**第一个 `await` 之前**（同步段），否则会出现「两个都在响」。

### R5 与播放队列 / 底栏的接口（只提供能力，接线在 C3）
- R5.1 暴露 `currentVideoHit`（+ 派生 `currentVideoSongId`）/ `isVideoPlaying` / `videoCurrentTime` / `videoDuration`，使 C3 能让底栏播放条、播放队列的游标重对齐与全屏面板读到视频状态。**`currentVideoHit` 与音频的 `currentPlayingHit` 必须能被上层统一成「当前播放的命中」**（C3 用一个 computed 合并），这样队列的 `getPlayingHit` 与游标逻辑不必区分媒体类型。
- R5.2 `playVideoLine` 是「视频模式的全局播放」的播放动作；**是否**装队列、是否开面板由 C3 的调用点决定，本任务不做业务判断。

## Acceptance Criteria

- [ ] AC1 端点：`curl -I -H "Range: bytes=0-" "http://localhost:3001/api/video-file?songId=<视频songId>"` → `206` + `Content-Range: bytes 0-<n-1>/<n>` + `Accept-Ranges: bytes` + `Content-Type: video/x-matroska`。
- [ ] AC2 端点边界：不存在的 `songId` → `404`；**音频** `songId` 传给 `/api/video-file` → `404`（不得返回音频内容）。
- [ ] AC3 实机可播（去掉 `--disable-gpu` 启动 dev）：真实 `.mkv`（HEVC Main10 + FLAC）有画面、有声音、`currentTime` 推进、`seek` 到任意位置生效。
- [ ] AC4 降级可观测：构造一个解不了的源（例如把 `.ass` 文件伪造成视频条目）→ `videoDecodeFailed === true` 且界面显示明确错误文案，**不是**空白画面或无限转圈。
- [ ] AC5 互斥（四路）：视频播放中，给 `HTMLMediaElement.prototype.play/pause` 打点验证 —— 主 `<audio>` 与两个 `new Audio()` 实例均处于暂停；随后触发一次音频单句试听 → 视频 `paused === true`。
- [ ] AC6 世代号：连续快速点两个不同视频条目的命中行 → 最终 `currentVideoSongId` 是第二个、`currentTime` 落在第二个的目标位置，且**不出现**「play() request was interrupted」类错误提示。
- [ ] AC7 时长回写：视频 `loadedmetadata` 后 `song_state.duration_sec` 被更新为该视频时长，底栏进度条比例正确。
- [ ] AC8 宿主切换：搜索页右栏的实例在播 → 打开全屏面板 → 只有面板实例在播（搜索页实例已暂停）；关闭面板 → 视频停止、`currentVideoSongId` 仍保留、无错误提示弹出。
- [ ] AC9 门禁：`pnpm --filter @okashi/desktop build` + `pnpm typecheck` 通过；改 `main/**` 后重启 dev 复验。
- [ ] AC10 文档：新增 **ADR-0028**（视频直放不转码 + 依赖平台解码 + 降级策略），把实测证据（三源对照表）与「`canPlayType` 不可作判据」写进去。

## 红线

1. 不得引入 ffmpeg / 转码 / 重封装 / 视频缓存。
2. 不得使用 `canPlayType` 做降级判定。
3. 不得新增自定义协议或改 `webPreferences`。
4. 不得在视频元素上做 CSS 裁切（`object-fit: cover` 之类）—— 组件层要求是「按原始比例完整播放」，本任务只负责让元素可用，尺寸规则在 C3。
5. 不得让 `playVideoLine` 绕过互斥或在 `await` 之后才调互斥。

## Notes

- 实测环境是 AMD 集显（HEVC Main10 硬解，`powerEfficient=true`）。换机器可能播不了 → 这是 K1，降级提示是本次唯一的兜底手段。
- 容器内的 AC-3 音轨解不了（`decodingInfo.supported=false`），且 Chromium 无音轨切换 API → 不切轨，依赖容器 `default=1`（K2）。本片默认音轨是 FLAC，正常。
- 容器内的 PGS 内嵌字幕不暴露为文本轨（`textTracks.length = 0`），`<video>` 不渲染它 —— 与「只用外挂字幕」一致，无需处置。
- 自测时若 C1 尚未落地，可手工插一条 `song_state`（`media_kind='video'`、`audio_path` 指向真实 `.mkv`、`lrc_path` 指向真实 `.ass`）来独立验证本任务。
