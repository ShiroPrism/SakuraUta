# Implement — VOICEVOX 纯连接化与全风格选择

## 前置

- 确认父任务 `design.md` 的共享契约；本任务不得引入 edge 或多引擎 UI。
- 先跑一次基线：`pnpm typecheck && pnpm test && pnpm check:architecture`，记录现状。

## 步骤

### 1. 收敛 `@okashi/tts` 类型与适配器

- 改 `packages/tts/src/types.ts`：`EngineState` 两态；`Voice` 通用；`SynthesizeResult`；`TtsEngine` 加 `kind`。
- 改 `voicevox-engine.ts`：去掉 Manager；`listVoices` flatMap 全部 styles；`synthesize` 返回 `{ data, mimeType: 'audio/wav' }`。
- 改 `tts-cache.ts`：键字段 `voiceId` + `extension`；`voicevoxCacheKey` 同步；`clear` 清两种扩展名。
- 改 `index.ts`：删除 Manager/VVM/download 导出。
- 删除 `engine-manager.ts`、`vvm-model-manager.ts`、`vvm-character-map.ts`、`vvm-character-map.generated.ts`、`download.ts`（先 grep 确认引用）。
- 删除对应测试；保留并更新 `voicevox-client.test.ts`、`tts-cache.test.ts`；新增 `voicevox-engine.test.ts`。

验证：

```bash
pnpm --filter @okashi/tts typecheck
pnpm --filter @okashi/tts test
```

回滚点：本步完成后先停，确认包内测试通过再动桌面端。

### 2. 桌面端共享类型与设置

- 改 `apps/desktop/src/shared/types/tts.ts`：删除模型/路径/spawn 类型；`TtsStatus` 两态；新增 `TtsEngineSummary` / `TtsEnginesResponse`；`TtsSettings` 改为 `engineId/voiceByEngine/voicevox.port`。
- 改 `apps/desktop/src/main/services/workspaceConfig.ts`：读写新形状；删除 enginePath/voiceId；旧键忽略。
- 改 `apps/desktop/src/main/handlers/settingsHandlers.ts`：新 patch 校验（engineId/voiceByEngine/voicevox/speed）；错误文案同步。
- 删除 `pick-vvm-model-file`：`main/index.ts`、`preload.ts`、`renderer/env.d.ts`。

验证：

```bash
pnpm --filter @okashi/desktop typecheck
```

### 3. 主进程 TTS 服务与路由

- 重写 `ttsService.ts`：单 VOICEVOX runtime（port/client/engine/version）；`getEngines`、`getStatus`、`listVoices`、`speak`、`clearCache`；删除 start/VVM/shutdown。
- 改 `ttsHandlers.ts`：新增 `/api/tts/engines`；`speak` 返回 mime；删除 model/start handler 与 context 方法。
- 改 `apiServer.ts`：挂载新路由；删除旧路由。
- 改 `main/index.ts`：删除 `before-quit` 的 TTS 闸门与 `shutdownTts` 引用。
- 删除 `data/tts-models` 相关的运行时逻辑；不删除已存在的目录（用户数据，不在代码里动）。

验证：

```bash
pnpm --filter @okashi/desktop typecheck
pnpm check:architecture
```

### 4. Renderer

- 重写 `useTtsEngine.ts`：engines/status/voices/error/notice/clearCache；删除 models/start/restart/rollback/import/轮询。
- 重写 `TtsSettingsPanel.vue`：引擎行 + 端口/检测 + 声音下拉（搜索/分组）+ 语速 + 清缓存；删除路径/启动/模型段。
- 调整 `SettingsPanel.vue` 与 `App.vue` 中的 TTS 状态引用（两态、无 model）。
- 检查 `useTtsPlayer.ts` / `WordDetailPopup.vue` / `TokenizationPanel.vue` 对 `TtsStatus` 的引用：状态两态化后同步文案/判断，朗读行为不变。

验证：

```bash
pnpm --filter @okashi/desktop typecheck
pnpm --filter @okashi/desktop build
```

### 5. CLI

- 改 `packages/cli/src/cli.ts`：`--port`；删除路径/`OKASHI_TTS_ENGINE_PATH`/`--enable-mock`；直接构造 client + engine；缓存键换新签名。
- 更新 CLI 帮助文案与 `pnpm dev:cli -- tts` 示例。
- 如 CLI 测试引用 manager，改为 fake HTTP。

验证：

```bash
pnpm --filter @okashi/cli typecheck
pnpm dev:cli -- tts 食べる --port 50021
```

（后者需先启动 VOICEVOX；没有引擎时确认报错文案是「无法连接」而不是「未安装」。）

### 6. 文档

- 新增 `docs/adr/0058-tts-engine-connect-only-and-online.md`；在 ADR-0037 文首/已知债处标注 superseded（不改历史正文）。
- 更新 `CONTEXT.md` 语音合成节：声音/角色/风格/本地引擎/在线引擎/连接端口/引擎连接状态；退役 VVM 等词条。
- 写 `change-log/0.68.0.md`。

### 7. 全量验证

```bash
pnpm typecheck
pnpm test
pnpm check:architecture
pnpm --filter @okashi/desktop build
pnpm check:playback-interlude
```

实机：

1. 启动 VOICEVOX（默认 50021 与自定义端口各一次）。
2. 设置页只填端口 → 检测 → 已连接；声线下拉包含全部风格，搜索可用。
3. 选择 `四国めたん · あまあま` 与 `四国めたん · ノーマル` 各合成一次，确认音色不同、缓存文件不同。
4. 关闭 VOICEVOX → 未连接 + 启动引导；不出现「未安装」。
5. 词卡单词、分词当前行两个入口朗读；插曲暂停/恢复。

删除面检查：

```bash
rg -n "vvm|Vvm|VVM|enginePath|OKASHI_TTS_ENGINE_PATH|pick-vvm|models/install|models/import|models/rollback|models/restart-engine|engine/start|spawnedByUs|not_installed" packages apps
```

### 8. 提交

- 检查 `git status`，只提交本任务范围。
- 不提交 `tasks/*`、缓存、临时 WAV、日志。
- commit message 按仓库风格；change-log 与 ADR 同提交。

## 回滚点

- 步骤 1 后：包内可独立回滚。
- 步骤 3 后：主进程/HTTP 可独立回滚；renderer 尚未改。
- 步骤 4 后：完整回滚点。
- 无数据迁移；旧 settings 键保留但不读取，回滚后旧版本仍可读。

## 风险提示

- 删除 `download.ts` 前必须 grep 全仓；如果 `jp-nlp` 或词典安装复用，改为保留并只删 VVM 调用。
- `Voice` 字段变化会牵连 CLI 与 renderer；用 `rg "speakerUuid|styleId|styleName"` 收尾。
- `pnpm build` 必须先于桌面端运行时验证（包间解析走 dist）。
