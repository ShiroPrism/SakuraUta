# Implement: 滚动歌词加载死锁修复

执行顺序按依赖排列；每步末尾的验证命令通过后再进下一步。

## 0. 前置

- 读 `.trellis/spec/frontend/index.md`、`apps/desktop/AGENTS.md`、`packages/AGENTS.md`。
- `pnpm --filter @okashi/nlp build` 前置（desktop 依赖其 dist）。

## 1. `apiClient.request()` 禁缓存（L1）

- 改 `apps/desktop/src/renderer/utils/apiClient.ts:76-91`：`fetch(url, { cache: 'no-store', ...init })`。
- 测试：`apps/desktop/tests/api-error-contract.test.mjs` 增加用例——stub `globalThis.fetch`
  捕获 `init`，断言 `cache === 'no-store'`；再断言传入 `{ cache: 'force-cache' }` 时不被覆盖。
- 验证：`pnpm --filter @okashi/desktop exec node ./node_modules/tsx/dist/cli.mjs --test tests/api-error-contract.test.mjs`

## 2. `useSongLyrics` 超时 + 重发 + 状态（L2）

- 改 `useSongLyrics.ts`：
  - 导出 `LYRICS_REQUEST_TIMEOUT_MS = 10_000`；`UseSongLyricsOptions` 增加可选 `timeoutMs?: number`（测试注入）。
  - `ensureSongLines` 内：`fetchWithTimeout(revision, epoch)` 封装首发 + 超时重发一次。
  - 新增 `loadingSongIds` / `errorBySongId` 与 `isLoadingSongLines` / `getSongLinesError`。
  - `onCorpusChanged` 清空时同步清 loading/error（照抄 `useLyricsMetadata.ts:216-218`）。
- 测试：`apps/desktop/tests/corpus-revision.test.mts` 复用 `:589-679` 的 `effectScope().run(() => useSongLyrics(...))`
  骨架，新增：
  - 首发挂死 → 超时（注入 `timeoutMs: 20`）→ 重发 → 成功，结果长度正确；
  - 两次挂死 → `getSongLinesError` 非空、再次 `ensure` 发新请求；
  - HTTP 500 → 不重发、直接 errored。
- 验证：`pnpm --filter @okashi/desktop exec node ./node_modules/tsx/dist/cli.mjs --tsconfig tsconfig.json tests/corpus-revision.test.mts`

## 3. `useLyricsMetadata` 对称（L2）

- 同第 2 步形状改 `useLyricsMetadata.ts:76-79`；它已有 loading/error，只加超时 + 重发。
- 测试：同文件对称用例。
- 验证：同上。

## 4. `WorkerAnalyzer` terminate reject + sendRequest 超时（L3）

- 改 `packages/nlp/src/worker-analyzer.ts`：
  - `sendRequest` 按设计加 `requestTimeoutMs(req)` 与 `setTimeout`；
  - `terminate()` 改为 reject-then-clear。
- 测试：`packages/nlp/tests/worker-analyzer-lifecycle.test.ts`（新）：
  - 不需要词典：构造 `WorkerAnalyzer`，直接调私有 `sendRequest`（通过 `(analyzer as any)`）
    对不存在的 worker → 立即 reject `'worker not initialized'`；
  - `terminate()` 对手动 `pending.set(id, {resolve, reject})` 的条目 reject（测 reject 语义，不依赖 worker）；
  - 超时：注入假 worker（`{ postMessage(){} }`）与 `node:test` 的 `mock.timers`，
    断言超时后 `pending` 为空且 reject。
- 验证：`pnpm --filter @okashi/nlp test`、`pnpm --filter @okashi/nlp build`

## 5. `playResult` 非换源分支补拉（R5）

- 改 `useAudioPlayer.ts:159-166`：把 `void options.ensureSongLines(result.songId)` 移到
  `if (shouldResetSource)` 之外、`try` 之内首个 `await` 之前。
- 验证：`pnpm --filter @okashi/desktop exec node ./node_modules/tsx/dist/cli.mjs --test tests/song-list-play-payload.test.mjs`
  （源码断言不破坏）；typecheck。

## 6. 面板三态（R4）

- `useSongLyrics` 返回新增两个读取器 → `App.vue` 投影
  `isSongLinesLoading = songLineStore.isLoadingSongLines(currentMediaSongId)`、
  `songLinesError = songLineStore.getSongLinesError(currentMediaSongId)`、
  `retrySongLines = () => void songLineStore.ensureSongLines(currentMediaSongId.value)` →
  `NowPlayingOverlay.vue` 透传 → `LyricsDisplayPanel.vue` 三态模板。
- 样式照抄 `LyricsMetadataPanel.vue:202-215`。
- 测试：`apps/desktop/tests/lyrics-panel-states.test.mjs`（源码 regex 断言三态 + 透传链，与
  `grammar-panel.test.mjs` 风格一致）。
- 验证：`pnpm --filter @okashi/desktop test`、`pnpm --filter @okashi/desktop typecheck`。

## 7. 收尾

- `pnpm check:architecture`。
- 实机：dev 环境播放复现曲目，确认 66 行；DevTools 制造坏缓存条目后观察自愈/重试态。
- 向父任务报告：子任务验收项逐条勾选。

## 回滚点

- 每一步独立可回滚；第 4 步改 `packages/nlp` 需同步重建 dist 否则 desktop 跑旧代码。
