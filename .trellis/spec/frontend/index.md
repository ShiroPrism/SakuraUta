# Frontend Development Guidelines

This section defines the renderer-side conventions for `apps/desktop/src/renderer`.

## Scope

- Vue renderer only.
- Does not cover Electron main/preload internals.
- Must align with repository-wide boundaries in root `AGENTS.md` and `apps/desktop/AGENTS.md`.

## Pre-Development Checklist

- Read `apps/desktop/AGENTS.md` for desktop boundary rules.
- Confirm the change stays in renderer scope and does not add Node/Electron direct access.
- Check whether API contract changes require synchronized updates in:
	- `apps/desktop/src/renderer/utils/apiClient.ts` (renderer 唯一业务传输入口，走 HTTP)
	- `apps/desktop/src/preload/preload.ts` (仅原生面：对话框 / 窗口 / 事件)
	- `apps/desktop/src/renderer/env.d.ts`
	- 服务端对应实现：`apps/desktop/src/main/handlers/*`（transport）与 `apps/desktop/src/main/usecases/*`（规则/整形）
- If search behavior, tokenization behavior, or payload shape changes, plan regression checks with `.agents/skills/project-verify/references/desktop-search.md` and `references/packages.md` (baseline query sets live there).

## Guidelines Index

- [Directory Structure](./directory-structure.md)
- [Component Guidelines](./component-guidelines.md)
- [Hook Guidelines](./hook-guidelines.md)
- [State Management](./state-management.md)
- [Quality Guidelines](./quality-guidelines.md)
- [Type Safety](./type-safety.md)
- [Library List Contract](./library-list-contract.md)
- [Lyrics Grammar Sidecar Contract](./lyrics-grammar-sidecar-contract.md)
- [Anki 制卡导出契约](./anki-card-export-contract.md)
- [Token Learning Surface (ja / en)](./token-learning-surface.md)
- [UI Component Contract](./ui-component-contract.md)

## Key Frontend Invariants

- Renderer uses `window.okashi` bridge and HTTP API; it must not call Node APIs directly.
- Tailwind is the primary styling system; avoid introducing a second global styling framework.
- Interactive controls reuse `components/ui/*` (shadcn-vue over reka-ui); extend variants instead of forking. See [UI Component Contract](./ui-component-contract.md).
- Search/index/NLP logic belongs to core packages and backend services, not renderer components.
- **异步播放动作必须认世代号**：任何跨越挂起点（等音频元数据、等 `play()` 起播）之后还要写播放状态的代码，
  都必须在每次写之前重新确认"自己没被更新的请求取代"——`useAudioPlayer` 的 `playGeneration`、
  `useShadowReading` 的 `playbackGeneration` 是同一形状。否则：① 陈旧请求把 `currentTime` /
  `currentPlayingHit` / 队列游标写回旧值（音频前进了、高亮停在旧行）；② 它被新请求的 `load()` 打断产生的
  AbortError 会被当成"播放失败"弹给用户（0.27.0 实测两条都发生过）。
- **异步查询同样必须认世代号**：`useSearch` 的 `searchGeneration` 覆盖手动搜索、历史搜索与
  `library-updated('remote-delete')` 触发的自动刷新。每个 `await` 之后写
  `results` / `queryMeta` / `isSearching` / 错误之前都要校验世代；旧响应不得覆盖新结果，
  也不得把加载态置错。自动刷新失败要保留旧结果，不能以空结果冒充成功。
- **`/api/*` 请求一律 `cache: 'no-store'`，在途请求合并必须带超时**（0.86.0）：`apiClient.request()` 是唯一
  业务传输入口，已默认合并 `cache: 'no-store'`（调用方显式传 `cache` 时以调用方为准）。**不要**在任何地方
  绕过它用裸 `fetch` 读 JSON（唯一例外 `useTtsPlayer` 的 POST 返 Blob）。背景：主进程 JSON 路由不设
  `Cache-Control`，Chromium 走启发式缓存；某次响应在传输中途被切断（典型：增量索引收尾 terminate 了正在
  逐行 `await analyzer.analyze()` 的 NLP worker）会留下**坏缓存条目**，此后默认 `fetch` 对该 URL 等待一个永不到的
  响应体、不重发。叠加 `useSongLyrics` 的在途合并（`pendingRequests.get(id)` 命中死 Promise）就会把这首歌
  **永久**钉成空白面板——即使网络层已恢复。因此 `useSongLyrics` / `useLyricsMetadata` 这类"按 id 合并在途请求"的
  store 都必须：① `withRequestTimeout`（默认 10s，测试经 options 注入短超时）；② 超时后从 `pendingRequests`
  摘除该请求并**自动重发一次**；③ 只对**超时**重发，`ApiError`/HTTP 4xx/5xx 直接进 errored；④ 迟到的旧响应靠
  `requestEpoch` + `requestRevision` + `pending` 判等三重守卫挡住，不得写脏缓存或删掉新请求的登记。
  空态必须可见：`LyricsDisplayPanel` 在 `displayedSongLines.length === 0` 时呈现「加载中 / 失败·点击重试 / 无歌词」
  三态，不得静默空白。回归：`corpus-revision.test.mts` 场景 19/20、`lyrics-panel-states.test.mjs`、
  `api-error-contract.test.mjs`。同一条纪律在 main 侧的对应物见 `packages/nlp` `WorkerAnalyzer`：
  `terminate()` 必须 reject 全部在途请求（不是只 `clear()`），`sendRequest` 按请求类型分档超时。
- **`App.vue` 的 composable 初始化顺序即依赖顺序**：后续 composable 的即时 watch / computed
  只能读取此前已创建的句柄。不要在回调里提前引用仍未解构的模板 ref（例如把
  `panels.isNowPlayingOpen` 写成 `isNowPlayingOpen`）；`<script setup>` 的 TDZ 会在首帧抛错并
  导致整页黑屏。`useGrammarSidecar` 的 `disabled` 是已验证的反例，见
  [Lyrics Grammar Sidecar Contract](./lyrics-grammar-sidecar-contract.md)。
- **同一时刻只允许一个音频在响**（ADR-0026）：应用有**两路**独立音频 —— 全局播放器（模板里的唯一 `<audio>`）、
  搜索/面板的单句播放（`useShadowReading`）。**任一路"开始播放"都必须先让另外一路静默**
  （全局侧 `stopOtherPlayback` 在 `playResult`/`togglePlay` 恢复/`onLyricLineClick` 起播三处、且必须在第一个 `await` 之前；
  影子侧在 `pauseMainAudio()` 之后、且必须在同-key-停止与取源失败两处 `return` 之后）。新增任何发声能力前先接上这条。
- **游标是"请求即落点"**（ADR-0026）：`playResult` 在第一个 `await` 之前写 `currentPlayingHit` 与队列游标，失败回滚；换源时同一拍写当前音频 `songId`；
  整曲播放（`time = 0`）不是命中队列项 → 命中模式不动游标，落点由调用方 `queue.alignCursorToSongStart` 在**播放之前**给；
  曲目队列由调用方登记目标下标，`playResult` 的乐观写入据此落到正确曲目；失败仍回滚到请求前游标（ADR-0049）。

## Domain Terms (Playback)

- 播放队列 (queue): 全局播放器当前唯一的**活动队列**，owned by `activeQueue` in `composables/usePlaybackQueue.ts` (队列游标同属该模块). 判别联合 `PlaybackQueue` 有两种模式（ADR-0049）：`hits` = 搜索命中的展平序列（游标身份 `songId + time`），`tracks` = 曲库 / 文件夹 / 在线歌单点击时**当前可见列表的快照**（游标身份 `songId + 队列下标`）。每个队列都带 `source: { kind, label }`，整体替换、会话内存在、不持久化。**唯一呈现面** = 全屏播放面板左栏的「播放队列」`PlaybackQueueList.vue`（hits 按 songId 分组复用 `SongHitsCard.vue`；tracks 四列 `# / 歌曲 / 专辑 / 时长`）；底栏 40px 队列按钮只负责打开面板并落在该页签，不是第二种列表呈现。队列只读（命中与曲目都不可移除）。**装载时机** = 搜索「入队播放」/ 歌级 ▶（hits）或三个列表入口点击歌曲（tracks）；单纯搜索、筛选、排序、进出页面不装载队列。
- ⚠️ **`playlist` 一词在本仓唯一所指是播放队列** —— 词频统计的 `scope: 'playlist'`（界面文案「当前播放队列」，取词范围 = `playbackQueue` 去重后的 songIds，hits/tracks 两种模式同口径），与「歌单」毫无关系。**别按字面把它读成歌单，更不要顺手改名或删除**：删掉它不会报错，只会静默废掉一个统计范围（回归断言见 `tests/check-prototype-pages-removed.mjs` 组 E）。
- 歌单 / 歌单页 (playlist): 0.34.0 曾连同首页、导入两个纯 mock 原型页一起移除（侧栏 10 → 7 项）；**0.41.0 起以真实功能回归**，并在 ADR-0046 收敛为「在线歌单」这一外部内容唯一入口（侧栏第 4 项，ADR-0042/0046）；**ADR-0050 起永久下载退出**。`PlaylistView` / `useRemotePlaylists`、列表 + 详情（`/playlists?id=<rowId>` 参数路由，同 `/folders?dir=` 形制）；账号登录与账号歌单在「网易云账号」弹窗，链接 / ID 导入在「添加在线歌单」弹窗（三者与删除确认弹窗互斥）。详情头部只提供「同步」与低强调破坏性「删除」；确认弹窗必须写明歌单名与「只移除在线歌单记录，不会删除本地曲库文件或播放缓存」。删除**只**清在线歌单 / 成员关系与本次失去全部引用且未本地化的远程曲目及投影，**不得**删除本地音频 / 歌词文件、`song_state`、本地搜索语料或缓存。删除成功后刷新列表与详情并选中相邻歌单（优先后一项），空列表进入既有空态并清掉失效的 `?id=`。它仍与播放队列保持两套概念（ADR-0024/0049）；**本地歌单（用户自建）仍未实现**，规划时不要假定存在。在线歌单里的曲目标题来自主进程（`remote_tracks`），renderer 不得把 `remote:` songId 反解析成标题。播放缓存仍可显示「已缓存」，但它是自动、可淘汰、不可导出的体验设施，不是下载。

## Context Boundaries (Search vs Playback, ADR-0023)

搜索视图与播放器是**两套互不驱动的上下文**，改任何一侧前先确认自己在哪一侧：

| | 搜索上下文 | 播放上下文 |
| --- | --- | --- |
| 驱动源 | 选中的搜索命中、结果集 | 播放器时钟 |
| 归属 | `useSearchHitContext` | `useSongLyrics`(投影) + `useLyricsMetadata`(投影) + `useLyricsTimeline` + `useTokenization` |
| 界面 | `SearchView` → `LyricsMetadataPanel`（定位 + 高亮命中句） | `NowPlayingOverlay` → `LyricsDisplayPanel` / `TokenizationPanel` |

- **搜索页不得出现任何由 `currentPlayTime` / `playingSongId` / `activeLyricIndex` 派生的内容**，也不得有播放控制器。绑定表 `useViewBindings` 的 `search` case 只投影搜索上下文与界面偏好（显示开关属界面偏好，可投影）。
- 三条受控交叉边：**单句播放**（点结果条目本体 → 单句试听，不改全局播放状态、不打开面板；**音频与视频同口径**，见下一条）、**全局播放**（结果条目上的按钮，**界面文案是「入队播放」** → 装载队列 + 定位到该句 + 播放 + **打开全屏学习面板**），以及 **歌级播放 ▶**（歌曲卡片标题行右侧的按钮 → 装载队列 + **从 0 秒**播放整曲，**不**选中命中、**不**打开面板；ADR-0025）。新增"从搜索进播放"的能力必须先判断它属于哪一条。
  ⚠️ 0.34.0 起这三条**都不再写「最近播放」** —— 那套记录随首页一起删除（见 Domain Terms 的歌单条目）。
- **点结果条目本体 = 单句试听，音频与视频同一语义、不同执行者**（ADR-0032 / ADR-0061）：音频走 `useShadowReading`（独立 `<audio>`），视频走 `useVideoPlayer.previewVideoLine`（全应用唯一的 `<video>` + **句尾边界**）。视频试听是独立的**试听会话**（`previewSongId` / `previewCurrentTime`），**不写「当前媒体」**：底栏保持原来的全局媒体，原视频在播时挂起在原位；结束出口 = 离开搜索页 / 打开全屏面板 / 选中音频命中。两边共用同一份结束点口径（`utils/lyricLines.ts` 的 `getDisplayLineEndTime`：行自带结束时间 > 下一行 − 0.2s > 兜底 5s）。
  - ⚠️ **句尾边界属于"试听请求"，不属于媒体元素**：`playVideoLine` / `seekVideo` / `seekPreview` / `stopVideo` / `endPreview` 都解除它；`toggleVideo` 的恢复分支与 `pauseVideo` 保留它；失败回滚也要解除。漏掉任一处会表现成"下次起播莫名停住"。
  - ⚠️ **视频画面只有一个元素**：`VideoPlaybackPanel.vue` 不渲染 `<video>`，只用 `registerVideoStage(el, priority)` 注册舞台插槽（全屏面板 2 > 搜索页 1）；没有插槽时元素停在离屏 Dock，播放不中断。不要退回"每个宿主一个 `<video>` + attach/detach"（ADR-0061）。
  - ⚠️ **与「视频播放面板」的字幕行同形不同交互**：面板里点行是**定位**（保持当前播放/暂停状态 —— 不自动起播、不设停止点）；搜索页注入 `seekPreview`（只动试听时间轴），全屏面板注入 `seekVideo`。改之前先读 ADR-0032 §决策 3。
- **列表内的用户点击不移动视图**（ADR-0025/0049）：`PlaybackQueueList.vue` 的滚动居中只由**非用户在列表内点击**的变化触发（打开页签的首屏落位、底栏上一条/下一条、队列被替换、自动推进、将来跟随播放进度）。点命中行、曲目行或 ▶ 一律不滚动。⚠️ 抑制标记要排除游标 `-1` 的中间态（整曲播放会先写 -1 再回落，否则抑制被吃掉）；模式切换即使条目数相同，也必须把 `queueMode` / `queueSource.kind` / 首项身份 / 队列长度纳入落位判据。
- **「入队播放」的入口在搜索结果条目上，不在右栏面板上**；右栏没有标题条（命中身份由结果条目承载）。
- **全屏播放面板左栏的「播放队列」（ADR-0024/0049）不是第三条交叉边**：它是播放队列的唯一呈现面
  （底栏队列按钮只导航到这里；ADR-0024 修订注记 2026-11-14）。
  hits 模式点命中行 = 点队列项（从该行播到曲末）；tracks 模式点曲目行 = 从 0 秒播放该曲。两者都
  **不触碰搜索上下文**。hits 与搜索页结果项**外观相同、交互刻意相反**（搜索页 = 单句试听）；
  要让二者一致前先读 ADR-0024 决策 4。
- **列表点击装载曲目队列**（ADR-0049）：`SongListPanel` 在点击点 emit `{ song, visibleSongs }`；三个 View
  只透传完整载荷，`useViewBindings` 用同一份 `visibleSongs` 映射 `TrackQueueEntry[]`。组合根不得按原始
  `songs` 重算筛选/排序。曲目队列与命中队列都是只读快照；`scope: 'playlist'` 仍按去重 songIds。
- **曲目队列的虚拟窗口与歌曲库同口径**（0.69.1）：`PlaybackQueueList.vue` 的 tracks 分支按
  `ROW_HEIGHT = 80` + 视口 ± 6 行 overscan 算 `[start, end)`，滚动容器内 spacer 撑出全量高度、内容层
  `translateY(start * 80)`，表头固定在容器外；命中队列仍是 200 条 DOM 前缀 + 「显示更多」（`utils/queuePaging.ts`
  只服务 hits）。这是队列内联的同一区间算法（`SongListPanel` 不参与重构）：**不要**抽共享虚拟列表组件，
  也**不要**给 tracks 加回可见前缀。
- **当前播放曲目行**（`SongListPanel`、`PlaybackQueueList` tracks）是一致形制：
  背景 `--ok-current-track-bg`（暗色 22% 品牌混色 / 亮色 10%，hover 26% / 14%）、1px `--ok-brand-muted` 边、
  半粗 `--ok-brand-text` 标题、`Volume2` + `aria-current`，以及绝对定位的 3px `--ok-brand` 圆角左侧
  状态条。状态条不占列、不改变 72px 行高；当前行 hover 用 `--ok-current-track-bg-hover`，
  不得被中性 hover 擦掉。
  这是当前播放态的显式例外，不适用于命中队列行、搜索卡片或底栏播放条；也不得用 >1px 彩色
  `border-left` / `border-right` 代替状态条。
- **播放错误跨页面可见**（ADR-0049）：共享 `error` 由应用级 `PlaybackErrorToast` 在底栏上方呈现
  （`role=alert`、可关闭）；搜索页原错误区保留。不得让曲库 / 文件夹 / 在线歌单的播放失败只在搜索页可见。
- **受限态 ≠ 不可发起**：在线远程曲目的导入期 `playable=false` 只是平台受限提示，
  UI 可标「VIP」，但队列守卫不得据此在请求前拦截；运行时取源失败才显式报错。
  退出登录只撤销账号会话与 `netease-session` 优先通道，匿名 / gdstudio 仍按既有链可取源；
  已缓存音频按 songId 保留、不随账号退出删除（ADR-0045）。
- **`LyricsMetadataPanel` 在两种上下文里复用**：搜索页传 `selectedEntryTime`（定位 + 高亮），全屏播放面板不传。不要为搜索页另建歌词列表组件。命中高亮遵守 `DESIGN.md` 的「Components → Search Results」选中态形制（brand-subtle 底 + brand-text + 可选 brand-muted 边，**不用彩色侧边竖条**）并带非颜色线索（文字标记 + `aria-current`）。播放上下文的当前行由 `currentLineTime`（`activeLyricIndex` 对应展示行时间）传入，行样式同为 brand-subtle + brand-muted + brand-text，但非颜色线索是 Volume2 +「当前句」；搜索页**不得**传 `currentLineTime`（ADR-0023）。搜索命中、当前播放行、多选选中三种状态各自保留独立线索。
- **多选「播放所选 / 循环所选」的段构造只有一处**：`utils/lyricLines.ts` 的 `buildSelectedLineSegments`。连续选中行必须合并为一段，段终点取**下一行开始时间**（不是下一行 − 0.2s）；否则 `useShadowReading` 的 `mergeConsecutiveSegments` 无法合并（要求 `end ≈ next.start`，容差 5ms），每句都会重新 seek 并 play，听感断续。非连续选择才分段并跳过未选行；末行无下一行时终点为 `null`，由播放侧 5s 兜底。手型只属于多选语义：`cursor-pointer` 仅在 `isMultiSelectEnabled` 时加到行容器上，关闭多选恢复文本光标，不改可选中性、勾选与词元弹窗。
- **歌词元信息分词模式与词卡制卡（0.65.0）**：词元只读索引 `lyric_tokens`（`/api/lyrics-metadata` entries 的 `tokens`，与 `/api/line-tokens` 同源），renderer 不得再分词；点词元打开 `WordDetailPopup`，只有带 `songId + 行时间` 的弹窗才显示「制卡」。「制卡」走 `dismissWordPopup()`（放弃释义暂停、**不恢复**）→ `nextTick` → Anki 弹窗；搜索命中行/播放队列卡的旧 Anki 入口保留。词块视觉按 `DESIGN.md` §Lyrics Metadata Tokens（统一 `surface-2` 底、无边框；词形统一主文字色，词性标签按 `--ok-pos-*` 5+中性语义色板着色）；歌词阅读面用 `--ok-surface-1` 纸面。回归：`apps/desktop/tests/metadata-romaji.test.mjs`、`tests/check-playback-interlude.mjs`。
- 歌词行与歌词元信息**各只有一份缓存**，均按 songId 归属（`useSongLyrics.ensureSongLines` / `useLyricsMetadata.ensureLyricsMetadata`）。不要为某个界面新开第二份。
- **播放进度歌词预览**：`PlayerProgressBar.vue` 只有一个 hover / 拖动提示容器，时间与原文共用该气泡；当前媒体的展示行由 `App.vue` 投影、经 `BottomPlayerBar.vue` 透传（音频 `displayedSongLines`、视频 `videoDisplayLines`），组件内不得自行判媒体或取数。选行必须复用 `utils/lyricLines.ts` 的 `findLineIndexAtOrBefore`，但预览走 `findDisplayLineTextAtOrBefore`：后者要先排除“早于首行”，不能继承播放侧按首行兜底的行为。只显示 `rawText`，不得读取译文、罗马音或注音；原文最多两行，气泡按实测宽度夹边，`pointercancel` 必须释放捕获并清提示。回归入口 `apps/desktop/tests/progress-lyric-preview.test.mjs`。
- 展示行构造（同时间戳合并）、罗马音查表与音频 URL 拼接各只有一处实现：`utils/lyricLines.ts`、`utils/audioUrl.ts`。
- 歌词语法分析随本地音频的 `.suta` 提供。main/core 按 Schema v4 校验磁盘结构与内嵌 LRC 投影，按正文补水并返回五态。Renderer 使用 `ready/full` 数据呈现，高亮与试听使用补水时间。语法不可用时歌词和播放仍可使用。见 [Lyrics Grammar Sidecar Contract](./lyrics-grammar-sidecar-contract.md)。
- ⚠️ **但句级罗马音有两条刻意不同源的口径，别合并**：滚动歌词的罗马音行（`/api/song-lines`）走 `formatKanaAsSpacedRomaji`（**逐假名单位**，跟唱用）；分词面板的句级串（`/api/line-tokens`）走 `buildPerTokenRomajiText`（**按分词**，看词用）。判定"这是重复实现还是刻意分叉"的方法见 `guides/code-reuse-thinking-guide.md` Pattern 5，决策见 ADR-0033 决策 1。
- ⚠️ **译文只作展示，不能成为可检索内容**（ADR-0029 §4 / ADR-0033 决策 5，2026-10-24 硬性口径）：任何要显示译文的展示面都必须走 `fileResolver` 的**读原文件**路径（`readLyricsMetadataFile` → `buildLyricsEntries`）。音频侧 `translationRow?.raw_text` 的 DB 例外仍成立，但它的译文行**必须零 `lyric_tokens`**；角色判定统一为“同时间戳第 1 条正文、其余译文”（`@okashi/core` 的 `classifyTimedLyricLines`），阶段一 / `enrichTokens` / 增量清理 / 远程投影共用。**不得按是否含假名挑正文**：网易云译文可能保留 `の`/`この`。字幕 `timedCandidates` 只把同组 `text` 排到 `translation` 前，译文轨仍不入库。判媒体类型走 `resolveSongMediaKind`，不要自己 `SELECT media_kind`。
- **外置 LRC 的繁中展示**。`/api/song-lines` 和 `/api/line-tokens` 用可选 `isExternalLrc: true` 标记 `.lrc` 来源。元信息由 `sourceKind === 'local-file'` 和真实 `.lrc` 路径判定。合并后的译文经 `displayLrcTranslation` 派生显示，开关和语言条件见 [设置契约](./state-management.md#界面语言与内容转换设置)。简中特征只用于转换判断，原有同时间戳配对规则不变。未知语种、含假名或谚文的译文和歧义引用保留原样。进度预览、制卡、编辑与原始响应继续消费未转换的文本。
- `LyricsDisplayPanel` 是**全应用唯一**的实时歌词展示组件；非实时数据不得复用它。
- **滚动歌词居中只有一次主滚动，后续全是"只测再修"**（0.86.0）：active 行带 360ms `font-size` 过渡，折行长行在字号
  变大后会多折一行，行高到过渡结束才稳定——所以 `useLyricsTimeline` 按节奏 `[0, 140, 400, 460]` 多档重测。
  但**只有首档**调 `centerRowInScroller(..., mode)`（面板上屏 `instant` / 跟随播放 `smooth` 320ms）；后续档位与
  active 行的 `ResizeObserver`（120ms 尾随防抖）都走 `correctActiveLyricCenter()`：先 `measureRowCenterDelta`
  **只测不滚**，`|偏差| ≤ 4px` 跳过，超过才用 120ms 短动画拉回。**不要**改成四档都 `smooth`：`smoothScrollTo`
  每次调用都从当前 `scrollTop` 重新 ease-out 并替换旧动画，连发 = 动画被反复替换、速度归零再起步，用户会看到
  "先抖一下才居中"（开发期实测）。偏差公式只在 `utils/centerRowInScroller.ts` 的 `measureRowCenterDelta` 一份，
  "量出来的偏差"与"滚过去的落点"若用两份公式会错位。回归：`apps/desktop/tests/lyrics-center-timing.test.mjs`。


## App Shell Boundaries

全新配置的一次性设置页路由由主进程在创建窗口前决定。持久标记、正常重启与隔离预览见[首次启动路由契约](./first-launch-routing.md)。

- `App.vue` 是组合根，只做三件事：装配 composable、模板绑定（含 ref 解包）、挂载引导。业务规则一律落在 `composables/use*.ts`（ADR-0022）。
- 原 `AudioPlayerStateKey` / `AudioPlayerActionsKey` provide 面已于 0.52.1 删除（无 inject 消费者）；新增跨层级供数前先立新的架构决策，不复用旧 key。
- View 的 props/事件由 `composables/useViewBindings.ts` 按路由 name 投影（ADR-0021 的数据流不变）；新增 View 必须在该表补一个 case，并在 `ViewBindingContext` 里补所需依赖。
