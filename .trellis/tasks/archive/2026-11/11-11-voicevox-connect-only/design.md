# Design — VOICEVOX 纯连接化与全风格选择

## 1. 边界

本任务只处理 VOICEVOX 与通用 TTS 骨架；不引入 edge-tts。完成后 `@okashi/tts` 只剩：

- `types.ts`：`TtsEngine` / `Voice` / `EngineStatus` / `SynthesizeRequest` / `SynthesizeResult`。
- `voicevox-client.ts`：HTTP 客户端（保留）。
- `voicevox-engine.ts`：无 Manager 的 `VoicevoxTtsEngine`。
- `tts-cache.ts`：通用缓存。
- `errors.ts`：保留三态错误。
- `index.ts`：只导出上述内容。

删除 `engine-manager.ts`、`vvm-model-manager.ts`、`vvm-character-map.ts`、`vvm-character-map.generated.ts`、`download.ts` 及对应测试。删除前用 `rg` 确认 `download.ts` 没有被其他包引用。

## 2. `@okashi/tts` 类型

```ts
export type EngineState = 'online' | 'offline';

export interface EngineStatus {
  state: EngineState;
  version?: string;
}

export interface Voice {
  id: string;          // style id 字符串
  name: string;        // `角色 · 风格`
  engineId: 'voicevox';
  group: string;       // 角色名
  styleName: string;   // 风格名
}

export interface SynthesizeRequest {
  text: string;
  voiceId: string;
  speed: number;
}

export interface SynthesizeResult {
  data: Buffer;
  mimeType: 'audio/wav';
}

export interface TtsEngine {
  readonly id: 'voicevox';
  readonly kind: 'local';
  status(): Promise<EngineStatus>;
  listVoices(): Promise<Voice[]>;
  synthesize(req: SynthesizeRequest): Promise<SynthesizeResult>;
}
```

- 删除 `SpeakerStyle` / `Speaker` 的公开导出？`Speaker` 仍是 client 内部解析形状，可以保留为内部类型或继续导出给测试；不要暴露给 renderer。
- `EngineState` 删除 `not_installed`；所有调用方同步。
- `Voice` 删除 `styleId` / `speakerUuid`。需要 styleId 的地方用 `Number(voice.id)`。

## 3. VOICEVOX 适配器

`VoicevoxTtsEngine`：

```ts
constructor(options: { client: VoicevoxEngineClient }) {}

async status() {
  try { return { state: 'online', version: await client.version() }; }
  catch (e) { if (isTtsError(e) && e.kind === 'engine_offline') return { state: 'offline' }; throw e; }
}

async listVoices() {
  const speakers = await client.speakers();
  return speakers.flatMap((speaker) => speaker.styles.map((style) => ({
    id: String(style.id),
    name: `${speaker.name} · ${style.name}`,
    engineId: 'voicevox',
    group: speaker.name,
    styleName: style.name
  })));
}

async synthesize({ text, voiceId, speed }) {
  return { data: await client.synthesize(text, Number(voiceId), speed), mimeType: 'audio/wav' };
}
```

- 不再持有 `VoicevoxEngineManager`；不探测路径、不 spawn/stop。
- `status()` 的 `engine_error` / `bad_response` 继续抛出，由上层映射 502；只有 `engine_offline` 归一为离线。

## 4. 缓存

```ts
export interface TtsCacheKey {
  engineKey: string;
  voiceId: string;
  speed: number;
  text: string;
  extension: 'wav' | 'mp3';
}

export function voicevoxCacheKey(options: {
  engineVersion: string;
  voiceId: string; // style id
  speed: number;
  text: string;
}): TtsCacheKey {
  return {
    engineKey: `voicevox:${options.engineVersion}`,
    voiceId: options.voiceId,
    speed: options.speed,
    text: options.text,
    extension: 'wav'
  };
}
```

- `fileName()`：`sha256(engineKey|voiceId|speed|text)` + `.wav`。
- `clear()`：删除 `.wav` / `.wav.part` / `.mp3` / `.mp3.part`。
- 迁移口径：旧缓存不再命中（键字段名变化），由「清空缓存」或自然淘汰；本任务不读旧文件。
- 必须保留「引擎版本变化失键」的语义（ADR-0037 决策 6 的有效部分）。

## 5. 设置

`workspaceConfig.ts`：

```ts
export interface TtsSettings {
  engineId: 'voicevox';
  speed: number;
  voiceByEngine: Partial<Record<'voicevox', string>>;
  voicevox: { port: number };
}
```

默认：

```ts
{ engineId: 'voicevox', speed: 1.0, voiceByEngine: {}, voicevox: { port: 50021 } }
```

- 删除 `enginePath`、`voiceId`。
- 读取时忽略旧键；不写迁移、不删除旧键（settings.json 可能保留旧字段，但不再读取）。
- `settingsHandlers.ts` patch 校验：
  - `engineId`：只接受 `'voicevox'`。
  - `voiceByEngine`：对象，值为字符串；只接受 `'voicevox'` 键。
  - `voicevox`：对象；`port` 为 1–65535 整数。
  - `speed`：0.5–2.0 有限数。
  - 空 patch 400。
- `voiceByEngine` / `voicevox` 的 patch 按字段浅合并，不整体替换。

## 6. 主进程服务

`ttsService.ts` 收敛为：

```ts
interface TtsRuntime {
  port: number;
  client: VoicevoxEngineClient;
  engine: VoicevoxTtsEngine;
  engineVersion: string | null;
}

let runtime: TtsRuntime | null = null;
```

- `getRuntime()`：读设置；`port` 变化时重建 client/engine（先换后不 stop，因为没有子进程）。
- `getEngines()`：返回 `{ engines: [{ id: 'voicevox', label: 'VOICEVOX', kind: 'local', state, version }], activeEngineId: 'voicevox' }`。
- `getStatus()`：当前引擎状态 + version + port。
- `listVoices()`：当前引擎声音。
- `speak(text)`：读设置 → `listVoices()` → 按 `voiceByEngine.voicevox` 找声音，找不到用第一个 → 取引擎版本 → 构键 → 缓存命中直发 → 合成 → 落盘 → 返回 `SynthesizeResult`。
- `clearCache()`：保留。
- 删除 `startEngine`、`shutdownTts`、VVM 全部函数与状态。
- `main/index.ts` 删除 `before-quit` 的 TTS 闸门。
- `main/index.ts` 删除 `pick-vvm-model-file` IPC；preload/env.d.ts 同步删除。

## 7. HTTP 层

`ttsHandlers.ts`：

- 删除 model/engine-start 常量、handler、context 方法。
- `TtsHandlerContext`：`getEngines`、`getStatus`、`listVoices`、`speak`、`clearCache`。
- 新增 `handleTtsEnginesRequest`：`GET /api/tts/engines`。
- `handleTtsSpeakRequest`：`ctx.speak(text)` 返回 `{ data, mimeType }`，按 mimeType 写 `Content-Type` 与 `Content-Length`。
- 错误映射不变：`engine_offline` 503，其余 502。

`apiServer.ts`：只挂载上述路由；删除 model/start 挂载。

## 8. Renderer

`useTtsEngine.ts` 收敛：

- 状态：`engines`、`status`、`voices`、`error`、`notice`、`isClearingCache`。
- 加载：`loadAll()` 拉 `/api/tts/engines` + 当前 status + voices；`loadVoices()`。
- 动作：`clearCache()`。
- 删除 models/install/start/restart/rollback/import/轮询/收敛循环/世代号。
- 删除 `isLoadingModels`、`isStartingEngine` 等状态。

`TtsSettingsPanel.vue` 重写「语音合成」：

- 引擎行：`VOICEVOX`、状态徽标（已连接/未连接）、单选、齿轮。
- 齿轮展开：端口输入 + 「检测」（重新拉 `/api/tts/engines` 与 voices）+ 提示「模型与 CPU/GPU 由 VOICEVOX 自身管理」。
- 声音：带搜索的 `Select`，按 `group` 分组，显示 `name`。
- 语速：保留现有滑杆与 300ms 防抖。
- 缓存：保留「清空合成缓存」。
- 删除路径输入、启动引擎按钮、角色模型整段、安装进度、回滚横幅。
- 未连接文案：`请先启动 VOICEVOX，然后点「检测」。` + 官方链接。

`SettingsPanel.vue`：只保留挂载，不需要大改；确认没有模型相关 props。

`VoiceSelect`：本任务在 `TtsSettingsPanel` 内用现有 `Select` 实现分组 + 搜索输入即可；如抽出组件，放在 `components/` 并在 B 复用。不要引入新 UI 库。

## 9. CLI

`packages/cli/src/cli.ts`：

- `TtsCliArgs`：`port`、`voiceId`、`speed`、`outPath`、`engineId`（本任务只接受 voicevox）。
- 删除 `enginePath`、`mock`、`OKASHI_TTS_ENGINE_PATH`。
- `handleTts`：直接构造 `VoicevoxEngineClient({ baseUrl: 'http://127.0.0.1:' + port })` + `VoicevoxTtsEngine`；无 manager、无 ensureRunning。
- 默认 port 来自 `settings.voicevox.port`；`--port` 覆盖。
- 默认 voice 来自 `settings.voiceByEngine.voicevox`；`--voice` 覆盖。
- 缓存键用新的 `voicevoxCacheKey({ engineVersion, voiceId, speed, text })`。
- 输出：`引擎: VOICEVOX <version>（已连接）`、`声线: <name>（id=<id>）`。
- 删除 mock/launch 文案与 `--enable-mock` 测试路径；包内测试用 fake HTTP，不依赖真引擎。

## 10. 删除清单

- `packages/tts/src/engine-manager.ts`
- `packages/tts/src/vvm-model-manager.ts`
- `packages/tts/src/vvm-character-map.ts`
- `packages/tts/src/vvm-character-map.generated.ts`
- `packages/tts/src/download.ts`（确认仅 VVM 使用）
- `packages/tts/tests/engine-manager.test.ts`
- `packages/tts/tests/vvm-model-manager.test.ts`
- `packages/tts/tests/vvm-character-map.test.ts`
- `packages/tts/tests/download.test.ts`
- `apps/desktop/tests/tts-model-download.test.mjs`
- `apps/desktop/tests/tts-model-display.test.mjs`
- desktop 的 `pick-vvm-model-file` IPC/preload/env.d.ts
- `TtsModelsResponse` / `TtsModelInfo` / `TtsModelState` / `TtsModelInstall*` / `TtsModelRestart*` / `TtsModelRollbackRequest` 等共享类型。

保留并改写：`voicevox-client.test.ts`、`tts-cache.test.ts`；新增/调整 `voicevox-engine.test.ts`（全风格、状态、合成）、`tts-settings.test`（如有）。

## 11. 测试

- `voicevox-client.test.ts`：保留；补 `port` 构造 baseUrl 的断言。
- `voicevox-engine.test.ts`：`/speakers` 多角色多风格 → 全部展平；名称 `角色 · 风格`；`status` 无路径语义；合成使用 style id。
- `tts-cache.test.ts`：不同 style id 生成不同文件；`.wav` 扩展名；`clear` 清理 `.wav`/`.mp3`。
- `settingsHandlers`：port 校验、engineId、voiceByEngine、空 patch；如有 HTTP 测试基础设施则补；否则在实现时按现有模式补最小测试。
- 桌面端：删除两条模型测试；如现有 TTS UI 无测试，不强行新增浏览器测试。

## 12. 风险

- 旧 `Voice` 字段被多处引用（CLI、useTtsEngine、TtsSettingsPanel、App.vue、WordDetailPopup、TokenizationPanel）；一次性改干净，避免留下 `speakerUuid` 读取。
- `not_installed` 类型删除会让 renderer 的 `stateLabel`/`stateDescription` 分支报错；改为两态。
- 旧缓存不命中，第一次合成会变慢；可接受，不写迁移。
- 端口配置错误时只显示未连接；「检测」按钮必须真的重新请求，不能只本地判断。
- 如果 `download.ts` 被其他包引用，删除前改到 `jp-nlp` 或保留；先 grep 再删。

## 13. 文档

- 新增 `docs/adr/0058-tts-engine-connect-only-and-online.md`，内容涵盖本任务与 B 的最终形态；在 ADR-0037 的「已知债/状态」或文首加一行 `Superseded by ADR-0058 (decision 5 与风格固定ノーマル)`，不改历史正文。
- `CONTEXT.md` 语音合成节重写：声音、角色、风格、本地引擎、在线引擎、连接端口、引擎连接状态；删除 VVM/可用角色/模型三态/角色映射。
- `change-log/0.68.0.md`：记录删除的 API/设置、VOICEVOX 需手动启动、模型由官方客户端管理。
