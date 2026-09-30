# Implement — 单词语音合成朗读

## 前置事实（已实测）

- 引擎：`D:\VOICEVOX\vv-engine\run.exe`（0.25.2），冷启动 ~1s 上线；`--enable_mock` 可无模型合成；`--voicelib_dir` 支持自定义模型目录。
- 模型目录：`D:\VOICEVOX\vv-engine\model\*.vvm`（本地 26 个，缺 `n0.vvm`）；清单源 `gh api repos/VOICEVOX/voicevox_vvm/releases/latest`（tag 0.17.0，asset 带 `digest`）。
- 合成：audio_query 25ms（热）/ synthesis ~1.7s（热）、首次 ~4.8s（冷载）。

## 执行清单

### 1. packages/tts 骨架 + HTTP 客户端

- [ ] 新建 `packages/tts`（package.json `@okashi/tts`、tsconfig、入口），加入 pnpm workspace 与根 `pnpm test` 过滤链。
- [ ] `TtsError`、类型（`EngineStatus`/`Voice`/`Speaker`）、`VoicevoxEngineClient`（fetch 注入、超时、`audio_query` 注入 `speedScale`）。
- [ ] 单测：响应解析、错误归一化、speedScale 注入（fake fetch）；可选真引擎冒烟（`--enable_mock`，环境变量开启，默认 skip）。
- 验证：`pnpm --filter @okashi/tts test`、`pnpm typecheck`。

### 2. TtsCache

- [ ] hash 键落盘/读取/clear；单测覆盖键变化（speaker/speed/text 任一变化 → miss）。
- 验证：单测。

### 3. VoicevoxEngineManager

- [ ] 路径解析三优先级、spawn + `/version` 轮询、spawn 身份记录、`--enable_mock` 模式。
- [ ] 单测：路径解析优先级（fake fs/注册表读取注入）。
- 验证：单测 + 实机 `D:\VOICEVOX` 启动/探测。

### 4. VvmModelManager

- [ ] GitHub releases 清单拉取（digest 解析）、本地 `model/` 盘点、三态比对、下载（复用 dict-install 同构：sha256/磁盘预检/进度回调）、复制安装、本地导入、重启协调（spawn 身份分支）。
- [ ] 单测：清单比对矩阵（已安装/缺失/未知本地文件；Q17=A 只补缺 —— 本地已存在一律已安装，sha 不参与判定，无「可更新」态）、digest 校验拒绝。
- 验证：单测；实机下载 `n0.vvm` → 重启 → `/speakers` 出现新角色。

### 5. desktop 适配

- [ ] `shared/types/tts.ts`；`main/services/ttsService.ts`；`main/handlers/ttsHandlers.ts`；`apiServer.ts` 路由；`settingsHandlers.ts` 增 tts 节；`preload.ts` + `env.d.ts` 同步。
- 验证：`pnpm --filter @okashi/desktop build`；**改 main/preload 后重启 dev 应用**（旧 IPC 在 renderer 仍是 undefined 的坑）。

### 6. renderer

- [ ] `useTtsPlayer.ts`（单例 audio、音量注入、speak/stop/playingKey、loading 态）。
- [ ] `App.vue` 组合根：TTS 插曲触发源接入 `usePlaybackInterlude`（消费者，不加 lane）。
- [ ] `WordDetailPopup.vue` 单词按钮；`TokenizationPanel.vue` 整句按钮（离线置灰 + tooltip + loading）。
- [ ] `SettingsPanel.vue` TTS section + `useSettings.ts` + `useViewBindings.ts`。
- 验证：`pnpm --filter @okashi/desktop build`；CDP 实机走查（见验收）。

### 7. CLI

- [ ] `packages/cli` 增 `tts <text>` 子命令（合成落盘到 `data/tts-cache/` 或指定输出）。
- 验证：`pnpm dev:cli -- tts 食べる`。

### 8. 实机验收（CDP `127.0.0.1:9222`）

- [ ] 插曲七条回归（ADR-0034 全套，含影子一/二）+ 朗读三条（暂停-恢复 / 已暂停不拉起 / 切歌不恢复）。
- [ ] 引擎离线置灰 → 设置页启动 → 恢复可用。
- [ ] 同词二次朗读命中缓存；再点停止；异 key 切换。
- [ ] VVM 三态展示 + `n0.vvm` 下载安装重启全流程；坏 digest 拒绝。
- [ ] 单词发音 = 注音一致（`食べる/かわいい` 等 ADR-0008 回归词抽查）。

### 9. 收尾

- [ ] ADR-0037（`docs/adr/0037-tts-engine-abstraction-and-interlude.md`）。
- [ ] change-log/0.36.0.md；版本号 0.35.1 → 0.36.0。
- [ ] AGENTS.md 补回归项（TTS 插曲链路 / VVM 管理 / 引擎代启动）。
- [ ] `pnpm typecheck && pnpm test && pnpm --filter @okashi/desktop build` 全绿后提交。

## 回滚点

- 每个阶段独立可验；renderer 接入（步骤 6）前，packages/tts + desktop 服务可独立存在不暴露 UI。
- 设置 schema 只增字段，无迁移风险；`data/tts-cache/`、`data/tts-models/` 可随时删除。

## 依赖顺序提醒

1→2/3/4 可并行；5 依赖 1–4；6 依赖 5；7 依赖 1–3；8 依赖 6；9 依赖 8。
