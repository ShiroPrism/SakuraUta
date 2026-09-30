# Anki 收敛到 HTTP-first 并消除 DB 路径第二真相

## Goal

把 Anki 的业务能力从 IPC 迁到既有的进程内 HTTP 体系，删掉 renderer 侧那份 170 行的浏览器模式第二实现，并消灭 `main/index.ts` 里全仓最后一处 DB 路径第二真相。**不新建第二套传输框架。**

## 背景（2026-09-30 代码级审计事实）

- **只有 1 条 Anki IPC 是活的**：`anki-submit-card`（`useAnki.ts:229` → `preload.ts:30` → `main/index.ts:163-175` → `ankiService.submitAnkiCard:305`）。
- **2 条是死链**：
  - `anki-get-song-lyrics`（`main/index.ts:153-159` → `fileResolver.readLyricsMetadataFile:488`）—— renderer 已改走 HTTP `/api/lyrics-metadata`（`AnkiCardModal.vue:222`），`ankiGetSongLyrics` **零 renderer 调用方**。
  - `anki-check-connect`（`main/index.ts:161` → `ankiService.checkAnkiAvailable:47`）—— `checkAnkiConnect` 导出了但 `App.vue:645` 只解构 `submitCard`，**零消费者**。
- **最大的债是 `useAnki.ts:37-210`**：约 170 行浏览器模式的**完整第二实现**（自己重写 submit / 去重 / 建 note type，直连 AnkiConnect），行为与 main 侧不同（`SentAudio: ''` 无音频、错误文案分叉、`allowDuplicate` 路径差异）。`:229` / `:253` 正是 ADR-0038 决策 3 明令禁止的「IPC or HTTP 二选一」。
- **DB 路径第二真相**：`main/index.ts:42-50` 的 `resolveDesktopDbPath(appRoot)` = `data/okashi.sqlite` 若存在，否则 `data/okashi.db`；`:69` 赋值，`:37-40` 的 `getAppRoot()` 用 `process.resourcesPath`（打包）/ `__dirname/../../../..`（dev）。注释 `:67` 写着「Resolve db path from app root for Anki IPC handlers」—— **它只为 Anki 存在**，是全仓最后一处，也是 `apps/desktop/src` + `packages/*/src` 里唯一剩下的 `okashi.db` 引用。
- **core 没有 legacy `.db` fallback**：`packages/core/src/workspace-settings.ts:84-115` 的 `resolveWorkspacePaths` 优先级 = runtime → `data/settings.json` → env（`OKASHI_DB_PATH:109` 等）→ 默认 `data/okashi.sqlite`（`DEFAULT_DB_RELATIVE_PATH:51`）。core 里的「legacy」指 schema 标识（`schema-migration.ts:41-43`），不是文件名。
- **实测**：`data/` 下只有 `okashi.sqlite`，**没有 `okashi.db`**。其余所有模块（`searchRuntime.ts:40`、`libraryIndexer.ts:170`、`dictionaryService.ts:26,200`、`mediaHandlers.ts:472`←`apiServer.ts:308`、`workers/indexWorker.ts:83`）**早已走 canonical**。所以现状是：只有 legacy 文件的机器上，Anki 会指向一个**与全应用不同的库**。
- **Anki 不违反连接入口规则**：它不自己 `new Database`，而是经 `fileResolver.resolveAudioPath:181` / `readLyricsMetadataFile:488` → `getReadOnlyDb = openIndexRead`（`fileResolver.ts:8,154`）。违反的是**路径真相**规则。
- **ADR-0038 对 Anki 零提及**，而它 `:36` 的 IPC 保留清单是**封闭的**：`pick-*` / `window-*` / 事件推送 / `get-app-info`。Anki 三个 IPC 方法在清单之外 → **今天的代码与 ADR-0038 直接矛盾，且无任何 ADR 背书**。
- **Anki 全链路零测试**（`tests/`、`apps/desktop/tests/`、`packages/*/tests`、`scripts/` 全部搜过）。
- HTTP 基础设施**无需新管线**：`apiServer.ts:74-363` 是顺序 `if (await handleX(req,res,ctx)) return;` 链，handler 自匹配 URL 前缀并返回 boolean；形状见 `handlers/queryHandlers.ts:7-58`（`parseJsonBody`←`handlers/httpBody.ts:24`，413 走 `PayloadTooLargeError`）→ 校验 400 → 委派 ctx 注入的 service/usecase → `writeHead(200)` + JSON；catch → `500 {error}`。新增 Anki ≈ 一个 `handlers/ankiHandlers.ts` + 约 10 行 ctx 接线。

## Requirements

### R1 新增 `POST /api/anki/cards`

- 承接 `ankiService.submitAnkiCard`（`ankiService.ts:305-372`）的完整编排：去重 → 建 note type → add/append note → **ffmpeg 音频切片写入 `collection.media`**（`ankiService.ts:270-303`，`fluent-ffmpeg`）。
- ffmpeg 切片**保持在 main 侧**，走 HTTP 不影响它。
- **单次 await 到底**，不改成 task + poll（Q22 = a）。模态框已有 spinner，数秒的 loopback 同步请求无实际问题；task+poll 的先例（TTS 模型安装）存在是因为那是分钟级操作。
- `main/handlers/ankiHandlers.ts` 只做 transport：解析 body → 形状校验（400）→ 委派 → 写响应。**不得**把 `submitAnkiCard` 的规则搬进 handler（ADR-0038 决策 4）。
- ⚠️ 若编排中出现「含规则或整形」的部分，放 `main/usecases/`；但 AGENTS.md 明确 usecases **只三处**、不得扩成通用分层 —— 本次预期**不需要**新 usecase，`ankiService` 已经是服务层。

### R2 删除 2 条死 IPC 链（不迁移）

- `anki-get-song-lyrics`：删 `main/index.ts:153-159`、`preload.ts:24`、`env.d.ts:22`、`shared/types/anki.ts` 的 `AnkiLyricLine`（若确认无其它消费者）。
- `anki-check-connect`：删 `main/index.ts:161`、`preload.ts:27`、`env.d.ts:23`、`ankiService.checkAnkiAvailable:47`（若无其它消费者）、`useAnki.ts:252-267` 的 `checkAnkiConnect`。
- ⚠️ 删除前对每个符号做一次全仓 grep 确认零消费者，不要只信审计结论。

### R3 删除 `useAnki.ts:37-210` 的 170 行第二实现

- **删，不移植**（Q20 = a）。浏览器模式改走同一条 `POST /api/anki/cards`。
- 同时删除 `:229` / `:253` 的「IPC or HTTP 二选一」分支——收敛后只有一条路径，不需要分支。
- `useAnki.ts:42` 的 `callAnkiConnect`（直连外部 AnkiConnect）随第二实现一起消失；子任务 1 例外清单里的第 5 条届时失效，需从清单移除。
- **按父 PRD §环境定位（Q36）**：浏览器模式是**开发辅助环境，不是产品运行目标**，所以那 170 行的性质是「只为非产品环境维护的第二实现」—— 删除它是本策略的直接推论，不需要权衡。删除后浏览器模式会顺带走同一条 HTTP 路由并获得音频切片，这是**免费副作用**，不构成产品行为改变、不需要验证、不记入 change-log 的例外清单。

### R4 消灭 DB 路径第二真相

- 删 `main/index.ts:35,42-50,69` 的 `resolveDesktopDbPath` / `getAppRoot` / `dbPath`。
- Anki 侧改用与 `mediaHandlers.ts:472` 同源的 canonical 访问器（`apiServer.ts:308` 传的 `getCurrentDbPath()`），最终落到 `workspaceConfig.getWorkspacePaths():202-215` → core `resolveWorkspacePaths`。
- **不**在 core 里补 legacy `okashi.db` fallback（Q21 = a）。理由见上方实测事实：其余模块早就不用 fallback，补它等于把一个没人需要的兼容分支提升为全局规则，正是 AGENTS.md 禁止的兼容 shim。
- 验收：`grep -rn "okashi\.db" apps/desktop/src packages/*/src` 零命中。

### R5 保留的 IPC（必须给出明确原因）

| 能力 | 传输 | 保留原因 |
| --- | --- | --- |
| 浏览 `collection.media` 目录（`useSettings.ts:315-329` `browseAnkiMediaPath`） | IPC `pick-library-directory` | **原生系统目录选择对话框**，属 ADR-0038 决策 3 明列的「原生面」；它复用的还是既有的通用 pick 通道，不是 Anki 专属 IPC |

除此之外，Anki **没有任何能力需要 IPC**：AnkiConnect 调用从 main 发起（`ankiService.ts:29`），既不打开 Anki 应用也不用 shell。

### R6 类型与调用方同步

- `shared/types/anki.ts`：`AnkiCardPayload` 成为 HTTP 请求体类型；`AnkiSubmitStatus` / `AnkiSubmitResult` / `DuplicateNoteInfo` 保留（仍是响应体形状）；`AnkiModalTarget` 已是 renderer-only，不动；`AnkiLyricLine` 按 R2 处理。
- `env.d.ts:22-24` 的 `anki*` 三条声明全部删除。
- `preload.ts:24-32` 的 `anki*` 三个桥接全部删除。
- renderer 调用方（`App.vue:645,1011-1023,186-195`、`SongHitsCard.vue:84,154`、`SearchResultsPanel.vue:60`、`NowPlayingOverlay.vue:49`、`PlaybackQueueList.vue:23`、`SearchView.vue:29`、`useViewBindings.ts:101,371-411`）按新签名同步。
- 遵守 `apps/desktop/AGENTS.md` §本地约定：`main/index.ts`（及 `main/services/*`、`main/handlers/*`）、`preload.ts`、`env.d.ts` 三方一致。

### R7 启用 `window.okashi` 白名单门禁

子任务 1 的 design.md §5 明确把这条 gate 的启用**推迟到本子任务**（因为 Anki 三个方法删除前启用会立刻变红）。本子任务删完后启用：`no-ipc-business-search` 改为断言 `window.okashi` 上除白名单（`pick-*` / `window-*` / `on*` / `get-app-info`）外不得出现业务成员。

## 非目标

- **不动 Anki 设置的存储位置**（Q23 = a）。设置仍在 renderer localStorage（`useUiPreferences.ts:41-44,103-106,168-179`），`ankiConnectUrl` / `mediaPath` 仍随请求由客户端传给 main。这是 loopback 服务器上的 SSRF + 任意路径写入面，但**迁 HTTP 不会让它变差**（今天走 IPC 同样信任客户端），修它属于新功能范围。已记入 `closure-notes.md` §债务。
- 不改 Anki 卡片模板（`ankiService.ts:88-162`）、去重规则、note type 创建逻辑。
- 不给 `fluent-ffmpeg` 的子进程盲区改 gate 规则（Q29 = d 只登记豁免）。
- 不新增 Anki 相关设置项、不做 AnkiConnect 连接状态的 UI。
- 不改 `AnkiCardModal.vue:222`（子任务 1 已收）。
- **不为浏览器模式保留或新建任何 Anki 专属路径**（父 PRD §环境定位 / Q36）。浏览器模式不是产品运行目标；它删除第二实现后能否提交 Anki 卡片，只是观察项。

## Acceptance Criteria

- [ ] `POST /api/anki/cards` 存在，Electron 模式与浏览器模式走**同一条**路径
- [ ] `grep -rn "anki" apps/desktop/src/preload apps/desktop/src/renderer/env.d.ts` 零命中（Anki 不再出现在 IPC 面上）
- [ ] `grep -rn "ipcMain.handle('anki" apps/desktop/src/main` 零命中
- [ ] `useAnki.ts` 不再有直连 AnkiConnect 的 fetch，也不再有「IPC or HTTP」分支
- [ ] `grep -rn "okashi\.db" apps/desktop/src packages/*/src` 零命中
- [ ] `main/index.ts` 不再有 `resolveDesktopDbPath` / `getAppRoot` / 自算 `dbPath`
- [ ] Anki 读库路径与 `mediaHandlers` 同源（都走 `getCurrentDbPath()`）
- [ ] `grep -rn "new Database" apps/desktop/src/main` 仍只命中 `services/indexDb.ts`
- [ ] `window.okashi` 白名单 gate 已启用且全绿，无 `arch-gate:allow-*` 豁免
- [ ] `pnpm typecheck` / `pnpm test` / `pnpm check:architecture` / `pnpm --filter @okashi/desktop build` 全绿
- [ ] **实机（Electron，唯一的产品运行环境）**：选中歌词句 → 提交 Anki 卡片 → Anki 中出现带**音频**的笔记；重复提交走去重/append 分支且提示文案与收口前一致
- [ ] AnkiConnect 未启动时的错误提示与收口前**逐字一致**
- [ ] 设置页「浏览 collection.media 目录」仍走原生对话框且可用
- [ ] `dev:desktop:browser` **仅做开发辅助环境的最低可用性检查**：页面能加载、控制台无 error。**Anki 在浏览器模式下是否可用、是否带音频，一律不作为验收标准**（父 PRD §环境定位 / Q36）

## Notes

- ⚠️ **对子任务 1 的真实依赖**：R1 的错误文案要靠 `ApiError.detail`（子任务 1 步骤 1 产出）才能逐字透传。若子任务 1 尚未完成，本子任务必须等它的步骤 1 落地后再开始 R3。
- 决策依据见父任务 `../09-30-arch-closure/prd.md` §已决决策（Q20–Q23、Q29、Q31）。
- 本子任务是 ADR-0039 的主要素材来源：必须把「Anki 为什么从 IPC 迁走」「为什么 `pick-library-directory` 留下」「为什么 ffmpeg 子进程是被批准的例外」写进 `closure-notes.md` §ADR-0039 素材。
