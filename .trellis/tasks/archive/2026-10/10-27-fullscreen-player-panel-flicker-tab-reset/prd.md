# 修复全屏播放面板闪屏与学习页签回跳

## Goal

本地音频持续播放期间，全屏播放面板的左右两栏不得因为曲库派生数据刷新而闪空、闪加载或把用户已选的「语法学习」页签重置回「滚动歌词」。用户不切歌、正在学习时，面板应保持稳定。

## Background

2026-10-27 实机复现：本地曲目播放中打开全屏播放面板，约 20 分钟内左右组件偶发闪一下；右侧已选「语法学习」时会跳回「滚动歌词」。复现时没有切歌，且无论当前歌曲是否有语法学习入口都可能发生。

已确认的代码事实：

- `main/services/libraryEvents.ts` 的 `emitLibraryUpdated` 每次都推进曲库版本并广播 `library-index-updated`。
- `useDerivedDataRefresh` 收到事件后调用 `applyLibraryUpdatedPayload`；`useLibraryRevision` 广播 `onCorpusChanged`。
- `useSongLyrics`、`useLyricsMetadata`、`useTokenization`、`useWordStats`、`useGrammarSidecar` 都订阅该广播并清空各自缓存。
- `useGrammarSidecar` 在曲库事件或重取开始时把 `result` 置空；`NowPlayingOverlay` 监听 `grammarResult`，结果为空就把 `rightTab` 改回 `timeline`。

已确认的服务端放大点：

- 空转增量索引仍广播：实机 `/api/settings` 的最近一次索引为 `scannedSongs=1369 / indexedSongs=0 / skippedSongs=1369 / removedSongs=0`，但仍发生 `library-index-updated`。
- 同一条后台链上的 `backfill`、`enrich` 无实际写入也会广播；`metadata` 补全无论成功写入几行都会广播。
- 运行时观察到曲库版本在播放期间连续推进（109 → 127），而对应窗口内没有新增歌曲文件变更。

因此一次与本曲无关的曲库事件会同时清空歌词、分词和语法结果；右侧语法结果短暂为空又直接触发页签回退。

## Requirements

- R1：增量索引只有在实际发生新增、删除或内容变更时才广播；`indexedSongs=0` 且 `removedSongs=0` 的扫描必须零事件、零版本推进。
- R2：`backfill` 仅在 `filled > 0` 时广播；`enrich` 仅在 `enriched > 0` 时广播；元数据补全仅在至少一行成功写回时广播。
- R3：曲库事件必须携带影响类型，renderer 按类型失效，不再让所有事件清空所有派生缓存：
  - `catalog`：曲目集合、歌词原文/时间轴/投影变化；歌词行、歌词元信息、语法、分词、词频缓存失效。
  - `tokens`：仅分词 token 变化；分词缓存与词频缓存失效，歌词、歌词元信息、语法结果保持可见。
  - `view`：仅歌曲列表展示信息变化（音频标签、时长）；只刷新歌曲列表，不作废学习面板缓存。
- R4：语法页签在结果重取、加载中或请求出错期间必须保持选中；只有当前歌曲的结果明确为 `missing` / `unsupported` 且不在加载/错误态时，才允许回退到「滚动歌词」。
- R5：`view` 与 `tokens` 事件不得让当前可见的歌词栏、语法面板或分词内容闪空；`catalog` 仍保持硬失效语义，避免跨库/跨歌词串味。
- R6：`GET /api/library-revision` 与 IPC 事件必须能同时表达曲库内容版本和 token 版本；事件丢失时，主动探测也要能分别收敛两类版本。
- R7：既有正确性不变：重建、换库、在线歌单导入/同步/删除、真实歌词投影变化仍必须让相关缓存失效；不得为了止闪而展示跨库旧歌词。
- R8：不新增业务 IPC，不把 business 调用链搬到 `window.okashi`；事件仍走既有原生面 IPC，HTTP 仍走 `apiClient`。

## Acceptance Criteria

- [x] 给定一次 `indexedSongs=0`、`removedSongs=0` 的增量索引，主进程不广播 `library-index-updated`，曲库内容版本不前进。
- [x] 给定 `backfill filled=0`、`enrich enriched=0`、元数据补全 0 行成功写回，三者都不广播。
- [x] 给定 `metadata` / `backfill-durations` 事件，歌曲列表可刷新，但歌词行、歌词元信息、语法结果、分词缓存不被清空。
- [x] 给定 `enrich` 事件，分词缓存与词频缓存失效，但右侧歌词/语法内容保持可见，语法页签不被重置。
- [x] 给定 `rebuild` / 换库 / 真实歌词变化，歌词行、元信息、语法、分词、词频缓存全部失效，旧库数据不得继续上屏。
- [x] 正在「语法学习」页签时，事件触发 sidecar 重取或请求失败，页签保持为「语法学习」并显示加载/错误；只有结果明确 `missing` / `unsupported` 后才回到「滚动歌词」。
- [x] `GET /api/library-revision` 返回内容版本与 token 版本；事件丢失后探测可分别推进二者。
- [ ] 实机回归：本地歌曲持续播放 20 分钟以上，打开全屏面板并选中「语法学习」，左右两栏不出现无内容闪屏，页签不回跳；无语法入口的歌曲重复一次同样稳定。
- [x] `pnpm check:corpus-revision`、`pnpm check:renderer`、`pnpm check:lyrics-grammar`、`pnpm typecheck`、`pnpm check:architecture`、`pnpm --filter @okashi/desktop build` 全部通过。

## Out Of Scope

- 不把所有 `catalog` 变更改成 stale-while-revalidate；真实换库/重建仍按硬失效处理。
- 不改变目录监听的扩展名集合、去抖时长或索引扫描策略。
- 不重构播放器、歌词时间轴或语法 sidecar 的 Schema。
- 不新增 UI 提示、重试按钮或面板视觉改版。
