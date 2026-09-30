# 执行计划：C2 视频媒体服务与内置播放能力

> 契约来源：父 `design.md` §4.5 / §4.6（冻结）。局部设计：本任务 `design.md`。
> 可与 C1 并行。自测数据：手工插一条 `song_state`（`media_kind='video'`）指向真实 `.mkv` / `.ass`。

## 阶段 0：服务端（可在 C1 之前完成）

- [ ] `main/services/fileResolver.ts`：
  - 加 `resolveVideoPath(dbPath, songId)`（带 `media_kind='video'` 条件 + 与既有同形的内存缓存 + 在 `clearPathCaches()` 里清）；
  - **给 `resolveAudioPath` 加 `AND media_kind <> 'video'`**（防止把 `.mkv` 当音频源给 `<audio>`）；
  - 加 `getVideoMimeType(filePath)`（不复用音频那个）。
- [ ] `main/handlers/mediaHandlers.ts`：加 `handleVideoPathRequest` / `handleVideoFileRequest`，结构照抄 `handleAudioFileRequest`（Range / 206 / `Accept-Ranges` / `createReadStream`）。
- [ ] `main/server/apiServer.ts`：分派链紧挨既有音频端点处注册两个新端点；`main/index.ts` 补依赖注入。
- [ ] 验证（先手工插一行 `song_state` 或等 C1，两者取其一）：
  ```bash
  curl -s -D - -o /dev/null -H "Range: bytes=0-" "http://localhost:3001/api/video-file?songId=<视频songId>"
  # 期望 206 + Content-Range + Accept-Ranges: bytes + Content-Type: video/x-matroska
  curl -s -o /dev/null -w '%{http_code}\n' "http://localhost:3001/api/video-file?songId=<音频songId>"   # 期望 404
  ```
- [ ] **回滚点 A**：纯新增端点，回滚无数据影响。

## 阶段 1：渲染侧单例播放器（不接线）

- [ ] `renderer/utils/mediaUrl.ts`：`getSongVideoUrl(songId)`（唯一拼接点）。
- [ ] `renderer/composables/useVideoPlayer.ts`：按本任务 `design.md` §2 实现模块级状态 + `attach/detach` owner 状态机 + `playVideoLine` 时序（4 处世代判定 + 互斥在第一个 `await` 之前 + `nextTick` + `pendingTarget`）。
- [ ] `loadedmetadata` → `PUT /api/song-duration`（与 `useAudioPlayer` 同形）；`error` → 置 `videoDecodeFailed` + `videoError`（**不用 `canPlayType`**）。
- [ ] `pauseVideo()` / `stopVideo()` / `toggleVideo()` / `seekVideo()`。
- [ ] 验证：`pnpm --filter @okashi/desktop build`（`typecheck` 不查 `.vue`，但 composable 会被查）。

## 阶段 2：互斥接线（组合根）

- [ ] `App.vue`：装配 `useVideoPlayer`（注入 `stopOtherPlayback` 与 `resolveVideoUrl`）。
- [ ] 四路互斥矩阵逐格接线（本任务 `design.md` §3）：三路音频的 `stopOtherPlayback` 各加 `video.pauseVideo()`；视频的 `stopOtherPlayback` 调三路停止函数；补主音频的「被外部暂停」出口。
- [ ] **接线必须在第一个 `await` 之前**（沿用 ADR-0026 的纪律）。
- [ ] 验证（CDP）：给 `HTMLMediaElement.prototype.play/pause` 打点，断言
  - 播视频后：主 `<audio>`、两个 `new Audio()` 实例的 `paused` 均为 `true`；
  - 触发一次音频单句试听：`video.paused === true`。
- [ ] **回滚点 B**：纯接线，回滚无数据影响。

## 阶段 3：临时宿主自测 + 降级路径

- [ ] 在 C3 的组件就绪前，用一个**临时最小宿主**（能渲染 `<video :src>` 并调 `attach/detach` 的极简 div，自测后删除）验证：
  - AC3 实机可播（**去掉 `--disable-gpu`**）：真实 `.mkv` 有画面有声音、`currentTime` 推进、`seek` 生效；
  - AC4 降级：把 `.ass` 伪造成视频条目 → `videoDecodeFailed === true` 且错误文案可见；
  - AC6 世代号：连续两次 `playVideoLine` → 最终状态属于第二次、无 interrupted 错误提示；
  - AC7 时长回写：`song_state.duration_sec` 更新。
- [ ] 删除临时宿主（**不得**留在仓库里；C3 才是正式宿主）。

## 阶段 4：文档

- [ ] `docs/adr/0028-*`：视频直放不转码 —— 写清三源实测对照表、画质校验方法（与 `ffmpeg signalstats` 比对）、`canPlayType` 不可作判据、AC-3 不可解、PGS 不暴露、依赖平台解码的四条附带事实，以及被否决的替代方案（转码缓存 / mpv 外部播放器 / 只支持 mp4）。
- [ ] `change-log/0.29.0.md` 的「已知遗留」一节里补 K1（平台解码）与 K2（AC-3）。

## 回滚点

| 位置 | 回滚方式 |
| --- | --- |
| 阶段 0 | 删两个端点与两个 helper（纯新增） |
| 阶段 1–2 | 回滚 `useVideoPlayer.ts` 与 `App.vue` 接线（无数据影响） |
| 阶段 3 | 删除临时宿主（必须做，否则留垃圾） |

## 提交前自查

- [ ] `pnpm-lock.yaml` 无 diff（未引入依赖）。
- [ ] `mainWindow.ts` 的 `webPreferences` 无 diff（未改安全配置）。
- [ ] 全仓 grep `canPlayType` 只应出现在注释或探针脚本里，不得出现在判定逻辑中。
- [ ] 全仓 grep `audio-file` 的拼接点仍只有 `utils/audioUrl.ts` 一处；`video-file` 只在 `utils/mediaUrl.ts` 一处。
