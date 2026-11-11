# Implement — 多引擎 TTS 框架与 edge-tts 在线合成

## 前置

- 子任务 A 已完成并合并；确认代码中已无 VVM/路径/代启动/GPU/`not_installed`。
- 基线：`pnpm typecheck && pnpm test && pnpm check:architecture` 全绿。
- 先读 `msedge-tts` 当前版本的实际 API 与许可证；如果打包/Node 兼容不满足，立刻停下评估替代库（`node-edge-tts`），不要带病往下做。

## 步骤

### 1. 依赖与 edge 适配器

- `packages/tts/package.json` 增加 `msedge-tts`；`pnpm install`。
- 新增 `packages/tts/src/edge-client.ts`：`EdgeClient` 接口 + `MsEdgeTtsClient` 默认实现（voices 拉取、MP3 合成、错误归一化、60s voices 缓存）。
- 新增 `packages/tts/src/edge-tts-engine.ts`：过滤 ja-JP、默认第一个、speed→rate、`SynthesizeResult('audio/mpeg')`。
- 新增 `packages/tts/src/edge-cache.ts` 或在 `tts-cache.ts` 增加 `edgeCacheKey`（`edge:v1|shortName|speed|text`，`.mp3`）。
- `index.ts` 导出 `EdgeTtsEngine`、`EdgeClient` 类型、`edgeCacheKey`。

验证：

```bash
pnpm --filter @okashi/tts typecheck
pnpm --filter @okashi/tts test
```

### 2. 共享类型与设置

- `TtsEngineId` 加 `'edge'`；`TtsEngine.kind` 使用 `'local'|'online'`。
- `TtsSettings.engineId` 联合加 `'edge'`；默认改为 `edge`。
- `settingsHandlers` 校验同步；`voiceByEngine` 允许 `edge` 键。
- `TtsEnginesResponse` 增加 edge 摘要；`TtsStatus` 可带 engineId。

验证：

```bash
pnpm --filter @okashi/desktop typecheck
```

### 3. 主进程多引擎运行时

- `ttsService.ts`：构建 engines map（voicevox + edge）；`getEngines` 并行 `status()`；`listVoices`、`speak`、缓存键按 engine 分流；edge 失败映射。
- `ttsHandlers.ts`：`speak` 使用 `SynthesizeResult.mimeType` 写响应头；`/api/tts/engines` 返回两行。
- `apiServer.ts`：同步 context。
- 默认 engine 从设置读；edge 没有 port。
- VOICEVOX port 变化时重建其 client/engine；edge runtime 复用。

验证：

```bash
pnpm check:architecture
pnpm --filter @okashi/desktop typecheck
```

### 4. Renderer

- `TtsSettingsPanel.vue`：引擎列表加「本地 / 在线」两组；edge 行 + 实验性徽标；单选切换保存 `engineId`。
- edge 齿轮：说明 +「检测」；VOICEVOX 齿轮：端口 +「检测」+ 提示。
- 声音下拉随 `engineId` 刷新；复用 A 的分组/搜索 Select。
- 未连接文案分引擎。
- `useTtsEngine`：engines/status/voices 随 active engine 刷新；保留 clearCache；无轮询。
- 删除任何模型/路径/启动残留（若 A 已删干净则只做检查）。

验证：

```bash
pnpm --filter @okashi/desktop build
```

### 5. CLI

- `--engine voicevox|edge`；`--port` 仅 VOICEVOX；默认来自设置。
- edge 缓存 `.mp3`；输出 MIME/路径文案。
- 删除 mock/路径语义（若 A 已删干净则只做检查）。

验证：

```bash
pnpm dev:cli -- tts 食べる --engine edge
pnpm dev:cli -- tts 食べる --engine voicevox --port 50021
```

### 6. 文档

- 在 ADR-0058 追加「在线 edge-tts」小节（或确认 A 已写全）：实验性、默认引擎、无 key、MP3、失败不静默回退。
- `CONTEXT.md` 确认「在线引擎」词条与 edge 示例一致。
- `change-log/0.68.0.md` 追加：在线 TTS、默认引擎变化、MP3 缓存。

### 7. 全量验证

```bash
pnpm typecheck
pnpm test
pnpm check:architecture
pnpm --filter @okashi/desktop build
pnpm check:playback-interlude
```

实机：

1. 全新设置（删除/改名本地 `data/settings.json` 或用临时夹具）→ 默认 edge。
2. 单词/整句朗读 → MP3 播放；二次朗读缓存命中。
3. 切到 VOICEVOX（已启动）→ 全风格可选；切回 edge 仍记得 Nanami。
4. 断网 → edge 报错可操作；不切换引擎；恢复网络后可重试。
5. 打包产物（`pnpm --filter @okashi/desktop package:win` 或项目既有打包流程）启动，重复 1–3。
6. 记录安装包体积变化与 `msedge-tts` 许可证。

删除面检查：

```bash
rg -n "vvm|Vvm|VVM|enginePath|pick-vvm|models/install|engine/start|spawnedByUs|not_installed" packages apps
```

## 提交

- 检查 `git status`，只提交本任务范围；不提交 `tasks/*`、缓存、打包产物。
- 依赖变更与 lockfile 同提交；change-log/ADR 同提交。

## 回滚点

- 步骤 1 后：包内 edge 适配器可独立回滚。
- 步骤 3 后：服务/API 可回滚，UI 未改。
- 步骤 4 后：完整回滚点。
- 回滚时移除 `msedge-tts` 依赖、默认 engine 改回 voicevox；保留 A 的连接化。

## 风险提示

- 先验证 `msedge-tts` 的 Node/打包/许可证，再写业务代码；不要先写 UI 再发现依赖不可用。
- voices 拉取是网络调用，设置页必须有 loading/超时，不能阻塞 VOICEVOX 行。
- 默认 edge 后，首次朗读失败是最差体验；错误文案和重试入口必须清楚。
- 不要把 edge 声音映射写死成 Nanami 的 shortName；以 `/voices/list` 返回为准，默认第一个。
