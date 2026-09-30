# 技术设计 — Renderer 业务请求收敛

## 1. apiClient 的扩展形状

现状（`apiClient.ts`，101 行）：

```
const API_BASE = 'http://127.0.0.1:3001'                      // :17
class ApiError extends Error { readonly status: number }         // :20-28
async function request<T>(path, label, init?): Promise<T>        // :41-47  ← !ok 时直接抛，不读 body
function buildQuery(params)                                      // :30-39  ← 丢 undefined / ''
```

目标形状（**最小扩展**，不引入通用 HTTP 层）：

```
class ApiError extends Error {
  readonly status: number
  readonly detail: string | null   // 新增：服务端 {error} 文案，读不到则 null
}

async function request<T>(path, label, init?): Promise<T>
  // 改动点：!ok 时先尝试 response.json() 取 {error}，失败则 detail = null
  // message 优先用 detail，回落 `${label}失败（HTTP ${status}）`
```

关键约束：
- **错误体读取必须是 best-effort**。有些 500 可能没有 JSON body（`apiServer.ts:333,360` 的 404/400 有，但不保证全部）。读失败时 `detail = null`，message 回落到现有格式 —— 这样**没有 detail 的调用点行为完全不变**。
- `message` 的构造要保证：今天显示 `payload.error` 的调用点在改用 `ApiError` 后**取到同一个字符串**。最省事的做法是让 `ApiError.message` 在有 detail 时**就是** detail 本身，而不是把 detail 拼进 `label失败（…）` —— 否则六条曲库路径文案会多出前缀，直接违反门禁。
- 不为 method 引入枚举或 builder；继续用 `RequestInit`（现在 PUT 已经是这么走的，`apiClient.ts:93`）。
- 不加 timeout / retry / 缓存 / 拦截器。这些属于「无 ADR 依据的抽象」。

## 2. 每个调用点的错误映射策略（Q15 = a：保留各自契约）

apiClient 只负责**抛**。各 composable 在自己的 catch 里把 `ApiError` 映射回它今天的语义：

| 今天的语义 | 收敛后写法 |
| --- | --- |
| 静默转 null（`useNowPlaying:49`、`useWordDetailPopup:73`、`useLyricsMetadata:77-82`） | `catch { return null }`（照旧，只是 try 里换成 apiClient 调用） |
| 404 → null，其它 → null（`useTokenization:95-97,105`） | `catch (e) { if (e instanceof ApiError && e.status === 404) … }`，保持两分支都返回 null 的现状 |
| 轮询期静默（`useTtsEngine` / `useTokenizerDictionaries` 的 `silent` 标志） | `silent` 判定留在 composable，不进 apiClient |
| 把服务端文案显示给用户（`useDictionaries:50-52,86-88,102-104`、`useSettings:212-214`、`useTokenizer:208-213`、`useTokenizerDictionaries:100-102,120-122`、`useTtsEngine.readErrorMessage:22-25`） | 改取 `ApiError.detail ?? ApiError.message` |
| 抛给调用方（`useSongLyrics:39`） | 直接不 catch |

⚠️ `useTtsEngine.readErrorMessage`（`:22-25`）今天自己读 body 再回落 status，收敛后应改为读 `ApiError.detail`，**并删除这个本地 helper**——否则「怎么从响应里取错误文案」这条规则又有了第二份实现。

⚠️ envelope 差异必须逐点核对，不能假设统一：
- `{dictionaries: []}` 且有 Array 守卫（`useDictionaries:33`）
- `{songs, roots}` 且容忍旧 main 缺字段（`useSongList:75-96`）
- `{lines}` 只在 `apiClient.songLines:79-85` 被解包

## 3. 重复实现的收敛方向（Q19 = a）

- **song-lines**：`useSongLyrics` 保留 `pendingRequests` dedup 与 per-songId 缓存，**transport 换成 `apiClient.songLines`**。删除 `useSongLyrics.ts:36` 的裸 fetch。收敛前先确认 `useSongLyrics` 今天对 `{lines}` 的处理与 `apiClient.songLines` 的 `payload.lines ?? []` 一致；若不一致，以**现有 `useSongLyrics` 的行为**为准（零行为改变优先于「让 apiClient 的既有方法保持不变」）。
- **song-duration**：`useAudioPlayer.ts:299` 与 `useVideoPlayer.ts:217` 都改为调 `apiClient.updateSongDuration`，两处都保留 fire-and-forget（`.catch(() => {})`）。

## 4. `coverUrl.ts`

与 `audioUrl.ts:8-9` / `mediaUrl.ts:11-12` 同构：一个导出函数，接 songId（或现有三处各自传的参数形态），返回 `/api/cover-file` 的绝对 URL。三处引用点：
- `useNowPlaying.ts:76`（`<img src>`）
- `SongListPanel.vue:433`（`<img src>`）
- `useAppearance.ts:47`（CSS `background-image`）

⚠️ `useAppearance.ts:47` 是 CSS 上下文，注意 URL 里的引号/转义不要被破坏。

## 5. 架构门禁的扩宽（R7）与执行顺序陷阱

`tests/check-architecture.mjs` 是数据驱动的（`{id, title, scopes[], patterns[], allowlist[]}`，per-file 豁免需写理由，注释行跳过 `:85-88`）。现有 `no-ipc-business-search` 只匹配 `search|wordStats`（`:71`），所以 `window.okashi?.ankiSubmitCard` 今天能过。

**陷阱**：如果在本子任务里就把 gate 收紧成「白名单外不得有业务成员」，gate 会**立刻变红**，因为 Anki 三个方法要等子任务 2 才消失。

处理方式：
- 本子任务**只登记**这条 gate 的目标形态（写进 `implement.md` 的最后一步 + `closure-notes.md`），**不启用**它。
- 子任务 2 删掉 Anki IPC 后，由子任务 2 或父任务的集成复核步骤启用该 gate。
- 这样避免用 `arch-gate:allow-*` 豁免来「暂时放行」——AGENTS.md 要求批次完成后必须删豁免收网，一开始就不引入豁免更干净。

## 6. 不做的事（防止范围蠕变）

- 不把 `useTtsPlayer` 的 blob 请求塞进 apiClient（Q14 = a）。
- 不动 `useAnki.ts`（子任务 2）。
- 不删 `getAppInfo`（ADR-0038:36 明列保留）。
- 不统一失败契约（Q15 = a）。
- 不给 apiClient 加 baseURL 配置化 / 环境探测 —— 现在硬编码 `127.0.0.1:3001` 在 dev、browser、打包三种模式下都成立（服务端固定绑该地址），配置化是无需求的抽象。
- 不引入 EventSource / WebSocket 替换现有轮询（审计确认仓库刻意用轮询，见 `useTtsEngine.ts:31-32`、`useTokenizerDictionaries.ts:4-5` 的注释）。

## 7. 回滚

本子任务全部改动都在 renderer + 一个 util + 一处 gate 登记，**不涉及 schema / API 形状 / main 进程逻辑**，因此每个 commit 都可独立 `git revert`。提交切分见 `implement.md`。
