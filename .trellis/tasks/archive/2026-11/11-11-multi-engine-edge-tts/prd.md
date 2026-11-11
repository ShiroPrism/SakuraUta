# 多引擎 TTS 框架与 edge-tts 在线合成

## Goal

在子任务 A 的 VOICEVOX 纯连接骨架上，引入多引擎选择与 per-engine 配置，接入 edge-tts 作为零安装在线引擎；新装默认 edge；声音、缓存、音频格式、设置页与 API 统一支持本地/在线两类引擎。

## Requirements

### R1 多引擎框架

- 引擎注册表至少包含 `voicevox`（本地）与 `edge`（在线）。
- 同一时刻只有一个当前引擎；`TtsSettings.engineId` 决定当前引擎。
- 每个引擎独立记住声音：`voiceByEngine[engineId]`；切换引擎不覆盖另一个引擎的选择。
- `GET /api/tts/engines` 返回两个引擎的名称、类型、状态、当前选中。
- 不实现多引擎并行、不做「语音指定」、不做启停开关。

### R2 edge-tts 适配器

- 使用 `msedge-tts`（MIT）或等价的纯 JS 实现；`packages/tts` 保持 Node 可独立导入，不依赖 Electron。
- `listVoices()` 拉取声音并过滤 `ja-JP`；默认第一个（端点顺序，2026-11-11 实测为 Keita/Nanami）。
- `synthesize()` 输出 MP3（`audio-24khz-48kbitrate-mono-mp3`）；`speed` 映射 edge `rate` 百分比。
- `status()`/「检测」：以最近一次声音列表或合成结果为准；失败显示可操作错误，不静默回退到 VOICEVOX。
- 标注「实验性、在线」；明确说明可能因网络、时钟或微软端点变化失败。
- v1 不提供代理配置、不提供 key。

### R3 默认与设置

- 新建设置默认 `engineId: 'edge'`；`voiceByEngine.edge` 初始为空，首次取第一个声音。
- `TtsSettings` 联合类型加 `'edge'`；`voicevox.port` 仍只属于 VOICEVOX。
- `POST /api/settings/tts` 校验 `engineId` 属于联合、`voiceByEngine` 键属于已知引擎。
- 不读旧字段、不写迁移。

### R4 UI

- 引擎列表分「本地 / 在线」两组：VOICEVOX 一行、edge-tts 一行；每行名称、状态、单选、齿轮。
- edge 行带「实验性」徽标；齿轮只有「检测」与说明，无 key/端口。
- 声音下拉随当前引擎切换；edge 显示日语声音名，VOICEVOX 显示 `角色 · 风格`。
- 语速滑杆共用；不新增音高/音量。
- 未连接/失败文案区分引擎：VOICEVOX「请先启动 VOICEVOX」；edge「检查网络或稍后重试，实验性端点可能失效」。

### R5 CLI 与缓存

- CLI 支持 `--engine voicevox|edge`；`--port` 只对 VOICEVOX 生效；默认来自设置。
- edge 输出 MP3 缓存；VOICEVOX 保持 WAV；`POST /api/tts/speak` 按 mimeType 返回。
- 缓存键：VOICEVOX `voicevox:<version>|styleId|speed|text`；edge `edge:v1|ShortName|speed|text`。

## Out of Scope

- OpenAI 兼容、Azure、Google Cloud、火山正式 API。
- 音高、第二份音量、SSML 风格。
- 自动朗读/自动前进/不被打断/朗读翻译。
- 模型管理、路径探测、代启动、GPU 控制。
- 代理、key 管理、离线缓存预取。

## Acceptance Criteria

- [ ] 全新设置启动应用，默认引擎为 edge-tts；无需安装任何本地软件即可合成日语单词/整句。
- [ ] 返回 MP3，桌面端可播放；同一文本/声音/语速二次朗读命中缓存。
- [ ] 设置页引擎列表显示 `本地 VOICEVOX` 与 `在线 edge-tts`；可单选切换；edge 有「实验性」标识。
- [ ] 切换引擎后声音下拉随引擎变化；切回 VOICEVOX 仍记得之前的风格，切回 edge 仍记得之前的音色。
- [ ] 断网/403 时显示可操作错误；不静默切换到其他引擎或声音。
- [ ] VOICEVOX 连接化行为不回归（端口、全风格、未连接引导）。
- [ ] `rg` 检查：未重新引入 VVM/模型/路径/代启动/GPU/`not_installed`。
- [ ] `pnpm typecheck`、`pnpm test`、`pnpm check:architecture`、`pnpm --filter @okashi/desktop build`、`pnpm check:playback-interlude` 全绿。
- [ ] 打包产物可播放 edge MP3；新增依赖体积与许可证已记录。
