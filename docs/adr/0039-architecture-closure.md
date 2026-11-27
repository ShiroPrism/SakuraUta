# ADR-0039: 架构收口 —— Anki 传输归属、召回单一实现与 TTS 引擎回收

- 状态：**已接受（2026-09-30）**。本 ADR 记录 0.38.0「架构收口」批次的决策：把 ADR-0038 确立的边界执行到底，消灭残留的第二真相 / 第二条传输 / 第二套实现 / 悬空资源，**不引入新边界、不新增抽象层**。改动明细见 `change-log/0.38.0.md`。

> **修订注记（2026-11-27）**：0.85.0 治理批次彻底退场了纯浏览器开发辅助模式（移除 `pnpm dev:desktop:browser*`、`vite.config.ts` 与 `concurrently`），Electron 桌面壳现为唯一的开发与产品运行环境；同时 `ipc-native-surface-only` 已收窄移除 `getAppInfo`。
- 相关：ADR-0038（本 ADR 落实其未完成的收敛，并以修订注记更正其「后果」段的一处失效判断与决策 1/3 的两处失效引用）、ADR-0037（TTS 引擎抽象——本 ADR 补齐其决策 5 未覆盖的退出期引擎回收，已随第四次修订注记登记）、ADR-0017（`:30` 拒绝把 jp-nlp 拉进查询层——决定了召回编排的落点）、ADR-0009（查询双路与汉字变体——两侧编排均已合规，本 ADR 只收敛编排的**份数**）、ADR-0013（`isContentPos` 词频口径的出处）、ADR-0011（工程健康审计基线——「契约多份拷贝」的候选生成两套在本批次消解）。

## 背景

上一轮收敛（0.37.0 的 C1–C6，ADR-0038）之后仍残留五类边界问题，全部有 file:line 级证据（2026-09-30 收口审计）：

1. **renderer 业务请求未完全收敛到 apiClient**。0.37.0 C3 建立 `renderer/utils/apiClient.ts` 后，仍有 16 个文件约 34 处裸 `fetch`；基址存在**两份互相矛盾的真相**（apiClient 用 `127.0.0.1`、其余全用 `localhost`，而服务端只绑 IPv4 —— `localhost` 在偏好 IPv6 的机器上先解析到 `::1` 连不上）；`cover-file` 的 URL 规则被手抄三份。
2. **Anki 绕过 HTTP-first 边界**。ADR-0038 `:36` 的 IPC 保留清单是**封闭的**（`pick-*` / `window-*` / 事件推送 / `get-app-info`）且不含 Anki，而 `anki-submit-card` 等三条 IPC 长期承载业务能力 —— **代码与 ADR 直接矛盾且无任何 ADR 背书**。同时 `main/index.ts` 自算 DB 路径（`resolveDesktopDbPath`，全仓最后一处 DB 路径第二真相，且是唯一还读 legacy `data/okashi.db` 的地方），`useAnki.ts:37-210` 还有一份约 170 行**只为浏览器模式存在**的第二实现（自己重写 submit / 去重 / 建 note type，直连 AnkiConnect，行为与 main 侧分叉）。
3. **TTS 引擎生命周期存在悬空资源**。ADR-0037 决策 5 确立了「本进程 spawn」身份用于**重启**归属判断，但对**应用退出**只字未提；引擎是 `detached:true` + `unref()` 起的，`apiServer` 的 `shutdown()` 七步里从来没有 TTS ⇒ 退出后 VOICEVOX 存活并占着 50021。`getRuntime()` 在 `enginePath` 变化时静默替换 runtime，旧 Manager 连同 spawn 身份与 ChildProcess 句柄一起被丢弃。`packages/tts` 内另有两处泄漏：启动轮询超时不 kill 子进程也不清身份；无 `exit` 监听导致引擎自崩后 `wasSpawnedByUs()` 说谎。
4. **搜索召回存在第二实现（审计 A-03）**。桌面端 `main/services/searchEngine.ts` 与 CLI 的 `handleSearch` 各持一份分层候选编排且已真实分叉；`SEARCH_CANDIDATE_BUDGET = 32` 各写一遍；root `AGENTS.md` 长期把它登记为「⚠️ 已知未收敛」。ADR-0038「后果」段声称它「随 C1/C5/C3 一起消解」—— **未发生**（已加修订注记）。
5. **文档与规则漂移**。详见 `change-log/0.38.0.md` §文档收口；本 ADR 只记其中构成决策依据的一条：`change-log/0.3.0.md:22`（desktop **刻意移除**動詞変形相关字段与函数）与 `change-log/0.9.0.md:32`（分层预算**含**動詞変形：「原文 → 双路 base/surface → 动词变形 → 汉字变体填充」）对同一问题**互相矛盾** ⇒ 「搜索要不要動詞変形」这个决策从未被干净地做过。

## 决策

### 1. renderer 业务传输收口：基址单一真相、错误契约可执行化、媒体字节例外显式登记

- 新增 `renderer/utils/apiBase.ts`：基址**唯一**一份（`http://127.0.0.1:3001`），apiClient 与三个媒体 URL 构造器（`utils/audioUrl.ts` / `mediaUrl.ts` / `coverUrl.ts`）共用；hostname 由 `localhost` 统一为 `127.0.0.1`（服务端只绑 IPv4，见背景 1）。`cover-file` 的三处手抄合为 `coverUrl.ts`。
- `ApiError` 增加 `detail` 字段承载服务端 `{error}` 文案；**有 detail 时 `message` 就是它本身、不拼任何前缀** —— `workspaceConfig.validateLibraryPaths` 的六条曲库路径文案是前端契约（该文件 `:259` 明写「逐条错误文案是前端契约，不得改动」），拼前缀会让它们逐字失真。补 `apiGet/apiPost/apiPut/apiDelete` 通用方法与 `apiErrorMessage` 三分支规则。
- 约 34 处裸 fetch 分批收敛；各调用点**原样保留**自己的失败契约（有的显示服务端文案、有的显示固定文案、有的吞掉），**不借机统一** —— 统一错误文案是行为改变，不属于收口。
- 媒体字节例外**显式登记在 `apiClient.ts` 头部**：`audioUrl`（audio-file）/ `mediaUrl`（video-file，Range 流式）/ `coverUrl`（cover-file）/ `POST /api/tts/speak`（响应体是音频 blob，带 AbortController 与 generation 守卫）。前三类是 ADR-0038 决策 3 点名的例外；`/api/tts/speak` 与之同类（响应体是音频），只是触发动作是 POST。**不登记就会被当成「漏收」而被下一个人塞进 apiClient**，那会污染一个纯 JSON 契约的模块。
- **不为每个端点包具名方法**：本决策收敛的是**传输决策**（基址、错误模型、JSON 解析），不是端点清单。绝大多数端点只有一个调用点，再包一层具名方法只是把路径字符串从 composable 搬进来，既不减少重复也丢掉就近可读性；只有需要额外整形的端点（`songLines` 解包 `{lines}`）才值得具名。
- **「六条曲库路径文案逐字不变」从散文变成可执行断言**：`apps/desktop/tests/api-error-contract.test.mjs`（环境无关，由 `pnpm check:renderer` 自动发现）。这是「散文约束必然漂移、门禁不会」的又一实例 —— 反例证据是 `.trellis/spec/frontend/state-management.md` 的 `window.okashi` 清单**自称「已按实际通道更正」却第二次与代码不符**。
- **类型窄化会催生第二实现**（教训登记）：`/api/song-lines` 的响应曾有三份宽窄不同的类型描述，`apiClient.songLines` 声明成窄视图 `GojuuonSongLine` 正是 `useSongLyrics` 无法复用、只能自己再拼一次 URL 与解包的直接原因。已把返回类型放宽到端点真实返回的 `SongLine`（`SongLine[]` 可赋给 `GojuuonSongLine[]`，五十音页零改动）。main 侧两处缺 `endTime` 的标注仍记债（见 §后果）。

### 2. Anki 业务能力迁到 HTTP；IPC 只留原生对话框；删除浏览器模式第二实现

- 新增 `POST /api/anki/cards`（`main/handlers/ankiHandlers.ts`，transport-only：parseJsonBody → 形状校验 → 委派 `ankiService.submitAnkiCard` → 写响应）。**不新建 usecase** —— `submitAnkiCard` 已是服务层编排，而 root AGENTS 明确 `main/usecases/*` 只三处、不得扩成通用分层。`dbPath` 与 `resolveAudioPath` 经 ctx 注入，取自 `searchRuntime` 的 `currentDbPath` —— 与 `mediaHandlers` 同源。
- 删除三条 `ipcMain.handle('anki-*')`（其中 `anki-get-song-lyrics` 与 `anki-check-connect` 经全仓 grep 证实是**死链**，零 renderer 调用，直接删不迁移）、preload 的三个桥接与 `env.d.ts` 声明。迁移后 `window.okashi` 面**恰好等于**原生面白名单。
- `browseAnkiMediaPath` **留下**：它复用的 `pick-library-directory` 是原生系统目录对话框（ADR-0038 决策 3 明列的原生面），不是 Anki 专属 IPC。
- `useAnki.ts` 的约 170 行浏览器模式第二实现**删除而不移植**（230 行 → 59 行）。理由不是「代码重复」，而是决策 8 的环境定位：浏览器模式不是产品运行目标，「一个能力若只在浏览器模式下需要第二条路径，那条路径就不该存在」。**被否决的备选：把它移植成 HTTP 直连**——那会为非产品环境继续维护一份与 main 侧行为分叉的 submit / 去重 / note type 逻辑，正是要消灭的东西。
- 门禁从「只禁 search/wordStats」升级为**白名单断言**并改名 `ipc-native-surface-only`：原 `no-ipc-business-search` 只匹配 `search|wordStats`，`window.okashi?.ankiSubmitCard` 一直能通过 —— 这正是 Anki 能在 IPC 上滞留至今的**结构原因**。改名是因为 id 会出现在 `// arch-gate:allow-<id>` 豁免注释里，名不副实会误导（`change-log/0.37.0.md` 里的旧名是冻结的历史记录，不改）。
- **Anki 只做 handler 形状测试、不做端到端测试**（`apps/desktop/tests/anki-handler.test.mjs`，stub service，钉住 400/200/500 与领域结果透传）：端到端出卡需要真实 Anki + AnkiConnect + collection.media 目录 + ffmpeg，环境相关，违反「测试必须环境无关」的仓库纪律。「Anki 无端到端测试」是**决定**不是疏漏。

### 3. Anki 的索引库路径并入统一 workspace 解析，删除 legacy `.db` fallback

- 删除 `main/index.ts` 的 `dbPath` / `getAppRoot` / `resolveDesktopDbPath`（只为 Anki IPC 存在），Anki 改经 `getCurrentDbPath()` → `resolveWorkspacePaths`（ADR-0038 决策 6），**自动获得** `settings.json` 优先级与 `OKASHI_DB_PATH` env override —— 迁移前 Anki 两者都无视。
- **不补 legacy `okashi.db` fallback（被否决的备选）**：`data/` 实测只有 `okashi.sqlite`；其余全部模块（searchRuntime / libraryIndexer / dictionaryService / mediaHandlers / indexWorker）早已走 canonical 解析，只有 legacy 文件的机器上它们今天已经在用 `okashi.sqlite`。补 fallback 等于把没人需要的兼容分支提升为全局规则，且会让 Anki 与全应用**指向不同的库**。
- ffmpeg 长请求保持**单次 await**、不改 task+poll：`apiServer` 的 `createServer`/`listen` 未显式设任何 timeout（Node 默认 `requestTimeout=300s` 只约束接收侧），ffmpeg 句级切片是秒级操作，落在安全区；task+poll 的先例（TTS 模型安装）存在是因为那是**分钟级**。

### 4. Anki 的领域失败返回 200 + 带内 status，而不是 HTTP 错误码

`POST /api/anki/cards` 对**所有领域结果**（成功 / 去重 append / AnkiConnect 不可达 / 数据库未就绪）返回 `200 + AnkiSubmitResult`（形状与 IPC 时代逐字不变），只有 body 非法 → 400、未预期异常 → 500。

- 理由：「AnkiConnect 没开」「找到重复笔记」是**领域结果**不是 HTTP 层失败，renderer 靠 `result.status` 分支处理；映射成 4xx 会迫使所有调用方重写并改变错误语义，违反收口的「零行为改变」约束。**HTTP-first 不等于把所有失败都变成 HTTP 错误码** —— 未来读者看到 200 里有 `status:'error'` 时，答案在这条。
- **被否决的备选：领域失败映射 4xx/5xx + 调用方读错误体**——除上述语义破坏外，还会与决策 1 的 `ApiError` 契约纠缠（`apiErrorMessage` 会把领域文案当传输错误兜底），得不偿失。
- 迁移带来一处**已登记的行为改变**（change-log 0.38.0 例外之三）：未预期异常（如例句槽已满）此前经 Electron 包装成 `Error invoking remote method 'anki-submit-card': Error: <文案>` 展示给用户，现在是 500 `{error}` → `ApiError.detail` → 干净文案。这是离开 IPC 的必然结果，无法也不应在 HTTP 上复刻 Electron 的包装格式，且是单向改善。所有 200 领域结果文案逐字不变。

### 5. 召回候选编排收敛为 `@okashi/jp-nlp` 的单一实现；分歧以参数固化

- 落点 = `packages/jp-nlp/src/search-candidates.ts` 的 `buildSearchCandidates(input, analyzer, options)`。**不落 `packages/search`**：ADR-0017 `:30` 明确拒绝给查询层加 `@okashi/jp-nlp` 依赖——「不会因引入 `@okashi/jp-nlp` 而把 Lindera native 绑定拖进查询层与它的单测」（search 的依赖至今只有 `@okashi/core` + `better-sqlite3`，本次保持其**源码零改动**）。jp-nlp 本来就拥有全部变体原语（`expandKanaVariants` / `expandReadingCandidates` / `expandKanjiVariants` / `expandJapaneseVerbForms` / `normalizeJapaneseInput`）与 `analyzeForSearch`，编排放在原语旁边是最自然的内聚。**不新建 package**：ADR-0038「明确不做」禁止。
- 为此给 jp-nlp 增加 `@okashi/core` 依赖：AGENTS 记载的依赖方向就是 `core ← 其余包`，core 零依赖 ⇒ 结构上不可能成环；ADR-0017 `:30` 反对的是**反方向**（search → jp-nlp）。**被否决的备选：把谓词经参数注入以回避依赖边**——依赖边本就合法，注入只会把契约拆散。
- **分歧以参数固化，不裁决**：`SEARCH_CANDIDATE_PRESETS.{desktop,cli}` 是两侧 flag 组合（romaji 归一化 / hangul 守卫 / 動詞変形 / 词性过滤 / surface 入候选）的**唯一**真相。理由见背景 5 —— `0.3.0.md:22` 与 `0.9.0.md:32` 互相矛盾，说明「desktop 要不要動詞変形」从未被干净决策过；裁决需要产品判断，不该搭收口的车。**被否决的备选：借收敛顺手统一两侧 flag**——那是一次无人背书的行为改变，且 golden 会立刻抓住它。裁决时的动作 = 改 preset + 独立 commit 更新 golden。
- `SEARCH_CANDIDATE_BUDGET = 32` 单一来源于 jp-nlp，但**截断动作留在调用方**（desktop 正常路径与 CLI 各自 `slice(0, BUDGET)`）：desktop 的「整词优先早退」路径把 wordLayer **整个不截断**地交给 `searchAny`，若把截断塞进 builder 会静默改变它。
- 结果**恒带 `wordLayer` 字段**（L1 快照），`executeSearch` 只调**一次** builder。规划草案里的 `wordLayerOnly` flag 被否决：照草案 desktop 需要在早退判定前后各调一次 builder，产生第二次 `analyzeForSearch` 往返（WorkerAnalyzer 是跨线程请求），原实现没有。
- **整词优先早退的三条既有行为刻意保留，不要顺手「修」**（`searchEngine.ts` 内有显式警告注释 + golden 的 `desktopWordLayer` 条目钉住，触发词 `食べて寝る`）：① 早退是**调用方控制流**，不进 builder；② 早退 `searchAny(wordLayer)` **刻意不带 `primaryTerm`**（换了排序键——`search/src/index.ts:241-288` 的 whole-strength 打分依赖它）；③ 早退路径**刻意不做 32 预算截断**。
- **「零行为改变」靠 golden 逐位比对证明，不靠人工 review**：候选生成是纯函数（词 → 分析 → 候选数组），先临时脚本 dump 收敛前真实代码的候选数组（13 词 × desktop/desktopWordLayer/cli 三套键）建 `tests/fixtures/search-recall-golden.json`，再建 builder + 委派；每一步之后 `sha256sum -c` 证明 golden **零改动**（顺序敏感——调用方 `slice(0,32)` 使插入序可观察）。永久门禁 `tests/check-search-recall.mjs`（`pnpm check:search-recall`）**直接调 builder**、不依赖调用方本地函数是否存在。词典口径固定 **ipadic 默认 + cc-cedict 双路、不加载用户词典、不读 settings.json**（否则 golden 随机器漂移）；分工是 golden 钉「编排逻辑」、CLI 实机基线钉「生效词典下的端到端输出」。纪律：**golden 变了绝不许改 golden 来「通过」**，唯一允许更新 golden 的场景 = 有意的行为改变且独立 commit。
- **CLI romaji bug 单独修、独立 commit**（本批次三处已批准行为改变之二）：翻转 `PRESETS.cli.normalizeRomaji` false→true 前，程序化断言既有 13 词 × 全部 golden 键**零变化**；只有 `kawaii` / `damasu` / `itai` 三个探针的 cli 条目改变（如 `["kawaii"]` → `["kawaii","かわいい","カワイイ"]`）；实机 `pnpm dev:cli -- search kawaii` 从 `No result` 变为有结果。规划期担心的「归一化溢出到非 romaji 输入」未发生（中止判定未触发）。

### 6. core 保留两个词性谓词：`isContentPos`（词频口径）与 `isRecallContentPos`（召回口径），不得合并

desktop 的 `searchEngine.ts` 曾自持一份 `isContentTokenPos`，是词性规则的**第三份真相**。本次原样搬进 `packages/core/src/pos-taxonomy.ts` 并改名 `isRecallContentPos`（零行为改变）。core 从此**刻意并存两个词性谓词**：

| 谓词 | 规则形状 | 服务对象 | 对 `unknown` / `接続詞` / `感動詞` |
| --- | --- | --- | --- |
| `isContentPos` | **包含式**白名单（`CONTENT_POS_HEADS`） | 词频统计与展示（ADR-0013 / 0017） | `false`（排除） |
| `isRecallContentPos` | **排除式**（只排 `助詞` / `助動詞` / `記号` 前缀） | 搜索召回与「整词优先早退」判定 | `true`（放行） |

- **合并它们会静默改变召回**：候选集与 `shouldPreferWholeWordSearch` 的判定（用同一谓词）都会变，且没有任何测试会红——两个谓词的差异只在 `unknown` / `接続詞` / `感動詞` 这三类上显现。`packages/core/tests/pos-taxonomy.test.ts` 用**对照断言**钉死两者对这三类答案相反；搬迁的三步语义（① `pos?.trim() ?? ''` ② **空串返回 false** ③ 前缀排除）逐步有用例（丢掉②会让 pos 缺失的 token 从排除变放行）。
- **UniDic 标点泄漏被钉成「有意为之」而非「没人发现」**：排除式规则不覆盖 `補助記号` / `空白` / `symbol` / `SY`（core 的 `isSymbolPos` 覆盖了这些），换用 UniDic 词典时标点会漏进搜索候选。不修的理由：修它会改变 UniDic 下的召回，落在收口的「不改变搜索行为」禁区内。测试里有显式用例 + `isSymbolPos` 对照，注明未来若要修必须连同 golden 一起显式变更。

### 7. TTS 引擎回收：会话内归属 + `before-quit` 有界等待 + 先换后停

- **「本进程 spawn」身份只在会话内有效，刻意不持久化 pid**。`wasSpawnedByUs()` 的真值是纯内存字段（`engine-manager.ts:192`）；主进程崩溃或被强杀后，仍在跑的孤儿与用户自启的引擎**在信息上不可区分**。方案对比：

  | 方案 | 否决理由 |
  | --- | --- |
  | 持久化 pid（pid 文件 / settings 记一笔） | Windows 上 pid 会被系统复用；重启后按陈旧 pid 去 kill 有真实概率**杀掉无辜进程**，直接违反「绝不误杀用户引擎」这条最高优先约束 |
  | 按 exe 路径匹配杀进程 | 用户自启的引擎与我们的引擎**路径完全相同**，无法区分；等于无差别杀 |
  | 用端口占用反推归属 | 端口占用者可能是用户自启的引擎，同样无法区分 |
  | **接受会话内语义（采纳）** | 覆盖全部实际场景：正常退出、切 enginePath、spawn 失败、引擎自崩。只有「主进程被强杀」留下孤儿，而那种情况下应用本身也没机会做任何清理 |

  ⚠️ 这条写进 ADR 是因为：有人会发现强杀场景的孤儿仍存在，然后试图「修好」它，很可能选到 pid 持久化那条危险路径。
- **退出用 `before-quit` + `preventDefault()` + 2s 硬上限**（`main/index.ts:86,105-114` 的 `TTS_SHUTDOWN_BUDGET_MS = 2000`），到点放行。**被否决的备选：把同步 `shutdown()` 改异步**——`stopEngine()` 是异步的（kill 后轮询 `/version` 至下线，上限 10s），`will-quit` 不 preventDefault 的话 Electron 会在 kill 中途直接退出；而改异步 `shutdown()` 会波及 SIGINT/SIGTERM/will-quit 三条接线，且 `server.close()` / `analyzer.terminate()` / `closeReadOnlyDbs()` 本来就是同步语义。**2s < 10s**，超时分支真实可达——引擎挂住时用户觉得应用「关不掉」比留一个孤儿更糟；一次性标志**先于** `preventDefault()` 置位（防重入死循环），`withTimeout` 超时后仍 **resolve**（保证 `finally → app.quit()` 可达）。
- **runtime 替换「先换后停」**（`ttsService.ts:63-103`）：`getRuntime()` 在 `enginePath` 变化时先赋新 runtime 再 `stopQuietly(旧 manager)`。**被否决的备选：先停后换**——`stopEngine()` 最长 10s，先停会让这期间所有朗读请求无处可去；停旧失败只记日志不阻塞新装配（一次引擎卡死不得让 TTS 整体不可用）。`getRuntime` / `startEngine` 各加一个模块级 in-flight promise 杜绝双 spawn（第二个覆盖 `spawned`、第一个 child 句柄永久丢失）——这是最小必要编排，**不是**任务句柄抽象（ADR-0037 决策 5 / ADR-0038「明确不做」）。
- `shutdownTts()` 幂等：先摘 runtime 引用再停，重复/并发调用空转，异常全吞记日志（退出路径不得抛）；用户自启的引擎由 `stopEngine()` 的 `if (!this.spawned) return false` 天然不动——该函数**一字未改**（归属模型的安全基石，被 `engine-manager.test.ts` 钉住）。
- `packages/tts` 内修三处泄漏：① 启动轮询超时**先 kill + 清身份再抛错**（顺序颠倒会让清理不可达）；② 补 `exit` 监听清身份，回调**必须比对 `this.spawned?.child === child`**（迟到的旧 child exit 不得清掉新身份）；③ 补 `error` 监听吞掉（spawn 已消失的 exe 会异步 emit `'error'`，无人监听会炸掉 main 进程；`existsSync` 预检只是 TOCTOU 保护）。`SpawnedChild.on` 做成**可选**成员 + 调用处可选链，既有测试替身零修改。
- **dev 终端 Ctrl+C 是已知且被接受的残留缺口**：Ctrl+C 走 SIGINT、不触发 `before-quit`；引擎不在终端进程组里（detached + unref）。`apiServer` 的 SIGINT/SIGTERM 接线追加 best-effort `shutdownTts()`（fire-and-forget，不阻塞既有同步 `shutdown()`），但**信号路径不保证回收**；**应用内退出才是受保证的路径**。实机验收因此必须以应用内退出为硬门禁（不得用 taskkill 杀 Electron——那恰是设计上唯一不保证回收的场景），Ctrl+C 只作观察项。
- **`ttsService` 的 runtime 替换与 `shutdownTts` 幂等不做单测**：desktop 侧测试需要 Electron 环境（`workspaceConfig` / `findWorkspaceRoot` 链路），成本高；包内 4 条新用例（超时清理 / 自崩清理 / 归属回归 / 迟到 exit 不误清新身份）已钉住归属模型的全部边界，服务层只剩「装配替换 + 停旧」的编排，由实机验收四项（正常退出 / 切 enginePath / 绝不误杀 / 损坏路径）+ 任务管理器 PID 证据覆盖。实机结果：四项全过（`change-log/0.38.0.md` §验证）。

### 8. 环境定位：Electron = 唯一产品运行环境；浏览器联调 = 开发辅助环境

- **Electron 桌面壳（main + preload + renderer 三段俱全）是唯一的产品运行环境**。所有产品行为、验收标准与回归判据都只针对它。
- **`pnpm dev:desktop:browser` 是开发辅助环境，不是产品运行目标**。三条推论：① 不为浏览器模式新增产品能力、不为它保留第二实现；② 浏览器模式的功能完整性**不作验收标准**，只要求「能加载 + 控制台无 error」这个开发工具底线；③ 既有的廉价降级守卫（`useSettings.ts` / `useDictionaries.ts` / `useTtsEngine.ts` 的「当前模式不支持…」提示）**刻意保留不动** —— 它们零成本，且让开发辅助环境不至于无声失败；本决策禁止的是「为它新增/维护第二路径」，不是「删掉已有的廉价守卫」。术语见 `docs/glossary.md` §架构边界与协作（`产品运行环境` / `浏览器联调模式`）。
- **被否决的备选一：把浏览器模式当第二产品目标**——那会导致为它维护第二实现，`useAnki.ts:37-210` 那 170 行（只为浏览器模式存在、行为与 main 侧分叉）就是这个决策缺失的直接后果；`apps/desktop/AGENTS.md` 旧的「浏览器模式下业务页可用且控制台 0 error」逐功能验收口径正是它被长期当作"必须保留的支持"的原因（该条已改写为最低可用性检查）。
- **被否决的备选二：完全移除浏览器模式**——改 renderer 时不必起 Electron，作为开发辅助仍有价值，且 `vite.config.ts` 只复用 `electron.vite.config.ts` 的 renderer 段，维护成本极低。
- 连带更正：ADR-0038 `:38` 曾把「浏览器联调继续成立」当作 HTTP-first 的**决定性优势**（已加修订注记）——按本决策它只是附带收益。原收口计划里的行为改变例外「浏览器模式 Anki 获得音频切片」**随之撤销**：浏览器模式的行为变化不构成产品行为改变；删除第二实现后它顺带走同一条 HTTP 路由，是免费副作用，不验证、不记例外。

### 9. 门禁收网：五条 gate 零豁免；不用 `arch-gate:allow-*` 暂时放行

本批次新增/升级的门禁（`tests/check-architecture.mjs` 的 GATES 现有五条）：

| 门禁 | 判据 | 已知局限 |
| --- | --- | --- |
| `ipc-native-surface-only`（由 `no-ipc-business-search` 改名并扩宽） | `window.okashi` 上除白名单（`pick*` / `window*` / `on*` / `getAppInfo`）外不得出现业务成员 | 只扫 renderer 源码字面量；经变量中转的成员访问不命中 |
| `single-recall-orchestration`（新增，**首次覆盖 `packages/cli/src`**——该 scope 此前从未被任何门禁扫过，正是 CLI 那份第二实现能长期存在的原因） | 四个变体原语与 `SEARCH_CANDIDATE_BUDGET` 后接 `=` 或 `(` 不得出现在 `apps/desktop/src/main` 与 `packages/cli/src` | **启发式**：防的是「重新拼一套编排」这一具体复发形态，不能证明语义唯一（改名局部变量、经中间模块转发可绕过）；语义唯一性由 golden 门禁补位——绕过 arch gate 重写编排的人仍会在改 builder 时撞红 golden。`analyzeForSearch` 刻意不在列（共享原语入口，两边合法调用）。import 清单 / `slice(0, BUDGET)` / 注释行均不命中（夹具自检钉住「会红」与「不误伤」两面） |
| `pnpm check:search-recall`（新根入口） | 16 词 × {desktop, desktopWordLayer, cli} 的候选数组与 golden **逐位**相同；词表与 golden 键强一致 | golden 钉的是固定词典口径下的编排逻辑，不钉生效词典下的端到端输出（那由 CLI 实机基线覆盖）；默认词典变更需显式重捕获 |

另有两条形状/契约测试（由 `pnpm check:renderer` 自动发现）：`apps/desktop/tests/api-error-contract.test.mjs`（决策 1）与 `apps/desktop/tests/anki-handler.test.mjs`（决策 2）。

- **不使用豁免**：root AGENTS 要求「批次完成后删除豁免收网」，一开始就不引入 `arch-gate:allow-*` 更干净——本批次全程 `violations=0 exemptions=0`，`grep -rn "arch-gate:allow-"` 零命中。启用顺序上，白名单门禁**必须等** Anki 三条 IPC 删除之后才切换，否则立刻变红。
- `fluent-ffmpeg` 是 `no-child-process` 门禁的**已批准盲区**：`ankiService.sliceAudio` 经 `fluent-ffmpeg` 在 main 起子进程，门禁正则只匹配 `spawn(` 等字面量、命不中它。**刻意不改规则、也不加 in-code 豁免标记**（gate 本来就不命中，加 `arch-gate:allow-*` 反而制造需要收网的豁免）——「登记」的形式就是本条：ffmpeg 切片是秒级、有终态回调、失败以领域错误返回，属**已批准的 main 侧子进程**。

## 明确不做

1. **不把 Anki 设置搬进 `data/settings.json`**：设置只存 renderer localStorage、`mediaPath` / `ankiConnectUrl` 由客户端逐请求传给 main（`useUiPreferences.ts:41-44,168-179`）——迁 HTTP 不会让它变差，但修它超出收口范围，记债。
2. **不修 UniDic 标点泄漏**（决策 6；改变召回 = 禁区），已由 core 测试钉成「有意为之」。
3. **不裁决 `expandVerbForms` / 整词优先的 desktop↔CLI 分歧**（决策 5；待产品判断，preset + golden 已把裁决成本降为一次显式 commit）。
4. **不做 CLI 的引擎回收**：`packages/cli/src/cli.ts:590` spawn VOICEVOX 后从不停止——与桌面端同类泄漏，但 CLI 是开发/运维入口，不阻塞产品收口；包内超时 kill 修复已自动惠及 CLI 的超时路径。
5. **不修端口占用竞态**：端口被外部进程占用时 `ensureRunning` 可能把 spawn 身份记在一个没在服务的 child 上（`/version` 探测只认端口不认进程）。窗口极窄，记债。
6. **不做全量 38 份 ADR 状态梳理**：只给已证实失效的 0001 / 0002 / 0007 / 0008 / 0011 / 0037 / 0038 加带日期注记（正文一律不改）。

> **修订注记（2026-11-09，针对第 1 条）**：`mediaPath` 子项已**消解**（change-log/0.64.1）：客户端不再传媒体路径，切片经 AnkiConnect `storeMediaFile` 由 Anki 自己写入并登记媒体库，`AnkiCardPayload.mediaPath` 与设置项 `ankiMediaPath` 一并删除，「客户端传任意路径、main 直接写入」的写入面随之消失。第 1 条正文按上条规则保留原样；「Anki 设置留在 localStorage」其余部分（`ankiConnectUrl` / 牌组 / note type）不变。

## 后果

**正面**

- ADR-0011「契约多份拷贝」的最后一处候选生成两套消解；root `AGENTS.md` 的「⚠️ 已知未收敛」登记项清零。
- `window.okashi` 业务方法数归零，IPC 面 = 原生面白名单，且由门禁而非散文钉住；renderer 裸 fetch 只剩 apiClient 本体与登记在案的媒体字节例外。
- 引擎进程有了归属模型：正常退出 / 切 enginePath / spawn 失败 / 引擎自崩四种场景都不再留下悬空身份或孤儿进程，且「绝不误杀用户自启引擎」经实机 PID 取证。
- 全仓 DB 路径第二真相清零（`resolveDesktopDbPath` 删除后，`grep "okashi.db"` 零命中）；hostname 单一真相（`apiBase.ts`）。
- 「零行为改变」从口头承诺变成可复核证据：golden sha256 逐位比对 + CLI 三词 stdout 全程逐字一致 + 六条文案可执行断言。

**负面 / 代价**

- `packages/core` 从此有两个词性谓词，理解成本上升——由决策 6 的对照测试与本 ADR 兜住。
- golden 门禁对**有意的**召回改变是一次显式摩擦（改 preset 必须同 commit 更新 golden）——这是设计意图，不是缺陷。
- 会话内归属意味着「主进程被强杀」场景的孤儿无解（决策 7 的方案对比表说明了为什么这是正确边界而非偷懒）。
- `single-recall-orchestration` 是启发式门禁，语义唯一性依赖 golden 补位（决策 9 的局限列已写明）。

**计划外修复（登记）**

- handler 的 `writeHead` 早于 `await`（**既有缺陷，非本批次引入**，共 6 处：`ttsHandlers` 的 status / voices / engine-start / models，`dictionaryHandlers` 的 list / import）：`res.writeHead(200)` 写在 `await` 之前，下游一抛错，① 客户端只收到 header、永远等不到 body（实测 curl 挂到 60s 超时，设置页表现为模态框无限转圈）② catch 里再 `writeHead(500)` 抛 `ERR_HTTP_HEADERS_SENT`、逃出 async handler 变成**主进程 UnhandledPromiseRejection**（dev 日志实证）。纳入本批次的理由：它**阻塞** TTS 实机验收 4.4（「损坏路径 → UI 给错误而非卡死」），按「清单外违规仅在阻塞收口时才动」的例外条款处理。修法严格限于把 `await` 提到 `writeHead` 之前（成功路径行为完全不变）+ `sendTtsError` 加 `headersSent` 兜底守卫。修复后同一输入 0s 返回 503 + `engine_offline`、`GET /api/info` 仍 200、无孤儿。

**待决 / 记债（刻意保留，不是待清理项）**

- `expandVerbForms` / 整词优先的 desktop↔CLI 分歧：参数固化，**待产品裁决**（决策 5）。
- UniDic 标点泄漏进召回候选（决策 6，仅换 UniDic 时可观察）。
- CLI 不回收引擎（明确不做 4）；Anki 设置在 localStorage + 客户端传 `mediaPath`（明确不做 1，loopback 上的 SSRF/任意路径写入面；**其中 `mediaPath` 子项已随 0.64.1 消解**，见「明确不做」末尾的修订注记）；`fluent-ffmpeg` 门禁盲区（决策 9，已批准）；端口占用竞态（明确不做 5）。
- dev 终端 Ctrl+C 的引擎回收只 best-effort（决策 7，已知缺口）。
- `/api/song-lines` 的响应形状仍有三份宽窄不同的类型描述（`mediaHandlers.ts` 与 `songLibraryService.ts` 的标注缺 `endTime`，运行时真值含它）；建议修法是在 `shared/types/` 建三方共用的响应行类型，与本批次传输收敛无关，记债。
- 后台模型下载被退出打断时 `.part` staging 可能残留（清理只在 catch 里跑）：`before-quit` 预算只有 2s，删大文件可能挤掉引擎回收；残留无害（下次安装同名模型会覆盖 staging）。

**版本口径**

- **change-log 版本序列（本版 0.38.0）与 root `package.json`（`0.9.3`）早已脱钩，以 change-log 为准。**root AGENTS 的「小修提修订号」规则按 `package.json` 字面无法执行；本次刻意**不动** `package.json` 的 version（「顺手同步」可能踩到打包/发布脚本对版本的假设）。
