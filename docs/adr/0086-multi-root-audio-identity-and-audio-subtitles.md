# ADR-0086 — 多扫描根音频身份、跨根借用、目录归属与 WebVTT 音频字幕

- 状态：已接受（2026-12-07）
- 相关：[ADR-0029](./0029-subtitle-ingestion-policy.md)、[ADR-0035](./0035-library-directory-tree-basis.md)、[ADR-0069](./0069-lyrics-source-timeline-editing.md)、[ADR-0079](./0079-suta-lyric-study-bundle.md)、[ADR-0080](./0080-multi-source-suta-netease-and-online-playlist-visibility.md)

## 背景

1. 当用户配置多个平行扫描根且不同根下存在同名学习包时（例如 `F:\Music\ja\Song.suta` 为中日版、`F:\Music\suta-lrc\ja2en\Song.suta` 为日英版），原有本地音频 `songId` 仅取相对根路径，导致后扫描根的条目被误判为重复并静默跳过；同时 [ADR-0035](./0035-library-directory-tree-basis.md) 将本地音频文件夹树归属锚定在 `media_path`，在跨根借用本地音频时会把子库条目归入错位目录。
2. ASMR 音频发行与语音转录广泛使用 `.vtt`（WebVTT）及 `.srt` 字幕（含 `Track01.wav.vtt`、`Track01.ja.vtt` 等命名），但此前音频扫描仅识别 `.lrc`/`.suta`，且字幕管线仅支持 `.ass`/`.srt` 并按 `mediaKind === 'video'` 硬分叉。

## 决策

1. **稳定根作用域音频 `songId`**：
   - 本地扫描得到的音频条目统一采用 `root:<8位rootSha1>/<相对去扩展名路径>` 作为 `songId`，其中 `rootSha1` 对 `path.resolve(root)`（正斜杠、去尾斜杠、NFC、Windows 下小写）计算 SHA-1 取前 8 位十六进制。
   - 不同扫描根下的同名文件拥有独立 `songId` 并独立入库，增删或重排配置根顺序不改变既有条目的身份。`@okashi/core` 的 `stripMediaPrefix` 与 `parseSongIdFallback` 同步剥离 `root:<8hex>/` 前缀以维持展示兼容。变更需执行一次全量重建（`rebuild`）。
2. **跨根本地音频借用与外链边界**：
   - 每条音频文本条目按「同根本地音频 → 跨全部 `audioDirs` 同相对路径借用本地音频 → `.suta` 顶层 `audioSources` 外链」的优先级配对音源。
   - 维持 [ADR-0080](./0080-multi-source-suta-netease-and-online-playlist-visibility.md)：只有 `.suta` 支持外链音源，独立 `.lrc` 与音频字幕无配对本地音频时不入库。
3. **修订 ADR-0035 的文件夹建树基准**：
   - 音频条目在目录树视图（`handleAllSongs`）中统一以 **`text_path`（文本来源所在根）** 归属（当 `lyricsDirs` 未配置时以 `audioDirs` 作为有效文本根列表）；仅当 `text_path` 不属于任何有效文本根时，才按 `media_path` 回退音频扫描根。
4. **全仓支持 WebVTT 与音频字幕配对**：
   - `@okashi/lyric-parser` 新增 WebVTT 解析器，支持 `WEBVTT` 头、`NOTE`/`STYLE`/`REGION` 块、`MM:SS.mmm` 与 `HH:MM:SS.mmm`、cue setting 参数与常见行内标签剥离，全仓字幕格式统一为 `.ass` / `.srt` / `.vtt`（视频入库配对规则保持不变）。
   - 音频/歌词扫描根允许 `.ass` / `.srt` / `.vtt` 作为音频文本来源（视频专用 `subtitleDirs` 仍不参与音频配对）；音频字幕兼容同 stem、语言后缀与末尾音频扩展名双后缀（如 `Track01.wav.ja.vtt`），多语言候选复用视频侧语言优选择一。同音频同根多文本优先级固定为 `.suta > .lrc > .ass > .srt > .vtt`（损坏 `.suta` 仍不静默回退）。
   - 索引与读取侧按**文本文件格式**（而非 `mediaKind`）分派字幕解析：音频字幕同样写入 `end_sec`、单句试听采用自带结束时间、译文走字幕分组路径、并在时间轴编辑器保持只读（`editable: false`）。
