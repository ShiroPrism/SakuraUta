# Design — 两层闸门：Electron 单实例锁 + 索引库文件级跨进程写锁

## 1. 边界

| 文件 | 改什么 |
| --- | --- |
| `apps/desktop/src/main/index.ts` | 层 1：`app.requestSingleInstanceLock()`，拿不到锁的一方**零副作用**退出 |
| `packages/indexer/src/writeLock.ts`（新） | 层 2：锁文件协议的**唯一一份**实现（acquire / release / 路径派生 / pid 存活判定） |
| `packages/indexer/src/index.ts` | 五个公开写入口（`rebuild` / `index` / `upsert` / `backfillDurations` / `enrichTokens`）各自包一层锁 |
| `apps/desktop/src/main/services/indexTaskRunner.ts` | `cancel()` 终止 worker 后**同 pid 强制释放**（否则取消后要等本进程退出才能重试 —— 锁显示的还是我们自己的 pid） |
| `packages/cli`（索引族命令入口） | 锁冲突错误打到 stderr 并非零退出，**不吞成"没变更"** |
| `.gitignore` | 锁文件不进仓（**锚定规则**，见 §5.4） |
| `tests/check-index-write-lock.mjs` 或 `packages/indexer/tests/` | AC3 的夹具并发用例（临时目录，环境无关） |

**零改动**（刻意）：`packages/search`、召回编排与 golden、索引库 schema、`preload.ts`、renderer 的业务调用面、四个消费者 composable。

## 2. 三层各挡什么（别混为一谈）

| 层 | 位置 | 挡住的组合 | 现有/新增 |
| --- | --- | --- | --- |
| 进程内任务互斥 | `indexTaskRunner.ts:50` 的 `currentTask` | 同一桌面端实例里"两个索引任务" | 既有，**保留** |
| 单实例锁 | `main/index.ts`（Electron） | 第二个桌面端实例（含端口半死） | 新增 |
| 索引库写锁 | `@okashi/indexer`（锁文件） | 桌面端 vs CLI、dev vs 打包态、任意两个共库进程 | 新增 |

层 2 与层 3 不是冗余：层 2 挡的是"同一份 userData 再开一个壳"，层 3 挡的是"不同的壳共享同一个 `.sqlite`"。只留层 2 ⇒ CLI 无保护（我 2026-10-03 跑 rebuild 时踩的就是这条）。

**为什么层 3 落在 `@okashi/indexer`**：CLI 不 import 桌面端代码，而 `packages/indexer/src/index.ts` 有 5 处自己的 `new Database`（`:270` / `:403` / `:533` / `:993` / `:1067`，正好一一对应五个公开写方法）。放在 `indexDb.ts` 只能挡桌面端 —— 这是 prd R5 上一轮写错、本轮已更正的地方。ADR-0038 边界 2 约束的是「`apps/desktop/src/main/**` 内 `new Database` 只允许出现在 `indexDb.ts`」，indexer 持有自己的连接不在其管辖范围，**不违反**；但要在 ADR-0038 决策 1 补一句跨进程那层，避免"同一时刻至多一个任务"继续被读成进程内。

## 3. 层 1：Electron 单实例锁

在任何 `app.on('ready')` 注册之前（模块顶层）取锁：

- 拿到锁 ⇒ 正常注册 `ready` / `window-all-closed` / `before-quit` / `activate`，并注册 `second-instance` → `getMainWindow()` 的 `isMinimized() → restore()` + `focus()`。
- 拿不到 ⇒ `console.error` 打一行带原因与持有者提示（聚焦/退出由已有实例负责）→ `app.quit()`，并且**不注册任何 handler**（关键：loser 不起 3001 的 API 服务、不启目录监听、不碰索引库、不进 `before-quit` 的 TTS 回收）。

**为什么"不注册"比"注册后早退"更对**：本次事故的形态就是"该退的没退干净、该起的还起着"。loser 的副作用集合必须是空集，而不是一串 early-return。

**与 TTS 退出闸门的关系**（`main/index.ts:107` 的 `before-quit`，2s 硬上限）：loser 没 spawn 过引擎，走 `app.quit()` 时 `stopEngine()` 对"非本进程 spawn"返回 false 且不动手 ⇒ 不会误杀用户自启的引擎（ADR-0037 的既有保证）。

**不给 dev 留逃生门**：`--multiple` 之类开关等于为本仓唯一的开发辅助场景保留第二条实现路径，违反根 AGENTS 的环境定位纪律。需要"再看一个实例"时复用已有实例。

**副作用（期望内的）**：dev 与打包态共用同一份 userData ⇒ 打包态会被 dev 拒（反之亦然）。这正是 R2 想表达的事：它们本来就共用同一个索引库。

## 4. 层 3：索引库写锁（锁文件协议）

### 4.1 路径

`indexLockFilePath(dbPath)` = `${dbPath}.index.lock` —— 按**库文件**派生 ⇒ 天然满足 R2（换 userData、换端口、换 cwd 都指向同一把锁），且 `dbPath` 本身只有 `resolveWorkspacePaths` / `workspaceConfig` 一份真相（R6）。

### 4.2 持有内容（一次性写入后关闭句柄）

```
{ pid, threadId, mode, startedAt, holderLabel, nonce }
```

`mode` = `rebuild` / `index` / `upsert` / `backfill-durations` / `enrich-tokens`（拒绝消息要能报出"谁在干什么"）；`nonce` 是本次持有期的随机指纹，**只有 nonce 相符才允许删除**（防止"我以为锁是我的"而删掉别人的）。

### 4.3 acquire

1. **原子创建**：先把内容写进同目录唯一命名的临时文件，再 `fs.link(temp, lockPath)` —— `link` 的语义是
   "目标已存在则 `EEXIST`"，且新链接一旦可见内容就是完整的。⚠️ **不能**用 `open('wx')` 之后再
   `writeFile`：那会留下"锁文件存在但内容为空"的窗口，而后人读不出内容时只能按垃圾接管
   ⇒ 两个进程同时自认为持有者，锁当场失效。（这条是复核时补的，测试里用"锁一可见即完整"钉住。）
2. `EEXIST` ⇒ 读内容，判定**只有一条**：
   - 持有者进程**还活着**（`process.kill(pid, 0)` 成功，`EPERM` 也算活着）⇒ 抛 `IndexWriteLockedError`，
     `holder` 带 pid / mode / startedAt，消息里附**锁路径**（"活着但卡死"时唯一的人工出口）。
   - 持有者进程**已不存在**（`ESRCH`）⇒ 立即 `unlink` 后重试（bounded 3 次）。
   - 内容读不出 / JSON 坏 ⇒ 视为垃圾接管（原子创建保证了"活着的人一定写得出完整内容"，
     所以读不出只可能是半写残留或外部塞坏的东西）⇒ 坏锁永不挡路（R4）。
3. **不做同进程重入**：五个写方法彼此不调用（已 grep 核实无 `this.index()` 之类的内部嵌套），所以正常序列里不存在自锁；真出现嵌套时**让它响亮地失败**，比留一条"反正会重入"的暗道好。

### 4.4 释放

- `finally`：读回内容比对 `nonce` → 相符才 `unlink`（中途被接管说明"已经不是我的锁了"）。删不掉时**出声**。
- **没有心跳**。这是本版推翻原设计的第 2 处，理由见 §4.4.1。

#### 4.4.1 为什么删掉「心跳陈旧即接管」（实测推翻，别改回去）

原设计（用户 2026-10-03 采纳的形状）是 `O_EXCL + pid + 心跳`，接管条件三条：pid 已死 / 心跳陈旧 / 内容读不出。
问题出在 `better-sqlite3` 是**同步** API：心跳 `setInterval` 与 `run()` 排在**同一条线程**上，
持有者跑长事务期间一个心跳都发不出去。真实库副本上量到的最坏同步块：

| 段 | 耗时 |
| --- | --- |
| `DELETE FROM lyric_tokens`（549,926 行 + FTS 触发器） | **3.87s** |
| `DELETE FROM song_lyrics`（103,072 行） | 0.42s |
| 其余 + begin/rollback | ~0 |
| **整段同步块（一个心跳都发不出去）** | **4.29s** |

而当时取的心跳间隔是 5s、陈旧阈值 15s ⇒ 4.29s 已经吃掉 3/4 拍，余量只有 3.5 倍，且 enrich/backfill 的音频解码段**未量**。
真正致命的是**方向**：陈旧判定是 fail-**unsafe** 的 —— 持有者正在干活时，第二个进程可以"合法地"接管，
双写窗口重新打开；而本次事故里第一个持有者始终**活着**，pid 判据会直接拒绝第二个实例（正确），
陈旧判据则可能在 rebuild 中途放行（错误）。

- **pid 是唯一可靠的存活信号**：本进程活着时别的进程不可能持有我们的 pid；唯一出错的形态是"死者的 pid 被
  别的进程复用"，那只让我们**过度拒绝**（安全方向），绝不会误放行。
- 代价（明确接受）：一个「活着但永久卡死」的持有者会一直占锁，需要人工确认进程已结束后删锁文件；
  拒绝消息给出 pid / 任务 / 起始时间 / 锁路径，正是判断所需的信息。
- 顺带的好处：崩溃 / 强杀后是**立即**接管（夹具实测 86ms），不再白等 15 秒。

⇒ 原 prd 里"心跳 + 陈旧接管"的形状已被此节取代，用户 2026-10-03 在本条被提出后当场改选「只用 pid 存活判定」。

### 4.5 worker 被终止时的强制释放（否则取消重建会被我们自己的尸体挡住）

`indexTaskRunner.cancel()` = `worker.terminate()` ⇒ worker 内的 `finally` **不会执行**，锁留在原地。删掉心跳之后**没有"等它陈旧"这条兜底路径**了：pid 存活判据只会把这把锁读成"我们还活着"，于是"取消后立刻重试"永远失败。主线程与 worker **共用同一个 `process.pid`**，因此：

- 暴露 `forceReleaseIndexLockForOwnProcess(dbPath)`：**仅当锁内容里的 `pid === process.pid` 才允许 unlink**。
- `cancel()` 在 `done` settle 之后调用它。

安全性：只要本进程活着，别的进程不可能持有我们的 pid ⇒ "同 pid"就是"我们自己"，不存在误删他人锁的路径。反过来，若死者的 pid 已被别的进程复用，我们会**拒绝**走这条快路径 —— 方向同样是安全的（宁可不动，绝不误删别人的锁）。

### 4.6 错误传播走既有通道（R6）

- `@okashi/indexer` 抛 `IndexWriteLockedError`（形状与 `@okashi/search` 的 `SearchQueryError` 同理：**不得被吞成空结果/无变更**）。
- 桌面端：worker 把它转成既有的任务失败结果（`{ ok: false, error }`）→ 现有的进度/错误展示面呈现，**不新增 UI 面**。
- CLI：stderr 打持有者信息并**非零退出**。

### 4.7 落地时新增的两条（原设计没写到，实测逼出来的）

① **创建必须原子带内容**（改为"同目录唯一命名临时文件 + `link()`"）。
原 §4.3 第 1 步写的是 `fs.open(path,'wx')` 成功后再写内容 —— 那会留下一个"锁文件存在但内容为空"的窗口。
而 §4.3 第 2 步对"读不出内容"的处置是**按垃圾接管**（这条本身是对的：坏锁不该永久挡路）。
两条合起来 = **两个进程可以同时自认为持有者**，锁当场失效。`link()` 的语义是"目标已存在则 `EEXIST`"，
且新链接一旦可见内容就完整，窗口消失。测试用"锁一可见内容即完整、后人只能被拒"钉住。

② **干净退出必须等索引任务收口**（新增 AC5b）。
`main/server/apiServer.ts` 的 `shutdown()` 里是 `void libraryIndexer.cancelIndexTasks()`，
挂在 `will-quit` —— 没人等它，进程在 `worker.terminate()` 落地前就退了 ⇒ 锁留在原地。
实测：重建中途应用内退出 → electron 进程 0，锁文件 **STILL_THERE**。
它并不挡路（后一个进程按"pid 已不存在"立即接管），但"干净退出留垃圾"这件事不该成立。
解法是复用**已经存在**的 `before-quit` 闸门（它本来就在 `preventDefault` 等 VOICEVOX 回收，2s 预算），
把 `cancelIndexTasks()` 并进去一起等；`Promise.allSettled` ⇒ 任一件失败都不影响另一件的收口。
顺带把 `TTS_SHUTDOWN_BUDGET_MS` / `ttsShutdownDone` 改名为 `SHUTDOWN_GATE_*` / `shutdownGateDone`，
因为它现在管两件事，沿用旧名就是一句假话。
回归：改完之后 AGENTS 的 TTS 四项第 ① 项重跑通过（代启动引擎 PID 37320 → 应用内退出 → `run.exe` 计数 0）。

## 5. 兼容性与工程细节

1. **不碰 schema** ⇒ 不需要重建索引；AC8 因此成立。
2. **不改 `indexDb.ts` 的三态连接**：桌面端短写入路径不受影响（索引任务写锁只包在 indexer 的公开方法上，`openIndexWrite` 的其它使用者不排队）。
3. **CLI 与桌面端同源**：两边都经 `@okashi/indexer`，因此"桌面端在索引 + CLI 抢"与"两个 CLI 抢"是同一条代码路径（AC3 的夹具用例覆盖后者，AC4 的实机覆盖前者）。
4. **`.gitignore` 必须锚定**：新增的 `data/okashi.sqlite.index.lock` 属运行时产物、不进仓。⚠️ 本仓已两次被**未锚定**规则误伤（`.trellis/`、`renderer/data/`），所以规则要写成锚定形式并在加完后用 `git check-ignore -v` 复验"该忽略的被忽略、不该忽略的没被吞"。
5. **回滚点**：层 1 与层 3 各自独立 commit，可单独 revert；层 3 回滚会退回"CLI 与桌面端可并发写坏库"，层 1 回滚会退回"第二个实例半死"。两者都不影响数据正确性的既有状态（不会二次损坏已修好的库）。

## 6. 否决项（用户 2026-10-03 已选定形状，这里留出处）

| 备选 | 否决理由 |
| --- | --- |
| 索引库内**心跳锁表** | 要新增表（走 ADR-0030 命名规范）+ 在 `rebuild` 的全表 `DELETE` 里豁免它 + 崩溃恢复仍要另一套陈旧判定；多花一份 schema 债换不到更强的保证 |
| 长事务 `BEGIN IMMEDIATE` 持有整个任务 | 索引任务可达十几分钟，期间同进程的其它短写入全被挡成 `SQLITE_BUSY` —— 为一个缺陷引入一类新故障 |
| 锁只放 `apps/desktop/src/main/services/indexDb.ts` | CLI 不 import 桌面端 ⇒ 挡不住"桌面端 vs CLI"，AC4 变假绿（本轮 prd R5 的原始写法，已更正） |
| 只用 `requestSingleInstanceLock()` | 同上：管不到 CLI，也管不到"dev 与打包态共库"以外的组合 |
| 第三方 `proper-lockfile` / `fdlock` 类依赖 | 协议本身就是"link 原子创建 + pid 存活判定"，约 250 行含注释；引依赖要多审一份维护状态，且仍得自己写 pid 语义 |
| 检测 5173/3001/9222 端口占用当闸门 | 端口是"某个壳在不在"的间接信号，**不是**互斥资源；共库但不同端口的组合照样漏 |
| 给 CLI 加 `--force` 绕过锁 | 留一条"我知道我在干什么"的暗道，正是这次的成因形态；拒绝就要拒绝 |
| 只写文档"跑 CLI 前先停桌面端" | 这是本次事故里**已经失效过一次**的人工防线，不能当最终解 |

## 7. 风险

| 风险 | 缓解 |
| --- | --- |
| 「活着但永久卡死」的持有者一直占锁 | **明确接受的代价**（§4.4.1）。拒绝消息给出 pid / 任务 / 起始时间 / 锁路径，人工确认后可删；不给 CLI 留 `--force` 暗道 |
| 死者的 pid 被别的进程复用 ⇒ 误判"还活着" | 只过度拒绝、不误放行（安全方向）；同一时刻仍不可能有两个进程共享活着的 pid |
| 取消重建后立刻重试被挡 | §4.5 的同 pid 强制释放；AC7 实测这条 |
| `backfill → enrich` 串行链在两次 acquire 之间有微窗口被 CLI 插入 | 接受（各自持有期内仍严格互斥，链本身可重入下一步）；写进 AGENTS 备注而不是假装不存在 |
| 第二实例在 dev 里"看起来没退出"（vite 包装进程还在） | 判据取 **Electron 主进程 PID** 与 stderr 那一行，不看包装进程（本仓既有纪律） |
