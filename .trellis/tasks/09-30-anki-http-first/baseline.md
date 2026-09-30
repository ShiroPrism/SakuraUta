# 基线与验收记录（implement.md 步骤 0 / 步骤 7 产出）

记录时间：2026-09-30 · 分支 `main` · 起点 commit `f918e08`（子任务 1 已落地：`ApiError.detail` 可用，0.1 ✅）

## 0.2 改动前基线

| 检查 | 结果 |
| --- | --- |
| `git status` | 干净（仅 `.trellis/tasks/09-30-*/` 三个文件有改动） |
| `pnpm typecheck` | ✅ 全部 Done（改动前跑过一次，绿） |

## 0.3 三条基准文案（⚠️ 静态取证，非实机）

本机**没有运行 Anki + AnkiConnect**（`POST http://localhost:8765 {action:'deckNames'}` 无响应），且改动前未起 Electron 实例打真卡，因此三条基准文案取自**未改动的代码路径**（`ankiService.submitAnkiCard` 与 `App.vue:1013-1023` 的展示逻辑本次都零改动，文案来源同一份代码 ⇒ 逐字等价由代码同一性保证，不由实机快照保证）：

| # | 场景 | 文案（逐字） | 来源 |
| --- | --- | --- | --- |
| ① | 提交成功 | 弹窗反馈 `✓ 已创建新卡片（${baseForm}）`；service 返回 `已创建新笔记（VocabKanji: X）` | `App.vue:1019` / `ankiService.ts:369` |
| ② | AnkiConnect 未启动 | `无法连接到 Anki，请确保 Anki 正在运行且已安装 AnkiConnect 插件` | `ankiService.ts:313` —— **已在改动后实机逐字验证**（见下方运行时探针 3） |
| ③ | 重复提交 | `已追加例句到已有笔记（VocabKanji: X）` + 弹窗 `✓ 已追加例句（X）`；槽满时 `该笔记的 4 个例句槽已满，无法继续追加` | `ankiService.ts:361,249` / `App.vue:1019` |

## 0.4 浏览器模式现状（观察项）

已确认旧 `useAnki.ts:152/177` 第二实现发 `SentAudio: ''`（无音频）。按父 PRD §环境定位（Q36）不取基线、不截图、删除后不验证 Anki 可用性。

## 0.5 apiServer 超时核验

`apiServer.ts` 的 `createServer`（`:83`）与 `listen`（`:367`）**均未显式设置任何 timeout**（全文件无 `requestTimeout` / `headersTimeout` / `server.timeout` 赋值）。Node 默认 `requestTimeout=300s` 只约束**接收请求**，响应侧无默认超时；ffmpeg 切片是句级片段（-0.2s/+0.5s padding，秒级编码）⇒ 单次 await 安全，无需调整（Q22=a 成立）。

## 0.6 删除清单逐符号 grep 复核（实际消费者数）

| 符号 | 消费者（改前全仓 grep） | 处置 |
| --- | --- | --- |
| `anki-get-song-lyrics` / `ankiGetSongLyrics` | 仅 preload 桥 + env.d.ts 声明，**零 renderer 调用** | 删（死链证实） |
| `anki-check-connect` / `ankiCheckConnect` / `useAnki.checkAnkiConnect` | 仅 preload/env.d.ts/useAnki 自身；`App.vue:645` 只解构 `submitCard`，**零外部消费者** | 删（死链证实） |
| `anki-submit-card` / `ankiSubmitCard` | **1 个活消费者**：`useAnki.ts:229` | 迁 HTTP 后删 |
| `AnkiLyricLine` | ⚠️ **有活消费者**：`AnkiCardModal.vue:149,171,223` + `AnkiCardPayload.selectedLines` | **保留**（closure-notes 前置纠正成立，prd R2 的前提不成立） |
| `ankiService.checkAnkiAvailable` | **有内部消费者**：`submitAnkiCard`（`ankiService.ts:309`） | **保留**（只失去 IPC 外部调用方；不动导出面，diff 最小） |
| renderer `callAnkiConnect` | 仅第二实现内部 | 随第二实现删 |
| `dbPath` / `getAppRoot` / `resolveDesktopDbPath` | 仅 `main/index.ts` 自身，且只为 Anki IPC 服务 | 删 |

## 改动后验证（步骤 7）

| 项 | 结果 |
| --- | --- |
| `pnpm typecheck` | ✅ 全部 Done，零 error |
| `pnpm test` | ✅ exit 0（indexer 48/48 等全绿） |
| `pnpm check:renderer` | ✅ **35 tests / fail 0**（27 既有 + 8 新增 `anki-handler.test.mjs`） |
| `pnpm check:architecture` | ✅ 8 tests 全过；四条门禁 `violations=0 exemptions=0`；`no-ipc-business-search` 已升级为 `window.okashi` 白名单断言（夹具含 `ankiSubmitCard` 命中用例） |
| `pnpm --filter @okashi/desktop build` | ✅ exit 0：`out/main/main.js` 143.33 kB、`out/preload/preload.cjs` **2.44 kB**（原 2.80 kB，三个 Anki 桥被删的旁证）、renderer bundle **1,304.83 kB**（子任务 1 收口时 1,310.95 kB，**-6.1 kB** ≈ 170 行第二实现被删的旁证） |
| eslint（全部改动文件） | ✅ exit 0 |

### prd.md §Acceptance Criteria 逐条 grep

| 断言 | 结果 |
| --- | --- |
| `grep -rn "anki" apps/desktop/src/preload apps/desktop/src/renderer/env.d.ts`（含 `-i`） | ✅ 零命中 |
| `grep -rn "ipcMain.handle('anki" apps/desktop/src/main` | ✅ 零命中 |
| `useAnki.ts` 无直连 AnkiConnect fetch / 无「IPC or HTTP」分支 | ✅ `grep "callAnkiConnect\|window.okashi" useAnki.ts` 零命中；renderer 裸 fetch 只剩 `apiClient.ts` 与 `useTtsPlayer.ts`（登记例外） |
| `grep -rn "okashi\.db" apps/desktop/src packages/*/src` | ✅ 零命中 |
| `grep -rn "resolveDesktopDbPath\|getAppRoot" apps/desktop/src` | ✅ 零命中 |
| `grep -rln "new Database" apps/desktop/src/main` | ✅ 只命中 `services/indexDb.ts` |
| `grep -rn "arch-gate:allow-" apps/desktop/src packages` | ✅ 零命中（白名单门禁未用豁免放行） |
| Anki 读库路径与 mediaHandlers 同源 | ✅ `apiServer.ts` 的 `ankiCtx.getDbPath = searchRuntime.getCurrentDbPath` / `resolveAudioPath = searchRuntime.handleResolveAudioPath`，与 `handleSongStatsRequest`（`mediaHandlers.ts:472` 的 dbPath 来源）同一函数 |

### 运行时探针（真实 dev 实例，`pnpm dev:desktop` 起、验证完已杀掉，端口 3001/9222 已释放）

| # | 探针 | 结果 |
| --- | --- | --- |
| 1 | `POST /api/anki/cards` body `{}` | ✅ **400** `{"error":"Invalid Anki card payload"}` |
| 2 | `POST /api/anki/cards` body `{oops` | ✅ **400** `{"error":"malformed JSON body"}` |
| 3 | `POST /api/anki/cards` 合法 body + `ankiConnectUrl: http://127.0.0.1:1`（保证不可达，不触碰任何真实 Anki） | ✅ **200** `{"status":"error","message":"无法连接到 Anki，请确保 Anki 正在运行且已安装 AnkiConnect 插件"}` —— 基准文案②**实机逐字一致**，且证明领域失败走 200（design.md §1 错误模型在运行时成立）、`resolveAudioPath` 补全链未抛错 |
| 4 | `GET /api/anki/cards` | ✅ 404（只接管 POST） |
| 5 | 回归：`GET /api/search?word=可愛い`、`GET /api/settings` | ✅ 正常返回（既有路由未受影响） |
| 6 | `pnpm check:app-shell -- --cdp` | ✅ **15/15**：七页导航渲染有内容、`window.okashi` 存在、控制台零 error（覆盖 7.7；同时是 Electron 模式 renderer 健康的实机证据） |

### 未能实机验证的项（如实记录，不编造）

- **真实 Anki 出卡（7.3 的成功路径 + 笔记带音频）**：本机没有运行 Anki + AnkiConnect（deckNames 探测无响应），无法提交真卡。间接证据：①`ankiService.submitAnkiCard` 及其下游（模板 / 去重 / add / append / ffmpeg 切片）**零改动**，只是调用方从 IPC handler 换成 HTTP handler；②探针 3 证明 main 侧编排链跑到 AnkiConnect 边界为止全部正常；③handler 形状测试钉住 200/400/500 与领域结果透传；④文案①③出自未改动的同一份代码。**留给用户实机复核**：选中歌词句 → 提交 → Anki 出现带音频笔记；重复提交走 append。
- **3.6（换曲库根后 Anki 跟随 settings.json）**：换根会触发全库重建、动用户真实设置，不在本环境执行。代码级证据：`ankiCtx.getDbPath/resolveAudioPath` 与音频/视频端点共用 `searchRuntime` 的同一份 `currentDbPath`（`initializeServices` 每次重建后从 `getWorkspacePaths()` 重读）。
- **7.5（设置页浏览 collection.media 原生对话框）**：需要 GUI 交互；`browseAnkiMediaPath` 与其 `pick-library-directory` IPC **零改动**（保留项），app-shell CDP 冒烟中设置页正常渲染。
- **7.8（从命中条目提交 Anki 卡片的 UI 全链路）**：依赖真实 Anki，同上未做；`SongHitsCard → openAnkiModal → AnkiCardModal → App.handleAnkiSubmit → useAnki.submitCard` 的接线经 typecheck 与 15/15 CDP 冒烟覆盖到「页面渲染无 error」层级。
- **7.4（浏览器模式最低可用性）**：本环境无法起独立浏览器做控制台检查。风险极低：renderer 产物与 Electron 模式同一份（CDP 冒烟已零 error），`useAnki` 的改动只删分支不加 API；无 preload 时 `apiPost` 直接走 fetch，行为与其余已收敛端点一致。按 Q36 记为观察项。
