# Implementation Plan

## 1. Main Process Event Contract

- [x] 在 `apps/desktop/src/shared/types/library.ts` 增加 `LibraryChangeImpact`、`tokenRevision`、`impact` 与 `LibraryRevisionSnapshot`。
- [x] 在 `apps/desktop/src/main/services/libraryEvents.ts` 维护 `catalogRevision` / `tokenRevision`：
  - catalog 事件同时推进两者；
  - tokens 事件只推进 `tokenRevision`；
  - view 事件不推进版本；
  - 影响分类只保留一份映射。
- [x] 提供纯判定函数（放在 `libraryEvents.ts` 或等价主进程纯模块）：
  - `hasIndexContentChange(summary)`
  - `hasBackfillChange(summary)`
  - `hasEnrichChange(summary)`
  - 仅用于调用方决定是否广播。
- [x] `GET /api/library-revision` 返回 `{ revision, tokenRevision }`；更新 `apiClient.libraryRevision` 类型。

## 2. Suppress No-op Broadcasts

- [x] `libraryIndexer.triggerAutoIndexNow`：只有 `indexedSongs > 0 || removedSongs > 0` 才 `emitLibraryUpdated('index')`。
- [x] `libraryIndexer.runBackfillTask`：只有 `filled > 0` 才广播，reason 使用 `backfill-durations`。
- [x] `libraryIndexer.runEnrichTask`：只有 `enriched > 0` 才广播。
- [x] `songLibraryService.startMetadataBackfill`：统计成功 `UPDATE` 行数，只有至少一行成功写回才广播。
- [x] `remote-reproject` 保持 `projected > 0` 才广播；在线导入/同步/删除保持“成功完成才广播”的既有语义。

## 3. Renderer Revision Store

- [x] 重写 `useLibraryRevision.ts`：
  - `revision` = catalog 版本；
  - `tokenRevision` = token 版本；
  - `onCorpusChanged` 回调携带 `{ catalogChanged, tokensChanged, revision, tokenRevision }`；
  - `applyLibraryUpdatedPayload` 按 payload 的 `impact` 与两个版本推进；
  - `syncCorpusRevision` 同时收敛两个版本；
  - 保留 `applyCorpusRevision` 兼容入口，按 catalog 变化处理并同步 token 版本。
- [x] 确保同一事件只广播一次，且不会因相同 revision 的 view 事件触发作废。

## 4. Cache Consumers

- [x] `useSongLyrics`：只在 `catalogChanged` 时清空并重取当前歌曲歌词行。
- [x] `useLyricsMetadata`：只在 `catalogChanged` 时清空并重取当前歌曲元信息。
- [x] `useGrammarSidecar`：只在 `catalogChanged` 时清缓存并重取；重取期间保留「语法学习」页签。
- [x] `useTokenization`：在 `catalogChanged || tokensChanged` 时清 token 缓存；tokens 事件保留可见内容，catalog 事件硬清空以避免旧歌词分词串到新投影。
- [x] `useWordStats`：在 `catalogChanged || tokensChanged` 时清统计缓存。
- [x] `useDerivedDataRefresh`：
  - 所有事件刷新歌曲列表；
  - 只有 catalog/tokens 事件重载当前词频统计；
  - view 事件不触发学习面板缓存失效。

## 5. Grammar Tab Guard

- [x] 在 `apps/desktop/src/renderer/utils/grammarPanel.ts` 增加 `shouldResetGrammarTab` 纯函数。
- [x] `NowPlayingOverlay.vue` 的 watcher 改为监听 `grammarResult`、`grammarIsLoading`、`grammarError`，使用该函数决定是否回退。
- [x] 保持 `rightTabs` 在 `rightTab === 'grammar'` 时始终包含语法入口，加载/错误期间页签不消失。
- [x] 不改变 `GrammarSidecarPanel` 的加载、错误、missing/unsupported 展示语义。

## 6. Tests

- [x] 更新 `apps/desktop/tests/corpus-revision.test.mts`：
  - catalog 事件同时推进两个版本并广播两个域；
  - tokens 事件只推进 token 版本，歌词/语法缓存不失效、分词缓存失效；
  - view 事件不推进版本、不触发缓存广播；
  - 探测同时收敛两个版本；
  - 相同 revision 的 view 事件不误作废。
- [x] 更新 `apps/desktop/tests/grammar-panel.test.mjs`：
  - loading 期间不回退；
  - error 期间不回退；
  - missing/unsupported 回退；
  - ready/invalid/stale 保持。
- [x] 增加主进程纯判定测试（可在 `corpus-revision.test.mts` 内）：
  - `indexed=0, removed=0` 不广播；
  - `filled=0` / `enriched=0` 不广播；
  - 有实际变化才广播。

## 7. Validation

```bash
pnpm check:corpus-revision
pnpm check:renderer
pnpm check:lyrics-grammar
pnpm typecheck
pnpm check:architecture
pnpm --filter @okashi/desktop build
```

实机手动回归（dev 实例，先整页 reload 或重启以避免 HMR 陈旧单例）：

1. 播放本地音频，打开全屏面板，保持 20 分钟以上。
2. 选中「语法学习」，确认事件触发时不跳回「滚动歌词」。
3. 分别验证 `metadata` / `backfill` / `enrich` 场景：歌词、语法、分词内容不闪空。
4. 触发一次真实换库/重建：歌词与语法缓存必须失效，不得显示旧库内容。
5. 无语法入口的歌曲重复一次，确认左右栏仍稳定。

## 8. Risky Files / Rollback Points

- `apps/desktop/src/main/services/libraryEvents.ts`：版本语义与影响分类的唯一来源；先改这里再改消费者。
- `apps/desktop/src/renderer/composables/useLibraryRevision.ts`：双域版本与广播过滤；错一处会全量闪屏或缓存串味。
- `apps/desktop/src/renderer/composables/useGrammarSidecar.ts` / `NowPlayingOverlay.vue`：页签回退策略；保持“明确不可用才回退”。
- `apps/desktop/src/main/services/libraryIndexer.ts` / `songLibraryService.ts`：零变化广播抑制；不得改变任务完成状态与进度。
- 回滚顺序：先回滚 renderer 过滤与页签 guard，再回滚主进程 payload；不得留下半旧半新的 payload 字段。

## 9. Follow-up

- [x] 已补 `change-log/0.56.1.md`，记录“零变化不广播 + 分类型失效 + 语法页签保持”。
- 若后续仍有真实 catalog 变更导致的短暂空态，另立任务评估 stale-while-revalidate，不在本任务内扩大。

## 10. Validation Record

已完成（2026-10-27）：

```text
pnpm check:corpus-revision   exit 0  (18 scenarios)
pnpm check:renderer          exit 0  (234 tests / 233 pass / 1 Windows symlink skip)
pnpm check:lyrics-grammar    exit 0  (13/13)
pnpm typecheck               exit 0
pnpm check:architecture      exit 0  (7 gates / 0 violations / 0 exemptions)
pnpm --filter @okashi/desktop build  exit 0
```

待实机：

- 当前 dev 实例仍是改动前启动的 main 进程；`/api/library-revision` 仍只返回单版本。
  必须先重启 `pnpm dev:desktop`，再验证新事件契约。
- 播放本地音频、打开面板并停在「语法学习」20 分钟以上，确认无闪空/回跳。
- 分别验证 metadata / backfill / enrich 事件期间学习面板不闪空。
- 触发一次真实换库/重建，确认 catalog 硬失效仍有效。
