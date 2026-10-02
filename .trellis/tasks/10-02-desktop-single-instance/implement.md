# Implement — 两层闸门落地

顺序按"先能测、再落地、最后实机"推进。**门禁必须在最后一次编辑之后重跑**（0.39.x 两批都记过这条）。

## S0 前置核对（已完成，勿重复）

- [x] `apps/desktop/src/**` grep `requestSingleInstanceLock|second-instance` = 零命中。
- [x] `indexTaskRunner.ts:50` 的 `currentTask` 是模块级 ⇒ 进程内互斥；`:63-74` 的"先取消 backfill/enrich 再启动 index/rebuild"语义要在本版保持不变。
- [x] `packages/indexer/src/index.ts` 五个公开写方法各自 `new Database`（`:270` / `:403` / `:533` / `:993` / `:1067`），且**方法之间无内部调用**（grep `this.(index|rebuild|upsert|backfillDurations|enrichTokens)\(` 零命中）⇒ 不需要重入语义。
- [x] 桌面端 `indexTaskRunner` 与 worker 的关系：`WORKER_URL = new URL('./indexWorker.js', import.meta.url)`，`cancel() = worker.terminate()` ⇒ worker 的 `finally` 不执行（§4.5 的由来）。
- [x] `main/index.ts` 的事件注册形状：`app.on('ready')` 在 :57、`window-all-closed` :74、`before-quit` :107、`activate` :119。

## S1 层 3 先行：`packages/indexer/src/writeLock.ts`（新）

1. `indexLockFilePath(dbPath)` = `${dbPath}.index.lock`（路径派生规则**只此一份**）。
2. `withIndexWriteLock(dbPath, mode, run)`：`wx` 创建 → 写 `{pid, threadId, mode, startedAt, holderLabel, nonce}` → 心跳（`HEARTBEAT_MS = 5000`，`fs.utimes`）→ `finally` 比对 `nonce` 后 unlink。
3. 冲突分支按 design §4.3：持有者 pid 已死 / 心跳陈旧（`STALE_MS = 15000`）/ 内容不可读 ⇒ 接管（bounded 3 次重试）；否则抛 `IndexWriteLockedError`（带 `holder`）。
4. `forceReleaseIndexLockForOwnProcess(dbPath)`：**仅当锁内 `pid === process.pid`** 才 unlink。
5. 从 `packages/indexer/src/index.ts` 导出错误类型与 `indexLockFilePath`（桌面端只取路径与强制释放两个动作，不复制协议）。

## S2 层 3 接线：五个写入口

- [x] `rebuild()` / `index()` / `upsert()` / `backfillDurations()` / `enrichTokens()` 各自的函数体包进 `withIndexWriteLock(this.dbPath, <mode>, …)`。
- [x] `StubIndexer` 不加锁（它是内存桩，不碰库）。
- [x] 不改这些方法内部的任何事务形状与顺序。

回滚点：S1 + S2 一个 commit（锁的实现与接线不可拆，拆开就是"有协议没人用"）。

## S3 取消路径（否则取消重建会被我们自己的尸体挡住）

- [x] **落地形状与本节原写法不同，且原写法是错的**：不在 `cancel()` 里、也不在"`done` settle 之后"，
  而是放进 `finish()`（由 worker 的 `exit` 事件触发 ⇒ 此刻 worker 确定已停，不存在"边写边放锁"的窗口），
  顺序为**先释放、后 settle**：抢占路径 `running.cancel(); await running.done` 之后新任务立刻取锁，
  而主线程与 worker 同 pid ⇒ settle 之后再迟到的 unlink 会命中**新任务刚写的锁**，跨进程互斥当场失效。
  现在 `await done` 的调用方看到的就是"锁已经没了"。非取消路径上 worker 自己的 `finally` 已释放 ⇒ 这里是空操作。
- [x] 复核 `:74-82` 的"index/rebuild 抢占 backfill/enrich"路径：被抢占方终止后新任务能立刻取锁。
- [x] **S3b（实测新增）**：`before-quit` 闸门必须**等**索引任务收口。原先 `will-quit` 里
  `void libraryIndexer.cancelIndexTasks()` 没人等 ⇒ 重建中途应用内退出后锁文件 STILL_THERE（实测）。
  并入既有 2s 预算后同一操作实测锁文件 GONE。常量/标志改名 `SHUTDOWN_GATE_BUDGET_MS` / `shutdownGateDone`。
  回归：AGENTS 的 TTS 四项第 ① 项重跑通过（代启动引擎 → 应用内退出 → `run.exe` 计数 0）。

## S4 CLI 侧错误出口

- [x] 索引族命令（`index` / `rebuild` / `backfill-durations` / `enrich-tokens`）捕获 `IndexWriteLockedError` ⇒ stderr 打「索引库正被持有：pid=… 任务=… 起始=…」并**非零退出**。
- [x] **不得**把它吞成"没有变更"或退出码 0。

## S5 层 1：Electron 单实例锁（`apps/desktop/src/main/index.ts`）

- [x] 在任何 `app.on('ready')` 注册**之前**取 `app.requestSingleInstanceLock()`。
- [x] 拿到 ⇒ 现有的四个事件注册照旧进 `else` 分支之外执行，并加 `app.on('second-instance')` → `getMainWindow()` 的 `isMinimized() → restore()` + `focus()`。
- [x] 拿不到 ⇒ `console.error` 一行原因 + `app.quit()`，且**一个 handler 都不注册**（loser 零副作用：不起 3001、不启监听、不碰库、不进 TTS 回收）。
- [x] 复核 `before-quit` 的 2s 硬上限路径不被 loser 触发第二遍。

## S6 `.gitignore`（锚定）

- [x] 加锁文件的忽略规则，**必须锚定**到该路径（本仓已两次被未锚定规则误伤）。
- [x] 复验双向：`git check-ignore -v data/okashi.sqlite.index.lock` 命中；同时 `git check-ignore -v` 抽查几个**不该被忽略**的既有文件仍不命中。

## S7 测试（AC3 的夹具用例）

`packages/indexer/tests/`（或根 `tests/check-index-write-lock.mjs`，判据：它是否长期维护）——全部用 `fs.mkdtemp` 临时目录，**不得**指向真实曲库根：

- [x] 取锁成功 → 锁文件存在且内容含 pid/mode/nonce。
- [x] 同一路径第二个持有者（不同 nonce 模拟另一进程）→ 抛 `IndexWriteLockedError` 且 `holder` 可读。
- [x] 心跳新鲜 + pid 不存在（伪造一个不存在的 pid）→ **立即接管**。
- [x] 心跳陈旧（`fs.utimes` 把 mtime 推早 60s）+ pid 存在 → 接管。
- [x] 锁内容写成坏 JSON → 按陈旧处理，能接管（R4）。
- [x] `forceReleaseIndexLockForOwnProcess`：pid 相符才删；不符**不许删**（防误删他人锁）。
- [x] `finally` 释放后锁文件消失；nonce 不相同时不误删。
- [x] **重复组基线**：同一夹具库上，单写者跑一次的 `(song_id, timestamp, original_text)` 重复组数 = 基线；两个 writer 并发（一个持锁、一个被拒）后重复组数**不增加**。

## S8 全量自动化门禁

```bash
pnpm typecheck
pnpm test                      # 改了 packages/*，必须跑
pnpm --filter @okashi/desktop build
pnpm check:renderer
pnpm check:architecture        # 五条 violations=0 exemptions=0，零新增豁免
pnpm check:app-shell
pnpm dev:cli -- search <词>     # 一次冒烟（根 AGENTS 对 packages 改动的要求）
npx prettier --check <改动文件> ; npx eslint <改动代码文件>   # 最后一次编辑之后
```

## S9 实机验收（dev 态三项 + CLI 并发拒绝，按已确认强度不做打包态）

⚠️ 全程只有一个实例：动手前 `netstat` 查 5173/3001/9222，已有实例就复用（这条防线本次失效过一次，但闸门落地前它仍是唯一保护）。

| # | 断言 | 取证 |
| --- | --- | --- |
| N1 | 第一实例在跑时启动第二个 ⇒ 第二实例**退出**、stderr 有拒绝原因、第一实例窗口聚焦、3001/9222 未断 | `Get-CimInstance Win32_Process -Filter "name='electron.exe'"` 看 PID 与 CommandLine 归属（**不盲杀 electron.exe**）；第二实例用 `pnpm --filter @okashi/desktop build` 后的 `electron apps/desktop` 起（同一 userData），只看退出与 stderr，不看它渲染出的空白页 |
| N2 | 桌面端索引任务进行中敲 `pnpm dev:cli -- index` ⇒ 明确拒绝且带持有者 pid/mode | CLI stderr 原文 |
| N3 | 一次增量索引 + 一次重建成功，结束后 `data/okashi.sqlite.index.lock` **不存在** | 文件存在性 + 只读 SQL 行数 |
| N4 | **实测取消重建**：取消后**立刻**再点重建 ⇒ 不再拿不到锁（验证 S3） | 实机点按 + 锁文件状态 |
| N5 | 强杀持有者进程 ⇒ 心跳陈旧/pid 判定后可正常再起（AC2） | 只在**已确认无其它实例**时用 `Stop-Process` 指定 PID（先 CommandLine 核实归属本仓） |
| N6 | 索引库数字未再漂移：`song_lyrics` 103,072、重复组 2、`lyric_tokens` 549,926、重复组 0、`song_state` 1850 | 只读 SQL |
| N7 | 一次性探针全部删除、无验证残留 | `git status --short` |

## S10 规范与文档同步

- `docs/adr/0038-architecture-convergence.md`：**追加带日期的修订注记**到决策 1 —— "同一时刻至多一个任务"原来只覆盖单进程；现补跨进程那一层与落点（`@okashi/indexer`），并写明 ADR-0038 边界 2 的「桌面端 `new Database` 只在 `indexDb.ts`」不被本改动违反。正文散文不改；`git diff --numstat docs/adr/` 删除列只允许出现被改的状态行。
- 根 `AGENTS.md`：核心边界的第 1 条（索引族）补一句跨进程互斥；验证要求里"改索引族或 worker"那条的**打包态**要求保持不变（本版的 dev 态强度只针对本任务自身的验收范围，不放宽全局纪律）。
- `apps/desktop/AGENTS.md`：新增/扩写一条回归 bullet（两层闸门各挡什么、取消后必须能立刻重试、判据取 PID 不看包装进程）。
- `change-log/0.39.2.md`：行为变化（第二实例不再半死；CLI 撞库被明确拒绝）+ 验证记录 + 明确不做。
- `CONTEXT.md` / `docs/glossary.md`：若"实例"或"索引族"词条需要，加**跨进程**这一限定；不新增重复词条。

## S11 提交与归档

按仓库纪律分 commit，**不 push**：

1. `feat(indexer): 索引库文件级跨进程写锁` （S1 + S2 + S7）
2. `fix(desktop): 取消索引后强制释放自有锁` （S3）
3. `fix(cli): 索引族锁冲突明确拒绝并给出持有者` （S4）
4. `feat(desktop): Electron 单实例锁 —— 第二实例零副作用退出` （S5）
5. `chore: 忽略索引库锁文件` （S6，单独一个 commit，便于 `git check-ignore` 追溯）
6. `docs(adr): ADR-0038 决策 1 跨进程修订注记 + AGENTS + change-log 0.39.2`
7. `chore(trellis)`：本卡规划与验收回填 → 归档（移动单独成 commit）

## 执行中的硬提醒

- 锁协议**只能有一份实现**（`writeLock.ts`）；桌面端与 CLI 都不许再写自己的判断分支。
- 不要为了让 dev 方便而加 `--force` / `--multiple`。
- 不要顺手"统一" `indexDb.ts` 与 indexer 的连接管理（那是另一件事，且 ADR-0038 边界 2 有它自己的理由）。
- 拿不准的地方**报告里写存疑**，不要静默降级为"看起来能用"。
