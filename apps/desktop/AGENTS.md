# AGENTS.md — apps/desktop

本文件仅覆盖 `apps/desktop/**`。未特别说明的全局规则，仍遵循仓库根 [AGENTS.md](../../AGENTS.md)。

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
  - `handlers/`：**transport 层**（`mediaHandlers.ts`、`queryHandlers.ts`、`settingsHandlers.ts` 等）—— 只做参数解析 / 形状校验 / 状态码 / 写响应；**禁止**业务规则、文件系统遍历、SQL 与 `new Database`、改写 service 运行时状态对象（ADR-0038 决策 4）
  - `usecases/`：含规则或整形的用例（**只三处**：`word-stats` 整形 / 重建编排 / 时长写入）；新规则先想这里，**不要落回 handler**，也不要把它扩成通用分层
  - `services/`：主进程服务层，按职责单向依赖：`workspaceConfig.ts`（工作区路径/settings.json）→ `searchRuntime.ts`（analyzer/searchService 生命周期、搜索、词典）→ `songLibraryService.ts`（歌曲行/元数据/分词/时长）/`libraryIndexer.ts`（索引族编排与文件监听状态机）；另有 `ankiService.ts`、`fileResolver.ts`、`videoResolver.ts`、`searchEngine.ts`、`dictionaryService.ts`、`ttsService.ts`、`libraryEvents.ts`
    - `services/indexDb.ts`：**索引库唯一连接入口**（`openIndexRead` 池化只读 / `openIndexReadOnce` 一次性只读 / `openIndexWrite` 短写；首次打开收敛 schema 一次）——其它模块不得 `new Database`，**池句柄调用方不得 close**
    - `services/indexTaskRunner.ts` + `workers/indexWorker.ts`：索引族的任务句柄（族内串行、可取消、退出收敛）与 worker_thread 执行体 —— 桌面端不得再 spawn `pnpm` / CLI
  - `server/apiServer.ts`：进程内 HTTP API（`127.0.0.1:3001`）—— **唯一业务通道**（媒体字节与原生对话框除外）
  - `windows/mainWindow.ts`：窗口/菜单/窗口控制 IPC 创建逻辑
- `src/preload/preload.ts`：`window.okashi` 桥接（构建为 `out/preload/preload.cjs`，沙箱要求 CJS）
- `src/shared/types/*`：跨 main/preload/renderer 共享类型，通过 `@shared/*` 别名引用（同时在 `electron.vite.config.ts` 与 `tsconfig.json` 中配置）
- `src/renderer/router.ts`：顶层路由唯一事实源（ADR-0021）——路由表、`SIDEBAR_ITEMS`、启动路由恢复（hash 模式，须在 `createRouter` 前以 `history.replaceState` 种入恢复目标）
- `src/renderer/App.vue`：**组合根**（ADR-0022）——只做模块装配、模板绑定、`provide` 与挂载引导；状态与规则在 `composables/use*.ts`，View 的 props/事件投影在 `composables/useViewBindings.ts`；设计令牌（`--ok-*`）与全局兜底样式仍留在其 `<style>` 中（不新增全局样式文件）
- `src/renderer/composables/useViewBindings.ts`：RouterView 绑定表唯一位置（ADR-0021/0022）——按路由 name 组装 props/事件；新增 View 必须在此补 case 并同步 `ViewBindingContext`
- `src/renderer/env.d.ts`：Renderer 侧 API 类型
- `electron.vite.config.ts`：main/preload/renderer 三段构建编排（产物输出到 `out/`），main 构建入口固定为 `src/main/index.ts`

## 新增 main/ 子模块时的约束

- 新服务模块放入 `main/services/`，只能被更下游的模块或 `main/index.ts`/`main/server/apiServer.ts` 引用，禁止引入循环依赖（依赖顺序：`indexDb`（被所有人依赖、自身不依赖任何人）与 `workspaceConfig` → `searchRuntime` → `songLibraryService`/`libraryIndexer`（其任务句柄 `indexTaskRunner` 依赖 `indexDb`）→ `apiServer` → `index.ts`）；`workers/` 与 `usecases/` 不参与该链。
- ⚠️ **新增 / 移动 worker 入口时必须在 `electron.vite.config.ts` 的 main rollup `input` 里注册**，且引用 URL 用 `new URL('./<name>.js', import.meta.url)` —— 本目录模块会被打进 `out/main/main.js`，只有**同目录**解析才对（写成 `../workers/…` 会在运行时 `Cannot find module`，已踩过一次）。
- 边界门禁 `pnpm check:architecture` 会断言上面四条边界（main 不启动子进程 / 索引库唯一入口 / renderer 业务只走 HTTP / handler 不碰数据库）：新增违规会被拦下；确需暂缓的按 `// arch-gate:allow-<id> <理由>` 在文件里登记，**批次完成后删除豁免收网**。
- `main/index.ts` 只做 CDP 调试端口设置、`app` 生命周期钩子、`ipcMain.handle` 转发，不写业务逻辑；业务逻辑一律下沉到 `services/`。

## 本地约定

- 保持 `window.okashi`、HTTP API、Renderer 类型声明同步演进。
- 若新增或修改桌面端接口，至少同步更新：`src/main/index.ts`（及相应 `main/services/*`、`main/handlers/*`）、`src/preload/preload.ts`、`src/renderer/env.d.ts`。
- 跨层共享类型放 `src/shared/types/*` 并通过 `@shared/*` 引用，不要用相对路径穿透 `main/preload/renderer` 层级。
- 样式优先使用现有 Tailwind 体系；不要重新引入新的全局样式文件。
- UI 组件优先使用现有 `shadcn-vue` 组件；仅在没有合适组件或确有定制需求时自行实现。
- SQLite 访问保持使用 `better-sqlite3`，不要回退到 `node:sqlite`。
- 不使用 emoji 图标，始终使用 Lucide 图标库。

## 常用命令

```bash
pnpm dev:desktop
pnpm dev:desktop:browser
pnpm dev:desktop:browser:clean
pnpm --filter @okashi/desktop build
```

## 验证重点

- 通用改动：`pnpm --filter @okashi/desktop build`，并验证启动、搜索、点击命中后播放、歌词联动。
- 改索引族 / worker / 任务句柄（`libraryIndexer`、`indexTaskRunner`、`workers/indexWorker`）：`pnpm check:architecture`；实机跑一次增量索引 + 一次重建，并**取消**一次重建（worker 终止、进度不残留 InProgress、随后可立即重启任务）；`/api/settings` 的进度/状态字段名与语义**逐字不变**；打包产物（`pnpm package:desktop` 或 `.deploy-app`）上再跑一次增量索引。⚠️ 改 `packages/*` 后先 `pnpm build` 再验桌面端（包间解析走 `dist`）。
- 改数据库访问：`grep -rn "new Database" apps/desktop/src/main` 只应命中 `services/indexDb.ts`；读路径不得写库；旧库首开应能自动收敛 schema（改名迁移 + 补列）。
- 改传输 / handler / apiClient：业务一律 HTTP；新增 IPC 方法前先确认它属于「原生面」三类（对话框 / 窗口 / 事件）；`dev:desktop:browser`（无 preload）下业务页可用且控制台 **0 error**。
- 改曲库路径校验 / 设置页「保存并重建」：六条错误文案**逐字不变**；校验类用例一律用**临时夹具目录**（不得拿真实曲库根当"应当失败"的输入，见 change-log/0.37.0.md 的事故记录）。
- 改 App shell（App.vue / `composables/useViewBindings.ts` / shell 类 composable）或路由绑定：⚠️ 原 `verify-app-shell.mjs` **仓库内已丢失**（自 09-18 起；0.32.4 起产物不再进平行目录，回归检查一律放根 `test/` 且必须环境无关）—— 请按下列覆盖面用直连 CDP 逐项实测（dev 应用在 `127.0.0.1:9222` 上运行），覆盖面为启动、侧栏七页、五十音图 46 格、搜索→点播→歌词联动、队列面板、正在播放浮层与歌词右键菜单、设置页、分词页（含零副作用）、歌词统计页与控制台零错误断言。
- 改搜索 UI 或结果结构：额外回归 `可愛い / かわいい`、`痛い`、`押し寄せる`、`仕込む`。
- 改跨语言/汉字搜索：额外回归 `梦 → 夢`、`铁 / 鐵 → 鉄`、`愛 / 風`，并确认日语汉字查询的 token 展示为日语词性/读音（ADR-0009）。
- 改歌词/播放器交互：验证右键菜单不误关闭、字号调整不引起抖动、时间偏移可连续 `±0.5s` 累加且切歌归零、翻译/罗马音互斥、罗马音按空格分段显示。
- 改全屏播放面板标题栏（`components/NowPlayingTitleBar.vue`、`NowPlayingOverlay.vue` 的 `chromeRevealed` 闸门、`useWindowControls`、`window-*-fullscreen` IPC）：验证面板入场动画**全程**标题栏 `opacity` 恒为 0，到动画终点才翻 `data-revealed` 再淡入（闸门判据取面板动画的 `animationend`，**不要退回固定计时器**，真因见 `0.25.0`）；四个按钮行为正确（全屏可进可退、最小化、最大化/还原、关闭 = 关面板而非退出应用）；关闭面板后不留残留状态。⚠️ **全屏是纯用户态，面板的开关不得改变它**：分别在「先进全屏再开面板」「开面板后用面板按钮进全屏」「窗口态下纯开关面板」三种进入顺序下验证关面板，全屏状态必须**原样保持**（面板退场时**不得**再出现任何 `exitFullScreen` 调用 —— 见 `0.32.1`）。**改 `main/**` 或 preload 后必须重启 dev 应用**，否则新 IPC 在渲染进程里仍是 `undefined`。
- 改外壳标题栏（`components/navigation/CustomTitleBar.vue`、`composables/useAppNavigation.ts` 的 `pageTitle`）：验证中段**只**表示当前页面名 —— 打开/关闭全屏播放面板、播放或队列状态变化都不改变它（`0.26.0` 前有 `isNowPlayingOpen → '正在播放'` 分支，面板未盖住标题栏的那段窗口会露出错文案）；左侧簇是 `[收起/展开侧栏 / 全屏]`，全屏按钮的图标、`title`、`aria-pressed` 随状态同步且**无应用菜单残留**；右侧三键有 `aria-label`（`退出应用` 的 hover 才走 `--ok-danger`）。
- 改**窗口状态（全屏 / 最大化）的归属与同步**（`composables/useWindowControls.ts`、`CustomTitleBar.vue` / `NowPlayingTitleBar.vue` 的全屏与最大化显示位）：⚠️ 状态归**模块级单例**，两栏同时挂载、共读一份 ref，都只是读者（**别退回「每个调用者一份 ref」**，那会让同一份状态有两份副本、写入来源不同就分叉且无法自愈）。⚠️ **事件通道不完备**：Windows 上「全屏态下点最大化」会静默退出全屏（`windowIsFullscreen()` 约 110ms 后翻转）却**一次都不发** `leave-full-screen`，所以必须有以主进程真值收敛的校验（连续两次读数相同、且跨过最短观测窗口才收工，受世代守卫；触发点 = 挂载 / 变更后 / 事件后 / resize / 获得焦点）。至少回归 ①面板开与关两种情形下，两栏的 `fullscreen` / `maximized`（`aria-pressed` 与 `title`）**逐字段相等且都等于** `windowIsFullscreen()` / `windowIsMaximized()`（这一点原用 `probe-14-titlebar-state-sync.mjs` 跑，**该探针已丢失**；重建前按此断言自行脚本化，需 dev 实例在 `127.0.0.1:9222`）；②「先进全屏、再点最大化」这条哑火路径（该次切换 `fs-event` 为 0）也必须收敛；③关面板 / 重开面板后状态原样保持、且与关前同态；④判据取**主进程真值 + 两栏 DOM**，不看图标，断言**必须带收敛期限**（收敛式设计，别固定 sleep 后一次取样）。见 `change-log/0.32.2.md`。
- 改滚动歌词首屏定位（`composables/useLyricsTimeline.ts`）：验证**打开面板后不需要等时间轴推进**就已定位 —— 面板入场动画结束前，活动行中心与容器中心的偏差应 ≤6px（真因：居中曾**只**由 `watch(activeLyricIndex)` 驱动，且 `scrollLyricLineToCenter` 拿不到行 ref 时直接 return、无重试）；页签切回「滚动歌词」后也应瞬时定位；用户手动滚动的位置 850ms 内不被抢占。判据是「容器 `clientHeight > 0`」，**别退回用 `props.lyricPanelMode` 判页签**（面板的实时页签是 `NowPlayingOverlay` 的局部 `rightTab`，与 props 可能不一致）。
- 改曲库路径/重建/索引进度事件（`libraryEvents`、`/api/settings/library`）：在设置页把音乐库路径换成另一个目录并重建，验证「歌词统计」「五十音」两页**切到新库数据**（缓存按曲库版本失效）、重建期间统计页展示"重建中"而非旧数据、重建完成后自动更新，且歌曲列表自动刷新（ADR-0018）。
- 改索引/分词/召回/schema 相关流程时：提醒执行 `pnpm dev:cli -- rebuild`。
- 改分词调试页（`views/TokenizerView.vue`、`composables/useTokenizer.ts`、`/api/tokenize`）：验证多行含空行时行号与输入对齐、纯符号行显示「该行无 token」、语言徽标随行走（含 kana→ja、纯汉字无上下文→zh、纯拉丁→en）、「隐藏符号/未知词」默认关闭时可见 `記号` token、点击词块弹词典；并确认**零副作用**——`song_lyrics`/`lyric_tokens` 行数不变、`/api/library-revision` 不前进（ADR-0019）。
- 改 token 展示口径（`renderer/utils/tokenDisplay.ts`）：播放面板与分词调试页共用该判定，两处一起回归；调试页可见 token 应是播放面板的**超集**（差集 = 被过滤的符号与 `unknown`）。
- 改词典弹窗取数（`composables/useWordDetailPopup.ts`）：回归「播放面板点词块会暂停播放」与「切歌关闭弹窗」。
- 改 **TTS 朗读 / 插曲 owner 链路**（`composables/useTtsPlayer.ts`、`composables/useTtsEngine.ts`、`components/TtsSettingsPanel.vue`、`usePlaybackInterlude` 的 owners 集合、`WordDetailPopup.vue`/`TokenizationPanel.vue` 的朗读按钮、`main/services/ttsService.ts`、`main/handlers/ttsHandlers.ts`、`/api/tts/*`、`POST /api/settings/tts`、`pick-vvm-model-file` IPC）：⚠️ 朗读是插曲（ADR-0034）的**第二个触发源**，**不是第五条 lane**；begin/end/abandon 全部带 owner（`'popup'`/`'tts'`）做**引用计数**，全部松手才恢复 —— **别退回单记录**（旧机制下弹窗开着点朗读，朗读播完会把弹窗的记录消费掉，音乐在弹窗仍开着时提前恢复）。至少回归 ①弹窗开着点朗读 → 朗读结束音乐**仍暂停**、关窗才恢复；②整句朗读 → 播完自动恢复、同 key 再点 = 停止、异 key = 切换；③手动暂停后点词卡朗读 → 关窗**仍暂停**；④切歌/关面板/切左栏页签 → `tts.abandon()` 不恢复且无残留记录；⑤单词合成文本 = token 的 `reading` 假名（听到的音 = 页面注的音）；⑥音量注入全局输出设置**同一份 ref**（不自持第二份，ADR-0031）、语速独立（`speedScale`）。桌面端补充：**引擎离线时朗读按钮置灰（不隐藏）+ tooltip**，设置页「语音合成」section 可代启动（spawn 后轮询 `/version`，~1s 上线后按钮恢复可用）；**VVM 模型安装/导入后需重启引擎生效**（App spawn 的自动重启、用户自启的提示 + 「代为重启」；Program Files 不可写时报错并引导手动放置）；⚠️ **VVM 管理只补缺、不覆盖引擎自带模型 —— 本地已存在的模型一律视为 installed，不得因 sha 与官方 asset 不同就提供覆盖下载**（引擎自带构建与仓库 asset 字节不同是常态，实测 s0.vvm；覆盖模型是能把 `/speakers` 打挂的操作，`update_available` 状态已整体移除，UI 只剩 已安装/缺失/未知本地文件 三态，`installedSha256` 仅供排查、不得据它暗示「不一致」）；⚠️ **清单必须按引擎 core 版本匹配 tag**（`GET /core_versions` → `releases/tags/<core>`，仅 404 才回落 `releases/latest` 并警示 —— latest 会给出需要更高 core 的模型，实测 `n0.vvm` 装到 core 0.16.0 引擎上直接打挂 `/speakers`（500，而 `/version` 仍 200）、移出即恢复）；⚠️ **我们执行的重启必须做 `/speakers` 健康检查 + 失败自动回滚到 `data/tts-models/quarantine/`**（保留不删；回滚后二次重启再检查，`rolled_back`/`engine_broken` 都要在 UI 显式呈现；用户自启引擎的 `restart_required` 要带回模型名供「回滚该模型」按钮，`POST /api/tts/models/rollback`）。判据取 `paused` / `currentTime` / `interludeLaneId` / `/api/tts/status`，**不看图标**；改 `main/**` 或 preload 后**必须重启 dev 应用**。见 ADR-0037 与 `change-log/0.36.0.md`、`0.36.1.md`。
- 改分词词典配置（`components/TokenizerDictionaryPanel.vue`、`composables/useTokenizerDictionaries.ts`、`services/dictionaryAssets.ts`、`/api/tokenizer-dictionaries*`）：验证下载进度百分比上行、pin 命中时幂等跳过、未下载/绑定版本不足的词典不可选用且给出原因、`sudachidict` 在绑定 5.x 下显示禁用而非消失；并确认选中后 `/api/tokenizer-dictionaries` 的 `desired` 变而 `effective` 不变、`rebuildRequired` 为 true，**且查询侧仍走旧词典**（重建后才切换，ADR-0020）。
- 改「分词词典」相关 UI 时注意：本视图唯一的品牌 CTA 仍是音乐库的「保存并重建」，新 section 内所有动作一律次级/ghost（`DESIGN.md`：每视图最多一个 CTA）。
- 改词典试跑（`POST /api/tokenize` 的 `previewDictionary`）：验证预览标注出现、非法/不可配置的取值被忽略并回落生效词典，且**零副作用**——`song_lyrics`/`lyric_tokens`/`line_token_cache` 行数与 `/api/library-revision` 均不变（ADR-0020）。
- 改**视频命中行的单句试听**（`selectSearchHit` 视频分支、`useVideoPlayer.previewVideoLine`、`getDisplayLineEndTime`）：点视频命中行 = **只播该句并自停**（结束点 = 字幕自带结束时间，不是"一直播下去"）；六条**解除句尾边界**的路径（拖底栏进度 / 点右栏字幕行 / 上一条·下一条 / 命中条目「入队播放」/ 队列行 / 卡片 ▶）都不被旧边界打断；同一个 key 再点 = **停止**；⚠️ **右栏字幕行行为不变**（定位 + 保持当前 paused 状态，别为"一致"改成播一句）。见 ADR-0032。
- 改**字幕结束时间链路**（`song_lyrics.end_sec`、`/api/song-lines` 的 `endTime`、`DisplayLyricLine.endTime`）：① 重建后视频行的 `end_sec` = 字幕源文件 `Dialogue` 的 `End`（同时间戳正文轨取 max）；② `.lrc` 行该列**恒 NULL**（音频侧继续用"下一行 − 0.2s"推断）；③ 并发/重复索引不重复加列。见 ADR-0030 §3 / ADR-0032。
- 改**输出设置（音量 / 倍速）**链路：视频在两种宿主（搜索页右栏 / 全屏面板）下拖滑杆与滚轮都**实时**改 `<video>.volume` / `playbackRate`；**开关面板后新挂载的 `<video>` 继承当前值**（最易漏：元素归宿主、状态归单例）；音频侧不回归，且四路互斥仍成立（起播后 playing 元素数 = 1）。⚠️ 视频**不自持**第二份输出设置。见 ADR-0031。
- 改**任何展示面的译文**（滚动歌词 / 歌词元信息 / 视频字幕列表 / 分词面板当前行卡片）：必须走 `fileResolver` 的**读原文件**路径（`readLyricsMetadataFile`），**不得**从 `song_lyrics` 里找译文（译文轨按 ADR-0029 §4 不入库，只有音频条目"恰好"能在库里找到）；判媒体类型走 `resolveSongMediaKind`（带列存在性守卫），不要自己 `SELECT media_kind`。见 ADR-0033 决策 5。
- 改**播放面板文本可选性 / 工具栏开关**：作用域必须落在**滚动容器**上，不要落在面板容器 —— `LyricsMetadataPanel` 是 `LyricsDisplayPanel` 的子组件且自述「只读，可选择复制」，整块 `select-none` 会顺手禁掉它。见 ADR-0033 决策 3。

## 文档索引

- 桌面端架构与启动方式： [README.md](README.md)
- 全局协作规则： [../../AGENTS.md](../../AGENTS.md)
- 版本变更日志： [../change-log/*](../change-log/*)
- Trellis 仓库规范： [../../.trellis/spec/guides/repository-architecture-and-operations.md](../../.trellis/spec/guides/repository-architecture-and-operations.md)

## 文档维护

- 本文件不再重复记录阶段日志、完整实现清单或详细搜索策略说明；这些内容应更新到 [../change-log/*](../change-log/*) 等主题文档。
- 本文件只保留桌面端 agent 必须立即知道的边界、命令和验证要求。
