# Design — 单词语音合成朗读

## 架构总览

```
renderer                          main (desktop)                    packages/tts
─────────                         ──────────────                    ────────────
useTtsPlayer ──fetch──> /api/tts/* ──> ttsService ──────────────> VoicevoxEngineClient
（虚拟 lane，插曲语义）   ttsHandlers      （引擎生命周期/设置编排）     VoicevoxEngineManager
WordDetailPopup ▶                                            VvmModelManager
TokenizationPanel ▶                                          TtsCache
SettingsPanel(TTS section)                                   （Node 独立可运行，零 Electron 依赖）
```

边界遵循仓库惯例：`packages/tts` 必须 Node 下独立运行、可 CLI 调用、可单测、不依赖 Electron；桌面侧只做薄适配。

## packages/tts

### VoicevoxEngineClient（HTTP 客户端）

- `GET /version`（健康/版本）、`GET /speakers`（声线清单，style id 即 speaker 参数）、`POST /audio_query?speaker&text` → 注入 `speedScale` → `POST /synthesis?speaker` → WAV (PCM 16bit mono 24kHz)。
- 全部走注入的 `fetch`（Node 18+ 原生），超时与错误归一化为 `TtsError`（`engine_offline` / `engine_error` / `bad_response`）。
- 实测基线（0.25.2）：冷启动上线 ~1s；首次合成 ~4.8s（模型冷载），热态 ~1.7s。

### VoicevoxEngineManager（引擎生命周期）

- 路径解析：手填 > 注册表 Uninstall（`HKLM/HKCU ...\Uninstall` 模糊匹配 VOICEVOX）> 默认路径（`%LOCALAPPDATA%\Programs\VOICEVOX`）。目录下优先 `vv-engine\run.exe`，无则 `VOICEVOX.exe`。
- `ensureRunning()`：在线则直接返回；否则 spawn（`detached`，stdio 忽略），轮询 `/version` 至上线（~30s 上限，间隔 500ms）。
- 记录「本进程 spawn 的引擎」身份，供模型安装后自动重启归属判断。
- 支持 `--enable_mock` 启动模式（不加载模型即返回合成音）——开发期与 UI 联调用，也是可选的真引擎测试底座。

### VvmModelManager（模型管理）

- 清单：GitHub API `repos/VOICEVOX/voicevox_vvm/releases/latest` → assets（`N.vvm` / `nN.vvm` / `sN.vvm` + `digest: sha256:...`）。
- 本地盘点：读 `<engine>/vv-engine/model/*.vvm`（桌面版约定），与清单比对出 已安装/缺失/本地未知（决策 Q17=A：**只补缺、永不覆盖** —— 本地已存在该文件名一律已安装，sha 不参与状态判定、`installedSha256` 仅供排查；引擎自带构建与仓库 asset 字节不同是常态，实测 s0.vvm）。
- 下载：复用 `packages/jp-nlp/src/dict-install.ts` 同构管线（fetch + sha256 校验 + 磁盘预检 + 进度回调）；先落 `data/tts-models/` 暂存，校验通过后复制进引擎 `model/`；引擎目录不可写（Program Files 安装）→ 明确报错并引导手动放置。release 未带 digest 属异常源（官方 release 均带 digest）：照装（`verified=false`），调用方**记日志即可**（`console.warn`），不做 UI 分支。
- 导入本地 `.vvm`：选文件 → 复制进 `model/`（同校验路径）。
- 生效：需重启引擎。本服务 spawn 的 → 自动 kill+spawn；用户自启的 → 返回 `restart_required`，UI 提示 + 「代为重启」。
- ⚠️ 引擎版本与 VVM 版本需匹配（engine 0.25.2 配 vvm release 0.17.0 已实测组合存在）；不匹配的已知风险写进 UI 提示，不做强行拦截（无可靠映射表）。

### TtsCache

- 目录 `data/tts-cache/`，文件名 = `sha256("voicevox:<引擎版本>" | speakerId | speed | text).wav`。engine 维度是**引擎版本、不是角色 UUID**（引擎升级必须让缓存失效；CLI 与桌面端统一口径后共用同一份缓存文件）；构键走 `packages/tts` 导出的 `voicevoxCacheKey()`，两端不得手拼（ADR-0037 决策 6）。
- 命中即返回，未命中合成后落盘；`clear()` 供设置页按钮。无 LRU（单词级 WAV ~40KB，量级可控）。

### TtsEngine 接口（二期抽象）

```ts
interface TtsEngine {
  readonly id: string;                 // 'voicevox'
  status(): Promise<EngineStatus>;     // online/offline/not_installed
  listVoices(): Promise<Voice[]>;      // 角色级，style 取ノーマル
  synthesize(req: { text: string; voiceId: string; speed: number }): Promise<Buffer>; // wav
}
```

A.I.VOICE 二期实现同一接口（native bridge），一期只有一个实现。

## desktop 适配层

- `main/services/ttsService.ts`：持有 EngineManager/Client/Cache/VvmManager 单例；编排设置读写（`workspaceConfig` 的 settings.json 增 `tts` 节：`enginePath`, `voiceId`, `speed`）；依赖顺序挂在 `searchRuntime` 同级（不进入既有依赖链，避免循环）。
- `main/handlers/ttsHandlers.ts` + `server/apiServer.ts` 路由：
  - `GET /api/tts/status`（引擎状态+版本+是否本进程 spawn）
  - `GET /api/tts/voices`（角色清单）
  - `POST /api/tts/speak` `{ text, kind: 'word'|'line' }` → `audio/wav` 流（缓存命中直接发文件）
  - `POST /api/tts/engine/start`（代启动）
  - `GET /api/tts/models` / `POST /api/tts/models/install` / `POST /api/tts/models/import` / `POST /api/tts/models/restart-engine`（SSE 或轮询上行下载进度，沿用词典下载既有模式）
  - `POST /api/tts/cache/clear`
  - 设置读写并入既有 `/api/settings*`（`settingsHandlers.ts` 增 tts 节）
- 同步点（AGENTS 硬约束）：`preload/preload.ts`、`renderer/env.d.ts`、`src/shared/types/*`（`TtsStatus`/`TtsVoice`/`TtsModelInfo` 等，`@shared/*` 引用）。

## renderer

- `composables/useTtsPlayer.ts`：模块级单例；`<audio>` 元素自持，音量 watch 注入全局输出设置的音量 ref（ADR-0031 惯例：元素归宿主、状态归单例，TTS 不自持第二份音量）；语速来自 TTS 设置。
  - 插曲接入：起播前对「正在响的一路」`beginInterlude`，`ended`/停止后 `endInterlude`；上下文消失（切歌/关面板/切页签）时 `abandonInterlude` 不清记录语义与 ADR-0034 对齐 —— 装配在 `App.vue` 组合根，复用现有 lane 注册表，**TTS 不是第五条 lane，是插曲的消费者**（插曲机制已支持任意触发源，朗读只是「打开弹窗」之外的第二个触发源）。
  - `speak(text, key)`：同 key 再点 = 停止；异 key = 切换；`playingKey` 暴露给按钮态。
- `WordDetailPopup.vue` 头部 surface 旁加朗读按钮（Lucide `volume-2`，引擎离线置灰 + tooltip）；`TokenizationPanel.vue` 当前行卡片加整句朗读按钮。
- `SettingsPanel.vue` 新增「语音合成」section（次级/ghost 动作，不新增品牌 CTA）；`useSettings.ts`、`useViewBindings.ts` 同步。

## 关键决策（grilling 结论，含理由）

1. **单词送 `reading` 假名合成**：保证听到的音 = 页面注的音（教学口径，与 ADR-0033 一致）；整句送原文。
2. **插曲语义而非第五 lane**：单词朗读 1–2s，终止歌曲体验不可接受；叠加混音在音乐场景不可用。
3. **语速独立 / 音量跟随全局**：语速是教学参数；避免第二份音量状态（ADR-0031）。
4. **缓存无 LRU**：hash 键天然失效；「清空缓存」按钮兜底。
5. **引擎用户自装，App 代启动 + VVM 模型管理**：引擎本体分发意味着进程生命周期与许可责任；VVM 是官方确定源、可校验、与词典下载管线同构。
6. **style 固定ノーマル**：127 个 style 全列出是选择噪音。
7. **`--enable_mock` 优先于自写 fake server**：官方 mock 参数是现成测试底座；自写 fake 只覆盖 HTTP 解析单测。

## 风险与对策

- **首次合成 4.8s 冷载**：按钮 loading 态 + 磁盘缓存；不预热（引擎自己管模型加载）。
- **Program Files 安装不可写**：VVM 安装明确报错 + 手动引导（`--voicelib_dir` 方案因需复制全量模型放弃）。
- **插曲与 ADR-0034 的相互作用**：验收必须把 ADR-0034 七条全跑一遍（含影子一：搜索页单句试听中开面板点词卡）。
- **VVM 与引擎版本错配**：UI 提示风险，不硬拦截。
- **renderer 走 HTTP `/api/tts/speak` 流**：与既有 `fetch localhost:3001` 模式一致；大句（整行）合成可能 3–5s，loading 态 + 可取消（异 key 切换即放弃旧请求）。

## ADR-0037（随实现提交）

《TTS 引擎抽象与朗读插曲语义》：决策 1/2/5 + 「A.I.VOICE 单独立项的理由（LunaTranslator 调研：C++ 子进程直驱 SDK DLL，无 HTTP API）」+ VVM 管理机制（官方 release 清单 + digest 校验 + 重启生效）。
