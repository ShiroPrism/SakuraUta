# Research — VOICEVOX 纯连接化事实底稿

## 当前实现（改造前）

- `packages/tts/src/voicevox-engine.ts:38-50`：`listVoices()` 对每个 speaker 只取 `ノーマル`（无则第一个），丢弃其余 styles。
- `packages/tts/src/voicevox-engine.ts:22-35`：`status()` 先 `manager.resolveEnginePath()`，没有路径直接 `not_installed`，**不探测端口**。因此 VOICEVOX 已运行时应用仍可能显示未安装。
- `apps/desktop/src/main/services/ttsService.ts:92`：`new VoicevoxEngineClient()` 未传 baseUrl，端口固定 50021。
- `apps/desktop/src/main/services/ttsService.ts:198-203`：缓存键用 `styleId`（字段名 `speakerId`），不同风格已天然分键；改名即可。
- `packages/tts/src/tts-cache.ts`：文件名 `.wav`；`clear()` 只清 `.wav`。
- 设置：`enginePath` / `voiceId` / `speed`（`apps/desktop/src/shared/types/tts.ts:171-178`）。
- 路由：`status` / `voices` / `speak` / `engine/start` / `models*` / `cache/clear`（`apps/desktop/src/main/handlers/ttsHandlers.ts`）。
- CLI：`--engine <path>` > `OKASHI_TTS_ENGINE_PATH` > settings `tts.enginePath` > 自动探测；`--enable-mock`；`handleTts` 直接构造 Manager 并 `ensureRunning`（`packages/cli/src/cli.ts:575-673`）。

## VOICEVOX 引擎事实

- HTTP 默认 `127.0.0.1:50021`；`GET /version`、`GET /speakers`、`POST /audio_query?speaker=<styleId>&text=`、`POST /synthesis?speaker=<styleId>`。
- `/speakers` 每个角色带 `styles[]`；每个 style 的 `id` 就是合成时的 `speaker` 参数。列出全部 style 不会改变合成协议。
- `run.exe` 支持 `--host`、`--port`、`--use_gpu`、`--cpu_num_threads`、`--enable_mock` 等；默认端口 50021，默认 CPU。
- `--use_gpu` 只在 GPU 构建（windows-directml / windows-nvidia）上有效；CPU 构建传了会启动失败，现代 core 没有回退。
- 编辑器把 GPU 设置存在 `%APPDATA%\VOICEVOX\config.json`，启动时传 `--use_gpu` 与 `--host/--port`。
- 编辑器不提供手填端口；50021 被占用时会自动找空闲端口且不持久化，所以外部客户端不能假定 50021。
- 官方客户端自带模型管理与 CPU/GPU 设置；追加角色在官方应用内完成。

## LunaTranslator 对照

- `tts/voicevox.py` 只有一个 `Port`（默认 50021），URL 固定 `127.0.0.1`/`localhost`；不代启动、不暴露 GPU、不管理模型。
- 引擎未启动时直接报错；用户需先运行 VOICEVOX。
- 它通过 `/speakers` 自动获得全部已加载角色与风格。

## 本任务采用的结论

- 只保留端口连接；删除路径/代启动/GPU/模型管理。
- `listVoices` flatMap 全部 styles；名称 `角色 · 风格`。
- 状态两态；未连接提示用户启动 VOICEVOX。
- 缓存键字段改名 `voiceId`，继续用 styleId；保留引擎版本失键。
- CLI 改 `--port`，删除路径与 mock。

## 来源

- VOICEVOX ENGINE: https://github.com/VOICEVOX/voicevox_engine （`run.py`、`/speakers`、`/synthesis`）
- VOICEVOX 文档: https://voicevox.hiroshiba.jp/
- LunaTranslator: https://github.com/HIllya51/LunaTranslator/blob/main/src/LunaTranslator/tts/voicevox.py
- 本仓代码位置见上。
