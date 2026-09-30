# 执行计划 — TTS 引擎生命周期收口

**顺序声明**：本子任务是收口批次的第 3 项，与其它子任务**无耦合**，可独立执行。第 5 项（`09-30-docs-drift`）必须在本子任务之后执行。

**提交纪律**（design.md §8）：三层改动各一个 commit，每个 commit 自身可运行、可独立回滚。

⚠️ **改 `main/**` 或 preload 后必须重启 dev 应用**（`apps/desktop/AGENTS.md` §验证重点明列）。
⚠️ 改 `packages/tts` 源码后要在桌面端做运行时验证：**先 `pnpm build`**（包间解析走 `dist`，否则验的是旧行为）。

---

## 步骤 0 — 前置基线与实机取证

- [ ] 0.1 `git status` 干净；`pnpm typecheck && pnpm test && pnpm check:architecture && pnpm --filter @okashi/desktop build` 记录基线全绿
- [ ] 0.2 `pnpm test --filter @okashi/tts` 确认 `engine-manager.test.ts` 274 行基线全绿
- [ ] 0.3 **实机取证（收口前的孤儿证据）**：
      - 记录 `data/settings.json` 的 `tts.enginePath` 当前实值
      - 启动 `pnpm dev:desktop` → 设置页代启动引擎 → 任务管理器记录 `run.exe` 的 PID
      - 关闭应用 → **确认 PID 仍存活**（这就是要修的 bug，必须先亲眼看到它）
      - 手动结束该进程，清理干净
- [ ] 0.4 **用户自启基线**：手动启动 `D:\VOICEVOX` 的引擎 → 启动应用 → 用一次 TTS → 关闭应用 → 确认用户的 `run.exe` **仍存活**。记下这个 PID 作为「绝不误杀」的对照
- [ ] 0.5 核验 `apiServer.ts:367` 附近 `createServer` 与 `:373-386` `shutdown()` 的三条接线（`SIGINT` / `SIGTERM` / `will-quit`），确认改动点

**Review gate**：0.3 看不到孤儿进程就说明前提错了，停下来重新确认，不要照着计划改。

## 步骤 1 — `packages/tts` 三处修复（R3）

- [ ] 1.1 `engine-manager.ts:49-53`：`SpawnedChild` 增加**可选** `on?(event: 'exit' | 'error', listener)`
- [ ] 1.2 `engine-manager.ts:225-231` 设置 `spawned` 的同一处，挂 `exit` 监听（回调内**必须**比对 `this.spawned?.child === child`）与 `error` 监听（吞掉，防未捕获异常炸 main）
- [ ] 1.3 `engine-manager.ts:239-241` 超时分支：先 `kill()` + 清 `spawned`，**再**抛错（顺序不可颠倒）
- [ ] 1.4 **确认 `stopEngine():250-274` 一字未改**（`git diff` 逐行核对）——它是归属模型的安全基石
- [ ] 1.5 追加 design.md §6 的四条测试用例到 `packages/tts/tests/engine-manager.test.ts`
- [ ] 1.6 `pnpm test --filter @okashi/tts` 全绿（既有 274 行 + 新增用例）
- [ ] 1.7 `pnpm typecheck` 全绿
- [ ] 1.8 `pnpm build`（让 desktop 能解析到新的 `dist`）

**Commit**：`fix(tts): spawn 超时与引擎自崩不再留下悬空身份/孤儿进程`

## 步骤 2 — `ttsService` 的替换停旧 + 并发闸 + `shutdownTts`（R1 / R4 / R2 的服务层部分）

- [ ] 2.1 按 design.md §4 重写 `getRuntime():64-80`：in-flight promise + **先换后停** + `stopQuietly` 吞异常
- [ ] 2.2 `startEngine():185-189` 加模块级 `startInflight` 保护
- [ ] 2.3 新增导出 `shutdownTts(): Promise<void>`，按 design.md §3 的幂等契约实现（停完清空 runtime 引用；任何异常都吞掉记日志）
- [ ] 2.4 逐一核对 `getRuntime()` 的 8 个调用方（`getStatus:100`、`listVoices:128`、`speak:151`、`startEngine:186`、`startModelInstall:355`、`importModel:398`、`restartEngine:417`、`rollbackModel:470`）在 `getRuntime` 变成**可能 await 停旧引擎**之后仍然正确（尤其 `restartEngine:417` 与 `vvm-model-manager.restartEngine:384-447` 的 `spawnCycle` 不要形成双重 stop/start）
- [ ] 2.5 `pnpm typecheck && pnpm build`

**Commit**：`fix(desktop): TTS runtime 重建前回收旧引擎，并加并发闸防双 spawn`

## 步骤 3 — 退出闸门（R2）

- [ ] 3.1 `main/index.ts` 加 `before-quit` 闸门，严格按 design.md §2 的伪代码：一次性标志**先于** `preventDefault()` 置位；`withTimeout(..., 2000)` 超时后**仍 resolve**；`finally` 里 `app.quit()`
- [ ] 3.2 `TTS_SHUTDOWN_BUDGET_MS = 2000` 定为常量，注释写明「小于 stopEngine 自身的 10s 轮询上限；引擎挂住时『关不掉』比留孤儿更糟」
- [ ] 3.3 在 `apiServer.ts` 既有的 `SIGINT` / `SIGTERM` 处理里追加 best-effort `shutdownTts()`（fire-and-forget，**不阻塞**既有同步 `shutdown()`）
- [ ] 3.4 **确认 `apiServer.ts:373-386` 的 `shutdown()` 签名与既有七步顺序未变**（`git diff` 核对）
- [ ] 3.5 `pnpm typecheck && pnpm --filter @okashi/desktop build`
- [ ] 3.6 重启 dev 应用（改了 `main/**`）

**Commit**：`fix(desktop): 应用退出时回收本进程启动的 VOICEVOX 引擎`

## 步骤 4 — 实机验收（硬门禁）

全部在 `D:\VOICEVOX` 实机跑，每步都用任务管理器取 PID 证据，**不看 UI 图标**（`apps/desktop/AGENTS.md` 的判据纪律）。

- [ ] 4.1 **正常退出回收**：应用内代启动引擎（记下 PID）→ 应用内退出（关窗 / 退出应用按钮）→ 确认该 PID **已消失**
- [ ] 4.2 **切 enginePath 回收**：启动引擎（记 PID-A）→ 设置页改 `enginePath` 并保存 → 触发一次 TTS 让 `getRuntime()` 重建 → 确认 PID-A **已消失**、新路径引擎按需启动
- [ ] 4.3 **绝不误杀**：重复步骤 0.4 的用户自启场景 → 确认用户那个 PID **仍然存活**，且 `stopEngine()` 对它返回 false（可从日志确认）
- [ ] 4.4 **损坏路径**：把 `enginePath` 指向不存在的 exe → 触发启动 → 确认①无孤儿进程 ②main 进程**未崩溃**（R3 的 `error` 监听生效）③UI 给出错误而非卡死
- [ ] 4.5 **并发闸**：同时触发两次 `startEngine`（例如快速连点设置页的代启动按钮）→ 任务管理器确认**只有一个** `run.exe`
- [ ] 4.6 **dev Ctrl+C 观察项**：终端 Ctrl+C 退出 → 记录引擎是否存活。这是 design.md §2 记录的**已知残留缺口**，不作为失败判据，但要把实测结果写进 `closure-notes.md`
- [ ] 4.7 **不回归既有 TTS 行为**：跑 `apps/desktop/AGENTS.md` §验证重点 TTS 条的五项朗读回归 + 三条硬约束①②③（引擎离线时按钮置灰不隐藏、VVM 只补缺永不覆盖、清单按 core 版本匹配 tag + 重启健康检查失败自动回滚到 `data/tts-models/quarantine/`）
- [ ] 4.8 判据取 `paused` / `currentTime` / `interludeLaneId` / `/api/tts/status`

**Review gate**：4.1 / 4.2 / 4.3 任一条失败 → 不许前进。4.3 失败（误杀用户引擎）是**最高优先级事故**，立即 revert 步骤 2–3 并重新检查 `stopEngine()` 是否被改动过。

## 步骤 5 — 文档失效点与 ADR 素材登记（实际落笔交给子任务 5）

- [ ] 5.1 追加到 `../09-30-arch-closure/closure-notes.md` §文档失效点：
      - `apps/desktop/AGENTS.md` §验证重点 TTS 条 —— 需补**第④条硬约束**：退出 / 切 `enginePath` 时回收本进程启动的引擎，用户自启的绝不被杀；判据是任务管理器 PID，且**必须走应用内退出**（Ctrl+C 是已知残留缺口）
- [ ] 5.2 追加到 §ADR-0039 素材（同时作为 ADR-0037 修订注记的内容）：
      - 「本进程 spawn」身份**只在会话内有效**，以及为什么**不**持久化 pid（pid 复用会误杀无辜进程）—— design.md §1 的方案对比表整段搬进去
      - 退出用 `before-quit` + `preventDefault()` + 2s 硬上限，而不是把同步 `shutdown()` 改异步的理由
      - dev 终端 Ctrl+C 走 SIGINT 不触发 `before-quit`，是已知且被接受的残留缺口
      - `ttsService` 的 runtime 替换与 `shutdownTts` 幂等**不做单测**、改靠实机清单覆盖的取舍（design.md §6 末段）
      - 「先换后停」而不是「先停后换」的理由（design.md §4）
- [ ] 5.3 追加到 §债务：
      - CLI spawn VOICEVOX 后从不停止（`cli.ts:590`）—— 父任务 closure-notes 已记，补充步骤 4.6 的实测结果
      - 端口被外部进程占用时 `ensureRunning` 可能把 spawn 身份记在一个没在服务的 child 上
      - 后台模型下载被退出打断时 `.part` staging 可能残留（清理只在 catch 里跑，`ttsService.ts:349-391`）—— 若步骤 2.3 顺带清理了则改为记录「已顺带修复」

## 步骤 6 — 最终检查

- [ ] 6.1 `pnpm typecheck && pnpm test && pnpm check:architecture`
- [ ] 6.2 `pnpm --filter @okashi/desktop build`
- [ ] 6.3 `pnpm test --filter @okashi/tts`（含新增四条用例）
- [ ] 6.4 `grep -rn "arch-gate:allow-" apps/desktop/src packages/tts/src` 零命中
- [ ] 6.5 `git diff` 复核：`stopEngine()` 未改、`apiServer.shutdown()` 七步顺序未改、`/api/tts/*` 路由形状未改、UI 三态未改
- [ ] 6.6 prd.md §Acceptance Criteria 逐条勾选

## 回滚点

| 回滚点 | 动作 | 影响 |
| --- | --- | --- |
| 步骤 1 后测试红 | revert 步骤 1；desktop 侧未动，无影响 | 无 |
| 步骤 2 后 TTS 功能异常 | revert 步骤 2；步骤 1 的包内修复可保留（`stopEngine()` 签名未变） | 退出仍不回收引擎 |
| 步骤 3 后应用关不掉 | 先调小 `TTS_SHUTDOWN_BUDGET_MS` 试；无效则 revert 步骤 3 | 退回今天的行为 |
| **步骤 4.3 误杀用户引擎** | **立即 revert 步骤 2 + 3**，并核对 `stopEngine():250-274` 是否被意外改动 | 最高优先级 |
