# Runtime Evidence

## Reproduction

- 2026-10-27，本地曲目持续播放，未切歌。
- 打开全屏播放面板后，左右两栏偶发闪一下；右侧选中「语法学习」时跳回「滚动歌词」。
- 有无语法学习入口的歌曲都可能发生。

## Runtime Snapshot

`GET /api/settings`（节选）：

```json
{
  "lastLibraryChangeAt": 1793084436391,
  "lastIndexStartedAt": 1793084438392,
  "lastIndexFinishedAt": 1793084439257,
  "lastIndexSummary": {
    "scannedSongs": 1369,
    "indexedSongs": 0,
    "skippedSongs": 1369,
    "removedSongs": 0,
    "failedSongs": 0,
    "durationMs": 856
  },
  "backgroundPhase": {
    "active": false,
    "step": null,
    "startedAt": 1793084439257,
    "stepStartedAt": 1793084439741,
    "lastFinishedAt": 1793084442393
  }
}
```

结论：一次扫描没有任何歌曲变化，仍完整走完索引/后台链并触发事件。

## Revision Drift

- 15:23 前后读取 `/api/library-revision`：`109`。
- 随后同一会话读取：`127`。
- `F:\Music\jp` 最近文件时间：
  - `葛城リーリヤ... - ときめきエモーション.lrc`：2026-10-27 14:46:04
  - `葛城リーリヤ... - ときめきエモーション.json`：2026-10-27 14:51:53
- 15:23 附近没有新的歌曲文件 mtime 变化，但版本仍已明显推进。

结论：不能只靠“文件写入一次”解释；空转索引/后台链广播会把影响放大，必须按实际变更和影响类型收敛。

## Code Anchors

- `apps/desktop/src/main/services/libraryEvents.ts`：每次 `emitLibraryUpdated` 自增并广播。
- `apps/desktop/src/main/services/libraryIndexer.ts`：`triggerAutoIndexNow` 无条件 `emitLibraryUpdated('index')`；`runBackfillTask` 无条件 `emitLibraryUpdated()`；`runEnrichTask` 无条件 `emitLibraryUpdated('enrich')`。
- `apps/desktop/src/main/services/songLibraryService.ts`：metadata 补全循环结束无条件 `emitLibraryUpdated('metadata')`。
- `apps/desktop/src/renderer/composables/useDerivedDataRefresh.ts`：事件 → `applyLibraryUpdatedPayload` + `refreshSongs`。
- `apps/desktop/src/renderer/composables/useLibraryRevision.ts`：单一 revision，任意前进即广播所有订阅者。
- `apps/desktop/src/renderer/composables/useSongLyrics.ts` / `useLyricsMetadata.ts` / `useTokenization.ts` / `useGrammarSidecar.ts`：订阅广播后清空缓存。
- `apps/desktop/src/renderer/components/NowPlayingOverlay.vue`：`grammarResult` 不可见时把 `rightTab` 重置为 `timeline`。

## Notes

- `song_state` 中 12 条 `video` 行 `meta_title` 为空；`handleAllSongs` 只返回音频行，因此它们不是本次自动 metadata 广播的直接来源。
- 当前库没有 `duration_sec = 0` 的音频行。
- 具体触发节奏仍可能来自监听器抖动或后台链组合；无论触发源是什么，零实际变化的广播都必须被消掉。
