# 设计：LRC 时间轴编辑写回与索引刷新

## 1. 类型与契约

```ts
export interface LyricsEditTokenRef {
  lineIndex: number;
  tokenIndex: number;
}

export interface LyricsMetadataEntry {
  // existing fields...
  editGroup?: LyricsEditTokenRef[];
}

export interface LyricsFileMetadata {
  // existing fields...
  sourceFingerprint?: string;
}
```

`POST /api/lyrics-timeline`：

```ts
{
  songId: string;
  sourceFingerprint: string;
  globalDeltaMs?: number;
  lineEdits?: Array<{ group: LyricsEditTokenRef[]; targetTimeMs: number }>;
}
```

`POST /api/lyrics-timeline/undo` `{ songId }`。

## 2. LRC token 扫描

`@okashi/lyric-parser` 新模块 `lrc-timeline-editor.ts`：

- `scanLrcTimeline(buffer: Buffer)`：按字节切物理行；用 ASCII/latin1 视图匹配
  `/\[(\d{2}):(\d{2})(?:\.(\d{1,3}))?\]/g`；返回 token 的 `lineIndex`、`tokenIndex`、
  字节区间、毫秒时间、小数位数。
- `applyGlobalOffset(buffer, deltaMs)`：全部 token 平移；`[offset:*]` 值置 0；
  负数或 >= 100 分钟拒绝。
- `applyLineEdits(buffer, edits)`：按 refs 校验同组当前时间一致，再替换为目标时间；
  同一 token 不得被两组编辑覆盖。
- 替换用升序 chunk 拼接，只写 ASCII 时间戳；BOM/CRLF/正文原字节不动。

## 3. main 编辑服务

`lyricsTimelineEditor.ts`：

1. `getCurrentDbPath()` + `resolveTextPath`；拒绝 remote/video/非 `.lrc`。
2. `readFile` + `stat`；计算 `sha256`，与请求指纹比对；冲突抛 409。
3. 解析旧 Buffer，应用 offset + line edits，得到新 Buffer。
4. 用旧/新 UTF-8 文本构建 before/after projection。
5. 原子写 LRC；保存旧 LRC/旧 sidecar 到 one-step undo 快照。
6. 调用 `retimeGrammarSidecarForTimelineEdit`；记录 `retimed/skipped/failed`。
7. `scheduleAutoIndex('lyrics-edit', { immediate: true })`。
8. 返回 `{ songId, sidecar, indexQueued, undoAvailable }`。

撤销：校验当前文件指纹等于保存后指纹，原子写回旧 LRC/旧 sidecar，清空快照，再触发索引。

## 4. renderer

- `useLyricsMetadata`：增加 `refreshLyricsMetadata(songId)`，绕过缓存重取；保存成功后调用。
- `LyricsMetadataPanel`：
  - props：`canEdit`、`currentPlaybackTime`、`saveTimelineEdit`、`undoTimelineSave`、
    `isTimelineSaving`、`timelineSaveError`。
  - 本地草稿：`globalDeltaMs`、`lineEdits: Map<entryKey, targetTimeMs>`、`editingEntryKey`。
  - 全局偏移改变时，已有行覆盖一起平移，保持相对意图。
  - 保存时组装 `lineEdits`（含全局偏移后的绝对目标）。
  - 保存成功退出编辑态并清草稿；显示 sidecar 状态与撤销按钮。
- 宿主：
  - `NowPlayingOverlay` / `LyricsDisplayPanel` 传 `canEdit=true` 与 `audio.currentPlayTime`。
  - `SearchView` 不传 `canEdit`，保持只读。
  - 脏草稿守卫经组合根或单一 composable 接入播放切换；不新增播放上下文。

## 5. 边界与失败

- 只有 main 读写文件；renderer 不持有 Buffer，不拼路径。
- sidecar 写失败不回滚 LRC；UI 显示部分成功与 stale 提示。
- 外部冲突/只读/负数：不写盘、不清草稿。
- 不新增 `.bak`、不新增第二份歌词缓存、不新增第二套索引入口。

## 6. 测试

- lyric-parser：精度、BOM/CRLF、非 UTF-8 正文、offset 置 0、组编辑、负数。
- main：临时夹具冲突/部分成功/撤销/索引入队。
- renderer：编辑态、脏状态、保存/放弃/撤销、错误态、搜索页只读、全屏可编辑。
