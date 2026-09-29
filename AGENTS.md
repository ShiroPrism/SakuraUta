# AGENTS.md — okashi

本文件是仓库级快速协作规则。默认适用于整个 monorepo；若子目录存在更近的 `AGENTS.md`，则由更近文件覆盖对应范围。

## 使用原则

- AGENTS 只放必须立即遵守的硬约束与验证要求。
- 设计背景、演进细节、历史决策优先放到 `.trellis/spec/*`、`doc/adr/*`、`change-log/*`。
- 修改前先定位作用域：全仓规则看本文件，桌面端看 `apps/desktop/AGENTS.md`，核心包看 `packages/AGENTS.md`。

## 作用域

- `AGENTS.md`：全仓默认规则
- `apps/desktop/AGENTS.md`：桌面端局部规则
- `packages/AGENTS.md`：核心包局部规则

## 核心边界

- `packages/*` 必须保持可在 Node 下独立运行、可 CLI 调用、可单元测试，不得依赖 Electron 或 UI。
- Electron 仅作为桌面壳：Main / Renderer / IPC 边界必须清晰。
- NLP 能力统一通过 `packages/jp-nlp` 暴露（Lindera 多语分词、语种路由、注音、罗马音、输入标准化）。词典为外部资产，新环境先 `pnpm fetch:dicts`。
- 优先修根因，不做表面 patch。
- 修改 API、IPC、数据结构时，必须同步更新调用方与类型声明。
- 修改索引、分词、召回或数据库 schema 后，必须提醒执行一次 `pnpm dev:cli -- rebuild`（CLI 与桌面端**同源解析** `data/settings.json`；日常重建入口仍是桌面端「保存并重建」）。
- ⚠️ **索引族只在 worker 内执行，桌面端不得启动子进程**：index / rebuild / backfill-durations / enrich-tokens 一律经 `main/services/indexTaskRunner.ts` 在 worker_thread 内直调 `@okashi/indexer`；`@okashi/cli` 是开发 / 运维 / CI 入口，**不是运行时依赖**。族内**同一时刻至多一个任务**；索引完成后的后台阶段是 `backfill → enrich` **串行链**（各自 fire-and-forget 会互相顶掉、静默漏富化）；**rebuild 只跑 enrich**（不触发全量音频解码）。见 ADR-0038 决策 1/5。
- ⚠️ **索引库连接只有一个入口**：`apps/desktop/src/main` 内 `new Database` 只允许出现在 `main/services/indexDb.ts`（池化只读 `openIndexRead` / 一次性只读 `openIndexReadOnce` / 短写 `openIndexWrite`）；**池句柄调用方不得 close**；读路径一律 readonly；schema 收敛（改名迁移 + 补列）只在该入口按库路径发生一次。见 ADR-0038 决策 2。
- ⚠️ **业务通道 HTTP-first**：新增业务能力一律走进程内 HTTP（`127.0.0.1:3001`），媒体字节（`/api/audio-file`、`/api/video-file`、`/api/cover-file`）是唯一例外；IPC 只承载原生面（对话框 / 窗口控制 / 事件推送）。renderer 唯一业务入口是 `renderer/utils/apiClient.ts`，**不得**再写「IPC or HTTP」二选一。见 ADR-0038 决策 3。
- ⚠️ **`main/handlers/*` 只做 transport**：参数解析、形状校验、状态码、写响应；含规则或整形的用例放 `main/usecases/*`（**只三处**：词频整形 / 重建编排 / 时长写入）——不得把新规则堆回 handler，也不得把它扩成通用分层。见 ADR-0038 决策 4。
- ⚠️ **不得再造第二份真相**：跨进程共享的解析/口径只在 `@okashi/core`（schema 改名清单、曲库路径解析、词性口径、歌词文字判定）；配置解析优先级只在 `resolveWorkspacePaths`；同一能力不得出现第二实现 / 第二传输 / 第二连接。登记过的历史债见 [审计报告](doc/architecture-audit-2026-09-29.md)。
- ⚠️ **已知未收敛（改前必读）**：搜索召回的候选编排在桌面端是 `main/services/searchEngine.ts`，CLI 的 `handleSearch` 是**待收敛的第二实现**（审计 A-03，两处已分叉）——改召回/候选口径必须两处同改并在 change-log 记录，直到收敛。
- ⚠️ **不引入无 ADR 依据的抽象**：`utilityProcess` / 通用 JobRegistry / 事件总线 / 新 package 均属 ADR-0038 的「明确不做」，需要时先修订 ADR。

## 仓库结构

- `apps/desktop`：Electron + Vue 桌面壳（索引族在 worker 内直调 indexer，不经 CLI）
- `packages/core`：领域模型、共享类型与**跨进程契约**（schema 改名清单、曲库路径解析、词性口径、歌词文字判定）
- `packages/jp-nlp`：多语言 NLP（Lindera 日/韩/中分词、英语 tokenizer、语种路由、用户词典、词形扩展、注音、罗马音、输入标准化）
- `packages/lyric-parser`：LRC 解析
- `packages/indexer`：扫描、建库、增量索引（被 desktop 的 worker 与 CLI 共用）
- `packages/search`：SQLite 查询与结果组织（查询失败抛 `SearchQueryError`，不得吞成空结果）
- `packages/cli`：开发/运维入口，读 `data/settings.json` 与桌面端同源解析路径
- `data`：默认数据库与媒体目录
- `scripts`：辅助脚本

## 常用命令

```bash
pnpm install
pnpm fetch:dicts
pnpm typecheck
pnpm test
pnpm dev:cli -- rebuild
pnpm dev:cli -- index
pnpm dev:cli -- search 食べる
pnpm dev:desktop
pnpm dev:desktop:browser
pnpm --filter @okashi/desktop build
```

## 验证要求

- 任何改动后：运行 `pnpm check:architecture`（四条边界门禁：main 不启动子进程 / 索引库唯一入口 / renderer 业务只走 HTTP / handler 不碰数据库）。既有豁免以 `// arch-gate:allow-<id> <理由>` 逐条登记在文件里；**批次完成后要删除豁免收网，而不是放宽门禁**。
- 改索引族（index / rebuild / backfill-durations / enrich-tokens）或 worker 链路：除常规门禁外，必须在**打包产物**（`pnpm package:desktop` 或 `.deploy-app`）上至少完成一次增量索引与一次重建 —— 打包态曾是这四条管线的静默断裂点（ADR-0011 F-02 / ADR-0038 §背景）；并实测一次**取消重建**（worker 终止、进度不残留 InProgress）。
- ⚠️ 改 `packages/*` 源码后要做桌面端运行时验证：**必须先 `pnpm build`** —— 包间解析走 `dist`，否则验的是旧行为（已踩过一次）。
- ⚠️ 校验类验证（「这个输入应当被拒绝 / 应当失败」）**一律用临时夹具目录**，不得拿真实曲库根当"应当失败"的输入 —— 曾因此以错误歌词根启动过一次重建并清空索引（见 [change-log/0.37.0.md](change-log/0.37.0.md) 的事故记录）。
- 改配置解析 / 曲库路径链路：以 `pnpm dev:cli -- index` 作为同源判据 —— 应返回 `scannedSongs` 为真实曲库规模且 `removedSongs=0`、库内行数不变。
- 改 `packages/*`：运行 `pnpm typecheck`、`pnpm test`，并至少做一次 `pnpm dev:cli -- search <关键词>` 冒烟验证。
- 改 `apps/desktop/*`：运行 `pnpm --filter @okashi/desktop build`，并验证启动、搜索、点击播放、歌词联动。
- 改搜索精度：至少回归 `可愛い / かわいい`、`痛い`、`押し寄せる`、`仕込む`、`騙す / だます`。
- 改跨语言/汉字搜索：至少回归 `梦 → 夢`、`铁 / 鐵 → 鉄`（跨输入法互搜）、`愛 / 風`（纯汉字不被简体化），见 ADR-0009。
- 改歌曲级/索引路由：至少回归日语歌纯汉字行走 ja（`金輪際` 整词 token + キンリンザイ 注音，不出拼音）、纯拉丁行仍走 en、非日语歌行为不变，见 ADR-0010。
- 改歌词/播放器交互：验证右键菜单、时间偏移累加、切歌归零、翻译/罗马音互斥、罗马音空格分段。
- 改**视频命中行的单句试听**（`selectSearchHit` 视频分支、`useVideoPlayer.previewVideoLine`、`getDisplayLineEndTime`）：至少回归 ①点视频命中行 = **只播该句并自停**（结束点 = 字幕自带结束时间，不是"一直播下去"）；②六条**解除句尾边界**的路径（拖底栏进度 / 点右栏字幕行 / 上一条·下一条 / 命中条目「入队播放」/ 队列行 / 卡片 ▶）都不被旧边界打断；③同一个 key 再点 = **停止**；④**右栏字幕行行为不变**（定位 + 保持当前 paused 状态，**别为了"一致"改成播一句**）。见 ADR-0032。
- 改**字幕结束时间链路**（`song_lyrics.end_sec`、`/api/song-lines` 的 `endTime`、`DisplayLyricLine.endTime`）：至少回归 ①重建后视频行的 `end_sec` 等于字幕源文件 `Dialogue` 的 `End`（同时间戳正文轨取 max）；②`.lrc` 行该列**恒 NULL**（不伪造，音频侧继续用"下一行 − 0.2s"推断）；③并发/重复索引不重复加列。⚠️ **发布前必须补回读路径的缺列兜底**（ADR-0030 §3；本项目未发布期间是有意跳过的，见 ADR-0032 决策 5）。
- 改**输出设置**（音量 / 倍速）链路：至少回归 ① 视频在两种宿主（搜索页右栏 / 全屏面板）下，拖滑杆与滚轮都**实时**改变 `<video>.volume` / `<video>.playbackRate`；② **开关全屏面板后新挂载的 `<video>` 继承当前值**（最易漏的一条：元素归宿主、状态归单例）；③ 音频侧不回归（`<audio>` 仍响应）且四路互斥仍成立（起播后 playing 元素数 = 1）。⚠️ 视频**不自持**第二份输出设置，别再引入 —— 见 ADR-0031。
- 改 NLP/索引/分词相关：需提醒用户执行一次 `pnpm dev:cli -- rebuild`，并验证注音和罗马音在重建后正常显示。
- 改**全屏 / 面板开关**链路（`NowPlayingOverlay.vue` 的退场回调、`NowPlayingTitleBar.vue` / `navigation/CustomTitleBar.vue` 的全屏按钮、`useWindowControls`、`window-*-fullscreen` IPC）：⚠️ **全屏是纯用户态** —— 内外两个按钮都只切换当次状态，**任何面板的打开/关闭都不得改变全屏状态**。至少回归 ①先进全屏、再开面板、再关面板 → **仍全屏**；②窗口态开面板→用面板按钮进全屏→关面板 → **仍全屏**（全屏是用户点的，没点退出就不退）；③窗口态纯开关面板 → 全屏状态不变；④关面板后的退场回调里**不得**再出现 `exitFullScreen()`。见 change-log/0.32.1.md。
- 改**窗口状态（全屏 / 最大化）的归属与同步**（`useWindowControls`、两个标题栏的全屏/最大化显示位）：⚠️ 状态必须是 `useWindowControls` 的**模块级单例**（两栏同时挂载、共读一份 ref），**不得**退回「每个调用者一份 ref」—— 那会让同一份状态有两份副本，写入来源一旦不同就分叉且无法自愈。另注意**事件通道不完备**：Windows 上「全屏态下最大化」会静默退出全屏且**不发** `leave-full-screen`，所以必须有以主进程真值收敛的校验（连续两次读数相同、且跨过最短观测窗口才收工）。至少回归 ①面板开/关两种情形下，两栏的 `fullscreen`/`maximized`（`aria-pressed` 与 `title`）**逐字段相等且都等于** `windowIsFullscreen()` / `windowIsMaximized()`；②「先进全屏、再点最大化」这条哑火路径（事件 0 次）也必须收敛；③关/开面板后状态原样保持。判据取**主进程真值 + 两栏 DOM**，不看图标；断言必须带收敛期限（收敛式设计，别固定 sleep 后一次取样）。见 change-log/0.32.2.md。⚠️ 该契约原由 `probe-14-titlebar-state-sync.mjs` 承载，**该探针磁盘上已丢失** —— 重建前请按上面 ①–③ 自行脚本化验证（dev 实例在 `127.0.0.1:9222`）；悬空引用清单见 change-log/0.32.3.md。
- 改歌词文字判定/词频统计口径：至少回归「标点不入榜」（`(` `)` `♪` `ー` `々` 不出现在实词榜与「全部」口径）与「署名行不入库」（`词：`/`曲：`/`编曲：` 行不进 `song_lyrics`），见 ADR-0017。
- 改**句级罗马音口径**：至少回归 ① 分词面板按**分词**分段（`心配して` → `shinpai shi te`、`がっこう` → `gakkou`）；② 滚动歌词的罗马音行仍是**按假名单位**（`shi n pa i shi te`）—— 两条口径**刻意不同源**（ADR-0033），别为"统一"把它们合并回一个函数；③ 改任一条都**不需要重建索引**（罗马音读时计算，`lyric_tokens` 无 romaji 列）。逐分词口径**不要**加 `toHiragana`（会让长音退化成 `ko-hi-` 且与 token 卡片那行分叉）。
- 改**任何展示面的译文**（滚动歌词 / 歌词元信息 / 视频字幕列表 / **分词面板的当前行卡片**）：必须走 `fileResolver` 的**读原文件**路径（`readLyricsMetadataFile`），**不得**从 `song_lyrics` 里找译文 —— 译文轨按 ADR-0029 §4 不入库，只有音频条目因为 LRC 不过滤 role 才"恰好"能在库里找到（视频条目因此结构上取不到，实际绊倒过一次）。判媒体类型走 `resolveSongMediaKind`（带列存在性守卫、与 `readLyricsMetadataFile` 同源），**不要**自己 `SELECT media_kind`。见 ADR-0033 决策 5。
- 改**播放面板的文本可选性 / 工具栏开关**：作用域必须落在**滚动容器**上，不要落在面板容器 —— `LyricsMetadataPanel` 是 `LyricsDisplayPanel` 的子组件且自述「只读，可选择复制」，整块撒 `select-none` 会顺手禁掉它。见 ADR-0033 决策 3。
- 改**释义弹窗的播放插曲**（`usePlaybackInterlude`、`useWordDetailPopup` 的 `onAfterClose` / `onAfterDismiss`、`App.vue` 的四路 lane 装配、`pauseAudio` / `resumeAudio` / `resumeVideo`）：⚠️ **这是「暂停」，不是 ADR-0026 那条「互斥打断 = 终止」** —— 保留进度/身份/句尾边界，且**必须能恢复**。至少回归 ①**音乐与视频逐条同形**：在播时点词卡 → 该路 `<audio>`/`<video>.paused === true` 且 `currentTime` 未被重置；关弹窗（遮罩 / X / ESC 任一条）→ 自动续播；②打开前**手动暂停**的 → 关窗后**仍暂停**（不许被拉起来）；③作用范围是「**正在响的那一路**」而非白名单 —— **影子一**（搜索页单句试听时打开面板点词卡）与影子二都要被暂停并恢复（`openNowPlaying` 不停影子，这是最容易漏的一路）；④**切歌 / 关面板 / 切左栏页签**导致弹窗消失时**不恢复**，且记录被清掉（随后重开面板开合弹窗行为与首次一致）；⑤收尾时若**另一路已在响** → 放弃恢复，不打断它；⑥视频宿主已卸载（源被清）时关窗**无异常无报错**；⑦弹窗开着时**换词**（再点另一个词卡）→ 播放保持暂停、不重复暂停，随后关窗**仍恢复最初那一路** ——「打开弹窗」是**边沿事件**（关闭 → 打开），`beginInterlude` 在插曲进行中为无操作。判据取 `paused` / `currentTime` / `interludeLaneId`，**不看图标**；改的是 `.vue` 与组合根，`typecheck` 与 `build` **都不检查 `.vue` 类型** → 唯一可信验收是实机走一遍。见 ADR-0034 与 change-log/0.32.5.md。
- 改 **TTS 朗读 / 插曲 owner 链路**（`packages/tts`、`ttsService`/`ttsHandlers`、`useTtsPlayer`、`usePlaybackInterlude` 的 owners 集合、`WordDetailPopup`/`TokenizationPanel` 的朗读按钮）：⚠️ 朗读是插曲（ADR-0034）的**第二个触发源**，**不是第五条 lane**（不入互斥链）；begin/end/abandon 全部带 owner（`'popup'`/`'tts'`）做**引用计数**，多触发源可嵌套持有同一次暂停、全部松手才恢复 —— **别退回单记录**（旧机制下弹窗开着点朗读，朗读播完会把弹窗的记录消费掉，音乐在弹窗仍开着时提前恢复，实机复现过）。至少回归 ①弹窗开着点朗读 → 朗读结束音乐**仍暂停**、关窗才恢复；②整句朗读 → 播完自动恢复、同 key 再点 = 停止、异 key = 切换；③手动暂停后点词卡朗读 → 关窗**仍暂停**（不被拉起）；④切歌/关面板/切左栏页签 → abandon 不恢复且无残留记录（重开面板后开合行为与首次一致）；⑤单词合成文本 = token 的 `reading` 假名（**听到的音 = 页面注的音**，ADR-0033 教学口径）；⑥音量跟随全局输出设置（同一份 ref 扇出，**不自持第二份**，ADR-0031）、语速独立（`speedScale`）。改引擎/模型侧另回归：引擎离线朗读按钮**置灰不隐藏** + 设置页代启动（spawn 后轮询 `/version`）；VVM 安装/导入 = **只补缺、不覆盖引擎自带模型**（复制进引擎 `model/`）+ **重启引擎才生效**（App spawn 的自动重启、用户自启的提示 + 代为重启）；⚠️ **本地已存在的模型一律视为 installed，不得因 sha 与官方 asset 不同就提供覆盖下载**（引擎自带构建与仓库 asset 字节不同是常态，实测 s0.vvm；覆盖模型是能把 `/speakers` 打挂的操作，`update_available` 状态已整体移除，只剩 installed/missing/unknown_local 三态）；⚠️ **清单必须按引擎 core 版本匹配 tag**（`GET /core_versions` → `releases/tags/<core>`，仅 404 才回落 `releases/latest` 并警示 —— latest 会给出需要更高 core 的模型，实测 `n0.vvm` 装到 core 0.16.0 引擎上直接打挂 `/speakers`（500，而 `/version` 仍 200）、移出即恢复）；⚠️ **我们执行的重启必须做 `/speakers` 健康检查 + 失败自动回滚到 `data/tts-models/quarantine/`**（保留不删；回滚后二次重启再检查，`rolled_back`/`engine_broken` 都要在 UI 显式呈现；用户自启引擎的 `restart_required` 要带回模型名供「回滚该模型」按钮，`POST /api/tts/models/rollback`）。**不需要重建索引**（零 schema 变更）。见 ADR-0037 与 change-log/0.36.0.md、0.36.1.md。
- 改分词词典选择/字段映射/词性口径：至少回归 ① **ipadic 逐字段零变化**（`可愛い / かわいい`、`痛い`、`押し寄せる`、`仕込む`、`騙す / だます` 的 `surface`/`base`/`pos`/`reading` 与改动前一致）；② 换 UniDic 后 `悲しみ` 的 base=`悲しみ`、reading=`カナシミ`（**不得互换**）；③ `形状詞` 类 な-形容词仍进实词口径（`綺麗`/`静か`/`大切`）；④ 标点在上面两条口径下仍不入榜；见 ADR-0008/0020。另注意：**词典版本必须与 `lindera-nodejs` 绑定版本对齐**，不能取"最新"。
- 改字幕解析/字幕配对（`packages/lyric-parser` 的字幕侧、`packages/indexer` 的扫描配对）：运行 `node node_modules/tsx/dist/cli.mjs --test "packages/lyric-parser/test/*.test.ts" "packages/indexer/test/*.test.ts"`。夹具是 `resource/` 下两份**真实**字幕（SweetSub 的 `.chs.ass`、NanakoRaws 的 `.srt`），至少回归：`Comment`/`Sign`/`Ruby`/`Name=Credit` 全排除、`text` 与 `translation` 行数、`Format:` 字段顺序打乱后结果不变、清洗后无 `{` 与字面 `\N`、SRT 无 BOM 且多行 cue 合并、一份视频多份字幕的首选优先级。见 ADR-0029。另：字幕**文件名末尾**的语言后缀允许是语言码的**组合**（`.scjp.ass` / `.tcjp.ass`，DBD-Raws 式双语外挂），判定口径是「末位 token 可由原子码完全切分」，且**只剥一层**（不递归）—— 回归时必须同时确认 ① `scjp` / `tcjp` / `jpsc` 能配到视频；② `show.5` / `show.01` / `show.pv` / `show.720p` **不得**被误剥；③ 首选序为 `ja` > `scjp` > `tcjp` > `chs` > `cht` > 无后缀。见 change-log/0.32.3.md。
- 改媒体模型（`media_kind` 列 / `video:` 命名空间 / `song_subtitles` 表）：先 `pnpm build`（包间解析走 `dist`）再 `pnpm typecheck`；schema 迁移是幂等的 `ALTER TABLE`，但**必须**提醒执行一次重建（`pnpm dev:cli -- rebuild` 或桌面端「保存并重建」）让旧库补列并让视频条目落库。不配视频目录时扫描路径、耗时与音频侧结果必须与改动前一致。见 ADR-0027。⚠️ 0.30.0 起该表由 `subtitle_source` 改名，两个列由 `video_song_id` / `path` 改名为 `song_id` / `subtitle_path`，`song_state` 的 `lrc_path` / `audio_path`（及两个 mtime）改名为 `text_path` / `media_path`（及 `text_mtime_ms` / `media_mtime_ms`）—— 改名由自愈迁移完成，**不需要重建**。见 ADR-0030。
- ⚠️ **改 schema 标识符（表名/列名）不需要重建索引库**：SQLite **3.53.4**（better-sqlite3 13.0.2）支持
  `ALTER TABLE … RENAME COLUMN`（3.25+）、`ALTER TABLE … RENAME TO`（3.1+）、`DROP COLUMN`（3.35+）；
  改名**保留数据、自动改写依赖的索引与视图**。写法沿用 `ensureSchema()` 既有惯例：`PRAGMA table_info` 探测 + 幂等 RENAME（双向可重入）。
  ⚠️ 迁移**不能只挂 `ensureSchema()`** —— 它只在 indexer 侧调用，而读路径（`fileResolver` / `videoResolver` / `songLibraryService`）是纯只读的、可能先于任何一次索引运行；必须同时挂读路径自愈点，否则「新代码 + 未迁移旧库」会查询不存在的列名。
  ⓘ 历史上仓内多处记有「SQLite 不支持 drop column，改名要重建」，**那是错的**，曾据此把一次可做的收敛判为「成本高于收益」。见 ADR-0030。
- 改索引库命名：先读命名规范 `doc/adr/0030-index-schema-naming-conventions.md`（表名主体/单复数、外键、路径列、mtime 列、布尔列、时间戳单位、枚举列、代理主键共 9 条）。规范**只约束新对象**；既有反例已登记为债，不得顺手收敛。

## 文档索引

- 快速开始与环境变量： [README.md](README.md)
- 架构审计与收敛决策（2026-09-29）： [doc/architecture-audit-2026-09-29.md](doc/architecture-audit-2026-09-29.md)、[doc/adr/0038-architecture-convergence.md](doc/adr/0038-architecture-convergence.md)
- 版本变更日志： [change-log/*](change-log/*)
- 桌面端架构与 API 摘要： [apps/desktop/README.md](apps/desktop/README.md)
- Trellis 仓库规范： [.trellis/spec/guides/repository-architecture-and-operations.md](.trellis/spec/guides/repository-architecture-and-operations.md)
- Trellis 前端规范入口： [.trellis/spec/frontend/index.md](.trellis/spec/frontend/index.md)

## 文档维护

- ⚠️ **产物放置纪律：禁止新建 `outputs/` 式的平行产物目录。** 新产物一律按职责归位 ——
  ① 会被**手工运行**的**回归检查** → 根 `test/`，且**必须环境无关**（默认参数下用自造夹具即可通过，真实路径只作为可选参数）；
  ② 可复用的**工具** → `scripts/`；③ **报告 / 审计 / 事故档案** → Trellis 任务目录（`prd.md` / `design.md` / `implement.md` / `research/`）或 `doc/`；④ **运行时日志与截图** → 不提交。
  ⚠️ 根 `test/` 与 `packages/*/test/` 分工不同：`pnpm test` 是 `pnpm -r --filter ./packages/* run test`，**不会**跑到根 `test/`
  —— 所以根 `test/` 的每个脚本都要在根 `package.json` 里有明确入口（如 `pnpm check:subtitle-pairing`），否则它会变成下一个"死脚本"目录；**单元测试仍放 `packages/*/test/`**。
  分拣表与迁移经过见 change-log/0.32.4.md。
- 行为变化优先更新到 [../change-log/*](../change-log/*) 中，每次新建一个小版本的日志文件，而不是继续向 `AGENTS.md` 堆叠实现细节。
- 版本号约定：大范围依赖变更 / 功能重构 → 提升次版本（如 `0.8.0`、`0.9.0`）；小问题修复 → 只提升修订号（如 `0.9.0` → `0.9.1`）。
- 仅把“所有 agent 都必须知道的规则”保留在 AGENTS；背景说明、阶段总结、详细契约放到现有文档并在此链接。
  
<!-- TRELLIS:START -->
# Trellis Instructions

These instructions are for AI assistants working in this project.

This project is managed by Trellis. The working knowledge you need lives under `.trellis/`:

- `.trellis/workflow.md` — development phases, when to create tasks, skill routing
- `.trellis/spec/` — package- and layer-scoped coding guidelines (read before writing code in a given layer)
- `.trellis/workspace/` — per-developer journals and session traces
- `.trellis/tasks/` — active and archived tasks (PRDs, research, jsonl context)

If a Trellis command is available on your platform (e.g. `/trellis:finish-work`, `/trellis:continue`), prefer it over manual steps. Not every platform exposes every command.

If you're using Codex or another agent-capable tool, additional project-scoped helpers may live in:
- `.agents/skills/` — reusable Trellis skills
- `.codex/agents/` — optional custom subagents

Managed by Trellis. Edits outside this block are preserved; edits inside may be overwritten by a future `trellis update`.

<!-- TRELLIS:END -->
