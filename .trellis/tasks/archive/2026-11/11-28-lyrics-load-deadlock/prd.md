# 滚动歌词加载死锁修复

## Goal

让滚动歌词面板在任何单点失败（坏 HTTP 缓存条目 / 请求挂死 / NLP worker 被终止）下
都能**在有限时间内自愈或显式报错**，而不是永久空白。

父任务：`11-28-lyrics-index-stability`

## 问题陈述（已实证）

复现：dev 环境，播放 `1結束バンド - 青春コンプレックス`（youtube 外链曲目）。
`/api/song-lines` 用 curl 直连返回 66 行正常；renderer 内 `ensureSongLines(songId)`
被调用但**永不 resolve**，网络层**没有** `song-lines` 请求发出；`playbackSongLines`
为 `[]`，面板空白。元信息 `lyrics-metadata` 正常是因为它的 `watch(primarySongId)`
触发得早、且未撞上坏条目。

三层叠加根因：

| 层 | 位置 | 机制 |
| --- | --- | --- |
| L1 触发源 | `renderer/utils/apiClient.ts:76-91` `request()` | 裸 `fetch()`，无 `cache` 选项；主进程 JSON 路由不设 `Cache-Control` → Chromium 默认启发式缓存。某次响应在传输中途被切断后留下坏条目，此后默认 fetch 对该 URL **等待一个永不到的响应体、不重发**（`cache:'reload'` / `'no-store'` 即正常——子代理实证）。 |
| L2 放大器 | `renderer/composables/useSongLyrics.ts:48-51` | 在途请求合并 `pendingRequests.get(id)` 命中死 Promise → 后续每次 `ensureSongLines` 返回同一个死 Promise，**永不超时、永不重发**。即使网络层恢复（实证：`cache:'reload'` 修复条目后直接 fetch 11ms 返回）store 仍永久卡死。`useLyricsMetadata.ts:76-79` 同形同风险。 |
| L3 切断源 | `packages/nlp/src/worker-analyzer.ts:348-358` `terminate()` | 只 `pending.clear()` **不 reject** → `handleSongLines`（`songLibraryService.ts:153-166`）逐行 `await analyzer.analyze()` 永不返回 → HTTP 响应永不下发。触发点：`libraryIndexer.ts:297` 增量索引后无条件 `initializeServices()` → `searchRuntime.ts:70-74` terminate 旧 worker。`sendRequest`（`:213-221`）无超时。 |

## Requirements

### R1 禁用 `/api/*` JSON 的 HTTP 缓存（L1）

- `apiClient.request()` 对所有请求合并 `cache: 'no-store'`（调用方传入的 `init` 若已含
  `cache` 则以调用方为准——当前没有任何调用方传 `cache`，合并顺序为
  `{ cache: 'no-store', ...init }`）。
- `useTtsPlayer.ts:180` 的裸 `fetch`（POST 返 Blob）**不动**——POST 不受缓存影响。
- 封面 `<img>` 的 `max-age=3600` 不动（`mediaHandlers.ts:293/319/331/669`）。

### R2 store 层超时 + 不钉死 + 自动重发一次（L2，两个 store 对称）

- `useSongLyrics` 与 `useLyricsMetadata` 的在途请求加超时（初始值 10s，常量集中定义）。
- 超时后：**从 `pendingRequests` 删除该请求**，记录错误，**自动重发一次**；
  第二次仍超时/失败才置最终错误。
- 自动重发走与首发相同的 `apiClient` 路径（R1 已保证 `no-store`）。
- `onCorpusChanged` 清空时也要作废在途计时器，避免旧计时器在新 epoch 误删新请求的登记
  （复用现有 `requestEpoch` 守卫形状）。
- `useSongLyrics` 新增 `isLoadingSongLines(songId)` / `getSongLinesError(songId)`，
  形状照抄 `useLyricsMetadata` 的 `isLoadingLyricsMetadata` / `getLyricsMetadataError`。

### R3 `WorkerAnalyzer` 两处修复（L3）

- `terminate()`：先对全部 pending 请求 `reject(new Error('analyzer terminated'))`
  再 `clear()`（对齐既有 `handleWorkerError` 的做法，`:188-196`）。
- `sendRequest` 按请求类型加超时并 reject：`warmup` 30s；`analyze` / `analyzeForSearch`
  10s；`analyzeBatch` 按行数线性 `1000ms + 50ms × texts.length`（250 行 ≈ 13.5s）。
  超时后**从 `pending` 删除该 id**，防止迟到的响应写进已 reject 的槽。
- 超时是 `WorkerAnalyzer` 内部行为，不改 worker 协议、不改 `Token` 形状。

### R4 面板空态可见

- `LyricsDisplayPanel` 在 `displayedSongLines` 为空时呈现三态：
  「歌词加载中…」/「歌词加载失败 · 点击重试」/「当前歌曲没有可显示的歌词」。
  样式照抄 `LyricsMetadataPanel.vue:202-215` 的空态范式。
- 「点击重试」调用 `ensureSongLines(currentMediaSongId)`，幂等。
- `loading` / `error` 按 `currentMediaSongId` 取（音频与视频共用一条投影链），
  经 `App.vue → NowPlayingOverlay → LyricsDisplayPanel` 透传两个新 prop。
- 「没有可显示的歌词」只在**加载完成且无错误且行数为 0** 时显示，避免把加载中误报为无歌词。

### R5 同歌重播也补拉（防御）

- `useAudioPlayer.playResult` 在**非换源分支**也调 `ensureSongLines`（幂等，缓存命中即返回）。
  覆盖「catalog 失效后后台重取静默失败 → 缓存为空 → 同歌重播仍空白」的路径。

## Acceptance Criteria

- [x] AC1 `apiClient.request()` 所有请求带 `cache: 'no-store'`（`api-error-contract.test.mjs`：运行时断言 + 合并顺序源码钉住）。
- [x] AC2 `useSongLyrics` 超时后重发一次成功（`corpus-revision.test.mts` 场景 19）。
- [x] AC3 两次超时进错误态、可再次请求；HTTP 500 不重发（场景 19）。
- [x] AC4 `useLyricsMetadata` 对称（场景 20：重发成功 / 两次失败可恢复 / HTTP 500 不重发）。
- [x] AC5 `WorkerAnalyzer.terminate()` reject 全部在途请求（`worker-analyzer-lifecycle.test.ts`）。
- [x] AC6 `sendRequest` 超时后摘登记、迟到响应被忽略（同上）。
- [x] AC7 `LyricsDisplayPanel` 三态 + `App → Overlay → Panel` 透传（`lyrics-panel-states.test.mjs`）。
- [x] AC8 实机：dev 环境复现曲目播放后，滚动歌词面板显示完整 66 行；若人为制造坏缓存条目，面板在 ≤ 25s 内自愈或显示「点击重试」。
- [x] AC9 `pnpm --filter @okashi/desktop test`、`pnpm --filter @okashi/nlp test`（140/140）、`pnpm --filter @okashi/desktop typecheck`、`pnpm check:architecture` 全部通过。

## 约束

- 遵守 `.trellis/spec/frontend/index.md`：`apiClient.ts` 是 renderer 唯一业务传输入口；
  歌词行与元信息各只有一份缓存；`LyricsDisplayPanel` 是唯一实时歌词组件。
- 不改 `/api/song-lines` 响应形状、不改 `SongLine` 类型。
- 超时常量集中、可被测试覆盖（导出常量或通过 options 注入），不要散落魔法数。
