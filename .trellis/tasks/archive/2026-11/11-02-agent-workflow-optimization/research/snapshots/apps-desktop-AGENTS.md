# AGENTS.md — apps/desktop

本文件仅覆盖 `apps/desktop/**`。未特别说明的全局规则，仍遵循仓库根 [AGENTS.md](../../AGENTS.md)。

用户可见产品名固定为 **SakuraUta**：打包 `productName` / `appId`（`com.sakurauta.desktop`）、
安装包与 exe、窗口/页面标题、macOS 菜单与单实例拒绝提示都用它。`@okashi/desktop`、
`window.okashi`、`OKASHI_*`、SQLite/锁/缓存文件名仍是内部技术名，不得随品牌改名。

## 目标与边界

- 此目录是 Electron + Vue 桌面壳，不承载可复用核心业务逻辑。
- Renderer 不得直接访问 Node 能力；必须经 `preload.ts` 或 IPC 暴露。
- 搜索、索引、歌词解析等核心逻辑应继续放在 `packages/*` 或桌面端服务层，不写进 UI 组件。
- NLP 能力（分词、注音、罗马音）通过 `@okashi/jp-nlp` 提供，桌面端不直接依赖 kuromoji、kuroshiro 等 NLP 库。
- `wanakana` 仅在 renderer（Vue 前端）的 IME 输入场景直接引用；main 侧的假名/罗马字转换统一走 `@okashi/jp-nlp`。
- 不随意修改默认开发端口：Vite `5173`，backend `3001`。

## 与 Trellis Spec 的分工

- AGENTS 负责桌面端必须立即遵守的边界、命令、回归项。
- 组件/composable/状态/类型等实现规范优先看 Trellis 前端文档：
	- [.trellis/spec/frontend/index.md](../../.trellis/spec/frontend/index.md)
	- [.trellis/spec/frontend/component-guidelines.md](../../.trellis/spec/frontend/component-guidelines.md)
	- [.trellis/spec/frontend/quality-guidelines.md](../../.trellis/spec/frontend/quality-guidelines.md)

## 目录结构（src/）

- `src/main/`：Electron Main 进程，单一入口 `index.ts`（通过 `app.isPackaged` 区分开发/生产）
  - `handlers/`：**transport 层**（`mediaHandlers.ts`、`queryHandlers.ts`、`settingsHandlers.ts`、`ankiHandlers.ts` 等）—— 只做参数解析 / 形状校验 / 状态码 / 写响应；**禁止**业务规则、文件系统遍历、SQL 与 `new Database`、改写 service 运行时状态对象（ADR-0038 决策 4）
  - `usecases/`：含规则或整形的用例（**只三处**：`word-stats` 整形 / 重建编排 / 时长写入）；新规则先想这里，**不要落回 handler**，也不要把它扩成通用分层
  - `services/`：主进程服务层，按职责单向依赖：`workspaceConfig.ts`（工作区路径/settings.json）→ `searchRuntime.ts`（analyzer/searchService 生命周期、搜索、词典）→ `songLibraryService.ts`（歌曲行/元数据/分词/时长）/`libraryIndexer.ts`（索引族编排与文件监听状态机）；另有 `ankiService.ts`（制卡编排 + AnkiConnect 客户端 + ffmpeg 音频切片；下游是 `handlers/ankiHandlers.ts` 的 HTTP 路由，**不再有 IPC**）、`fileResolver.ts`、`videoResolver.ts`、`searchEngine.ts`、`dictionaryService.ts`、`ttsService.ts`、`libraryEvents.ts`
    - `services/indexDb.ts`：**索引库唯一连接入口**（`openIndexRead` 池化只读 / `openIndexReadOnce` 一次性只读 / `openIndexWrite` 短写；首次打开收敛 schema 一次）。只读统计 worker 使用 `openIndexReadOnce(dbPath, { migrateSchema: false })`：跳过 schema 写迁移、不设只读连接上的 `journal_mode`，因为设置 journal mode 在 readonly 连接上也会写库。其它模块不得 `new Database`，**池句柄调用方不得 close**
    - `services/indexTaskRunner.ts` + `workers/indexWorker.ts`：索引族的任务句柄（族内串行、可取消、退出收敛）与 worker_thread 执行体 —— 桌面端不得再 spawn `pnpm` / CLI
  - `server/apiServer.ts`：进程内 HTTP API（`127.0.0.1:3001`）—— **唯一业务通道**（媒体字节与原生对话框除外）
  - `windows/mainWindow.ts`：窗口/菜单/窗口控制 IPC 创建逻辑
- `src/preload/preload.ts`：`window.okashi` 桥接（构建为 `out/preload/preload.cjs`，沙箱要求 CJS）
- `src/shared/types/*`：跨 main/preload/renderer 共享类型，通过 `@shared/*` 别名引用（同时在 `electron.vite.config.ts` 与 `tsconfig.json` 中配置）
- `src/renderer/**`（`router.ts` / `App.vue` / `composables/` / `views/` / `components/` / `env.d.ts`）：**布局与 ownership 规则见 [.trellis/spec/frontend/directory-structure.md](../../.trellis/spec/frontend/directory-structure.md)**（路由唯一事实源 ADR-0021、组合根 ADR-0022、启动路由恢复的种入时机）；新增 View 补 case 见 `frontend/index.md` §App Shell Boundaries。
- `electron.vite.config.ts`：main/preload/renderer 三段构建编排（产物输出到 `out/`），main 构建入口固定为 `src/main/index.ts`

## 新增 main/ 子模块时的约束

- 新服务模块放入 `main/services/`，只能被更下游的模块或 `main/index.ts`/`main/server/apiServer.ts` 引用，禁止引入循环依赖（依赖顺序：`indexDb`/`workspaceConfig` → `searchRuntime` → `songLibraryService`/`libraryIndexer` → `apiServer` → `index.ts`；`indexTaskRunner` 依赖 `indexDb`；`workers/` 与 `usecases/` 不参与该链）。
- ⚠️ **新增 / 移动 worker 入口时必须在 `electron.vite.config.ts` 的 main rollup `input` 里注册**，且引用 URL 用 `new URL('./<name>.js', import.meta.url)` —— 本目录模块会被打进 `out/main/main.js`，只有**同目录**解析才对（写成 `../workers/…` 会在运行时 `Cannot find module`，已踩过一次）。
- 边界门禁 `pnpm check:architecture` 断言 ADR-0038 的四条边界（main 不启动子进程 / 索引库唯一入口 / renderer 业务只走 HTTP / handler 不碰数据库）+ 召回编排单一实现（`single-recall-orchestration`，ADR-0039，scope 含 `packages/cli/src`）——完整清单见 `tests/check-architecture.mjs` 的 `GATES`；确需暂缓的按 `// arch-gate:allow-<id> <理由>` 登记，**批次完成后删除豁免收网**。
- `main/index.ts` 只做 CDP 调试端口设置、`app` 生命周期钩子、`ipcMain.handle` 转发，不写业务逻辑；业务逻辑一律下沉到 `services/`。

## 本地约定

- 接口同步演进：**业务接口**只需同步 `src/main/handlers/*`（及相应 `main/services/*`）与 renderer 侧类型/调用方 —— 业务面只有 HTTP 一条通道。**原生面**（`pick-*` / `window-*` / `on*` / `get-app-info`）才需要三方一致：`src/main/index.ts`、`src/preload/preload.ts`、`src/renderer/env.d.ts`。往 `window.okashi` 加业务方法会被 `pnpm check:architecture` 的 `ipc-native-surface-only` 门禁拦住（Anki 曾长期在 IPC 上承载业务，0.38.0 已收敛）。
- 跨层共享类型放 `src/shared/types/*` 并通过 `@shared/*` 引用，不要用相对路径穿透 `main/preload/renderer` 层级。
- 样式优先使用现有 Tailwind 体系；不要重新引入新的全局样式文件。
- UI 组件优先使用现有 `shadcn-vue` 组件；仅在没有合适组件或确有定制需求时自行实现。
- SQLite 访问保持使用 `better-sqlite3`，不要回退到 `node:sqlite`。
- 不使用 emoji 图标，始终使用 Lucide 图标库。

## 常用命令

```bash
pnpm dev:desktop
pnpm dev:desktop:browser         # 开发辅助环境，非产品运行目标（见根 AGENTS.md §核心边界）
pnpm dev:desktop:browser:clean
pnpm --filter @okashi/desktop build
```

## 验证重点

- 通用改动：`pnpm --filter @okashi/desktop build`，并验证启动、搜索、点击命中后播放、歌词联动。
- 改索引族 / worker / 任务句柄（`libraryIndexer`、`indexTaskRunner`、`workers/indexWorker`）：实机跑一次增量索引 + 一次重建，并**取消**一次重建（worker 终止、不残留 InProgress、随后可立即重启）；⚠️ 取消后**必须能立刻**再起一次重建 —— 取消 = `worker.terminate()`，worker 里 `withIndexWriteLock` 的 `finally` 不执行，锁的回收依赖 `finish()`（由 worker 的 `exit` 事件触发）里的 `forceReleaseIndexLockForOwnProcess`；`/api/settings` 的进度/状态字段名与语义**逐字不变**；打包产物（`pnpm package:desktop` / `.deploy-app`）上再跑一次增量索引。
- 改**两层闸门**（`main/index.ts` 的 `requestSingleInstanceLock` / `packages/indexer/src/writeLock.ts` 的索引库写锁；ADR-0038 决策 5 的 2026-10-03 修订注记）：判据取 **PID 与文件**（`Get-CimInstance Win32_Process -Filter "name='electron.exe'"` 数主进程、`data/okashi.sqlite.index.lock` 的存在性与其内容 `{pid,threadId,mode,startedAt,nonce}`），**不看包装进程**（事故形态就是"包装进程报了退出、主进程还活着"）。四项必回归：① 第一实例在跑时启第二实例 ⇒ 打印一行拒绝原因后退出、**零副作用**（输出里没有 API banner、没有 `DevTools listening` 行；`app.quit()` 落在此处 = 退出码 0，这是正确行为，别去"修成"非零）、第一实例 3001/9222 不断、窗口被 `second-instance` 叫到前台；② 桌面端持有锁时敲 `pnpm dev:cli -- index` ⇒ **明确拒绝** + 退出码 1 + 消息点名持有者（pid / 任务 / 起始时间 / 锁路径）；③ 重建**中途应用内退出** ⇒ electron 进程 0 且锁文件**被收回**（靠 `before-quit` 闸门 `preventDefault` 并等 `cancelIndexTasks`；只在 `will-quit` 的 `shutdown()` 里 `void` 掉它 = 实测残留）；④ 强杀/崩溃后下一个发起者按「持有者 pid 已不存在」**立即**接管（实测毫秒级，不等任何超时）。⚠️ 三条别改回去的取舍：**不要**加心跳/陈旧判定（`better-sqlite3` 是同步 API，长事务期间心跳一个都发不出去 —— 真实库副本上整表 DELETE 的同步块量到 4.29s，而原心跳是 5s；陈旧判定会把**正在干活**的持有者抢掉，方向 fail-unsafe，pid 判据只会过度拒绝=安全；代价是"活着但卡死"的持有者需人工删锁文件，拒绝消息给的就是判断依据）；**创建必须原子带内容**（同目录临时文件 + `link()`，`open('wx')` 后再写内容会留下"存在但空"的窗口 ⇒ 后人读不出即按垃圾接管 ⇒ 两个自认持有者，锁当场失效）；**不做**同进程重入、**不做** `--force` / `--multiple` 逃生门、锁冲突错误**不得**被吞成"没有变更"（与 `@okashi/search` 的 `SearchQueryError` 同一条纪律）。协议只有 `writeLock.ts` 一份实现，CLI 与桌面端都从 `@okashi/indexer` 取。
- 改数据库访问：`grep -rn "new Database" apps/desktop/src/main` 只应命中 `services/indexDb.ts`；读路径不得写库；旧库首开应能自动收敛 schema（改名迁移 + 补列）。
- 改传输 / handler / apiClient：业务一律 HTTP（renderer 侧只能经 `renderer/utils/apiClient.ts`，基址只有 `renderer/utils/apiBase.ts` 一份）、新增 IPC 前确认属「原生面」三类。`dev:desktop:browser`（无 preload）**只是开发辅助环境的最低可用性检查**：页面能加载、控制台无 error —— **不逐功能验收、不为它维护第二路径**（它不是产品运行目标，见根 AGENTS.md §核心边界）。媒体字节例外（`audioUrl` / `mediaUrl` / `coverUrl` / `POST /api/tts/speak`）刻意不进 apiClient，清单登记在 `apiClient.ts` 头部。
- 改曲库路径校验 / 设置页「保存并重建」：六条错误文案**逐字不变**；校验类用例一律用**临时夹具目录**（不得拿真实曲库根当"应当失败"的输入，见 change-log/0.37.0.md 的事故记录）。
- 改 App shell（App.vue / `composables/useViewBindings.ts` / shell 类 composable）或路由绑定：跑 **`pnpm check:app-shell`**（静态：侧栏 `SIDEBAR_ITEMS` / 路由表 / 绑定表**三方同源** + 视图文件存在 —— 拦「新建页面忘挂」）；dev 实例在跑时加 `-- --cdp` 做**八页导航 + 控制台零 error** 的实机冒烟（`window.okashi` 存在断言在内；接替已丢失的原探针）。
- 改搜索 UI 或结果结构：跑 **`pnpm check:search-recall`**（召回候选 golden 逐位比对，权威来源；ADR-0039）。实机回归词摘要：`可愛い / かわいい`、`痛い`、`押し寄せる`、`仕込む`、`騙す / だます`（词表真相在 `tests/check-search-recall.mjs`）。
- 改跨语言/汉字搜索：同样先过 `pnpm check:search-recall`（摘要：`梦 → 夢`、`铁 / 鐵 → 鉄`、`愛 / 風`），并确认日语汉字查询的 token 展示为日语词性/读音（ADR-0009）。
- 改 Anki 链路（`ankiHandlers.ts` / `ankiService.ts` / `useAnki.ts` / `AnkiCardModal.vue`）：领域结果一律 **200 + `AnkiSubmitResult`**（成功 / append / AnkiConnect 不可达 / 数据库未就绪都是 `status` 分支），只有 400（body 非法）/ 500（未预期）非 200；`apps/desktop/tests/anki-handler.test.mjs` 钉住形状（`pnpm check:renderer` 收集）。不做端到端测试是**决定**（需真实 Anki + AnkiConnect，环境相关；ADR-0039 决策 2/4）。
- 改歌词/播放器交互：验证右键菜单不误关闭、字号调整不引起抖动、时间偏移可连续 `±0.5s` 累加且切歌归零、翻译/罗马音互斥、罗马音按空格分段显示。改**播放队列**另按 ADR-0049 回归：列表点击装载当前可见快照（曲库整库/筛选、文件夹递归子树/筛选、在线歌单全部/筛选）、两个呈现面的来源与模式分支、曲目队列四列/紧凑行与只读、自然结束后自动下一首且末项停止、不可取源停住报错、命中队列逐句不回退；`PlaybackQueueList` 的滚动仍须“用户点击不滚动、自动变化才滚动”，模式切换即使条目数相同也要落位，游标 `-1` 不消费抑制。
- 改全屏播放面板标题栏（`components/NowPlayingTitleBar.vue`、`NowPlayingOverlay.vue` 的 `chromeRevealed` 闸门、`window-*-fullscreen` IPC）：闸门判据取面板动画的 `animationend`（**别退回固定计时器**，真因见 `0.25.0`）；四键行为正确（全屏可进可退 / 最小化 / 最大化还原 / 关闭 = 关面板而非退出应用）。⚠️ **全屏是纯用户态**：三种进入顺序（先进全屏再开面板 / 开面板后用面板按钮进全屏 / 窗口态纯开关面板）下关面板，全屏必须**原样保持**，退场回调里**不得**出现 `exitFullScreen`。**改 `main/**` 或 preload 后必须重启 dev 应用**。细则与实测见 `change-log/0.32.1.md`。
- 改外壳标题栏（`components/navigation/CustomTitleBar.vue`、`composables/useAppNavigation.ts` 的 `pageTitle`）：中段**只**表示当前页面名（面板开关、播放/队列状态都不得改变它，`0.26.0` 前有错文案分支）；左侧簇 `[收起/展开侧栏 / 全屏]` 的全屏按钮图标、`title`、`aria-pressed` 随状态同步且无应用菜单残留；右侧三键有 `aria-label`（`退出应用` hover 才走 `--ok-danger`）。
- 改**窗口状态（全屏 / 最大化）的归属与同步**（`composables/useWindowControls.ts`、两栏的全屏/最大化显示位）：⚠️ 状态必须是**模块级单例**（两栏共读一份**只读** ref，写只走变更原语）——**不得**退回「每个调用者一份 ref」（结构上必然分叉且不自愈）。⚠️ **事件通道不完备**（实测「全屏态下点最大化」0 次 `leave-full-screen`）：必须有**以主进程真值收敛**的校验（连续两次读数一致 + 最短观测窗口 + 世代守卫；细则见 `change-log/0.32.2.md`）。回归（判据 = 主进程真值 + 两栏 DOM，不看图标；断言必须带收敛期限、别固定 sleep 后一次取样）：①面板开/关下，两栏 `fullscreen` / `maximized`（`aria-pressed` / `title`）**逐字段相等且都等于** `windowIsFullscreen()` / `windowIsMaximized()`；②「先进全屏、再点最大化」的**哑火路径**（`fs-event 0`）也必须收敛；③关/开面板后状态原样保持。不变量已脚本化：**`pnpm check:window-state`**（假桥重放哑火路径，环境无关）——DOM 侧的 ①②③ 仍需实机跑。细则另见 `DESIGN.md` 的「Components → Full-Screen Playback Panel → Window State」。
- 改滚动歌词首屏定位（`composables/useLyricsTimeline.ts`）：验证**打开面板后不需要等时间轴推进**就已定位（面板入场动画结束前活动行中心与容器中心偏差 ≤6px）、页签切回「滚动歌词」瞬时定位、用户手动滚动 850ms 内不被抢占；判据是「容器 `clientHeight > 0`」，**别退回用 `props.lyricPanelMode` 判页签**（面板实时页签是 `NowPlayingOverlay` 的局部 `rightTab`）。真因与有界重试口径（`CENTER_ATTEMPT_DELAYS_MS`）见 `change-log/0.26.0.md`。
- 改曲库路径/重建/索引进度事件（`libraryEvents`、`/api/settings/library`）：设置页换库并重建 →「歌词统计」「分词」等派生数据面**切到新库数据**（缓存按曲库版本失效）、重建期间展示"重建中"、完成后自动更新 + 歌曲列表刷新（ADR-0018）。
- 改索引/分词/召回/schema：提醒执行一次重建（日常走桌面端「保存并重建」；CLI `pnpm dev:cli -- rebuild` 同源可用）。
- 改分词调试页（`views/TokenizerView.vue`、`composables/useTokenizer.ts`、`/api/tokenize`）：验证多行含空行时行号与输入对齐、纯符号行显示「该行无 token」、语言徽标随行走（含 kana→ja、纯汉字无上下文→zh、纯拉丁→en）、「隐藏符号/未知词」默认关闭时可见 `記号` token、点击词块弹词典；并确认**零副作用**——`song_lyrics`/`lyric_tokens` 行数不变、`/api/library-revision` 不前进（ADR-0019）。
- 改 token 展示口径（`renderer/utils/tokenDisplay.ts`）：播放面板与分词调试页共用该判定，两处一起回归；调试页可见 token 应是播放面板的**超集**（差集 = 被过滤的符号与 `unknown`）。
- 改词典弹窗取数（`composables/useWordDetailPopup.ts`）：回归「播放面板点词块会暂停播放」与「切歌关闭弹窗」。
- 改 **TTS 朗读 / 插曲 owner 链路**（`composables/useTtsPlayer.ts`、`useTtsEngine.ts`、`components/TtsSettingsPanel.vue`、`usePlaybackInterlude` 的 owners、朗读按钮（`WordDetailPopup`/`TokenizationPanel`）、`main/services/ttsService.ts`、`/api/tts/*`、`POST /api/settings/tts`、`pick-vvm-model-file` IPC）：⚠️ 朗读是插曲（ADR-0034）的**第二个触发源**；owner 引用计数契约与守护脚本（`pnpm check:playback-interlude`）见 `.trellis/spec/frontend/hook-guidelines.md`——**别退回单记录**（旧机制会在弹窗仍开着时提前恢复音乐）。至少回归 ①弹窗开着点朗读 → 朗读结束音乐**仍暂停**、关窗才恢复；②整句朗读 → 播完自动恢复、同 key 再点 = 停止、异 key = 切换；③手动暂停后点词卡朗读 → 关窗**仍暂停**；④切歌/关面板/切左栏页签 → `tts.abandon()` 不恢复且无残留记录；⑤单词合成文本 = token 的 `reading` 假名；⑥音量注入的是 **composed 值 = 底栏主控 × 朗读补偿**（ADR-0031 + ADR-0040，只读 computed）、语速独立（`speedScale`）。四条硬约束：①**引擎离线时朗读按钮置灰（不隐藏）**、设置页可代启动（轮询 `/version` 上线后恢复）；②**VVM 只补缺、永不覆盖引擎自带模型** —— 本地已存在一律 `installed`（sha 不参与；UI 三态：已安装/缺失/未知本地文件），导入/安装后**必须重启引擎**（自动或代为重启）；③**清单必须按引擎 core 版本匹配 tag**（`GET /core_versions` → `releases/tags/<core>`，仅 404 才回落 `latest` 并警示）+ **我们执行的重启必须做 `/speakers` 健康检查、失败自动回滚到 `data/tts-models/quarantine/`**（UI 呈现 `rolled_back` / `engine_broken` / `restart_required`，「回滚该模型」按钮 → `POST /api/tts/models/rollback`）。判据取 `paused` / `currentTime` / `interludeLaneId` / `/api/tts/status`，**不看图标**；改 `main/**` 或 preload 后**必须重启 dev 应用**。④**引擎进程必须被回收，且绝不误杀用户自启的引擎** —— 退出（`before-quit` 闸门，2s 硬上限）与切 `enginePath`（`getRuntime()` 先换后停）两条路径都要回收**本进程 spawn 的** VOICEVOX；用户自启的由 `stopEngine()` 返回 `false` 天然不动。**判据是任务管理器的 `run.exe` PID，不看 UI**；⚠️ 必须走**应用内退出**（关窗 / 「退出应用」按钮），**不得用 taskkill 杀 Electron** —— 那走的是「主进程被强杀」路径，恰是设计上唯一不保证回收的场景，验不出闸门；dev 终端 Ctrl+C 走 SIGINT，只 best-effort、不保证回收，属已知缺口而非缺陷。spawn 身份**只在会话内有效**（刻意不持久化 pid：Windows 上 pid 会复用，按陈旧 pid kill 会误杀无辜进程）。回归四项：①代启动引擎 → 应用内退出 → `run.exe` PID **消失**；②切 `enginePath` → 触发任一 TTS API 让 `getRuntime()` 惰性重建 → **旧 PID 消失**；③**用户先自启** VOICEVOX → 用一次 TTS → 应用内退出 → 用户的 PID **仍存活**（最高优先级，失败即事故）；④`enginePath` 指向不存在的 exe → 触发启动 → 无孤儿、**main 进程不崩**（`GET /api/info` 仍 200）、UI 给错误而非卡死。见 ADR-0037（2026-09-30 修订）与 `change-log/0.36.0.md`、`0.36.1.md`。
- 改分词词典配置（`components/TokenizerDictionaryPanel.vue`、`composables/useTokenizerDictionaries.ts`、`services/dictionaryAssets.ts`、`/api/tokenizer-dictionaries*`）：验证下载进度百分比上行、pin 命中时幂等跳过、未下载/绑定版本不足的词典不可选用且给出原因（绑定 6.2.0 起 `sudachidict` 已可用——前提是它已下载，重装环境需先 `pnpm fetch:dicts`）；并确认选中后 `/api/tokenizer-dictionaries` 的 `desired` 变而 `effective` 不变、`rebuildRequired` 为 true，**且查询侧仍走旧词典**（重建后才切换，ADR-0020）；**重建完成后面板就地刷新**（订阅 `library-updated` 的 `rebuild`，横幅消失、徽标切换、提示收敛为「重建完成，新词典已生效。」——别退回"重进页面才更新"）——回归见 `apps/desktop/tests/tokenizer-dictionary-refresh.test.mjs`（`pnpm check:renderer`）。
- 改**词典按需下载 / 安装包词典**（0.60.0+，ADR-0052）：安装包 `resources` 不再含任何 `lindera-*` 词典；设置页列出六套（日语四套可选用，ko/zh 仅下载）。缺某语言词典时 indexer 的 enrich **跳过该语言且不写 `line_token_cache`**（阶段一 fallback 占位保留、展示层过滤），下载完成后查询侧串行重载并补一次后台 converge（存在待重建的日语切换时不补，交给重建链）。回归：全新 userData 无词典可启动、设置页可下载、下载 ko/zh 后韩/中行出现 `lang=ko/zh` 真 token；`pnpm check:packaged-desktop` 断言 `resources/data/dicts` 不含 `lindera-*`；`pnpm check:renderer` 覆盖 `dictionary-converge-policy`、词典分组与 `tokenizer-dictionary-refresh`。设置页删除已下载词典（目录 + 当前版本缓存 zip）走 `POST /api/tokenizer-dictionaries/remove`：下载/重建/索引收尾中 409；删除生效日语词典提示降级；删除后重载分析器、不删索引/token/用户词典。
- 改「分词词典」相关 UI 时注意：本视图唯一的品牌 CTA 仍是音乐库的「保存并重建」，新 section 内所有动作一律次级/ghost（`DESIGN.md` 的「Components → Buttons」：每视图最多一个品牌填充 CTA）。
- 改词典试跑（`POST /api/tokenize` 的 `previewDictionary`）：验证预览标注出现、非法/不可配置的取值被忽略并回落生效词典，且**零副作用**——`song_lyrics`/`lyric_tokens`/`line_token_cache` 行数与 `/api/library-revision` 均不变（ADR-0020）。
- 改**音频单句试听（影子播放）**（`composables/useShadowReading.ts`、装配点 `App.vue`）：本版核心不变量是 **「取不到源的那一次点击什么都不动」—— 绝不允许出现"主音频被暂停 + 什么都没播 + 零提示"**。实现形状是「探测段 / 提交段」两段式：探测段只清自己的状态并设 `src`/`volume`，**跨路副作用（`pauseMainAudio()` / `stopOtherPlayback?.()`）一律排在 `loadedmetadata` 之后**，且两者保持相邻（ADR-0026 决策 1）。⚠️ 别把这条与视频路的「互斥在第一个 `await` 之前」混为一谈 —— 后者按原文只限定**全局播放器侧**，两者分别对应"可能失败的路"与"能保证出声的路"，成套纪律见 `.trellis/spec/frontend/hook-guidelines.md`。另外三个易踩点：① 探测段**必须先清本模块的播放状态**，否则探测窗口与失败之后 UI 都在说"在播"而实际无声；② 因为两个提交态 ref 推迟到探测成功后写，**在途身份**（闭包内 `pendingKey`，每实例一份）不可省 —— 同 key 在途再点 = 取消，不是"再起一次探测"；③ `stopShadowReading()` 清 `pendingKey` 必须与世代自增**同拍**，漏了就停止后那一行再也播不起来。既有语义不许回归：同 key 正在播再点 = 停止、句尾自停、结束**不**自动恢复主音频、不写最近播放、影子收**同一个** `audio.songVolume`。判据：次序用**事件序号**断言（`apps/desktop/tests/shadow-reading.test.mjs`），`pnpm check:playback-interlude` 与 `pnpm check:renderer` 都必须绿；⚠️ 真实元素在 404 下**是否真的派发 `error`**（而不是 `stalled` / 静默挂起）单测替代不了，实机用裸 `new Audio()` 打一发 404 量一次。⚠️ **尾界发布值必须严格落在 `[start, end)`**：`timeupdate` 越过终点时原始 `currentTime` 可能已等于下一句时间，直接发布会让左栏/段落详情先钉住下一句；只钳制发布值，真实媒体时间与自停判定不变。试听结束后的右栏当前句复用 `useTokenizationSync` 的同一份钉住行，不得另写尾部纠偏。
- 改**视频命中行的单句试听**（`selectSearchHit` 视频分支、`useVideoPlayer.previewVideoLine`、`getDisplayLineEndTime`）：点视频命中行 = **只播该句并自停**（结束点 = 字幕自带结束时间，不是"一直播下去"）；六条**解除句尾边界**的路径（拖底栏进度 / 点右栏字幕行 / 上一条·下一条 / 命中条目「入队播放」/ 队列行 / 卡片 ▶）都不被旧边界打断；同一个 key 再点 = **停止**；⚠️ **右栏字幕行行为不变**（定位 + 保持当前 paused 状态，别为"一致"改成播一句）。见 ADR-0032。
- 改**字幕结束时间链路**（`song_lyrics.end_sec`、`/api/song-lines` 的 `endTime`、`DisplayLyricLine.endTime`）：① 重建后视频行的 `end_sec` = 字幕源文件 `Dialogue` 的 `End`（同时间戳正文轨取 max）；② `.lrc` 行该列**恒 NULL**（音频侧继续用"下一行 − 0.2s"推断）；③ 并发/重复索引不重复加列。见 ADR-0030 §3 / ADR-0032。
- 改**输出设置（音量 / 倍速）或音量补偿**链路：视频在两种宿主（搜索页右栏 / 全屏面板）下拖滑杆与滚轮都**实时**改 `<video>.volume` / `playbackRate`；**开关面板后新挂载的 `<video>` 继承当前值**（最易漏：元素归宿主、状态归单例）；音频侧不回归，且三路互斥仍成立（起播后 playing 元素数 = 1）。⚠️ 视频**不自持**第二份输出设置。见 ADR-0031。**补偿侧另有六条**（ADR-0040）：① 补偿有**三路**（歌曲 / 视频 / 朗读），注入的都是 `composeVolume(主控, dbToLinearGain(trimDb))` 的**只读 computed**；相乘、dB 换算与截断判定**只有 `renderer/utils/volumeTrim.ts` 一份**，别在消费者里再算一次。⚠️ 名字带 `Db` 的是 **dB**、带 `gain` 的是**线性倍数**，混用是**静默错误**（`1` 在两种单位下都合法）；`composeVolume` 刻意只吃线性。② **影子必须与主 `<audio>` 收同一个 `audio.songVolume` 对象**（不是各造 computed）—— 影子播的是同一首歌的片段，给它独立旋钮会造出"跟读比歌曲轻"这种无法向用户解释的现象。⚠️ 这条**反转了本版早期**的设计（当时歌曲无旋钮、影子收裸 `audio.volume`），别照着旧记录改回去。③ **歌曲路的合成必须在 `useAudioPlayer` 内部**（派生值需要它自己的主控，放组合根会循环依赖），并把 `songVolume` 导出给组合根扇出；`App.vue` 只造视频/朗读两个 computed，且**每个只造一次**（消费者的 volume watcher 在装配时注册一次，重造会分裂身份）。④ ⚠️ **主 `<audio>` 的补偿实时生效完全依赖 `useAudioPlayer` 里那条 `watch(songVolume, …)`** —— 三个既有写入点都是事件驱动的（拖底栏 / 滚轮 / 换源），在设置页改补偿时一个都不触发。它与三个写入点会因同一次变化各写**同一个值**（元素赋值幂等、无害），**两边都不许"去重"**：删 watcher ⇒ 改补偿不再实时；删写入点 ⇒ 拖底栏不生效。⑤ 改补偿必须**实时**改到已 attach 的元素，且**开关面板后新挂载的元素仍继承** composed 值。⑥ 新增偏好要同步改 `useUiPreferences` 的 **5 处**（漏 `watch` = 值改了从不落盘、漏 `restore` = 刷新后悄悄回默认）。判据取 `<video>.volume` / `<audio>.volume` 的**实测数值**与 localStorage 内容，**不看滑杆位置**；边界（恒等 / 双向钳位 / 非有限回落 / 不取整 / **dB 锚点** / **截断判定不说谎**）由 `apps/desktop/tests/volume-trim.test.mjs` 钉住（`pnpm check:renderer`）。⚠️ 两处易踩：① 主 `<audio>` **空 src 时元素 volume 停在默认 1**（`loadedmetadata` 从未触发）—— 断言歌曲路必须先真的载入一首歌，且要点**歌级**按钮 `aria-label^="从开头播放"`（音频条目的**命中行**走影子播放，不挂 DOM）；② **TTS 与影子的媒体元素都不挂 DOM** —— 别为它们加 test-only getter 或 append 进 DOM（纯为可测性扩生产面），改用「纯函数单测 + 静态接线复核 + 一次人工听感」三件套。⚠️ 乘积超过 1 时**钳位是刻意的**，但「已到上限」提示的判据是 `isTrimTruncated`（**截断前的乘积 > 1**），**不是** `元素 >= 1` —— 主控推满 + `0.0 dB` 时元素也是 1 却什么都没被截掉，那样提示就是说谎。别把它当 bug 修，也别"简化"成 `>= 1`。
- 改**任何展示面的译文**（滚动歌词 / 歌词元信息 / 视频字幕列表 / 分词面板当前行卡片）或**面板文本可选性 / 工具栏开关**：实现契约与判据见 `.trellis/spec/frontend/index.md` §Context Boundaries（译文只在展示层，走 `fileResolver` 读原文件；判媒体类型走 `resolveSongMediaKind`）与 `component-guidelines.md` §Styling（`user-select` 作用域落滚动容器 / 工具栏恒在）——ADR-0033 决策 3/5。

- 改**外部歌单导入**（`packages/music-import` / `main/services/importService.ts` / `main/handlers/importHandlers.ts` / `renderer/components/playlists/AddOnlinePlaylistDialog.vue` + `OnlinePlaylistLinkImport.vue` / `composables/useImport.ts` / `/api/import/*`）：跑 `pnpm check:architecture`（两条导入门禁：provider 单一实现 / renderer 零外部平台域名）+ `pnpm --filter @okashi/desktop build`；真实网络冒烟走 `pnpm probe:import -- --url <歌单>`（默认 dry-run，`--out <临时目录>` 才落盘；**不要拿真实曲库做校验类验证**）。实机四项：① preview 返回曲目数与不可取源标记；② start 后 status 逐曲推进、运行中 preview/start 均 409；③ cancel 后无 `.part` 残留、已完成文件保留、state=cancelled；④ 导入文件落于 `<首个音频根>/导入/<平台> - <歌单名>/`，经 watcher（2s 防抖）+ 完成后显式增量索引，在「歌曲/文件夹」可见、可播放、歌词/注音/分词可用。⚠️ 无歌词曲目不落盘（无 `.lrc` 的音频不入库）；成功导入**不需要重建**；`@meting/core` 只允许出现在 `packages/music-import/src/providers/meting.ts`（门禁）。见 ADR-0041 / ADR-0046。
- 改**在线歌单 / 远程曲目**（`packages/core` 的 `remote:` 命名空间 / `packages/indexer` 的 remote 方法与投影 / `music-import` 的 online-runner·playback / `workers/indexWorker.ts` 的 `import-online`·`reproject` / `services/remote*.ts` / `/api/remote-playlists*`·`/api/remote-audio` / `PlaylistView`）：跑 `pnpm check:architecture` + `pnpm --filter @okashi/desktop build`；离线回归 `pnpm --filter @okashi/indexer test`（投影/重投影/历史本地化退役/删除边界/rebuild 保留）与 `pnpm check:renderer`（缓存维护 + 删除用例）。实机六项：① 在线导入后**搜索命中**远程曲目（卡片标题来自 `remote_tracks`、带「在线」标记，**无 `remote:` 原文泄漏**；投影由导入结束后的收敛链统一补）；② `/api/remote-audio` 200/206 且可 seek、命中缓存后仍按 Range；未知曲目 404；③ rebuild 后收尾链先跑 reproject 收敛（远程行数目恢复、搜索仍命中）—— **即使被紧随的自动增量索引抢占也不得丢**（下一轮链 / 启动收敛自愈；观测 `/api/settings` 的 `backgroundPhase`）；④ **在线歌单无永久下载入口与旧下载 API**（ADR-0050）；历史 `local_song_id` 仍受投影退役守卫保护（同曲不双身份命中、不得被重投影复活）；⑤ 播放在线曲目时**底栏标题/歌手正确**（`/api/song-metadata` 远程分支）、命中上下文与播放面板的「歌词元信息」正常渲染（`/api/lyrics-metadata` 远程分支，与本地文件共用 `parseLrcMetadataContent`）；⑥ **删除在线歌单**：中间项删除后自动选后一项、最后一项删除后选前一项、唯一项删除后进入空态并清掉失效的 `?id=`；历史已本地化曲目的本地文件仍可播放且搜索仍命中本地曲目；A/B 共有曲目删 A 后 B 详情完整；本次独有的未下载歌曲连同 `song_lyrics` / `lyric_tokens` 投影消失；导入 / 同步 / 索引任务运行时删除返回 409 且任务继续，写锁被 CLI 持有返回 423；取消确认弹窗零请求。⚠️ 远程表是**用户数据表**（rebuild 不触碰）；投影是派生数据（**收敛式重投影**：index / rebuild / import / 启动四条链都会补缺，无缺空转）；缓存目录在 `data/cache/`、**不是曲库**。见 ADR-0042（含决策 7 的 2026-10-05 与「删除在线歌单」2026-10-18 修订注记）与 ADR-0050。

## 文档索引

- 桌面端架构与启动方式： [README.md](README.md)
- 全局协作规则： [../../AGENTS.md](../../AGENTS.md)
- 版本变更日志： [../../change-log/*](../../change-log/*)
- Trellis 仓库规范： [../../.trellis/spec/guides/repository-architecture-and-operations.md](../../.trellis/spec/guides/repository-architecture-and-operations.md)

## 文档维护

- 只保留桌面端立刻必需的边界、命令与验证要求；阶段日志 / 完整实现清单 / 详细策略放 [../../change-log/*](../../change-log/*) 与对应主题文档（ADR / Trellis spec）。
