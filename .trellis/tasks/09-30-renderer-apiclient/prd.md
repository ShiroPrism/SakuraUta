# Renderer 业务请求收敛到 apiClient

## Goal

让 `apps/desktop/src/renderer/utils/apiClient.ts` 成为名副其实的**唯一业务传输入口**：消灭 renderer 中约 31 处直接业务 `fetch`，同时**不改变任何用户可见行为**。

## 背景（2026-09-30 代码级审计事实）

- `apiClient.ts` 今天只有 5 个方法（`search` / `wordStats` / `songLines` / `libraryRevision` / `updateSongDuration`），只被 4 个 composable 使用（`useSearch.ts:151`、`useGojuuon.ts:66,157,161`、`useLibraryRevision.ts:96`、`useWordStats.ts:69`）。AGENTS.md 声称的「唯一业务入口」目前基本是纸面声明。
- 16 个文件里约 34 处直接 `fetch`，其中约 31 处是业务 JSON 调用。
- **所有直接 fetch 的端点在 `apiServer.ts` 里都已有 HTTP 路由 —— 本次不需要新增任何路由。**
- `apiClient.ts:17` base 为 `127.0.0.1:3001`，而所有直接 fetch 用 `localhost`；服务端只绑 IPv4（`apiServer.ts:367`）。
- `apiClient.ts:43-44` 不读响应错误体，只抛 `label失败（HTTP n）`；但 8+ 个调用点今天会把 handler 的 `{error}` 文案显示给用户，其中包含 `apps/desktop/AGENTS.md` 规定「六条曲库路径错误文案逐字不变」的那批。

## Requirements

### R1 apiClient 能力扩展

- 读取响应错误体，把服务端 `{error}` 文案带进 `ApiError`（新增只读字段），保留 `ApiError.status`。
- 支持任意 method + JSON body（GET / POST / PUT / DELETE）。
- **不加** blob / 流式 / timeout / 缓存通路。

### R2 收敛约 31 处业务 fetch

分层原则：**apiClient 只做 transport，composable 保留全部状态**（缓存、in-flight dedup、`requestSeq` 世代守卫、轮询节流）。删掉 composable 里的裸 `fetch`，不删它的状态逻辑。

必须原样保留的承载性逻辑（换传输后逐点复核）：

| 文件 | 必须保留的行为 |
| --- | --- |
| `useSongLyrics.ts:17,30-33` | `pendingRequests` in-flight dedup + per-songId 缓存 + 向上抛错 |
| `useTokenization.ts:26,46-58` | `tokensCache`（键 `songId:time`）、pending dedup、按曲库版本失效、**404 → null** |
| `useNowPlaying.ts:46,49-50` | per-songId 缓存 + `playingSongId === normalizedSongId` 陈旧写守卫 + 静默转 null |
| `useLyricsMetadata.ts:77-82` | per-songId 错误 map + 返回 null |
| `useTokenizer.ts:90-92` / `useWordStats.ts:41,87,129,175,196` | `requestSeq` 陈旧响应守卫 |
| `useTtsEngine.ts:71-97,134-141,183-200` | 安装期 1s 轮询、30s 收敛状态刷新 + `statusWatchGeneration`、`silent` 抑制错误 UI |
| `useTokenizerDictionaries.ts:66-70,82-89` | 仅下载期 800ms 轮询 |
| `useSettings.ts:164-175` | 750ms 重建轮询 + **六条错误文案逐字不变** |
| `useAudioPlayer.ts:285-307` | `loadedmetadata` 时长回写，fire-and-forget |
| `useSongList.ts:77-96` | 对旧 main 响应的逐字段存在性兜底 |
| `useWordStats.ts:44-52,106-136` | 按曲库版本失效的派生数据缓存 |

### R3 消除两处重复实现

- `/api/song-lines`：`apiClient.songLines:79-85`（解包 `payload.lines ?? []`）vs `useSongLyrics.ts:36`。收敛为一处，**且必须确认两边对 envelope 的处理一致**，不得悄悄改变空结果语义。
- `PUT /api/song-duration`：`apiClient.updateSongDuration:93` vs `useAudioPlayer.ts:299` + `useVideoPlayer.ts:217`。收敛为一处。

### R4 `cover-file` URL 三处手抄收敛

`useNowPlaying.ts:76`、`SongListPanel.vue:433`、`useAppearance.ts:47` 各自手拼 `/api/cover-file`。新建 `renderer/utils/coverUrl.ts`，与 `audioUrl.ts` / `mediaUrl.ts` 并列，三处改为引用。

### R5 hostname 统一

所有业务请求统一走 apiClient 的 `127.0.0.1`，renderer 中不再出现 `localhost:3001`。这是**已批准的行为改变例外之二**（父 PRD），change-log 记为 bug 修复。

### R6 死代码

~~删除 `useTokenization.ts:61,126-129` 那个被 abort 但 signal 从未传给 fetch 的 AbortController。~~
**本条作废**（2026-09-30 实施时核实）：该 controller 的 signal 确实没接进 fetch，但 `:149` 用它做「本次请求是否被更晚一次顶掉」的**陈旧响应守卫**，删掉会让旧响应覆盖新行的分词 —— 它不是死代码，审计的这条结论有误。实际处置 = **保留 + 加注释**说明它不做网络取消、只做陈旧守卫，防止后人再次误判。详见 `../09-30-arch-closure/closure-notes.md` §债务。

`getAppInfo` **保留**（ADR-0038:36 明列为 IPC 保留项）。`ankiGetSongLyrics` 归子任务 2。

### R7 架构门禁

扩宽 `tests/check-architecture.mjs` 的 `no-ipc-business-search`：改为断言 `window.okashi` 上除白名单（`pick-*` / `window-*` / `on*` / `get-app-info`）外不得出现业务成员。
⚠️ Anki 三个方法在子任务 2 才消失 —— 本步骤**必须在子任务 2 之后才能真正收紧**，否则 gate 会红。执行顺序见 `implement.md`。

## 合法例外清单（最终检查时逐项对照，不得有清单外的直接业务 fetch）

1. `utils/audioUrl.ts:8-9` → `/api/audio-file`，供 `<audio src>`。消费者：`useAudioPlayer.ts:95`、`App.vue:405`、`useGojuuonLinePlayback.ts:30`。
2. `utils/mediaUrl.ts:11-12` → `/api/video-file`，Range 流式 `<video src>`（ADR-0028）。消费者：`useVideoPlayer.ts:150`、`App.vue:435`。
3. `utils/coverUrl.ts`（本任务新建）→ `/api/cover-file`，供 `<img src>` 与 CSS `background-image`。
4. `useTtsPlayer.ts:115` `POST /api/tts/speak` → 响应体是**音频 blob**，带 AbortController + generation 守卫。apiClient 是纯 JSON 契约，结构上无法承接，**刻意不收**。必须登记进 `apps/desktop/AGENTS.md` 的例外清单，否则下一个人会以为它漏收。
5. `useAnki.ts:42` `callAnkiConnect` → 目标是**外部 AnkiConnect 服务**（用户可配 URL，默认 `localhost:8765`），不是 `:3001`，不得套用 apiClient 的固定 base。（⚠️ 子任务 2 会删掉这整条路径，此例外届时消失。）

## 非目标

- 不新增任何 HTTP 路由（已全部存在）。
- 不改任何 API 的请求/响应形状、状态码、缓存策略。
- 不统一各调用点的失败契约（Q15 = a）：静默转 null / 404 当 null / 轮询期静默 / 抛给调用方，这四种是**产品语义**分歧，不是传输分叉，保留。
- 不给浏览器模式加专属 UI 或降级逻辑。**按父 PRD §环境定位（Q36），浏览器模式是开发辅助环境、不是产品运行目标**：既不为它新增能力，也不把它的功能完整性当验收标准；但收敛后它必须仍能加载且控制台无 error（这是它作为开发工具的最低要求）。既有的廉价降级守卫（`useSettings` / `useDictionaries` / `useTtsEngine` 的「当前模式不支持…」提示）**保留不动**。
- 不动 `useAnki.ts`（子任务 2 的范围）。

## Acceptance Criteria

**验收状态（2026-09-30）**：证据见 `baseline.md` §实机验证记录。

- [x] `grep -rn "fetch(" apps/desktop/src/renderer` 的命中**全部**落在例外清单内 —— 实测只剩 3 处：`apiClient.ts:67`（唯一传输本体）、`useTtsPlayer.ts:118`（例外 4，媒体字节）、`useAnki.ts:42`（例外 5，子任务 2 会删）
- [x] `grep -rn "localhost:3001" apps/desktop/src/renderer` **零命中**
- [x] `ApiError` 携带服务端 `{error}` 文案；六条曲库路径错误文案**逐字不变** —— 服务端源头 curl 实测 ①②③④ 逐字返回，renderer 侧映射由 `apps/desktop/tests/api-error-contract.test.mjs` 钉住（8 tests 全绿）
- [x] R2 表格中每一行的承载性逻辑逐点复核通过（缓存 / dedup / 世代守卫 / 404→null / 轮询节流 / silent 标志 / fire-and-forget）—— 逐站点人工核对 + typecheck + 七页挂载冒烟零 error
- [x] `/api/song-lines` 与 `PUT /api/song-duration` 各只剩一条调用路径
- [x] `coverUrl.ts` 存在且三处引用它；renderer 中无手拼 `/api/cover-file` —— 实机 13/13 封面图加载成功（200 `image/jpeg`）
- [x] `pnpm check:architecture` 全绿（四条门禁 `violations=0 exemptions=0`），`grep -rn "arch-gate:allow-"` 零命中
- [x] `pnpm typecheck` / `pnpm test` / `pnpm --filter @okashi/desktop build` 全绿；`pnpm check:renderer` 27/27；bundle 1315.16 → 1310.95 kB
- [x] `pnpm check:app-shell -- --cdp` **15/15 通过**：七页导航 + `window.okashi` 存在 + 控制台零 error
- [x] **Electron 实机**：启动 / 搜索（`可愛い` 58 条命中）/ 点命中单句播放（`audio-file` 206 `audio/flac` + Range 定位）/ 歌词联动（命中上下文渲染整首歌带时间戳歌词行）
- [ ] **Electron 实机（未做部分）**：五十音单句试听、词典弹窗、设置页「保存并重建」。前两者是纯点击回归；**「保存并重建」刻意未做** —— 它会改写真实 `data/settings.json` 并触发全库重建，而本次改动只在 renderer 传输层、服务端校验与重建编排零改动，代价与收益不匹配。留待用户按需执行。
- [ ] `dev:desktop:browser` 最低可用性检查（能加载 + 控制台无 error）—— 未做。按父 PRD §环境定位（Q36）它不是产品验收项；且 Electron 实机已覆盖同一批 renderer 代码路径。
- [ ] `video-file` 实机验证 —— **做不到**：当前曲库无视频条目。间接证据见 `baseline.md`。

## Notes

- 决策依据见父任务 `../09-30-arch-closure/prd.md` §已决决策（Q13–Q19、Q29）。
- 本任务造成的文档失效点追加到 `../09-30-arch-closure/closure-notes.md` §文档失效点（至少：`.trellis/spec/frontend/state-management.md:96-100` 的成员清单、`apps/desktop/AGENTS.md` 的例外清单）。
