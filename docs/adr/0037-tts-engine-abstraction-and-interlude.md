# ADR-0037: TTS 引擎抽象与朗读插曲 —— VOICEVOX 一期，插曲机制 owner 化

- 状态：已接受（2026-09-28）；修订（2026-09-29）：决策 5 的 VVM 版本错配从「UI 提示、不拦截」升级为「清单按引擎 core 版本匹配 release tag + 我们执行的重启做 `/speakers` 健康检查与 quarantine 自动回滚」，直接原因是实机事故（`n0.vvm` 装到 core 0.16.0 引擎上 `/speakers` 500、朗读全瘫，移出即恢复），见决策 5 的证据段与「负面 1」；修订（2026-09-29 第二次）：决策 5 的 VVM 管理收敛为**只补缺、永不覆盖引擎自带模型** —— `update_available`（可更新）状态整体移除，本地已存在该文件名一律 `installed`（`installedSha256` 保留仅供排查、不参与判定），直接原因是实机取证「引擎自带 `s0.vvm` 与官方仓库同 core tag 的 asset 字节不同」（见决策 5 的「只补缺」段），原「已知债 3」（可更新态只比 digest）随状态移除而消解；修订（2026-09-29 第三次）：决策 6 的缓存键 engine 维度**统一为 `voicevox:<引擎版本>`** 并收敛到 `packages/tts` 导出的 `voicevoxCacheKey()`（桌面端此前用角色 `speakerUuid`，与 CLI 口径分叉）—— 引擎升级必须让缓存失效、两端共用同一份缓存文件，见决策 6；修订（2026-09-30，0.38.0 架构收口）：**补齐决策 5 未覆盖的引擎进程回收**。决策 5 确立了「本进程 spawn」身份用于**重启**归属判断，但对**应用退出**只字未提，而引擎是 `detached:true` + `unref()` 起的、OS 不会随主进程回收，`apiServer` 的 `shutdown()` 也从来不含 TTS ⇒ 退出后 VOICEVOX 存活并占着 50021。现补：① `ttsService.shutdownTts()`（幂等）挂进 `main/index.ts` 的 `before-quit` 闸门，`preventDefault()` + **2s 硬上限**（小于 `stopEngine()` 自身的 10s 轮询上限，故超时分支真实可达；引擎挂住时「关不掉」比留孤儿更糟）后 `app.quit()`；② `getRuntime()` 在 `enginePath` 变化时**先换后停**（此前静默丢弃旧 Manager 及其 spawn 身份 ⇒ 孤儿；先换后停是因为 `stopEngine()` 最长 10s，先停会让这期间所有朗读请求无处可去），停旧失败只记日志不阻塞新装配；③ `packages/tts` 内两处泄漏：启动轮询超时此前不 kill 子进程也不清身份（改为先 kill + 清身份**再**抛错），以及无 `exit` 监听导致引擎自崩后 `wasSpawnedByUs()` 说谎（补监听，且回调内比对 child 身份，防迟到的旧 exit 清掉新身份）。**「本进程 spawn」身份刻意只在会话内有效、不持久化**：`spawned` 是内存字段，主进程崩溃或被强杀后丢失，此后孤儿与用户自启的引擎在信息上不可区分 —— 否决的备选：pid 文件（Windows 上 pid 会被系统复用，按陈旧 pid kill 有真实概率**误杀无辜进程**，直接违反「绝不动用户引擎」这条最高约束）、按 exe 路径匹配（用户自启的引擎路径完全相同）、按端口反推（同样无法区分）。**已知残留缺口**：dev 终端 Ctrl+C 走 SIGINT 而非 `before-quit`，只 best-effort fire-and-forget，不保证回收；**应用内退出才是受保证的路径**（验收也因此必须走应用内退出，不得用 taskkill 杀 Electron —— 那恰是设计上唯一不保证回收的场景）。「绝不误杀用户自启引擎」这条约束未变，仍由 `stopEngine()` 的 `if (!this.spawned) return false` 保证，本次一字未改；修订（2026-11-14）：朗读入口从「释义弹窗 + 播放面板分词页签」扩展到「歌词元信息」与「分词调试页」，批量朗读引入**朗读队列**（逐句顺序 + 下一句预取），见决策 7；修订（2026-11-14 第二次）：歌词元信息面板内**原曲片段播放（影子）与朗读互相终止**（不是暂停—恢复），见决策 7 的「面板内互斥」条
- **Superseded（2026-11-11）**：决策 5（路径/代启动/VVM 模型管理）及其三次修订、决策 6 的「style 固定ノーマル」被 ADR-0058 取代；决策 1–4 与决策 6 的缓存 engine 维度仍有效。
- 相关：ADR-0034（释义弹窗的插曲式暂停——本 ADR **扩展其机制**）、ADR-0031（输出设置单份状态与扇出）、ADR-0026（四路互斥）、ADR-0033（分词面板与教学口径）、ADR-0020（词典下载管线——VVM 下载与之同构）、ADR-0022（组合根装配）
- **对 ADR-0034 是机制修改而非语义反转**：插曲的四条行为约束与七条回归全部保留；变的是 begin/end/abandon 从「单记录、无主」变为「单记录 + owner 引用计数」（决策 4）。ADR-0034 的「已知债 4」当时就写明：*若将来出现第二种要求"临时打断后回到原处"的界面，应当复用一个 `usePlaybackInterlude` 实例（而非各建一个），否则两条插曲会互相覆盖记录* —— 朗读正是那个第二种界面，本 ADR 兑现该预告并把它做对。

## 背景

### 需求

日语歌词学习场景缺「听发音」：分词面板与释义弹窗里能看到注音与罗马音，却听不到音。本版加两个入口：

- **单词朗读**：释义弹窗头部的朗读按钮，合成文本 = token 的 `reading` 假名。
- **整句朗读**：分词面板「当前行卡片」的朗读按钮，合成文本 = 歌词原文整行。

语音合成走**本机 VOICEVOX 引擎**（HTTP API，`127.0.0.1:50021`），接入方式参考 LunaTranslator 的 `tts/voicevox.py`（`audio_query` → `synthesis` 两步走）。

### 实测基线（引擎 0.25.2，本机装在 `D:\VOICEVOX`——settings.json 手填，源码无硬编码）

| 项 | 实测 |
| --- | --- |
| 引擎冷启动至 `/version` 上线 | ~1s |
| 首次合成（模型冷载） | ~4.8s |
| 热态合成 | ~1.7s |
| `audio_query` | 25ms |
| 缓存命中 | 27ms |

这组数字决定了三件事：按钮必须有「合成中」loading 态；磁盘缓存值得做（二次朗读 27ms 即点即响）；引擎代启动的轮询上限可以放宽到 ~30s 而实际体感是秒级。

### A.I.VOICE / VoiceRoid 为什么不在一期

LunaTranslator 调研证实：它们的接入是 **C++ 子进程直驱专有 SDK DLL** 的逆向级工程 —— 无 HTTP API、需购买安装正版软件、在无授权环境里连实机验证都做不了。与 VOICEVOX（官方开源引擎 + 官方 HTTP API + 官方模型分发）完全不是一个工程性质。硬塞进一期只会得到一个无法验证的半成品，所以**单独立项**，一期只把 `TtsEngine` 接口留好（决策 1）。

## 决策

### 1. 一期只做 VOICEVOX；`TtsEngine` 接口为二期留位

`packages/tts`（`@okashi/tts`）对外暴露一个刻意**不泄漏 VOICEVOX 概念**的接口——没有 speaker/style/audio_query 字样：

```ts
interface TtsEngine {
  readonly id: string;                 // 'voicevox'
  status(): Promise<EngineStatus>;     // online / offline / not_installed
  listVoices(): Promise<Voice[]>;      // 角色级；style 取ノーマル
  synthesize(req: { text, voiceId, speed }): Promise<Buffer>; // WAV
}
```

A.I.VOICE 二期实现同一接口（native bridge），上层（desktop 服务、renderer、CLI）一行不改。包本身遵循 `packages/*` 全部边界：Node 独立可运行、可 CLI 调用、可单测（HTTP 客户端解析、缓存键、路径解析优先级、模型清单比对矩阵、digest 校验拒绝；外部依赖走注入 fake，`run.exe --enable_mock` 作为可选真引擎冒烟、默认 skip）、零 Electron 依赖。

### 2. 单词合成文本 = token 的 `reading` 假名；整句 = 原文

单词朗读送 `reading`（如 `食べる` → `タベル` 的假名形），**不送 surface**。理由：这是教学口径 —— **听到的音必须等于页面注的音**。页面给词卡注的就是 `reading`（ADR-0033 的注音/罗马音同源），若合成送 surface，引擎自己的读法与页面注音一旦分叉（多音字、歌词里的特意读法），用户听到的是第三个音，学习闭环断裂。整句送原文：整行本来就要按引擎的韵律读，且原文就是页面上展示的文字。

### 3. 朗读是插曲（ADR-0034）的第二个触发源，**不是第五条 lane**；语速独立、音量跟随全局

三个被否决的替代形状说明为什么是「插曲消费者」：

- **第五条 lane（互斥参与者）**：朗读要参与互斥就得「起播朗读 = 终止歌曲」——单词朗读 1–2s，读完歌没了，体验不可接受。
- **叠加混音（朗读时音乐继续响）**：音乐场景下两个声源同时出声不可用。
- **插曲消费者（选定）**：朗读期间「正在响的那一路」被暂停（保留进度/身份/句尾边界），读完自动恢复 —— 与释义弹窗逐字同形，因为它就是同一次暂停。

输出设置的归属沿用 ADR-0031：**音量不自持第二份**，`useTtsPlayer` 注入 `useAudioPlayer` 那同一份 volume ref（`watch(…, { immediate: true })` 扇出，与两路影子实例同形）；**语速是 TTS 独立参数**（设置页滑杆 0.5–2.0，映射 `speedScale`）—— 语速是教学参数（听不清就放慢），不是输出侧属性，不该跟着倍速控件走。

`useTtsPlayer` 是**模块级单例**（朗读按钮散在释义弹窗与分词面板两处，共读一份 `playingKey` / `synthesizingKey` / `engineOffline`；状态归模块、装配归组合根一次注入，与 `useWindowControls` 同构）。`speak(text, key)`：同 key 再点 = 停止；异 key = 立即切换（abort 旧请求，旧插曲不单独收尾 —— `beginInterlude` 在插曲进行中是无操作，被暂停的那一路保持暂停，新一段播完统一恢复）；世代号守卫 fetch 与 `play()` 两个挂起点。

### 4. 插曲机制 **owner 化**：begin/end/abandon 全部带 owner，引用计数松手才恢复

这是对 ADR-0034 机制的修改，必须写清楚。

**修的问题（实机复现过）**：旧机制是单记录、无主 —— `beginInterlude()` 记下被暂停的 lane，`endInterlude()` 消费这条记录并恢复。两个触发源嵌套时（**弹窗开着点朗读**，或整句朗读中点开词卡），后 begin 的那个因「插曲进行中 = 无操作」不产生新记录，但先 end 的那个会把**别人的记录**消费掉：单词朗读播完 → `endInterlude()` → 音乐恢复 —— 而释义弹窗还开着。弹窗那条触发源随后关窗时已无记录可恢复，行为错乱。

**修法**：`usePlaybackInterlude` 的三个动作全部带 `owner` 参数（`'popup'` / `'tts'`），内部维护一个 `owners: Set<string>` 做引用计数：

| 动作 | 语义 |
| --- | --- |
| `beginInterlude(owner)` | 插曲进行中 → 只登记 owner（Set 幂等，重复 begin 同一 owner 仍无操作，ADR-0034 ⑦ 的边沿语义不变）；否则扫第一个在响的 lane → 暂停 → 记 lane id → 登记 owner |
| `endInterlude(owner)` | **只注销自己的 owner**；`owners` 非空则直接返回（还有人要这次暂停）；全部松手才走 ADR-0034 的收尾（别路在响则放弃恢复，否则 resume 并清记录）。不归这个 owner 的记录不替别人收尾 |
| `abandonInterlude(owner)` | 注销该 owner；全部松手才清记录（不恢复） |

ADR-0034 的原语义**全部保留**：①范围 = 正在响的一路（非白名单）②手动暂停不被拉起 ③收尾时别路在响则放弃恢复 ④上下文收走走 abandon ⑤换词 begin 幂等。七条回归已实机通过；`pnpm check:playback-interlude` 的 11 条契约断言带 owner 化后继续全绿，另补 7 条 owner 引用计数断言（共 18/18，见已知债 1 的偿还记录）。

### 5. 引擎用户自装，App 代启动 + VVM 模型管理；不分发引擎本体

**不分发引擎**：分发意味着进程生命周期与许可责任都变成我们的 —— VOICEVOX 引擎与编辑器有自己的安装器、更新器与许可条款，App 只做「找到它、启动它、管理它的模型」。

- **路径解析三优先级**：settings.json 手填 > Windows 注册表 Uninstall 项（`reg query` 模糊匹配 VOICEVOX）> 默认路径 `%LOCALAPPDATA%\Programs\VOICEVOX`。目录下优先 `vv-engine\run.exe`（纯引擎），旧版退回 `VOICEVOX.exe`。全部失败 → UI 显示官方下载引导。
- **代启动**：`ensureRunning()` spawn（detached）后轮询 `GET /version` 至上线（上限 ~30s）；记录「本进程 spawn」身份，供模型安装后的重启归属判断。支持 `--enable_mock`（无模型合成，开发联调与可选真引擎测试底座）。
- **VVM 模型管理**：官方源 = `github.com/VOICEVOX/voicevox_vvm` releases（asset 带 `digest: sha256:…`）。**⚠️ 该仓库的 release tag 就是 VOICEVOX CORE 的版本号**，所以清单必须按引擎 `GET /core_versions` 选 `releases/tags/<coreVersion>`（多值取语义化最高值）；仅当该 tag 404 才回落 `releases/latest`，并以 `manifestSource: 'core-matched' | 'latest-fallback'` + `engineCoreVersion` 标记来源，UI 对回落**必须警示可能不兼容**。不能无条件用 latest —— 见下面的实机事故。本地盘点 `<engine>/vv-engine/model/*.vvm`，与清单比对出 **已安装 / 缺失 / 未知本地** 三态 —— ⚠️ **只补缺、永不覆盖引擎自带模型**（见下段）。下载管线与 `jp-nlp` 的 `dict-install` **同构**（流式 fetch + sha256 校验 + 磁盘预检 + 进度回调），但函数在包内自带（`download.ts`），不制造包间耦合。先落 `data/tts-models/` 暂存，校验通过再复制进引擎 `model/`。**release 未带 digest 属异常源**（官方 release 的 asset 均带 `digest: sha256:…`）：此时照装（`verified=false`），调用方**记日志即可**（`console.warn`），不做 UI 分支、不新增提示机制。**安装 = 复制 + 重启引擎生效**（VOICEVOX 无模型热加载 API）：本进程 spawn 的 → 自动 kill+spawn，**重启后必须健康检查 `GET /speakers`**（不是 `/version` —— 错配模型只打挂 `/speakers`，`/version` 仍 200）；检查失败 → 把本次安装/导入的模型移进隔离目录 `data/tts-models/quarantine/`（**保留不删**，便于排查）→ 再次重启 → 再检查：恢复 → `rolled_back`，仍失败 → `engine_broken`（UI 给出 quarantine 与引擎 model 目录两个路径，请用户手动处理）。用户自启的 → 返回 `restart_required` **并带上本次安装的模型名**，UI 提示手动重启 + 提供「回滚该模型」按钮（`POST /api/tts/models/rollback`，走同一套移除 + 重启健康检查）。
- **实机事故证据（2026-09，本决策 5 修订的直接原因）**：验收时按当时实现（清单取 `releases/latest` → 0.16.4）下载安装 `n0.vvm`（73MB，sha256 与清单一致），重启引擎后 `GET /speakers` **500**（`/version`、`/engine_manifest` 仍 200），角色枚举整体不可用 → 朗读功能全瘫；把 `n0.vvm` 移出 `model/` 再重启即恢复 200 / 43 角色。根因：本机引擎 0.25.2 的 core 版本是 `0.16.0`（`GET /core_versions`），而 `n0.vvm` 自 vvm release `0.16.2` 起才提供（需 core ≥0.16.2）—— latest 清单把错配模型当「缺失」列给用户下载，装上必然打挂引擎。**版本错配不是"可能音质异常"，是直接把角色枚举打死**，所以原「UI 提示风险、不硬拦截」的决定升级为「清单按 core 版本匹配 tag（根因）+ 我们执行的重启做 `/speakers` 健康检查与自动回滚（防御纵深）」。core 0.16.0 匹配到 tag `0.16.0` 的 25 个 assets 后，`n0.vvm` 根本不出现在列表里，用户无从安装错配模型。
- **VVM 管理只补缺、永不覆盖引擎自带模型（2026-09-29 第二次修订，用户决策 Q17=A）**：本地已存在该文件名 → 一律 `installed`，**不因 sha 与清单 digest 不同而降级为「可更新」并提供覆盖下载** —— `update_available` 状态从类型联合、UI 渲染分支、下载闸门与测试里整体移除，最终状态只剩 `installed` / `missing` / `unknown_local`；`installedSha256` 字段保留（排查用）但不参与状态判定，UI 不得据它暗示「不一致」。下载闸门只对 `missing` 有意义。**实机取证**：引擎自带的 `s0.vvm`（歌唱模型）sha256 是 `e97971e3…`，而 core 0.16.0 tag 的官方仓库 asset 是 `7f9c76d0…` —— **同一 core 版本、不同构建**，字节不同是常态而非损坏。旧四态判定把它标成 `update_available` 并给出下载按钮，用户一点就会用仓库版本覆盖编辑器自带模型。理由：① 覆盖自带模型对用户零收益（本功能的价值是补上引擎没有的角色）；② 本次任务已实机证明「换模型」能把引擎的 `/speakers` 打挂（上面的 `n0.vvm` 事故，靠 quarantine 自动回滚才恢复），只补缺从根上消除「覆盖已有模型」这条路径；③ 判定更简单、UI 少一个状态（原「已知债 3」——可更新态无法区分真更新与重新打包——随状态移除而消解）。
- **第三方角色只做本地 `.vvm` 导入**（选文件 → 同校验路径复制进 `model/`），**不索引第三方下载源** —— 硬编码第三方清单是许可与可用性的双重负债。第三方 `.vvm` 无官方清单可校验，仍可能打挂引擎 —— 由上面的重启健康检查 + 自动回滚兜住「重启由我们执行」的那一半；用户自启引擎的那一半靠 `restart_required` 带回的模型名 + 「回滚该模型」按钮自救。

### 6. 缓存无 LRU；style 固定ノーマル

- **缓存**：`data/tts-cache/`，文件名 = `sha256("voicevox:<引擎版本>" | speakerId | speed | text).wav`。
  **engine 维度是引擎版本、不是角色 UUID**（2026-09-29 第三次修订统一，此前桌面端误用 `speakerUuid`、与 CLI 分叉）：
  ① 引擎/core 版本变化会改变合成结果，必须让缓存失效 —— 角色 UUID 抓不到这一点（引擎升级后桌面端的旧缓存
  会继续命中，播放的是旧引擎的合成）；② 版本号从已有的 `GET /version` 探测就能拿到（两端复用 status/version
  数据，不为构键新增网络往返），不需要额外打 `/engine_manifest`；③ CLI 与桌面端统一口径后，同一段文本共用
  一份缓存文件，不再落两份互不命中的副本。构键收敛到 `packages/tts` 导出的纯函数 `voicevoxCacheKey()`
  （两端唯一入口，单测钉死 `voicevox:` 前缀与两端同输入形状同文件名），不得在调用方手拼。
  引擎版本/声线/语速任一变化天然失键（hash 键自带失效语义），单词级 WAV ~40KB 量级可控，设置页
  「清空合成缓存」按钮兜底 —— LRU 是为「键不失效且体积失控」设计的，这里两个前提都不成立。
- **style**：角色级下拉，style 固定该角色 `ノーマル`（无ノーマル取第一个）。VOICEVOX 全量 127 个 style 列出来是选择噪音；情感 style（あまあま/ツンツン）不是学习场景的需求。

### 7. 朗读入口扩展到「歌词元信息」与「分词调试页」；批量朗读走**朗读队列**（2026-11-14）

- **入口（五处）**：① 歌词元信息逐行「朗读此句」——与原曲「播放此句」并列但**必须可区分**：原曲保持 `Play` +「播放此句」，朗读用 `Volume2` +「朗读此句」，按钮组内加 1px 分隔线分组；② 元信息多选工具栏「朗读所选」——按**时间轴顺序单次**朗读，不提供循环（原曲一侧已有「循环所选」，两个循环语义会打架）；③ 分词调试页（`/tokenize`，`TokenizerView`）逐行「朗读此句」——按钮放行尾；④ 该页结果工具行「朗读全文」——播放中按钮变「停止朗读（n/N）」；⑤ 释义弹窗（Yomitan 词卡）结果里**每个词典词条**的标题行各一个「朗读此词」——合成文本 = 该词条的 `reading`（无则 `expression`），与头部单词朗读同口径、共读同一单例。
- **朗读队列**：逐句顺序播放 + **下一句预取**（播 A 时合成 B，预取深度 1）。合成粒度必须是逐句：接口单次合成上限 500 字（`MAX_SPEAK_TEXT_LENGTH`），整段一次合成既过不了闸门、也丢句级进度。`useTtsPlayer` 仍是模块级单例，扩展队列能力（起播 / 停止 / 结束自动前进 / 预取 / 淘汰），不新建第二个播放器。
- **呈现**：当前朗读行高亮 + 文字标记「朗读中」（不靠颜色）+ 自动跟随滚动；用户手动滚动后停止跟随（与歌词元信息既有定位逻辑同纪律）。停止 = 清空队列，再次触发**从头开始**，不提供暂停 / 续播。队列中点另一行的朗读 = **切换为只读该行**（复用「同 key 再点=停止、异 key=切换」语义）。
- **范围与口径**：只朗读有文本的行，空行与纯符号行**跳过**；合成文本 = 该行原文，不受「隐藏符号 / 未知词」开关影响（过滤是展示行为，不得改变听到的内容）；超过 500 字的单行按上限**切块连续朗读**，界面仍视为同一行。
- **失败与收尾**：任一段合成失败 = 停止队列、按钮回初始态；引擎离线（503）置灰 + tooltip 引导设置页（与现有朗读一致，不新增 toast 体系）。切页 / 切歌 / 关面板走 `abandon`（停止且不恢复）。朗读仍不参与 ADR-0026 四路互斥，仍是插曲机制消费者（owner `'tts'`）。
- **面板内互斥（2026-11-14 第二次修订）**：歌词元信息面板里，**原曲片段播放**（播放此句 / 循环此句 / 播放所选 / 循环所选）与**朗读**（朗读此句 / 朗读所选）**互相终止** —— 任一方起播先终止另一方，且**不恢复**被终止的那一方（影子侧 `stopShadowReading()`、朗读侧 `abandon()`）。原因：两者都是同一面板里的短音频，重叠播放是明确的 bug，语义是"切换声源"而不是"临时打断"。**范围仅限该面板**：底部整曲播放与视频仍按决策 3 的插曲语义（暂停—恢复），不纳入本条。
- **播放跟随（2026-11-14 第二次修订）**：歌词元信息面板在播放上下文中跟随 `currentLineTime` 把当前句滚回可视区中部；用户手动滚动后有 1200ms 意图窗（真实 wheel / pointerdown / touchstart 置位、窗口内不抢滚动、置位时打断在飞平滑滚动），窗口过后在下一句回到跟随。**仅播放中生效**：暂停时进入页签、数据到达与切回页签都不滚动，保留用户自己的滚动位置 —— 这是静态阅读面与「滚动歌词」实时跟随面的刻意差异。搜索上下文不传 `currentLineTime`，不触发。

## 落点一览

| 层 | 落点 |
| --- | --- |
| `packages/tts` | `VoicevoxEngineClient`（/version /core_versions /speakers /audio_query 注入 speedScale → /synthesis）、`TtsCache`、`VoicevoxEngineManager`、`VvmModelManager`（core→tag 清单选型 / quarantine 回滚 / 重启健康检查）、`download.ts`、`TtsEngine` 接口 |
| desktop main | `services/ttsService.ts` + `handlers/ttsHandlers.ts`；`/api/tts/{status,voices,speak,engine/start,models,models/install,models/import,models/restart-engine,models/rollback,cache/clear}`；`POST /api/settings/tts`（patch 语义，settings.json 增 `tts` 节：`enginePath`/`voiceId`/`speed`）；`pick-vvm-model-file` IPC；preload / `env.d.ts` / `@shared/types/tts.ts` 同步 |
| desktop renderer | `useTtsPlayer`（单例 + 插曲消费者；决策 7 起含**朗读队列**：逐句顺序 + 下一句预取）、`useTtsEngine` + `TtsSettingsPanel`（设置页「语音合成」section，动作一律次级/ghost，不新增品牌 CTA）、`WordDetailPopup` 朗读单词按钮（离线置灰 + tooltip + loading）、`TokenizationPanel` 当前行卡片朗读整句按钮、`LyricsMetadataPanel` 逐行「朗读此句」+ 多选「朗读所选」、`TokenizerView` / `TokenLineFlow` 逐行「朗读此句」+「朗读全文」、`App.vue` 组合根装配（owner `'tts'`；切歌/关面板/切页签处调 `tts.abandon()`） |
| CLI | `pnpm dev:cli -- tts 食べる [--engine <path>] [--voice <style-id>] [--speed <0.5-2.0>] [--out <path>] [--enable-mock]`；路径优先级 `--engine` > `OKASHI_TTS_ENGINE_PATH` > settings.json `tts.enginePath` > 自动探测；缺省落 `data/tts-cache/` |
| 依赖 | `packages/cli`、`apps/desktop` 增 `@okashi/tts` workspace 依赖 |

**不需要重建索引**：零 schema 变更、不触碰索引/分词/召回。

## 后果

### 正面

- 「听发音」闭环：词卡注音、罗马音、朗读三者同源（都是 `reading`），教学口径一致。
- 插曲机制从「单触发源专用」变成「多触发源可嵌套」，且引用计数的语义（谁持有、谁松手）可以被回归断言 —— ADR-0034 已知债 4 提前偿还。
- VVM 下载与词典下载（ADR-0020）在用户视角是同一种体验：官方源、校验、进度、装完生效。
- `packages/tts` 满足仓库对核心包的全部要求（Node 独立、CLI 冒烟、单测注入 fake），二期换引擎不动上层。

### 负面 / 需要接受（已知边界）

1. **引擎版本与 VVM 版本错配：清单按 core 匹配 tag + 安装后健康检查自动回滚**（2026-09 修订；原「只提示、不拦截」被实机事故否决 —— latest 清单给出的 `n0.vvm` 装到 core 0.16.0 引擎上直接让 `/speakers` 500、朗读全瘫，见决策 5 的事故证据）。残余边界：① core tag 在 vvm 仓库不存在（404）时仍回落 latest，错配可能发生 —— 靠重启健康检查 + 自动回滚兜底，且 UI 警示；② 用户**自启**的引擎我们只能提示重启、无法验证 —— `restart_required` 带回模型名，设置页提供「回滚该模型」按钮（移除进 quarantine + 代为重启验证，仅限引擎归 App 时能全自动）；③ 健康检查判据是 `/speakers` 的 200 + 结构可解析，不逐个验证新角色可用。
2. **Program Files 安装不可写时 VVM 安装失败**：明确报错并引导手动放置（暂存文件保留在 `data/tts-models/`）。`--voicelib_dir` 自定义模型目录方案被放弃：它要求把全量模型复制出去，代价大于收益。
3. **TTS 播放中用户手动点底栏播放会短暂叠音**：TTS **不是 lane**，不在 ADR-0026 的互斥链里 —— 音乐起播不会终止朗读（朗读 1–2s 自然结束）。这是「朗读不参与互斥」的直接代价，接受。
4. **首次合成 ~4.8s 冷载**：loading 态 + 缓存兜底，不预热（模型加载归引擎管）。
5. **引擎在线状态是轮询/事件驱动的近似值**：`engineOffline` 在弹窗/面板挂载、speak 结果、设置页启动引擎后刷新；引擎在两次刷新之间被杀掉时，按钮要到下一次 speak 失败（503）才置灰。

### 未受影响（显式确认）

- **四路互斥**（ADR-0026）：`stopOtherPlayback` 接线点一行未动；TTS 的 `<audio>` 不入互斥链。
- **ADR-0034 七条回归**：全部实机通过（含影子一/影子二）；`pnpm check:playback-interlude` 18/18（原 11 条 + 7 条 owner 引用计数）。
- **输出设置**（ADR-0031）：底栏控件与四路扇出未动，TTS 只是新增一个被扇出实例。
- **视频句尾边界**（ADR-0032）、队列/游标/滚动纪律、分词取数、schema、索引：零改动，**不需要重建**。

## 备选方案与为何否决

| 方案 | 否决理由 |
| --- | --- |
| 朗读做成第五条互斥 lane | 起播朗读 = 终止歌曲（互斥语义），1–2s 的单词朗读把歌杀了，体验不可接受 |
| 朗读与音乐叠加混音 | 音乐场景两个声源同响不可用；且打破「同一时刻至多一路在响」的全仓心智 |
| TTS 自持第二份音量状态 | ADR-0031 明令禁止的模式：两份音量必然分叉，底栏滑杆对朗读失效 |
| 每个触发源各建一个 `usePlaybackInterlude` 实例 | ADR-0034 已知债 4 点名否决：两条插曲互相覆盖记录 |
| 保持单记录、朗读侧「借用」弹窗的 begin/end | 实机复现的 bug 本体：先收尾的触发源消费掉别人的记录，弹窗还开着音乐就恢复了 |
| 单词合成送 surface 原文 | 引擎读法与页面注音可能分叉，用户听到第三个音，破坏「听到的音 = 页面注的音」 |
| 一期同时接 A.I.VOICE | C++ 子进程直驱专有 SDK DLL、需购买安装、无授权环境无法验证 —— 无法验收的功能不进一期 |
| App 分发引擎本体 | 进程生命周期 + 许可责任；官方安装器/更新器比我们做得好 |
| 索引第三方 VVM 下载源 | 许可与可用性双重负债；第三方角色走本地导入已够 |
| 缓存加 LRU | hash 键天然失效 + 体积量级可控 + 清空按钮兜底，三个前提都不需要 LRU |
| style 全量列出 | 127 个 style 是选择噪音；情感 style 非学习场景需求 |
| VVM 安装走 `--voicelib_dir` 自定义目录 | 需复制全量模型（数 GB），代价大于「Program Files 不可写时引导手动放置」 |

## 展望：A.I.VOICE 二期 = native bridge 独立工程

二期接入 A.I.VOICE / VoiceRoid 的形状已被本 ADR 钉住：实现 `TtsEngine` 接口，id `'aivoice'`，上层零改动。但工程本体是独立的 —— 需要一个 native bridge（C++ 子进程或 N-API 模块）直驱专有 SDK DLL，涉及正版授权验证、SDK 版本矩阵与打包策略，任何一项都比 VOICEVOX 的 HTTP 接入重一个量级。立项前先解决「无授权环境如何验证」：没有可复现的验收环境，这个功能做不了回归，也就做不了维护。

## 已知债 / 待办

1. ~~`tests/check-playback-interlude.mjs` 仍以无参形式调用三个动作，「多 owner 嵌套」没有环境无关断言~~ **已偿还（随 0.36.1）**：原 11 条断言全部改为显式带 owner 调用，并补 7 条 owner 引用计数断言 —— 嵌套 begin 双 owner → 单方 end 不恢复 → 双方 end 才恢复；反序嵌套；非持有者 end 无操作；abandon 按 owner 注销；多 owner 收尾时别路在响仍放弃恢复（ADR-0034 约束③）；无 sounding lane 时 begin 不登记 owner；同 owner 重复 begin Set 幂等。`pnpm check:playback-interlude` 18/18。
2. **引擎状态刷新是被动的**（见负面 5）：若将来要主动心跳，落点是 `ttsService`，别在 renderer 里加轮询。
