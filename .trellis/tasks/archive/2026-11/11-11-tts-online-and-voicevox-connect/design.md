# Design — TTS 引擎扩展：在线合成与 VOICEVOX 连接化

## 1. 结论

本次把 TTS 从「单引擎 + 应用托管引擎生命周期 + 模型管理」收敛为「多引擎 + 纯客户端连接」：VOICEVOX 只配置端口、列出全部风格；edge-tts 作为零安装在线引擎；模型与 CPU/GPU 交还 VOICEVOX 官方客户端。删除 ADR-0037 决策 5 引入的全部托管逻辑，新增 ADR-0058 记录反转。

## 2. 领域模型

### 2.1 引擎

`TtsEngine` 是合成能力的唯一抽象，不泄漏具体引擎概念：

```ts
export type TtsEngineKind = 'local' | 'online';

export interface EngineStatus {
  state: 'online' | 'offline';
  version?: string;
}

export interface Voice {
  /** 合成时使用的 id；VOICEVOX = style id 字符串，edge = 声音 shortName。 */
  id: string;
  /** 展示名；VOICEVOX = `角色 · 风格`，edge = 声音名。 */
  name: string;
  engineId: string;
  /** 分组名；VOICEVOX = 角色名，edge = 语言/供应商分组，可空。 */
  group?: string;
  /** VOICEVOX 风格名；edge 可空。 */
  styleName?: string;
}

export interface SynthesizeRequest {
  text: string;
  voiceId: string;
  /** 0.5–2.0；VOICEVOX 映射 speedScale，edge 映射 rate 百分比。 */
  speed: number;
}

export interface SynthesizeResult {
  data: Buffer;
  mimeType: 'audio/wav' | 'audio/mpeg';
}

export interface TtsEngine {
  readonly id: string;
  readonly kind: TtsEngineKind;
  status(): Promise<EngineStatus>;
  listVoices(): Promise<Voice[]>;
  synthesize(req: SynthesizeRequest): Promise<SynthesizeResult>;
}
```

- `EngineState` 删除 `not_installed`。安装与否不再由应用判断；未连接就是 `offline`。
- `Voice` 删除 VOICEVOX 专属必填字段 `styleId` / `speakerUuid`。需要原始数据的调用方从 `id` 解析或由适配器内部保留。
- `SynthesizeResult` 取代裸 `Buffer`，让 MP3/WAV 的 MIME 显式化。

### 2.2 选择模型

- 同一时刻只有一个「当前引擎」（`activeEngineId`），不是多引擎并行。
- 每个引擎各自记住一个 `voiceId`；切换引擎不覆盖另一个引擎的选择。
- 不实现 Luna 的「语音指定」（按文本正则切换引擎/角色）。歌词播放器没有角色对白场景。

## 3. 设置形状

项目未发布，直接替换，不写迁移：

```ts
export type TtsEngineId = 'voicevox' | 'edge';

export interface TtsSettings {
  engineId: TtsEngineId;
  speed: number;
  voiceByEngine: Partial<Record<TtsEngineId, string>>;
  voicevox: { port: number };
}
```

- A 子任务：`TtsEngineId = 'voicevox'`，默认 `engineId: 'voicevox'`，实现 `voicevox.port`，建立最终外层形状（`engineId`/`voiceByEngine`）。
- B 子任务：联合类型加 `'edge'`，默认 `engineId: 'edge'`，新增 edge 适配器；不改变外层形状。
- `speed` 默认 1.0，范围 0.5–2.0。
- 旧 `tts.enginePath` / `tts.voiceId` 不再读取、不再写入、不迁移；设置页重新选择即可。
- `POST /api/settings/tts` 的 patch 字段：`engineId`、`speed`、`voiceByEngine`、`voicevox`。校验：engineId 必须在联合内；speed 有限数且在范围；voiceByEngine 是字符串映射；port 是 1–65535 的整数。
- `voiceByEngine` / `voicevox` 的 patch 按字段浅合并，不整体替换：切换一个引擎的声音不得清掉另一个引擎的记忆。

## 4. 引擎适配器

### 4.1 VOICEVOX（本地）

- 连接地址只由端口构造：`http://127.0.0.1:${port}`；主机不可配。
- `status()` = `GET /version`；失败即 `offline`，没有 `not_installed`。
- `listVoices()` = `GET /speakers` 后 **flatMap 全部 styles**：每个 style 生成一个 `Voice`，`name = `${speaker.name} · ${style.name}``，`group = speaker.name`，`styleName = style.name`，`id = String(style.id)`。
- `synthesize()` = 现有 `/audio_query` → 注入 `speedScale` → `/synthesis`；`speaker` 参数使用 `Number(voiceId)`（style id）。
- 不再持有 EngineManager；不做路径探测、spawn、stop、归属判断、健康检查、模型安装。

### 4.2 edge-tts（在线，B 子任务）

- 使用 `node-edge-tts`（MIT，直接使用 `ws`）封装为 `EdgeTtsEngine`；`streamAudio` 负责 Edge UA、Sec-MS-GEC、时钟校正与音频流。实测 `msedge-tts` 在 Electron 主进程流解析为空，已切换。
- `status()`：以最近一次声音列表/合成结果为准；设置页「检测」触发一次真实 voices 拉取。失败返回 `offline` 并保留可操作错误。
- `listVoices()`：拉取 voices，过滤 `ja-JP`；`id = ShortName`，`name` 优先 `LocalName`/短名（`FriendlyName` 过长只作 title），`group = '日语'`。默认第一个（端点顺序，2026-11-11 实测为 Keita/Nanami）。
- `synthesize()`：输出 `audio-24khz-48kbitrate-mono-mp3`；`speed` 映射 `rate = (speed - 1) * 100%`，钳位在 edge 可接受范围。
- 错误：403/时钟、网络不可达、端点变更都转成 `TtsError`，文案提示「edge-tts 为实验性在线引擎，可能因网络或微软端点变化失败」；不静默回退到 VOICEVOX。
- v1 不做代理配置；Node 主进程不走系统代理，用户网络直连（当前实测可达）。

## 5. 缓存与音频

通用缓存键：

```ts
export interface TtsCacheKey {
  engineKey: string;
  voiceId: string;
  speed: number;
  text: string;
  extension: 'wav' | 'mp3';
}
```

- VOICEVOX：`engineKey = voicevox:<引擎版本>`，`voiceId = styleId`，`.wav`。沿用现有「引擎版本变化必须失键」的口径。
- edge：`engineKey = edge:v1`，`voiceId = ShortName`，`.mp3`。端点声音变更需要清缓存时由「清空缓存」兜底。
- `TtsCache.fileName()` 含扩展名；`clear()` 同时清理 `.wav` / `.mp3` / `.part`。
- `GET /api/tts/speak` 根据 `SynthesizeResult.mimeType` 写 `Content-Type`；renderer 继续用 blob URL 播放，不需要转码。
- 不引入 ffmpeg 转码；MP3 直接播放。

## 6. HTTP API

| Method | Path | 说明 |
| --- | --- | --- |
| GET | `/api/tts/engines` | 引擎清单 + 每个引擎状态 + 当前 engineId |
| GET | `/api/tts/status` | 当前引擎状态（保留给现有调用点，返回当前引擎） |
| GET | `/api/tts/voices` | 当前引擎声音清单 |
| POST | `/api/tts/speak` | 当前引擎合成；返回 `audio/wav` 或 `audio/mpeg` |
| POST | `/api/tts/cache/clear` | 清空缓存 |
| POST | `/api/settings/tts` | 设置 patch |

删除：`/api/tts/engine/start`、`/api/tts/models`、`/api/tts/models/install`、`/api/tts/models/import`、`/api/tts/models/restart-engine`、`/api/tts/models/rollback`、`pick-vvm-model-file` IPC。

`TtsHandlerContext` 收敛为：`getEngines`、`getStatus`、`listVoices`、`speak`、`clearCache`、`saveTtsSettings`（设置路由单独）。

引擎清单响应：

```ts
export interface TtsEngineSummary {
  id: TtsEngineId;
  label: string;          // VOICEVOX / edge-tts
  kind: TtsEngineKind;
  state: 'online' | 'offline';
  version: string | null;
}

export interface TtsEnginesResponse {
  activeEngineId: TtsEngineId;
  engines: TtsEngineSummary[];
}
```

## 7. UI

设置页「语音合成」：

```
引擎
  本地   VOICEVOX     [已连接]   (选中)   [齿轮]
  在线   edge-tts     [已连接]   ( )      [齿轮] [实验性]
声音
  [搜索框]
  [Select: 角色 · 风格 / 按角色分组]
语速
  [0.5 —— 1.0 —— 2.0]
缓存
  [清空合成缓存]
```

- 引擎行：名称、状态徽标、单选、齿轮。**不做启停开关**。
- 状态徽标统一「已连接 / 未连接」；edge 额外带「实验性」徽标。
- VOICEVOX 齿轮：端口输入（默认 50021）、「检测」、提示「模型与 CPU/GPU 由 VOICEVOX 自身管理」。
- edge 齿轮：「实验性」说明、「检测」；无 key、无端口。
- 声音下拉：复用现有 `Select` 组件；列表长时在面板内加搜索输入，按 `group` 分组；标签统一 `角色 · 风格`（edge 只显示声音名）。
- 不显示安装路径、不显示启动引擎、不显示模型清单/下载/导入/回滚。
- 语音合成入口不变：`WordDetailPopup` 单词、`TokenizationPanel` 当前行；插曲机制不变。

## 8. CLI

`pnpm dev:cli -- tts <text> [--engine voicevox|edge] [--port 50021] [--voice <id>] [--speed 0.5-2.0] [--out <path>]`

- 删除 `--engine <path>` 的路径语义、`OKASHI_TTS_ENGINE_PATH`、`--enable-mock`。
- 默认 engine/voice 来自 `data/settings.json`；`--port` 只覆盖 VOICEVOX 端口。
- 测试：VOICEVOX 用 fake HTTP；edge 用注入的 fake 合成器。无真实网络单测。

## 9. 删除面

| 层 | 删除 |
| --- | --- |
| `packages/tts` | `engine-manager.ts`、`vvm-model-manager.ts`、`vvm-character-map.ts`、`vvm-character-map.generated.ts`、`download.ts`（确认仅 VVM 使用）、对应测试与 `index.ts` 导出 |
| desktop main | ttsService 的 VVM 段、`startEngine`、`shutdownTts`、`getVvmManager`、`installState`、`lastInstalledModel`；ttsHandlers 的 model/engine-start 路由；apiServer 对应挂载；`main/index.ts` 的 `before-quit` TTS 闸门 |
| desktop shared | `TtsModelInfo`、`TtsModelState`、`TtsModelsResponse`、`TtsModelInstall*`、`TtsModelRestart*`、`TtsModelRollbackRequest`、`TtsEnginePathSource`、`TtsStatus` 的 path/spawn 字段 |
| desktop renderer | `useTtsEngine` 的 models/start/restart/rollback/import/轮询；`TtsSettingsPanel` 的路径、启动、角色模型段 |
| desktop native | `pick-vvm-model-file` 的 IPC / preload / env.d.ts |
| desktop tests | `tts-model-download.test.mjs`、`tts-model-display.test.mjs` |
| CLI | `--engine` 路径、`OKASHI_TTS_ENGINE_PATH`、`--enable-mock` |
| docs | ADR-0037 决策 5 与三次修订标记 superseded；新增 ADR-0058；CONTEXT 术语退役/改写 |

## 10. 任务边界与共享契约

- A：只做 VOICEVOX 连接化、全风格、删除托管与模型管理、设置/API/UI/CLI 收敛、ADR-0058、CONTEXT、change-log 初稿。**不引入 edge、不引入多引擎 UI 的在线分组**（但 API/设置外层可预留）。
- B：在 A 的骨架上加多引擎注册表、edge 适配器、默认 edge、MP3 缓存、引擎列表 UI、CLI `--engine edge`。**不得重新引入模型管理/路径/代启动/GPU**。
- 共享契约由父任务本文件定义；两个子任务不得各自发明第二套类型或第二套缓存键。

## 11. ADR / 术语 / change-log

- 新增 `docs/adr/0058-tts-engine-connect-only-and-online.md`：取代 ADR-0037 决策 5 与三次修订；反转「风格固定ノーマル」；记录连接化、全风格、删除 VVM、在线 edge、单引擎激活。
- `CONTEXT.md`：退役「语音模型（VVM）」「可用角色」「模型三态」「角色映射」；重写「角色」「风格」；新增「声音」「本地引擎」「在线引擎」「连接端口」「引擎连接状态」。
- `change-log/0.68.0.md`：记录行为变化、删除的 API/设置、用户可见差异（需手动启动 VOICEVOX、模型在官方应用管理）。

## 12. 风险

- **edge-tts 非官方**：403/时钟/IP/UA/协议变化；必须标注实验性、错误可操作、不静默回退。接受它可能随时失效。
- **edge 依赖与打包**：`node-edge-tts`（MIT）会打破 `packages/tts` 目前零依赖的隐性约定；需确认 Node 兼容、electron-vite 打包/外部化、安装包体积可接受。`msedge-tts` 已因 Electron 主进程流解析为空被淘汰；不再保留第二实现。
- **VOICEVOX 端口占用**：编辑器可能自动换端口且不持久化；用户必须能在设置页填写实际端口并用「检测」确认。
- **127+ 风格下拉**：必须分组 + 搜索；标签必须含风格名，避免同名角色无法区分。
- **状态语义**：删除 `not_installed` 后，旧 UI 文案/类型会全面涟漪；一次性改干净，不留兼容分支。
- **无自动启动**：VOICEVOX 用户需要先启动官方客户端；用未连接提示 + 官方链接兜底。这是本设计的明确代价。
- **MP3 播放**：renderer `<audio>` 直接播放 blob；需实机确认桌面端与打包产物都能播放。

## 13. 回滚

- A 回滚：还原分支即可；无数据迁移、无用户数据破坏。
- B 回滚：移除 edge 适配器与 `node-edge-tts` 依赖，保留 VOICEVOX 连接化；默认引擎改回 voicevox。
- 不引入需要手动清理的持久化状态。
