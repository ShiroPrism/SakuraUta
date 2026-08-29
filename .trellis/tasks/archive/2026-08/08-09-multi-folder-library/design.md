# Design: 多文件夹音乐库配置与扫描重构

## Architecture Overview

改动跨三层：

```
┌─────────────────────────────────────────────────────┐
│ Renderer (Vue)                                      │
│  SettingsPanel.vue — 多文件夹列表 UI                 │
│  useSettings.ts — 状态管理 + API 调用               │
│  App.vue — localStorage 持久化 + 迁移               │
├─────────────────────────────────────────────────────┤
│ Backend (Electron Main)                             │
│  main-dev.ts — 运行时变量 / watcher / CLI 调度       │
│  settingsHandlers.ts — API 契约 / data/settings.json │
│  main.ts — IPC directory picker                     │
│  preload.ts — bridge                                │
├─────────────────────────────────────────────────────┤
│ Indexer (Package)                                    │
│  index.ts — scanSongFiles / SqliteIndexerOptions     │
│  cli.ts — env fallback                               │
└─────────────────────────────────────────────────────┘
```

## Data Flow

### 配置读取（启动时）

1. 后端 `main-dev.ts` 启动 → 调 `loadSettings()` 读 `data/settings.json`
2. 不存在 → 检查 env `OKASHI_AUDIO_DIR` / `OKASHI_LYRICS_DIR`，转为单元素列表
3. env 也没有 → 空列表
4. 写入运行时变量 `runtimeAudioDirs` / `runtimeLyricsDirs`
5. `GET /api/settings` 返回给前端显示

### 配置保存（用户点"保存并重建"）

1. 前端 `POST /api/settings/library` `{ audioDirs, lyricsDirs }`
2. 后端校验每个路径：绝对路径 + 目录存在
3. 写入 `data/settings.json`
4. 更新 `runtimeAudioDirs` / `runtimeLyricsDirs`
5. 停止旧 watcher，对新列表每个文件夹开 watcher
6. 触发 rebuild（spawn CLI child process，传 env）

### 扫描配对（scanSongFiles）

```
audioDirs.forEach(dir => walk(dir, AUDIO_EXTENSIONS) → audioMap)
lyricsDirs.forEach(dir => walk(dir, '.lrc') → lrcMap)

audioMap: Map<baseKey, { audioPath, dirIndex }>
lrcMap:   Map<baseKey, { lrcPath, dirIndex }>

songs = intersection(audioMap.keys, lrcMap.keys)
```

### baseKey 计算

当前逻辑：
- `audioDir === lyricsDir`：relative path（相对共同根）
- 不同目录：normalized absolute path without extension

多文件夹后，目录不一定有共同根。改为统一策略：

**baseKey = normalized relative path within its own dir + filename without extension**

- 音频 `F:\Music\jp\sub\song.mp3` → baseKey `sub/song`
- 歌词 `F:\Lyrics\jp\sub\song.lrc` → baseKey `sub/song`
- 全局 Map 合并，若同一 baseKey 在多个文件夹中出现（冲突），取第一个并 log warning

### songId 派生

当前：LRC 文件相对 lyricsDir 的路径（无扩展名），`/` 分隔。

多文件夹后：LRC 文件相对其所属 lyricsDir 的路径。若多个 lyricsDir 下有相同相对路径的 .lrc（冲突），用 lyricsDir 索引前缀消歧：`<dirIndex>:<relativePath>`。

**冲突策略**：正常情况下用户不会在两个歌词文件夹放同名文件。若发生，取第一个并 log warning，不阻塞扫描。

## Contracts

### data/settings.json

```json
{
  "audioDirs": ["F:\\Music\\jp\\", "F:\\Music\\cn\\"],
  "lyricsDirs": ["F:\\Lyrics\\jp\\", "F:\\Lyrics\\cn\\"]
}
```

### API

`GET /api/settings` response:
```json
{
  "audioDirs": ["F:\\Music\\jp\\", "F:\\Music\\cn\\"],
  "lyricsDirs": ["F:\\Lyrics\\jp\\", "F:\\Lyrics\\cn\\"]
}
```

`POST /api/settings/library` request:
```json
{
  "audioDirs": ["F:\\Music\\jp\\", "F:\\Music\\cn\\"],
  "lyricsDirs": ["F:\\Lyrics\\jp\\", "F:\\Lyrics\\cn\\"]
}
```

### SqliteIndexerOptions

```typescript
// Before
interface SqliteIndexerOptions {
  audioDir?: string;
  lyricsDir?: string;
  // ...
}

// After
interface SqliteIndexerOptions {
  audioDirs?: string[];
  lyricsDirs?: string[];
  // ...
}
```

### CLI env fallback

`OKASHI_AUDIO_DIR` → `[envValue]`，`OKASHI_LYRICS_DIR` → `[envValue]`。

## Migration

### localStorage → settings.json

首次启动时 `data/settings.json` 不存在：
1. 前端从 localStorage 读 `audioPath` / `lyricsPath` / `useSameLyricsPath`
2. 组装为 `{ audioDirs: [audioPath], lyricsDirs: [useSameLyricsPath ? audioPath : lyricsPath] }`
3. POST 到后端保存
4. 后端写入 `data/settings.json`

迁移仅在 settings.json 不存在且 localStorage 有值时触发，一次性。

### env fallback

CLI 启动时若 `data/settings.json` 不存在，读 `OKASHI_AUDIO_DIR` / `OKASHI_LYRICS_DIR` env，转为单元素列表。不写 settings.json（env 是开发场景，不持久化）。

## Key Files to Modify

| File | Change |
|------|--------|
| `apps/desktop/src/main-dev.ts` | `runtimeAudioDir`/`runtimeLyricsDir`/`runtimeSamePath` → `runtimeAudioDirs`/`runtimeLyricsDirs`；watcher 多文件夹；`loadSettings()`/`saveSettings()` JSON 读写；`getWorkspacePaths()` 返回数组；env fallback；spawn CLI 传 env |
| `apps/desktop/src/services/handlers/settingsHandlers.ts` | API 契约改为数组；`data/settings.json` 读写；校验每个路径 |
| `apps/desktop/src/renderer/components/SettingsPanel.vue` | 多文件夹列表 UI（音频+歌词各一个）；去掉 samePath 切换 |
| `apps/desktop/src/renderer/composables/useSettings.ts` | 状态改为数组；`applyLibraryPath()` 发送数组 |
| `apps/desktop/src/renderer/App.vue` | localStorage 改存 `audioDirs`/`lyricsDirs`；迁移逻辑 |
| `apps/desktop/src/preload.ts` | `pickLibraryDirectory()` 不变（单次选目录），UI 层追加到列表 |
| `apps/desktop/src/main.ts` | IPC handler 不变 |
| `packages/indexer/src/index.ts` | `scanSongFiles()` 改为多目录遍历；`SqliteIndexerOptions` 改为 `audioDirs`/`lyricsDirs`；baseKey 策略统一 |
| `packages/cli/src/cli.ts` | env fallback 转单元素列表 |

## Trade-offs

1. **全局配对 vs 按索引配对**：全局配对更灵活（用户不需要保证文件夹顺序对齐），代价是同名冲突需要处理。选择全局配对 + warning log。
2. **watcher 数量**：N 个文件夹开 N 个 watcher，资源消耗线性增长。对于音乐库场景（通常 2-5 个文件夹），可接受。
3. **settings.json 在 data/**：与数据库同目录，gitignore 已覆盖。缺点是 data/ 被清空时配置也丢，但 data/ 本就是动态生成物目录。
4. **songId 消歧**：正常不冲突，冲突时取第一个 + warning，不做复杂的 dirIndex 前缀方案。保持 songId 格式不变，避免破坏现有 DB 数据。

## Rollback

- 代码层面：git revert 即可。
- 数据层面：`data/settings.json` 可删除，回退到 env fallback。旧 localStorage 值仍保留（不删除），可手动恢复。
- DB 层面：`song_state` schema 不变，数据不丢。rebuild 会重新填充 audio_path / lrc_path。
