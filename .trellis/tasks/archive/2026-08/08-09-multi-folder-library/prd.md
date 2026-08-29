# 多文件夹音乐库配置与扫描重构

## Goal

将音乐库从单文件夹 `audioDir` + `lyricsDir` + `samePath` 切换的架构，重构为音频和歌词各自支持多文件夹列表，配置持久化到 `data/settings.json`，扫描时跨文件夹全局按文件名配对。消除重启后配置丢失的问题，并让 UI 对齐截图所示的多文件夹勾选交互。

## Background

当前架构（探针确认）：

- `audioDir` / `lyricsDir` 各为单路径字符串，`samePath` 布尔切换歌词是否同路径。
- 运行时存 `main-dev.ts` 内存变量（`runtimeAudioDir` / `runtimeLyricsDir` / `runtimeSamePath`），重启后丢失，回退到 env 默认值。
- `localStorage` 仅存 UI 显示值，后端不读取。
- 扫描逻辑在 `packages/indexer/src/index.ts` `scanSongFiles()` 中：递归遍历 audioDir 收集音频文件，遍历 lyricsDir 收集 .lrc，按 base path key 配对。
- 文件监听：`main-dev.ts` 对单 audioDir 和 lyricsDir 开 `fs.watch(recursive:true)`，变更触发 debounce 2 秒的增量索引。
- 播放逻辑 DB-driven：`song_state.audio_path` 在索引期写入，播放时按 `songId` 查 DB 取路径，不直接访问配置的文件夹。
- 无时长/格式过滤，`durationSec` 在扫描阶段为 0，由 backfill 或播放时 loadedmetadata 填充。

## Requirements

### R1: 多文件夹配置模型

- `audioDirs: string[]` 和 `lyricsDirs: string[]` 替代单个 `audioDir` / `lyricsDir` / `samePath`。
- 去掉 `samePath` 概念。音频和歌词各自独立的文件夹列表。
- 每个文件夹路径必须为绝对路径。
- 列表可以为空（等同于"未配置"）。

### R2: 配置持久化

- 配置写入 `data/settings.json`（与数据库同目录，已 gitignore）。
- 后端启动时读取 `data/settings.json`，不存在时回退到 env 默认值或空列表。
- UI 保存时写入文件并同时更新运行时变量。
- 迁移：首次启动时若 `data/settings.json` 不存在但 localStorage 有旧的单路径值，自动迁移为单元素列表。

### R3: 扫描与配对

- `scanSongFiles()` 遍历所有 `audioDirs` 收集音频文件，遍历所有 `lyricsDirs` 收集 .lrc 文件。
- 跨文件夹全局按文件名（去扩展名的规范化路径 key）配对。
- 配对逻辑：合并所有歌词文件夹的 .lrc 文件，按 normalized base key 建索引；合并所有音频文件夹的音频文件，按 normalized base key 建索引；取交集。
- `songId` 仍由 LRC 文件的相对路径派生，但相对路径基准改为所属 lyricsDir（多 dir 时需消歧，见 design）。

### R4: 文件监听

- 对 `audioDirs` 和 `lyricsDirs` 中的每个文件夹都开 `fs.watch(recursive:true)`。
- 保持 debounce 2 秒的增量索引策略。
- 配置变更时（用户增删文件夹），停止旧 watcher，启动新 watcher。

### R5: Settings UI

- 音频文件夹列表：每项有勾选框、路径文本、删除按钮；底部有"添加文件夹"按钮。
- 歌词文件夹列表：同上。
- "保存并重建"按钮：将列表 POST 到后端，触发全量重建。
- 对齐截图的交互样式（绿色勾选、灰色删除 X）。

### R6: API 契约

- `GET /api/settings` 返回 `{ audioDirs: string[], lyricsDirs: string[] }`。
- `POST /api/settings/library` 接受 `{ audioDirs: string[], lyricsDirs: string[] }`，校验路径合法后写入 `data/settings.json`，更新运行时变量，重启 watcher，触发 rebuild。
- 环境变量 `OKASHI_AUDIO_DIR` / `OKASHI_LYRICS_DIR` 作为单文件夹 fallback（迁移期兼容），不作为多文件夹来源。

### R7: 向后兼容

- CLI 仍接受 `OKASHI_AUDIO_DIR` / `OKASHI_LYRICS_DIR` 环境变量，内部转为单元素列表。
- `SqliteIndexerOptions` 的 `audioDir` / `lyricsDir` 改为 `audioDirs` / `lyricsDirs`（数组），旧调用点同步更新。
- `data/settings.json` 不存在时，env 变量仍能工作。

## Acceptance Criteria

- [ ] AC1: 在 UI 中添加 3 个音频文件夹和 2 个歌词文件夹，点击保存后 `data/settings.json` 写入正确的数组结构。
- [ ] AC2: 重启应用后，配置从 `data/settings.json` 恢复，无需重新设置。
- [ ] AC3: 音频文件夹 `F:\Music\jp\` + 歌词文件夹 `F:\Lyrics\jp\` 中的同名文件正确配对入库。
- [ ] AC4: 音频在 `F:\Music\jp\`、歌词在 `F:\Lyrics\jp\`（不同目录），按文件名全局配对成功。
- [ ] AC5: 任意被监听文件夹内增删 .lrc 或音频文件，2 秒内触发增量索引。
- [ ] AC6: 播放歌曲时正常通过 DB 查到 audio_path 并播放（播放逻辑不受影响）。
- [ ] AC7: 首次启动且 `data/settings.json` 不存在时，若 localStorage 有旧 `audioPath`，自动迁移为 `[audioPath]` 并写入 settings.json。
- [ ] AC8: CLI 通过 `OKASHI_AUDIO_DIR` 环境变量启动时仍能正常工作（单元素列表 fallback）。
- [ ] AC9: 旧的 `samePath` UI 切换完全移除，无残留代码。

## Out of Scope

- 时长过滤（截图中的"2分钟以上/30秒以上/全部时长"）—— 不做。
- 格式过滤（截图中的"常见格式/全部音频格式"）—— 不做。
- 播放逻辑变更 —— `song_state.audio_path` 查询和流式播放不变。
- 数据库 schema 变更 —— `song_state` 表结构不变。
- 索引内容变更 —— 仍索引 .lrc 歌词行 + 分词，不做音频元数据索引。

## Key Decisions

1. 跨文件夹全局配对（非按索引一一配对）—— 用户确认。
2. 全部文件夹都开 watcher —— 用户确认。
3. 配置文件放 `data/settings.json` —— 用户确认。
4. 不做时长/格式过滤 —— 用户确认。
5. 去掉 `samePath` 概念，音频和歌词完全独立 —— 用户确认。

## Open Questions

（无——所有产品决策已由用户确认。）
