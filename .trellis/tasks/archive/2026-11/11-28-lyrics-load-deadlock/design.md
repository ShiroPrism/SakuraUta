# Design: 滚动歌词加载死锁修复

## 边界

| 层 | 文件 | 改动 |
| --- | --- | --- |
| renderer 传输 | `apps/desktop/src/renderer/utils/apiClient.ts` | `request()` 合并 `cache: 'no-store'` |
| renderer store | `apps/desktop/src/renderer/composables/useSongLyrics.ts` | 超时 + 重发 + loading/error |
| renderer store | `apps/desktop/src/renderer/composables/useLyricsMetadata.ts` | 同形对称 |
| renderer 播放 | `apps/desktop/src/renderer/composables/useAudioPlayer.ts` | 非换源分支也 `ensureSongLines` |
| renderer 组合根 | `apps/desktop/src/renderer/App.vue` | 投影两个新状态 |
| renderer 视图 | `components/NowPlayingOverlay.vue`、`components/LyricsDisplayPanel.vue` | 透传 + 三态 |
| nlp | `packages/nlp/src/worker-analyzer.ts` | `terminate()` reject；`sendRequest` 超时 |

不触碰：`main/**`（问题 3 子任务负责）、`@okashi/indexer`、worker 协议。

## 契约

### `apiClient.request`

```ts
response = await fetch(`${API_BASE}${path}`, { cache: 'no-store', ...init });
```

语义：默认禁缓存；调用方显式传 `cache` 时以调用方为准。当前无调用方传 `cache`。

### store 层在途请求生命周期（两个 store 同形）

状态机（单个 songId）：

```
idle ──ensure──▶ fetching(retry=0) ──ok──▶ cached(revision)
                    │                        ▲
                    ├──timeout──▶ fetching(retry=1) ──ok──┘
                    │                        │
                    │                        └──timeout/error──▶ errored
                    └──error──▶ errored
errored ──ensure──▶ fetching(retry=0)   // 不被钉死
```

- `pendingRequests` 只登记 `fetching` 状态的请求；离开 `fetching` 即删除（现有 `finally`
  判等删除已满足，超时路径复用同一出口）。
- 超时实现：`Promise.race([fetchPromise, timeoutPromise])`，超时 Promise 由可注入的
  `timeoutMs`（默认 `LYRICS_REQUEST_TIMEOUT_MS = 10_000`）驱动；测试通过 options
  传短超时，不用 fake timers。
- 超时后底层 `fetch` 仍在飞行；迟到响应到达时 `requestEpoch`/`requestRevision`
  守卫已能挡住写缓存；若重发请求已 `set` 进 `pendingRequests`，迟到的旧响应
  不得删除新登记——复用现有 `if (pendingRequests.get(id) === request) delete` 判等。
- 重发计数只对**超时**生效；非超时错误（HTTP 4xx/5xx、`ApiError`）直接进 `errored`
  不重发（避免对确定性失败重试）。

### `WorkerAnalyzer.sendRequest`

```ts
private sendRequest(req: WorkerRequest): Promise<...> {
  const timeoutMs = requestTimeoutMs(req);   // 按类型分档，纯函数
  return new Promise((resolve, reject) => {
    if (!this.worker) { reject(...); return; }
    const timer = setTimeout(() => {
      this.pending.delete(req.id);
      reject(new Error(`analyzer request timed out: ${req.type}`));
    }, timeoutMs);
    this.pending.set(req.id, {
      resolve: (v) => { clearTimeout(timer); resolve(v); },
      reject: (e) => { clearTimeout(timer); reject(e); }
    });
    this.worker.postMessage(req);
  });
}
```

超时分档（常量导出，便于测试断言）：

| type | timeout |
| --- | --- |
| `warmup` | 30 000 |
| `analyze` / `analyzeForSearch` | 10 000 |
| `analyzeBatch` | `1000 + 50 × texts.length` |

`terminate()`：

```ts
const err = new Error('analyzer terminated');
for (const p of this.pending.values()) p.reject(err);
this.pending.clear();
```

对齐 `handleWorkerError`（`:188-196`）的既有形状。

### `LyricsDisplayPanel` 三态

props 新增 `isSongLinesLoading: boolean`、`songLinesError: string`、`onRetrySongLines: () => void`。
模板在 `v-for` 之前：

```vue
<div v-if="isSongLinesLoading && displayedSongLines.length === 0">歌词加载中...</div>
<div v-else-if="songLinesError && displayedSongLines.length === 0" @click="onRetrySongLines">歌词加载失败 · 点击重试</div>
<div v-else-if="displayedSongLines.length === 0">当前歌曲没有可显示的歌词。</div>
```

已有行时不显示任何空态（避免重取时闪空）。

**状态按 `audio.playingSongId` 取**（而非 `currentMediaSongId`）：`NowPlayingOverlay` 在
`currentMediaIsVideo` 时整体替换右栏为 `VideoPlaybackPanel`，`LyricsDisplayPanel` 只在音频条目下
渲染，与 `playbackSongLines` 的投影源一致。`currentMediaSongId` 的「音频优先、视频兜底」
语义只服务底栏/标题等跨媒体投影，不适用于本面板。

## 数据流

```
useAudioPlayer.playResult ──ensure──▶ useSongLyrics ──apiClient(no-store)──▶ /api/song-lines
        │                              │  timeout 10s → retry once
        │ (非换源也 ensure)            │  error/loading ──▶ App.vue 投影 ──▶ Overlay ──▶ Panel 三态
        ▼
currentMediaSongId ──▶ getSongLines(id) ──▶ playbackSongLines ──▶ useLyricsTimeline
```

## 取舍

- **为什么超时放 store 而不是 `apiClient.request`**：`request` 是纯 JSON 传输层，
  不知道调用方是否可重试；`songLines` 的重试语义属于歌词 store。`apiClient` 只负责
  `no-store`（所有 `/api/*` 都是实时数据，禁缓存 universally 正确）。
- **为什么 `terminate()` 必做而非可选**：它是 `handleSongLines` 永不返回的**直接机制**，
  一行差别；且「被终止 = 失败」是语义上更正确的契约，独立于超时。
- **为什么不对 `handleSongLines` 的逐行 analyzer fallback 加防御**：R3 修好
  `terminate()`/超时后，`analyze()` 必然 settle；再在 `handleSongLines` 加 `Promise.race`
  就是第二份超时实现。
- **为什么 `useLyricsMetadata` 对称改**：它与 `useSongLyrics` 是同形实现在途合并；只修
  一个会留下同样的死 pending 隐患，且「元信息能加载」只是触发时机的侥幸。

## 不做 ADR

三项改动都不满足「难以逆转 + 无上下文会惊讶 + 真实取舍」三条件：`no-store` 是默认值
修正，`terminate()` reject 是 bug 修复，store 超时是局部防御。记入 change-log 即可。

## 风险

| 风险 | 缓解 |
|---|---|
| `no-store` 让 `/api/library-revision` 探测等失去浏览器缓存 | 这些都是实时数据，禁缓存正确；renderer 内无任何依赖 HTTP 缓存的注释/测试（已 grep） |
| `analyzeBatch` 超时误伤大批量 | 按行数线性；`enrich` 失败本就 fallback 到进程内分析（`enrichment.ts:298-299`），不丢数据 |
| store 重发在慢网络下双倍请求 | 只重发一次；有 loading 态可见 |
| 迟到响应写脏缓存 | 复用 `requestEpoch` + `requestRevision` + `pending` 判等三重守卫 |
