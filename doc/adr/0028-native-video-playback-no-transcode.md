# ADR-0028: 视频直接原生播放——不转码、不重封装、不引入 ffmpeg

- **状态**：accepted（2026-09-18）
- **相关**：ADR-0026（播放互斥与世代号）、ADR-0005（原生模块去重编译化）、`09-18-video-media-service`
- **前置事实**：2026-09-18 用项目自带 `electron@42.8.0`（Chromium 148）做的实测

## 背景

要播放的测试视频是 BDRip `.mkv`：**HEVC Main 10**（`yuv420p10le`，1920×1080，23.976fps）+ **FLAC 24bit** 默认音轨 + 2 条 AC-3 评论音轨 + 内嵌 PGS 图形字幕。

Chromium 对 Matroska 容器、HEVC、FLAC 的支持在传统认知里都很差，「Electron 放不了 mkv」是一条几乎被当成常识的判断。因此原计划是要引入 ffmpeg 做「重封装 / 转码 + 缓存」，代价是：首次点击等待、磁盘缓存预算、把 ffmpeg 二进制打进发行版（本机 PATH 上虽有一个 5.1.2，但那是开发机的资产，不是应用资产）、以及一条新的失败模式。

在动手之前做了一次实测，结论**推翻了上述预设**。

## 实测证据

探针：`http.createServer`（绑 127.0.0.1，支持 Range）+ `electron.exe` 加载页面，对三个源串行测 8 秒。

| 源 | `loadedmetadata` | 分辨率 | duration | `error` | 解出帧数（期望 ≈191.8） |
| --- | --- | --- | --- | --- | --- |
| 原 `.mkv`（`video/x-matroska`） | ✅ | 1920×1080 | 1421.984 s | `null` | 191（0 丢帧） |
| `-c:v copy` 重封装的 `.mp4`（HEVC + AAC） | ✅ | 1920×1080 | 20.361 s | `null` | 191 |
| `libx264` 转码的 `.mp4`（H.264 + AAC） | ✅ | 1920×1080 | 20.020 s | `null` | 195 |

- **画面正确性**：对 canvas 采样亮度与 `ffmpeg signalstats` 解同一文件的结果比对，误差 **<1%**（源片头 0–9s 的真实亮度变化被完整复现）→ 是**真实解码**，不是黑屏或乱码。
- `navigator.mediaCapabilities.decodingInfo()` 对 HEVC 1080p 报 `supported=true, smooth=true, powerEfficient=true` → 走**平台硬解**（本机为 AMD 集显，驱动 `31.0.14057.5006`）。
- 加不加 `--enable-features=PlatformHEVCDecoderSupport` 结果一致 → 该开关在此环境无功能影响。
- HTTP 侧：整个播放只发 3 个 Range 请求，**全部是 206**（`bytes=0-`、`bytes=<近尾部>-` 用于读 mkv Cues、`bytes=<偏移>-`）。

## 决策

**视频直放原文件**：渲染进程用原生 `<video>` 播放 `/api/video-file` 提供的字节流，主进程只做「按 Range 流式送文件」，**不转码、不重封装、不生成任何视频缓存、不引入 ffmpeg 依赖**。

## 四条必须记住的附带事实

1. **`canPlayType` 在这条链路上不可作判据**：`video/x-matroska` 只返 `"maybe"`；`video/mp4; codecs="hvc1"` 返**空串**；而两者实际都能播。→ 降级判定**只能**依据真实的 `error` 事件（`MediaError.code` / `message`）。
2. **AC-3 解不了**（`canPlayType('audio/ac3')` 为空、`decodingInfo.supported=false`），且 **Chromium 不提供音轨切换 API**（`audioTracks` 不存在）。本片的默认音轨是 FLAC（`default=1`）所以正常；一旦落到评论轨（AC-3）就会静音且无法在应用内自救。→ 不做音轨切换，依赖容器 `default` 标记。
3. **内嵌 PGS 字幕不暴露为文本轨**（`textTracks.length = 0`），`<video>` 不渲染它。→ 与「只支持外挂 ASS/SRT」的产品口径一致，无需处置。
4. **结论依赖平台解码器**：`powerEfficient=true` 说明是硬解路径。换一台没有 HEVC 解码能力的机器（或带 `--disable-gpu` 启动）可能直接播不了。

## 被否决的替代方案

| 方案 | 否决理由 |
| --- | --- |
| ffmpeg 重封装 / 转码 + 落盘缓存 | 实测证明不必要；一旦引入就要付出「首次等待 + 磁盘预算 + 打包 ffmpeg 二进制 + 新的失败模式」四笔账 |
| 内嵌 mpv / libmpv 外部播放器 | 播放能力最强，但要么是独立窗口（与「右侧组件内播放」的产品要求冲突），要么要用原生窗口嵌入（`--wid`）到 Web 布局里 —— 复杂度与收益严重不匹配 |
| 只支持浏览器原生可播的 mp4/webm | 等于直接放弃用户给的测试数据（HEVC/MKV BDRip） |
| `ffmpeg.wasm` + MSE | 1080p HEVC 软解在 WASM 里不现实 |

## 后果

- **正面**：零新增依赖、零磁盘缓存、零等待；与既有 `/api/audio-file` 的 Range 流式约定完全同构；播放互斥只是「第四路」而不是新体系。
- **负面（已知遗留，写进 change-log 0.29.0）**：
  1. 无 HEVC 解码能力的机器只能得到一条明确的错误提示（本期的唯一兜底）。
  2. AC-3 音轨不可解 + 无法切轨。
  3. 验证视频播放时**必须去掉** `--disable-gpu`（开发机 `pnpm dev:desktop` 的既有启动参数带这个开关），否则可能误判成「播不了」。
- **未来若真需要转码**：本 ADR 的「不引入 ffmpeg」结论随之作废，届时需要新 ADR 记录「转码产物的缓存位置、失效策略与打包方式」。
