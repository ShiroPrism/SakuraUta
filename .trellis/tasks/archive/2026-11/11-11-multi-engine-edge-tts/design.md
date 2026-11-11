# Design — 多引擎 TTS 框架与 edge-tts 在线合成

## 1. 边界与依赖

- 依赖子任务 A 的 `TtsEngine` / `Voice` / `SynthesizeResult` / 设置外层形状 / `/api/tts/engines` 骨架。
- 本任务只新增在线引擎与多引擎路由，不重新引入模型管理、安装路径、代启动、GPU、`not_installed`。
- 本任务不实现 OpenAI 兼容；它是后续可选任务。

## 2. 引擎抽象扩展

```ts
export type TtsEngineId = 'voicevox' | 'edge';
export type TtsEngineKind = 'local' | 'online';

export interface Voice {
  id: string;
  name: string;
  engineId: TtsEngineId;
  group?: string;
  styleName?: string;
}

export interface SynthesizeResult {
  data: Buffer;
  mimeType: 'audio/wav' | 'audio/mpeg';
}

export interface TtsEngine {
  readonly id: TtsEngineId;
  readonly kind: TtsEngineKind;
  status(): Promise<EngineStatus>;
  listVoices(): Promise<Voice[]>;
  synthesize(req: SynthesizeRequest): Promise<SynthesizeResult>;
}
```

- `Voice.engineId` 从 `string` 收窄到联合类型；所有构造点同步。
- VOICEVOX 返回 `mimeType: 'audio/wav'`；edge 返回 `'audio/mpeg'`。

## 3. edge-tts 适配器

### 3.1 可测试边界

不要直接让测试打网络；在包内定义注入接口：

```ts
export interface EdgeVoice {
  shortName: string;   // 如 ja-JP-NanamiNeural
  locale: string;      // ja-JP
  displayName: string;
}

export interface EdgeClient {
  listVoices(): Promise<EdgeVoice[]>;
  synthesize(options: {
    text: string;
    voiceShortName: string;
    speed: number;
  }): Promise<Buffer>; // MP3
}
```

- `EdgeTtsEngine` 只依赖 `EdgeClient`；默认实现 `MsEdgeTtsClient` 用 `msedge-tts`。
- 单测注入 fake `EdgeClient`，不打网络；真端点只做手动冒烟。

### 3.2 默认实现

- 依赖 `msedge-tts`（MIT，纯 JS）；封装时确认其当前 API（voices 拉取、输出格式、音频流读取），以库的实际类型为准。
- 输出格式：`audio-24khz-48kbitrate-mono-mp3`。
- 音色：过滤 `locale === 'ja-JP'`；`id = shortName`；`name` 优先取 `LocalName`/短名（`FriendlyName` 过长时只放 title），`group = '日语'`。
- 默认音色：列表第一个（2026-11-11 实测端点只返回 Keita/Nanami，顺序 Keita 在前；不写死）。
- 语速：`rate = Math.round((speed - 1) * 100)`，拼成 `+50%` / `-50%`；edge 接受百分比字符串。钳位到 `-50%..+100%`（对应 0.5–2.0）。
- 错误归一化：
  - 网络/超时 → `TtsError('engine_offline')`。
  - 403/HTTP 非 2xx → `TtsError('engine_error')`，文案包含「实验性在线端点可能失效」。
  - 响应/音频解析失败 → `TtsError('bad_response')`。
- `status()`：调用 `listVoices()`；成功 `online`，失败 `offline`。为了避免设置页每次打开都慢，`MsEdgeTtsClient` 内对 voices 做 60s 内存缓存；「检测」可强制刷新（`status({ refresh: true })` 或在 service 层清缓存）。如果实现成本高，v1 可以不做缓存，直接请求；UI 显示 loading。
- 不做代理/key；Node 主进程不走系统代理，当前网络实测可达。

### 3.3 失败策略

- 不静默回退到 VOICEVOX：声音不同会破坏「听到的音 = 选择的音」。
- 失败文案分引擎：edge「检查网络/稍后重试；edge-tts 是实验性端点」；VOICEVOX「请先启动 VOICEVOX」。
- 缓存不影响失败路径：失败不落盘。

## 4. 多引擎运行时

`ttsService.ts`：

```ts
interface EngineRuntime {
  engine: TtsEngine;
  engineVersion?: string;
}

const engines: Record<TtsEngineId, EngineRuntime> = {
  voicevox: { engine: new VoicevoxTtsEngine({ client }) },
  edge: { engine: new EdgeTtsEngine({ client: new MsEdgeTtsClient() }) }
};
```

- `getEngines()`：并行 `status()`，返回摘要；单个引擎失败不拖垮另一个（`Promise.allSettled`）。
- `getStatus()`：当前 `engineId` 的状态。
- `listVoices()`：当前引擎的声音。
- `speak(text)`：
  1. 读设置，取 `engineId`。
  2. `listVoices()`；按 `voiceByEngine[engineId]` 找，找不到取第一个。
  3. 构造缓存键：VOICEVOX 用引擎版本；edge 用 `edge:v1`。
  4. 命中直发；未命中合成 → 落盘 → 返回 `{ data, mimeType }`。
- VOICEVOX runtime 的 port 在设置变化时重建 client/engine；edge runtime 无状态，可复用。
- 删除 A 之外没有任何 lifecycle。

## 5. 设置

```ts
export type TtsEngineId = 'voicevox' | 'edge';

export interface TtsSettings {
  engineId: TtsEngineId;
  speed: number;
  voiceByEngine: Partial<Record<TtsEngineId, string>>;
  voicevox: { port: number };
}
```

- 默认：`{ engineId: 'edge', speed: 1.0, voiceByEngine: {}, voicevox: { port: 50021 } }`。
- 校验：`engineId` 属于联合；`voiceByEngine` 的键属于联合、值为字符串；`voicevox.port` 1–65535。
- 不迁移旧字段。

## 6. 缓存与音频

- 复用 A 的 `TtsCacheKey { engineKey, voiceId, speed, text, extension }`。
- edge：`engineKey = 'edge:v1'`，`voiceId = shortName`，`extension = 'mp3'`。
- `TtsCache.fileName()` 已含扩展名；`clear()` 已清理两种扩展名。
- API `speak` 返回 `{ data, mimeType }`；handler 按 mimeType 写 `Content-Type`。
- renderer `<audio>` 直接播放 blob；不需要转码。

## 7. HTTP API

- `GET /api/tts/engines`：返回 `{ engines: [{ id, name, kind, state, version }], activeEngineId }`。
- `GET /api/tts/status`：当前引擎状态。
- `GET /api/tts/voices`：当前引擎声音。
- `POST /api/tts/speak`：当前引擎合成。
- `GET /api/tts/engines` 中 edge 的状态是网络探测；设置页要能显示「检测中」。
- 删除的 model/start 路由不再恢复。

## 8. UI

`TtsSettingsPanel.vue`：

```
引擎
  本地   VOICEVOX      [已连接/未连接]  (选中/未选)  [齿轮]
  在线   edge-tts      [已连接/未连接]  (选中/未选)  [齿轮] [实验性]
声音
  [搜索]
  [按角色/语言分组的 Select]
语速
  [滑杆]
缓存
  [清空]
```

- 引擎行点击 = 切换 `engineId`（保存设置）；齿轮只展开配置，不切换。
- VOICEVOX 齿轮：端口 + 检测 + 「模型与 CPU/GPU 由 VOICEVOX 管理」。
- edge 齿轮：说明 + 检测；无 key/端口。
- 声音下拉：`VoiceSelect` 组件（A 已建或本任务抽出），按 `group` 分组，搜索过滤 `name`。
- 状态文案：
  - VOICEVOX offline：「请先启动 VOICEVOX，然后点检测。」
  - edge offline：「检查网络或稍后重试；edge-tts 为实验性在线引擎。」
- 语速：共用；VOICEVOX 用 `speedScale`，edge 用 rate 百分比。

## 9. CLI

- `pnpm dev:cli -- tts <text> [--engine voicevox|edge] [--port 50021] [--voice <id>] [--speed] [--out]`
- 默认 engine/voice 来自 settings；`--engine` 现在表示引擎 id，不再表示路径。
- edge 模式不需要 port；缓存落 `.mp3`。
- 无 `--enable-mock`；单测用 fake `EdgeClient` / fake HTTP。

## 10. 依赖与打包

- `packages/tts/package.json` 增加 `msedge-tts`；`pnpm install` 更新 lockfile。
- 确认 `pnpm --filter @okashi/tts build` 与 `pnpm --filter @okashi/desktop build` 通过。
- 确认 electron-vite 的 main 构建不会把 Node 不兼容模块打进 renderer；必要时在 main 构建中 externalize。
- 记录依赖体积/许可证；如果 `msedge-tts` 依赖过重或打包失败，改用 `node-edge-tts`（ws + https-proxy-agent），但不在本期保留两套实现。

## 11. 测试

- `edge-tts-engine.test.ts`：注入 fake `EdgeClient`；过滤 ja-JP；默认第一个；speed → rate 映射；MP3 mime；错误归一化。
- `tts-cache.test.ts`：WAV/MP3 文件名与清理。
- `ttsService`（若可单测）：engine 路由、voiceByEngine、默认 edge、缓存键分流。
- 桌面端：如现有测试基础设施允许，补引擎切换/默认设置的最小断言；否则以手动验收为主。
- 手动冒烟：真实 edge 端点合成一次；断网一次；403 不强制模拟，但错误文案要走通。

## 12. 风险

- **非官方端点**：可能随时 403/改协议；标实验性，错误可操作，不静默回退。
- **时钟/UA**：由 `msedge-tts` 处理；若库不处理，需在封装层补服务器 Date 校正/Edge UA。实现前先读库源码确认。
- **依赖体积**：`msedge-tts` + axios/ws 会增加包体；记录大小，确认可接受。
- **voices 延迟**：首次拉取约 2s；设置页显示加载态，不阻塞其他设置。
- **MP3 播放**：桌面端与打包产物都要实机确认；`<audio>` 对 blob MP3 支持正常，但不能假定所有环境都支持同一编码。
- **默认 edge**：新用户第一次朗读会走网络；失败时必须有清晰引导，不能让用户以为应用坏了。
- **多引擎状态**：edge 状态是网络探测，VOICEVOX 是本地探测；`getEngines` 不能因为 edge 超时拖慢 VOICEVOX 设置页太久；并行 + 超时。

## 13. 回滚

- 移除 edge 适配器与 `msedge-tts` 依赖；默认 `engineId` 改回 `voicevox`。
- 保留 A 的 VOICEVOX 连接化与设置外层形状。
- 缓存中的 `.mp3` 可保留，不清用户数据。
