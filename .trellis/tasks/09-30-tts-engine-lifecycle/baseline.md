# 执行基线 — TTS 引擎生命周期收口（实现代理，2026-09-30）

代码改动已全部落地并通过自动化验证。**步骤 4（实机 VOICEVOX 验证）刻意未做**，由主会话按本文件 §四 执行。未 commit（按要求留给主会话审 diff）。

## 一、改动清单（按 design.md §8 的三个可独立回滚边界）

### Commit 1 — `packages/tts`（R3 三处最小修复）

- `packages/tts/src/engine-manager.ts`
  - `SpawnedChild` 新增**可选**成员 `on?(event: 'exit' | 'error', listener: (...args: unknown[]) => void): unknown`（既有 fake child 无 `on`，调用处一律 `child.on?.(...)` 可选链跳过，274 行既有测试零修改通过）。
  - `ensureRunning()` spawn 后挂两个监听：`exit` → **比对 `this.spawned?.child === child` 后**才清身份（迟到的旧 child exit 不误清新 child）；`error` → 吞掉（防 spawn 已消失 exe 的异步 `'error'` 炸 main 进程）。
  - 轮询超时分支：**先** `child.kill()`（try/catch 包裹）+ 身份比对清 `spawned`，**再**抛 `TtsError('engine_offline')`。
  - ⚠️ `stopEngine()` **一字未改**（git diff 核对过，见 §三）。
- `packages/tts/tests/engine-manager.test.ts` — 追加 §二 的 4 条用例 + `eventfulFakeChild` 测试帮手；文件头 doc 补一行覆盖说明。

### Commit 2 — `apps/desktop/src/main/services/ttsService.ts`（R1 / R4 / R2 服务层）

- `getRuntime()`：新增模块级 `runtimeInflight` 并发闸；重建走 `buildRuntime()`，**先换后停**（先 `runtime = next` 再 `stopQuietly(prev.manager)`），`stopQuietly` 吞异常记日志（停旧失败不阻塞新装配）。
- `startEngine()`：新增模块级 `startInflight` 并发闸，并发调用共用同一次 `ensureRunning()`，杜绝双 spawn。
- 新增导出 `shutdownTts(): Promise<void>`：**幂等**（先摘 `runtime` 引用再 `stopEngine()`，重复/并发调用直接空转）；任何异常吞掉记日志；用户自启引擎由 `stopEngine()` 返回 false 天然不动。
- 8 个 `getRuntime()` 调用方逐一核对过：`restartEngine` → `vvm.restartEngine(rt.manager)` 的 `spawnCycle` 只作用于**当前** manager，`getRuntime` 命中缓存时不触发任何 stop/start，无双重 stop/start。

### Commit 3 — 退出闸门（R2）

- `apps/desktop/src/main/index.ts`：`TTS_SHUTDOWN_BUDGET_MS = 2000` 常量（注明 < stopEngine 自身 10s 上限、"关不掉比留孤儿更糟"）；`withTimeout()`（**超时仍 resolve**）；`before-quit` 闸门（一次性标志 `ttsShutdownDone` **先于** `preventDefault()` 置位，`finally` 里 `app.quit()`）。
- `apps/desktop/src/main/server/apiServer.ts`：**只改信号接线**——新增 `shutdownOnSignal`（`void ttsService.shutdownTts()` fire-and-forget 后调既有 `shutdown()`），`SIGINT`/`SIGTERM` 改挂它；`will-quit` 仍挂原 `shutdown`。`shutdown()` 签名与七步顺序零改动（见 §三）。

## 二、新增 4 条测试用例（engine-manager.test.ts）

| 用例名 | 断言 |
| --- | --- |
| 启动超时：kill 刚 spawn 的 child 并清空身份（不留孤儿、不说谎） | `ensureRunning()` 抛 `engine_offline`/超时；`child.killCalls >= 1`；`wasSpawnedByUs() === false`；`getSpawnedInfo() === null` |
| 引擎自崩：exit 监听清身份，随后 stopEngine 返回 false 且不再 kill | spawn 后 `wasSpawnedByUs() === true`；`emit('exit')` 后 `=== false`；`stopEngine()` 返回 false 且 `killCalls` 不增 |
| 归属回归：用户自启引擎（alreadyRunning）→ 不记身份、stopEngine 返回 false 且不 kill | `alreadyRunning === true`；`wasSpawnedByUs() === false`；`stopEngine() === false`；`killCalls === 0` |
| 迟到 exit 不误清新身份：旧 child 的 exit 不影响之后重新 spawn 的归属 | A exit 后身份清空；重 spawn B 后 `wasSpawnedByUs() === true` 且 `pid === B.pid`；再 `A.emit('exit')` 后仍为 true / B.pid |

## 三、自动化验证结果（全部实测）

| 命令 | 结果 |
| --- | --- |
| `pnpm --filter @okashi/tts test` | ✅ 59 tests：58 pass / 1 skip（真引擎冒烟，既有 skip）/ 0 fail；新增 4 条全绿 |
| `pnpm typecheck` | ✅ 全部包 + desktop 零 error |
| `pnpm test` | ✅ exit 0 |
| `pnpm dev:cli -- search 可愛い` | ✅ 冒烟正常出结果（packages/* 改动要求） |
| `pnpm build` | ✅ exit 0（desktop 已能解析新 `packages/tts/dist`） |
| `pnpm --filter @okashi/desktop build` | ✅ exit 0 |
| `pnpm check:architecture` | ✅ 8/8 pass，四条门禁 violations=0 exemptions=0 |
| `grep -rn "arch-gate:allow-" apps/desktop/src packages/*/src` | ✅ 零命中 |
| `pnpm check:renderer` | ✅ 35/35 pass |
| `git diff packages/tts/src/engine-manager.ts` | ✅ 删除行只有 1 行（`SpawnedChild` doc 注释「这三个成员」→「这几个成员」）；`stopEngine()` 未动 |
| `git diff apps/desktop/src/main/server/apiServer.ts` | ✅ 唯一改动是 SIGINT/SIGTERM 接线；`shutdown()` 签名与七步顺序未变 |

## 四、步骤 4 实机验证操作手册（主会话执行；判据 = 任务管理器 PID，不看 UI 图标）

本机现状：`data/settings.json` 的 `tts.enginePath = "D:\\VOICEVOX\\vv-engine\\run.exe"`（真实引擎在位）。

**通用工具命令**（Git Bash）：

```bash
# 取所有 run.exe 的 PID（VOICEVOX 引擎进程名）
tasklist /FI "IMAGENAME eq run.exe" /FO CSV
# 确认某 PID 已消失
tasklist /FI "PID eq <pid>" /FO CSV        # 输出「没有运行的任务匹配指定标准」= 已消失
# TTS 状态（state/spawnedByUs/enginePath）
curl -s http://127.0.0.1:3001/api/tts/status
# 应用内代启动引擎（触发 spawn；这就是要观察的启动入口，等价于设置页「代启动」按钮）
curl -s -X POST http://127.0.0.1:3001/api/tts/engine/start
# 改 enginePath（patch 语义，任意子集）
curl -s -X POST http://127.0.0.1:3001/api/settings/tts -H "Content-Type: application/json" -d '{"enginePath":"<新值>"}'
```

**「应用内退出」的正确触发方式**（⚠️ 不得用 taskkill 杀 Electron —— 那走的是"主进程被强杀"路径，恰是设计上不保证回收的唯一场景，验不出闸门）：
- 首选：点外壳标题栏右侧「退出应用」按钮（`aria-label="退出应用"`），或直接关窗（`window-all-closed → app.quit()`）。两者都会触发 `before-quit` 闸门。
- dev 实例可用 CDP（`127.0.0.1:9222`）对页面 target 发 `Target.closeTarget` 关窗，等效应用内退出。

### 4.1 正常退出回收

1. `pnpm dev:desktop`（或打包产物）启动应用。
2. `curl -s -X POST http://127.0.0.1:3001/api/tts/engine/start`；等 `GET /api/tts/status` 返回 `state:"online"` 且 `spawnedByUs:true`。
3. `tasklist /FI "IMAGENAME eq run.exe" /FO CSV` 记下 PID-A。
4. **应用内退出**（见上）。等窗口消失后 ≤5s 再查：PID-A **必须已消失**。

### 4.2 切 enginePath 回收

1. 启动应用 + 代启动引擎，记 PID-A（同 4.1 步 1–3）。
2. `POST /api/settings/tts` 把 `enginePath` 改成**另一个**有效引擎路径；若只有这一个引擎，可先改成 `""`（自动探测）——键变了就会触发重建。
3. `curl -s http://127.0.0.1:3001/api/tts/status`（任意 TTS API 都会让 `getRuntime()` 惰性重建）。
4. 查 PID-A **必须已消失**；此后按需（再点代启动/朗读）新路径引擎才启动，新 PID ≠ PID-A。
5. 验完把 `enginePath` 改回 `D:\\VOICEVOX\\vv-engine\\run.exe`。

### 4.3 绝不误杀（最高优先级；失败 = 事故，立即 revert Commit 2+3）

1. **先手动**双击 `D:\VOICEVOX\vv-engine\run.exe`（或启动 VOICEVOX 编辑器）自启引擎，`tasklist` 记下 PID-U。
2. 启动应用 → `GET /api/tts/status`：应为 `state:"online"`、**`spawnedByUs:false`**（在线短路，不记身份）。
3. 用一次 TTS：`curl -s -X POST http://127.0.0.1:3001/api/tts/speak -H "Content-Type: application/json" -d '{"text":"こんにちは","kind":"word"}' -o test.wav`（能拿到 wav 即可）。
4. **应用内退出**。等 5s 后查 PID-U：**必须仍然存活**（`stopEngine()` 对它返回 false、不动手；dev 终端可见 `[tts]` 日志无异常）。
5. 验完手动结束 PID-U（`taskkill /PID <PID-U> /F`——只允许杀**这个你自己启动的**对照进程）。

### 4.4 损坏路径

1. `POST /api/settings/tts` 把 `enginePath` 改成 `D:\VOICEVOX\vv-engine\run-does-not-exist.exe`。
2. `curl -s -X POST http://127.0.0.1:3001/api/tts/engine/start`。
3. 断言：① 响应是错误（`engine_offline`，手填无效会落注册表/默认路径探测；若默认路径也无引擎则「未找到 VOICEVOX 引擎安装」文案）而不是挂死；② **main 进程未崩溃**（`GET /api/info` 仍 200，dev 终端无未捕获异常——R3 的 `error` 监听生效点）；③ `tasklist` 无新增 `run.exe` 孤儿。
4. ⚠️ 注意：手填无效时 `resolveEnginePath()` 会**继续向后探测**注册表/默认路径（既有设计），本机默认路径若命中真引擎会把它拉起来——判定「无孤儿」时以「应用退出后不残留」为准。验完改回真实路径。

### 4.5 并发闸

1. 引擎离线状态下，**同时**发两个代启动：`curl -s -X POST http://127.0.0.1:3001/api/tts/engine/start & curl -s -X POST http://127.0.0.1:3001/api/tts/engine/start & wait`（或在设置页快速连点「代启动」）。
2. `tasklist /FI "IMAGENAME eq run.exe" /FO CSV`：**只允许一个** run.exe（且 `GET /api/tts/status` 的 `spawnedByUs:true`）。
3. 应用内退出，确认该 PID 消失。

### 4.6 dev Ctrl+C 观察项（非失败判据）

1. `pnpm dev:desktop` + 代启动引擎，记 PID。
2. 在 dev 终端按 Ctrl+C（走 SIGINT，**不触发 before-quit**；`shutdownOnSignal` 里的 `shutdownTts()` 是 best-effort，进程可能在 kill 落地前退出）。
3. 记录 run.exe 是否存活 → 结果写进 `../09-30-arch-closure/closure-notes.md` §债务（CLI 条目旁）。存活 ≠ 失败，这是 design.md §2 记录的已知缺口。

### 4.7 既有 TTS 行为不回归

跑 `apps/desktop/AGENTS.md` §验证重点 TTS 条：五项朗读回归（①弹窗开着点朗读→结束仍暂停关窗才恢复 ②整句朗读播完自动恢复/同 key 停止/异 key 切换 ③手动暂停后词卡朗读→关窗仍暂停 ④切歌/关面板/切页签→`tts.abandon()` 无残留 ⑤单词合成文本 = token reading 假名）+ 音量同源/语速独立 + 三条硬约束（①离线按钮置灰不隐藏、设置页可代启动 ②VVM 只补缺永不覆盖、导入/安装后必须重启引擎 ③清单按 core 版本匹配 tag、重启做 /speakers 健康检查失败自动回滚 quarantine）。判据取 `paused`/`currentTime`/`interludeLaneId`/`/api/tts/status`。

## 五、已知边界与留给主会话的注意项

- **改了 `main/**`**：实机验证前必须重启 dev 应用（`apps/desktop/AGENTS.md` 纪律）。`pnpm build` 已跑过，dist 是新的。
- **会话内语义**：主进程被强杀（taskkill Electron / 崩溃）后重启，遗留孤儿与用户自启引擎不可区分，设计上永远不动它（Q9=a，不持久化 pid）。
- 极端竞态（记录即可，不阻塞验收）：`shutdownTts()` 与 in-flight 的 `getRuntime()` 重建并发时，重建完成后会复活 `runtime` 引用；退出场景下 HTTP server 已关，实际不可达。
- 步骤 5（文档失效点 / ADR 素材登记）已追加到 `../09-30-arch-closure/closure-notes.md`；AGENTS/ADR 实际落笔归子任务 5。
