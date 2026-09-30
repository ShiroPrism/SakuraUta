# 技术设计 — TTS 引擎生命周期收口

## 1. 归属模型：为什么「会话内有效」是正确的边界

`wasSpawnedByUs()` 的真值是 `this.spawned !== null`（`engine-manager.ts:190-192`），一个**纯内存字段**。这带来一个无法在现有约束下解决的限制：

> 应用崩溃或被强杀后重启，那个仍在跑的孤儿引擎与用户自己启动的引擎**在信息上不可区分**。

可选方案与否决理由：

| 方案 | 否决理由 |
| --- | --- |
| 持久化 pid（pid 文件 / settings 里记一笔） | Windows 上 pid 会被系统复用；重启后按陈旧 pid 去 kill 有真实概率**杀掉一个无辜进程**，直接违反「绝不误杀用户引擎」这条最高优先约束 |
| 按 exe 路径匹配杀进程 | 用户自启的引擎与我们的引擎**路径完全相同**，无法区分；等于无差别杀 |
| 用端口占用反推归属 | 端口占用者可能是用户自启的引擎，同样无法区分 |
| **接受会话内语义**（采纳，Q9 = a） | 覆盖全部实际场景：正常退出、切 `enginePath`、spawn 失败、引擎自崩。只有「主进程被强杀」这一种情况留下孤儿，而那种情况下应用本身也没机会做任何清理 |

这条限制**必须写进 ADR-0037 的修订注记**——它属于「无背景会让未来读者困惑」的典型：有人会发现孤儿进程仍然存在，然后试图"修好"它，很可能选到 pid 持久化那条危险路径。

## 2. `before-quit` 闸门（R2）

现状：`apiServer.ts:373-386` 的 `shutdown()` 是**同步**的，挂在 `SIGINT` / `SIGTERM` / `app.on('will-quit')`。`stopEngine()` 是异步的（kill 后轮询 `/version` 直到离线，上限 10s）。`will-quit` 里不 `preventDefault()` 的话 Electron 会在 kill 中途直接退出。

**不改 `shutdown()` 的签名**（改异步会波及三条接线，且 `server.close()` / `analyzer.terminate()` / `closeReadOnlyDbs()` 本来就是同步语义）。改为在 `main/index.ts` 加一个独立的 `before-quit` 闸门：

```
let ttsShutdownDone = false

app.on('before-quit', (event) => {
  if (ttsShutdownDone) return                 // 第二次放行
  event.preventDefault()
  ttsShutdownDone = true
  withTimeout(shutdownTts(), TTS_SHUTDOWN_BUDGET_MS)   // 2000ms，硬上限
    .catch(() => {})                          // 失败也必须退出
    .finally(() => app.quit())                // 触发第二次 before-quit，此次放行
})
```

要点：
- `withTimeout` 必须在**超时后仍然 resolve**（不是 reject），否则 `finally` 语义会被 catch 吞掉但仍然要保证 `app.quit()` 被调用。
- `TTS_SHUTDOWN_BUDGET_MS = 2000` 定为常量并注明理由（引擎挂住时「关不掉」比留孤儿更糟）。它**小于** `stopEngine()` 自身的 10s 轮询上限，所以超时分支是真实可达的。
- 一次性标志 `ttsShutdownDone` 必须在 `preventDefault()` **之前**置位，否则重入会死循环。
- 放在 `main/index.ts` 合规：AGENTS 明确该文件负责「`app` 生命周期钩子」，实际逻辑在 `services/ttsService.ts`。

### dev 终端 Ctrl+C 的残留缺口

Ctrl+C 走 `SIGINT`，**不触发 `before-quit`**。而引擎是 `detached:true` + `unref()` 起的，不在终端的进程组里，所以 Ctrl+C 后它会存活。

处理：在 `apiServer` 既有的 `SIGINT` / `SIGTERM` 处理里追加一次 **best-effort** `shutdownTts()`（fire-and-forget，不阻塞既有同步 `shutdown()`），并在 ADR 注记里写明「信号路径不保证回收，因为进程可能在 kill 落地前退出；应用内退出是受保证的路径」。

⚠️ 实机验收必须以**应用内退出**为硬门禁，Ctrl+C 路径只作为观察项——否则会把一个已知且被记录的限制误判为失败。

## 3. `shutdownTts()` 的幂等契约

```
export async function shutdownTts(): Promise<void>
  // 读当前 runtime；无 runtime → 直接 return
  // await runtime.manager.stopEngine()   ← 对用户自启引擎返回 false，什么都不做
  // 清空 runtime 缓存引用，使二次调用不再重复 stop
  // 任何异常都吞掉并记日志（退出路径不得抛）
```

幂等是硬要求：`before-quit` 闸门、`SIGINT` best-effort、以及未来可能的 `will-quit` 都可能调它。`stopEngine()` 自身在 `spawned === null` 时返回 false（`engine-manager.ts:251`），所以二次调用天然安全；清空 runtime 引用是为了连 `stopEngine()` 的调用本身都不重复。

## 4. `getRuntime()` 的替换与并发闸（R1 + R4）

现状（`ttsService.ts:64-80`）：每次调用重读 `readTtsSettings()`，键 = 归一化 `enginePath`，不匹配则静默替换（`:72-79`）。

目标：

```
let runtime: TtsRuntime | null = null
let runtimeKey: string | null = null
let runtimeInflight: Promise<TtsRuntime> | null = null

async function getRuntime(): Promise<TtsRuntime> {
  const key = normalizeEnginePath(readTtsSettings().enginePath)
  if (runtime && runtimeKey === key) return runtime
  if (runtimeInflight) return runtimeInflight        // 并发共用同一次构建
  runtimeInflight = buildRuntime(key)
    .then(async (next) => {
      const prev = runtime
      runtime = next; runtimeKey = key
      if (prev && prev !== next) await stopQuietly(prev.manager)   // R1：先换后停，避免停旧期间的请求无处可去
      return next
    })
    .finally(() => { runtimeInflight = null })
  return runtimeInflight
}
```

设计取舍：
- **先换后停**（先赋值新 runtime 再停旧的），而不是先停后换。理由：`stopEngine()` 最长 10s，若先停后换，这 10s 内所有 TTS 请求都会拿到旧 runtime 或阻塞。先换后停让新请求立刻可用。
- `stopQuietly` 吞掉异常并记日志：**停旧引擎失败不得阻塞新 runtime**，否则一次引擎卡死会让 TTS 整体不可用。
- `startEngine()`（`:185-189`）同样需要 in-flight 保护：两个并发 `startEngine` 会在同一 manager 上跑两次 `ensureRunning()`，都探到离线 → 双 spawn → 第二个覆盖 `this.spawned`（`engine-manager.ts:225`）→ 第一个 child 句柄永久丢失。用一个模块级 `startInflight: Promise | null` 即可，**不是**任务句柄抽象（ADR-0037 决策 5 禁止 TTS 进入任务句柄抽象）。

## 5. `packages/tts` 的三处最小修复（R3）

### 5.1 超时分支

`engine-manager.ts:233-243` 的轮询超时（`:239-241`）改为：先 `this.spawned?.child.kill()`、`this.spawned = null`，**再**抛错。顺序很重要——先抛错会让清理代码不可达。

### 5.2 `exit` / `error` 监听与 `SpawnedChild` 接口

`SpawnedChild`（`:49-53`）当前是 `{pid, kill, unref}`。既有 274 行测试用 fake child 实现这个接口，**不能破坏它们**。因此：

```
interface SpawnedChild {
  pid: number | undefined
  kill(signal?: NodeJS.Signals | number): boolean
  unref(): void
  on?(event: 'exit' | 'error', listener: (...args: unknown[]) => void): unknown   // 新增，可选
}
```

spawn 之后（`:225-231` 设置 `spawned` 的同一处）：
```
child.on?.('exit', () => { if (this.spawned?.child === child) this.spawned = null })
child.on?.('error', () => { /* 吞掉；避免无人监听的异步 'error' 炸掉 main 进程 */ })
```

要点：
- `on?` 可选 ⇒ 既有 fake child 无需修改即通过（它们没有 `on`，可选链直接跳过）。
- `exit` 回调里必须比对 `this.spawned?.child === child`，否则一个迟到的旧 child 的 exit 事件会清掉**新** child 的身份。
- `error` 监听解决 `spawn()` 一个已消失的 exe 时的未捕获异常（`existsSync` 预检只是 TOCTOU 保护）。

### 5.3 不改的部分

`stopEngine()` 的语义（`:250-274`）**一字不改**——它对用户自启引擎返回 false 且不动手，是整套归属模型的安全基石，且已被 `engine-manager.test.ts:261-271` 钉住。

## 6. 新增测试

在 `packages/tts/tests/engine-manager.test.ts` 追加（沿用该文件既有的 fake child / fake fetch 手法）：

1. **超时清理**：让 `/version` 轮询始终失败 → `ensureRunning()` 抛错 → 断言 `fakeChild.kill` 被调用过、`wasSpawnedByUs() === false`。
2. **自崩清理**：spawn 成功后触发 fake child 的 `exit` 回调 → 断言 `wasSpawnedByUs() === false`；再 `stopEngine()` → 断言返回 `false` 且**没有**调用 `kill`。
3. **归属回归**（保护既有语义不被本次改动破坏）：`/version` 一开始就在线（`alreadyRunning`）→ 断言 `wasSpawnedByUs() === false`、`stopEngine()` 返回 `false`、`kill` 未被调用。
4. **迟到 exit 不误清新身份**：spawn child A → 触发 A 的 exit → spawn child B → 再触发 A 的 exit（迟到）→ 断言 `wasSpawnedByUs() === true`（B 的身份没被清掉）。

`ttsService` 的 runtime 替换与 `shutdownTts` 幂等：desktop 侧测试需要 Electron 环境，成本高。**改为靠实机验收清单覆盖**（prd.md §Acceptance Criteria 的实机四项），并在 ADR 注记里写明这个取舍。

## 7. 不做的事

- 不加设置变更事件机制（今天没有；`enginePath` 继续惰性生效，只是生效时正确停旧引擎）。
- 不动 `TtsCache` / `VvmModelManager` / `VoicevoxEngineClient`（审计确认无常驻资源）。
- 不改 `/api/tts/*` 任何路由形状、不改 UI 三态。
- 不引入 `--port` 参数或端口分配策略（引擎用自己的默认端口，这是既有行为；改它会波及 `DEFAULT_ENGINE_BASE_URL:23` 与所有健康检查）。
- 不修端口被外部进程占用时的身份误记竞态（记债）。

## 8. 回滚

三层改动可独立回滚：
- `packages/tts`（R3）：独立 commit，回滚只影响包内；desktop 侧调用不变（`stopEngine()` 签名未改）。
- `ttsService`（R1 + R4 + `shutdownTts`）：独立 commit。
- `main/index.ts` 的 `before-quit` 闸门（R2）：独立 commit，回滚后只是退出时不回收引擎（退回今天的行为），不会破坏任何功能。

⚠️ 回滚 R3 而保留 R1 是**安全**的（R1 只调既有的 `stopEngine()`）；回滚 R1 而保留 R3 也安全。两者无顺序依赖。
