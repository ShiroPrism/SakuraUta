# TTS 引擎生命周期收口（无孤儿进程）

## Goal

消灭 VOICEVOX 引擎的悬空进程：runtime 重建时停掉旧引擎、应用退出时回收**本进程启动的**引擎、spawn 失败路径不留孤儿。同时**绝对保证用户自行启动的 VOICEVOX 不被误杀**。

不新建 JobRegistry / EventBus / utilityProcess 等抽象（ADR-0038「明确不做」）。

## 背景（2026-09-30 代码级审计事实）

### `packages/tts` 的既有生命周期能力

- `VoicevoxEngineManager`（`packages/tts/src/engine-manager.ts`）：
  - `ensureRunning():208-244` —— 先 `tryVersion()`（GET `/version`）；在线则返回 `{alreadyRunning:true}` 且**不记录 spawn 身份**（`:209-212`）。否则解析 exe（`resolveEnginePath:167-187`，registry → `%LOCALAPPDATA%\Programs\VOICEVOX`）→ `spawn(exe, args, {detached:true, stdio:'ignore'})` + `child.unref()`（`:223-224`）→ 每 500ms 轮询 `/version`，上限 30s（`:233-243`）。**不传 `--port`**，引擎用自己的默认端口。
  - **归属判定（关键）**：`private spawned: (SpawnedEngineInfo & {child: SpawnedChild}) | null = null`（`:147`），**只在我们自己 spawn 之后**被设置（`:225-231`）。`wasSpawnedByUs()` = `this.spawned !== null`（`:190-192`）。
  - `stopEngine():250-274` —— `if (!this.spawned) return false;` → `child.kill()` → 轮询 `/version` 直到离线（上限 10s）→ `this.spawned = null`。doc comment 写着「不是本进程 spawn 的返回 false，**绝不动用户的引擎**」。
  - `SpawnedChild` 只是 `{pid, kill, unref}`（`:49-53`）—— **没有 `exit` 监听能力**。
- 其余协作者**都不持有需要 teardown 的资源**：`VoicevoxEngineClient`（`voicevox-client.ts:38`）是无状态 fetch + `AbortSignal.timeout`，默认 `http://127.0.0.1:50021`（`:23`），无 keep-alive socket / timer；`VoicevoxTtsEngine`（`voicevox-engine.ts:11`）是薄壳；`TtsCache`（`tts-cache.ts:50`）只落盘、原子 `.part` 写、有 `clear():89`；`VvmModelManager`（`vvm-model-manager.ts:171`）无常驻资源，`restartEngine:384-447` 只在 `wasSpawnedByUs()` 时做 `stopEngine()`+`ensureRunning()`（`spawnCycle:450-453`）+ `/speakers` 健康检查 + quarantine 回滚；`download.ts` 的流由 `pipeline` 关闭。
- **结论：悬空资源只有 `VoicevoxEngineManager` 持有的那一个 ChildProcess。**「runtime/client/manager/engine/cache/vvmManager 六个东西的生命周期」这个问题实际上收敛成一个点。

### 已证实的四处缺陷

1. **runtime 重建丢引擎**：`ttsService.getRuntime():64-80` 每次重读 `readTtsSettings()`，缓存键 = 归一化后的 `enginePath`。不匹配时**静默替换 `runtime`**（`:72-79`），旧 manager 连同它的 `spawned` 身份记录和 ChildProcess 句柄一起被丢弃，**没有调 `stopEngine()`** → 孤儿引擎。代码注释 `:63` 自己承认：「spawn 身份记录随旧 Manager 一起丢弃」。
2. **退出不停 TTS**：唯一的退出编排是 `apiServer.ts:373-386` 的 `shutdown()` = `stopLibraryWatchers()` → `cancelIndexTasks()` → `server.close()` → `analyzer.terminate()` → `closeReadOnlyDbs()` → `closeVideoReadOnlyDbs()` → `closeDictionaryService()`，挂在 `SIGINT` / `SIGTERM` / `app.on('will-quit')`。**TTS 完全不在其中**。而引擎是 `detached:true` + `unref()` 起的，OS 不会回收 → 退出后 VOICEVOX 存活并占着 50021。`main/index.ts:102-106` 只做 `window-all-closed → app.quit()`。
3. **spawn 超时留孤儿**：`engine-manager.ts:239-241` 轮询超时会抛错，但**不 kill 子进程、不清 `spawned`** → 孤儿 + 身份说谎。
4. **无并发闸**：`getRuntime()` / `startEngine():185-189` 都没有 in-flight 保护。两个并发请求都探到离线 → **双 spawn**，第二个覆盖 `this.spawned`（`engine-manager.ts:225`），第一个子进程句柄**直接丢失**（永久孤儿，本次会话内也无法再回收）。

### 其余事实

- `getRuntime()` 的调用方：`getStatus:100`、`listVoices:128`、`speak:151`、`startEngine:186`、`startModelInstall:355`、`importModel:398`、`restartEngine:417`、`rollbackModel:470`。**`ttsService` 里根本不存在任何导出的 teardown 函数。**
- 引擎自己崩溃时：无 `exit` 监听 → `spawned` 永久为真 → `wasSpawnedByUs()` 说谎；状态本身能通过 `/version` 探测自愈（`ttsService.ts:108-115`），但归属判定已经错了。
- 设置链路：`data/settings.json` 的 `tts.enginePath`（本机实值 `D:\VOICEVOX\vv-engine\run.exe`）→ `workspaceConfig.readTtsSettings():132-141`（默认 `''` = 自动探测；**代码里没有硬编码机器路径**）→ 由 `POST /api/settings/tts`（`settingsHandlers.ts:204-253` → `apiServer.ts:256` → `writeTtsSettings:144-160`）写入。**不存在任何「设置变更」通知钩子**，变更只在下一次 `getRuntime()` 时惰性生效。
- CLI 侧独立 spawn 且从不停止（`packages/cli/src/cli.ts:590`；`OKASHI_TTS_ENGINE_PATH` 只在 CLI 生效 `:586`）—— 已按 Q12 记债，本次不动。
- 测试现状：`packages/tts/tests/engine-manager.test.ts`（274 行）已覆盖 spawn 身份、`stopEngine` 清身份、「没 spawn 过不得动用户的引擎」（`:261-271`）。**`ttsService` 的 runtime 替换与退出路径零测试。**
- ADR-0037 决策 5（`:83-92`）已确立「代启动 `ensureRunning()` spawn（detached）…记录『本进程 spawn』身份，供重启归属判断」（`:88`）、「用户自启的 → 返回 `restart_required`（绝不动它）」（`:89`，对应 `vvm-model-manager.ts:379`）。**但对退出期回收只字未提** —— 补一个 quit 时的 `stopEngine()` 与 ADR 一致，不算推翻。

## Requirements

### R1 runtime 替换前停旧引擎

`getRuntime()` 的 enginePath 不匹配分支（`ttsService.ts:72-79`）在丢弃旧 runtime 前，必须 `await old.manager.stopEngine()`。
- `stopEngine()` 对**用户自启**的引擎返回 `false` 且不做任何事 —— 这条既有语义正是 R1 的安全保证，**不得改动**。
- 停旧引擎失败不得阻塞新 runtime 的构建（记日志后继续），否则一次引擎卡死会让 TTS 功能整体不可用。

### R2 TTS 接入退出编排

- 在 `ttsService` 新增导出的 `shutdownTts(): Promise<void>`，内部对当前 runtime 调 `manager.stopEngine()`，**幂等**（重复调用安全）。
- 在 `main/index.ts` 的 `app.on('before-quit')` 里调用它：`event.preventDefault()` → 有界等待 → 再次 `app.quit()`（用一次性标志放行第二次）。
- **硬上限 2s**（Q10 = a）：`stopEngine()` 自身轮询上限是 10s（`engine-manager.ts:250-274`），到 2s 就放行退出。引擎挂住时用户觉得应用「关不掉」比留个孤儿更糟。
- 放在 `main/index.ts` 是合规的：`apps/desktop/AGENTS.md` §目录结构明确 `main/index.ts` 负责「`app` 生命周期钩子」，实际停止逻辑在 `services/ttsService.ts`。
- **不改** `apiServer.ts:373-386` 的 `shutdown()` 签名（它是同步的，改异步会波及 SIGINT/SIGTERM 与 `will-quit` 三条接线）。
- dev 终端 Ctrl+C 走的是 `SIGINT` 而非 `before-quit`：`apiServer` 的信号处理里追加一次 best-effort `shutdownTts()`（fire-and-forget），并在文档注明这条路径不保证回收（见 R6）。

### R3 `packages/tts` 两处泄漏修复（Q11 = a，已获准改包）

- **超时不留孤儿**：`engine-manager.ts:239-241` 的超时分支必须先 `child.kill()` + 清 `this.spawned`，再抛错。
- **崩溃不说谎**：给 spawn 出的 child 挂 `exit` 监听，退出时清 `this.spawned`，使 `wasSpawnedByUs()` 不再对已死引擎返回 true。
- **ENOENT 不炸主进程**：`spawn()` 一个已消失的 exe 会在没人监听的 ChildProcess 上异步 emit `'error'`（`engine-manager.ts:223`），可能导致 main 进程未捕获异常。挂 `error` 监听吞掉并转为正常失败路径（`existsSync` 预检只是 TOCTOU 保护，不够）。
- ⚠️ `SpawnedChild` 接口（`:49-53`）目前只有 `{pid, kill, unref}`，而既有 274 行测试用的是 fake child。新增的 `on` 必须是**可选**成员，只在存在时挂监听，避免破坏既有测试替身。

### R4 并发闸

`getRuntime()` 与 `startEngine()` 各加 in-flight promise 保护，使并发调用**共用同一次构建 / 同一次 `ensureRunning()`**，杜绝双 spawn。
- 这是最小必要编排（一个模块级 promise 变量），**不是** JobRegistry / 任务句柄抽象 —— ADR-0037 决策 5 明确「TTS 安装/重启不进入任务句柄抽象」，本改动不得违反它。

### R5 失败路径的状态一致性

逐条核验并在必要处修复（审计已给出当前行为）：

| 路径 | 当前行为 | 要求 |
| --- | --- | --- |
| 引擎路径非法 | `resolveEnginePath()` 返回 null → 抛 `TtsError`，未 spawn | 保持（本就无泄漏） |
| spawn 成功但始终不上线 | 超时抛错，**child 未 kill、`spawned` 未清** | R3 修复 |
| VVM 安装中途失败 | `.part` 被清（`vvm-model-manager.ts:313-317`）；模型目录不可写时保留 staging；错误进 `installState.error`（`ttsService.ts:385-390`） | 保持（磁盘 staging 是刻意设计） |
| VVM 回滚 | quarantine + 重 spawn + `/speakers` 复检（`:414-447`） | 保持 |
| 引擎自行崩溃 | 无 `exit` 监听，`spawned` 陈旧 | R3 修复 |
| 错误后重启 | `startEngine` 在同一 manager 上重跑 `ensureRunning`，而 `spawned` 可能已陈旧 | R3 修复后自动一致 |
| 并发 `getRuntime` / `startEngine` | 双 spawn，第一个句柄丢失 | R4 修复 |
| renderer reload / 关窗时在合成中 | renderer abort fetch（`useTtsPlayer.ts:35,50`），服务端合成完成、写缓存，引擎未受影响 | 保持（无泄漏） |
| 后台下载中被退出打断 | `installState` 的 `.part` staging 可能残留（清理只在 catch 里跑，`ttsService.ts:349-391`） | 记入 §债务或按 R2 顺带清理，二选一并说明 |

### R6 文档同步

- `apps/desktop/AGENTS.md` §验证重点的 TTS 条目前有三条硬约束①②③，**必须补第④条**：退出 / 切 enginePath 时回收本进程启动的引擎，且用户自启的引擎绝不被杀。不写进去，下一个人会把它退回同步 `will-quit`。
- ADR-0037 加**带日期的修订注记**（只加不改正文，Q31 = a）：说明退出期回收是决策 5「spawn 身份」概念的自然延伸，以及为什么身份**只在会话内有效**。
- 追加素材到 `../09-30-arch-closure/closure-notes.md` §ADR-0039 素材 与 §债务。

## 非目标

- **不持久化 spawn 身份**（Q9 = a）：`spawned` 是进程内字段，应用崩溃/重启后丢失，此后仍在跑的孤儿与用户自启的引擎**无法区分**，按「绝不误杀」的硬约束只能永远不动它。持久化 pid 会引入 pid 复用误杀无辜进程的风险，代价大于收益。**本次修复只在单次会话内有效**——这条限制必须写进 ADR。
- 不动 CLI 的 spawn/不回收（Q12 = a，已记债）。
- 不修「端口被外部进程占用时 `ensureRunning` 可能把身份记在一个没在服务的 child 上」这一竞态（记债）。
- 不改 `TtsCache` / `VvmModelManager` / `VoicevoxEngineClient` 的资源模型（审计确认它们无需 teardown）。
- 不引入设置变更通知机制（今天没有，本次也不加；`enginePath` 变更继续惰性生效，只是生效时会正确停旧引擎）。
- 不改 TTS 的 UI 三态（`rolled_back` / `engine_broken` / `restart_required`）、不改 `/api/tts/*` 任何路由形状。

## Acceptance Criteria

- [ ] `ttsService` 导出幂等的 `shutdownTts()`，并被 `before-quit` 调用；等待硬上限 2s
- [ ] `getRuntime()` 替换 runtime 前 `await` 旧 manager 的 `stopEngine()`；停旧失败不阻塞新 runtime
- [ ] `getRuntime()` / `startEngine()` 有 in-flight 保护；并发调用只产生一次 spawn
- [ ] `engine-manager.ts` 超时分支 kill child 且清 `spawned`；child 有 `exit` 与 `error` 监听；`SpawnedChild.on` 为**可选**成员，既有测试替身不需修改即可通过
- [ ] `packages/tts/tests/engine-manager.test.ts` 既有 274 行全绿，且**新增**用例覆盖：①超时后 `wasSpawnedByUs()===false` 且 child 被 kill ②child 自行 exit 后 `wasSpawnedByUs()===false` ③「没 spawn 过不得动用户的引擎」仍然成立（回归保护）
- [ ] `pnpm typecheck` / `pnpm test` / `pnpm check:architecture` / `pnpm --filter @okashi/desktop build` 全绿
- [ ] **实机（`D:\VOICEVOX`）硬门禁**：
  - [ ] 应用内启动引擎 → 任务管理器确认 `run.exe` 存在 → **应用内退出**（关窗 / 退出应用按钮）→ 确认 `run.exe` **已消失**
  - [ ] 启动引擎 → 设置页改 `enginePath` 并保存 → 确认**旧引擎进程消失**、新路径引擎按需启动
  - [ ] **用户先自行启动 VOICEVOX** → 应用内使用 TTS → 应用退出 → 确认用户的 `run.exe` **仍然存活**（绝不误杀）
  - [ ] 把 `enginePath` 指向一个不存在/损坏的 exe → 触发启动 → 确认无孤儿进程、无 main 进程崩溃、UI 给出错误而非卡死
- [ ] `apps/desktop/AGENTS.md` TTS 条目已补第④条硬约束
- [ ] ADR-0037 修订注记已加（正文未改）
- [ ] 不回归 `apps/desktop/AGENTS.md` §验证重点 TTS 条既有的①②③与五项朗读回归

## Notes

- 决策依据见父任务 `../09-30-arch-closure/prd.md` §已决决策（Q9–Q12、Q31）。
- 与其它子任务**无耦合**，可独立并行；但它与子任务 1 都会碰 `apps/desktop/AGENTS.md`，文档实际落笔统一交给子任务 5（Q35 = a），本子任务只登记失效点。
