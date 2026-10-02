# 桌面端单实例锁与索引族跨进程互斥

## Goal

让「两个进程同时写同一个索引库」在结构上不可能发生，而不是靠开发者记得先 `netstat`。

2026-10-02 深夜到 10-03 凌晨**实测踩到**：一个没被干净收回的 dev 实例（PID 29568，21:45:20 起）与后起的实例（PID 33128，23:27:29 起）并发跑索引族，`song_lyrics` 被整表写成两倍，用户在搜索页看到同一句歌词重复出现。数据已用 `pnpm dev:cli -- rebuild` 修好（见下「事发现场与修复结果」），**成因闸门未修**。

## 事发现场与修复结果（实测证据，2026-10-03 凌晨）

修复前：

- `song_lyrics` **206,144 行**，`COUNT(DISTINCT id)` 同为 206,144（不是同 id 重复，是真的插了两遍）。
- 按 `(song_id, timestamp, original_text)` 分组有 **103,070 个重复组 / 103,074 多余行**，即全表几乎每行两副本。
- 同一句 `創聖のアクエリオン … @0.35` 同时存在 id **105491** 与 **118589**，差约 13,000 ⇒ 两个写入者**细粒度交错**（各按歌曲顺序推进、一方落后约 1.3 万行），**不是**整库顺序跑了两遍。
- `song_state` 仍是 1850 行（upsert 语义，未翻倍）；`lyric_index` 健康（`MATCH '兄'` 命中 14 行 / 14 个 distinct rowid）。⇒ 重复只发生在**逐曲 delete+insert 的歌词写入路径**，搜索页看到的重复来自基表翻倍，FTS 层没有第二次影子写。

修复后（`pnpm dev:cli -- rebuild`，1850/1850、`failedSongs=0`）：

- `song_lyrics` **103,072 行**；重复组降到 **2**（源 LRC 里真实存在的同时间戳同文本行，非本 bug）；`lyric_tokens` 549,926 行且 `(lyric_id, token_index)` 重复组 **0**；`PRAGMA quick_check` = `ok`；库 609 MB 中 85 MB 是 freelist。
- `pnpm dev:cli -- search 兄` = 14 条命中，逐条互不相同。
- 2026-10-03 本轮复核再次得到同一组数字（103,072 / 2 / 549,926 / 0）⇒ 修好后未再被写坏。

## 结构性成因（本任务要关的三处口子）

1. **桌面端没有单实例锁。** `apps/desktop/src/**` 内 grep `requestSingleInstanceLock|second-instance` = **零命中**。任意次数的启动都会各起一个主进程。
2. **索引族的互斥是进程内的。** `apps/desktop/src/main/services/indexTaskRunner.ts:50` 的 `let currentTask` 是模块级变量，`:67-74` 的"同一时刻至多一个"判定只在**本进程**成立；两个进程各有一把自己的锁。ADR-0038 决策 1 立的是"族内同一时刻至多一个任务"，**没有跨进程那一层**，所以这不是实现偏离 ADR，而是 ADR 的口径本来就窄。
3. **CLI 与桌面端共用同一个索引库、却没有跨进程协调。** 本次修复本身就在演示这条：我在跑 `pnpm dev:cli -- rebuild` 时**只是碰巧**先把实例杀干净了才没出事。逐曲 `BEGIN; DELETE WHERE song_id=?; INSERT; COMMIT`（`packages/indexer/src/index.ts` 的 rebuild / index 两处事务）在单写者下完备，**双写者下不成立**。

## Requirements

- **R1 第二实例必须"响亮地失败并退出"**，不得出现"半死但活着"的状态（本次事故正是旧实例的后台包装进程已报 `completed exit 0`，而 Electron 主进程仍在跑）。第一实例应获得窗口聚焦，其 3001/9222 服务不得中断。**拿不到锁的那一方必须一个副作用都不做**：不起 API 服务、不启目录监听、不碰索引库。
- **R2 闸门要按"索引库文件"来判**，而不是按 userData 目录或端口。真正互斥的资源是那个 `.sqlite`；换 `--user-data-dir`、改端口、dev 与打包态并存，都不该绕过它。
- **R3 索引族（`rebuild` / `index` / `backfillDurations` / `enrichTokens`，以及公开写入口 `upsert`）跨进程也必须至多一个写者**，覆盖"桌面端正在索引 + 同时敲 CLI"这一组合。被拒的一方必须拿到**带持有者身份的拒绝原因**（pid / 任务种类 / 起始时间）。
- **R4 不得破坏既有开发流程**：崩溃 / 强杀后残留的锁**不能挡住下次启动**——接管判据**只有"持有者进程是否存活"**（`ESRCH` ⇒ 立即接管，实测 86ms 级），锁内容读不出时视为垃圾接管；唯一保留的人工出口是一个「活着但永久卡死」的持有者（拒绝消息给出 pid / 任务 / 起始时间 / 锁路径）。⚠️ 原写法的「心跳陈旧即接管」已被实测推翻并删除，理由见 design §4.4.1 —— 同步 SQLite 事务会挤死同线程的心跳，陈旧判定会把**正在干活**的持有者抢掉，方向是 fail-unsafe。`pnpm dev:desktop:browser` 与既有测试/探针流程照常可用。
- **R5 锁必须落在同时覆盖桌面端与 CLI 的位置：`@okashi/indexer`。**
  ⚠️ **这是对上一轮 R5 的显式更正** —— 原写法「跨进程协调只能落在 `apps/desktop/src/main/services/indexDb.ts`」经核实**站不住**：CLI 不 import 桌面端代码，而 `@okashi/indexer` 内部有 5 处自己的 `new Database`（`:270` / `:403` / `:533` / `:993` / `:1067`，逐一对应五个公开写方法）。锁放 `indexDb.ts` 只能挡"桌面端 vs 桌面端"，挡不住真实风险的那一类，会把 AC4 变成假绿。
  ADR-0038 边界 2 约束的是「`apps/desktop/src/main/**` 内 `new Database` 只允许出现在 `indexDb.ts`」，**不禁止** `@okashi/indexer` 持有自己的连接 ⇒ 新落点不违反该边界，但**必须**同步修订 ADR-0038 决策 1（补跨进程那一层）并复核「单一连接入口」的表述不被误读成"索引库的连接只有桌面端一个入口"。
  `indexTaskRunner` 的**进程内**互斥保留在原层（两件事：进程内去重 + 可取消的句柄；跨进程拒绝是另一层）。
- **R6 单一真相不破**：锁文件路径的派生规则只有一份（由 `dbPath` 派生，落在 `@okashi/indexer` 内）；**不得**出现第二份锁路径规则、第二套锁文件、或"桌面端一套 CLI 一套"的两实现。锁冲突的错误**必须走既有通道**呈现（worker 失败原因 / CLI stderr），**不得**新增第二套错误面。
- **R7 文档同步**：ADR-0038 决策 1 追加**带日期的修订注记**（正文散文不改，`git diff --numstat docs/adr/` 删除列除被改的状态行外必须为 0）；行为写进 `apps/desktop/AGENTS.md` 与根 `AGENTS.md` 的验证要求；现象与取舍记 change-log。**不得**把「启动前先 `netstat` 查 5173/3001/9222」这条人工纪律当作最终解 —— 那是本次事故的既有防线，它失效过一次。

## Acceptance Criteria

- [x] **AC1** 第一实例在跑时启动第二实例：第二实例**退出且 stderr 有一行拒绝原因**；第一实例窗口获得聚焦、3001/9222 仍可访问；归属本仓的主进程数 **= 1**（判据取 PID，不看图标）。
  ⚠️ 原写法的「退出码非 0」**作废**：`app.quit()` 的正确结果就是退出码 0，实测第二实例 exit=0 且输出里**没有** API banner、**没有** `DevTools listening` 行 ⇒  substantive 判据是"零副作用 + 进程消失 + 有一行原因"，不是退出码。
- [x] **AC2** 强杀后残留锁**立即**可接管（pid 判据，不等超时；夹具实测 86ms）；锁内容读不出同样接管。**反例成立**：持有者还活着时 mtime 老到 60 秒前**照样拒绝**（`write-lock.test.ts` 专门钉这条）。
- [x] **AC3** 夹具库（`mkdtemp`，不碰真实曲库）上"一个持锁 + rebuild/index/enrich/backfill 全被拒"之后，`song_lyrics` 行数与 `(song_id, timestamp, original_text)` 重复组数与**单写者基线逐字段相等**。
- [x] **AC4** 桌面端重建进行中 `pnpm dev:cli -- index` ⇒ 退出码 **1** + `索引库正被持有：pid=28220 任务=rebuild 起始=…；确认该进程已结束后删除 …okashi.sqlite.index.lock 可强行接管`。
- [x] **AC5** 串行链与取消路径不受锁影响：`backfill → enrich` 同进程链用例通过；重建中途取消后能**立刻**再起一次（依赖 `finish()` 里的同 pid 强制释放 —— 见下 AC5b）。
- [x] **AC5b**（实测新增）：**干净退出也必须收回锁**。原实现只在 `will-quit` 的 `shutdown()` 里 `void cancelIndexTasks()` ⇒ 实测重建中途应用内退出后 electron 进程 0 但锁文件 **STILL_THERE**；改为并入 `before-quit` 闸门（`preventDefault` + 与引擎回收共用 2s 预算）之后，同一操作实测锁文件 **GONE**。常量/标志随之改名（`SHUTDOWN_GATE_BUDGET_MS` / `shutdownGateDone`），因为它现在管两件事。
- [x] **AC6** `typecheck` 9/9 Done、`pnpm test` 全绿（indexer 62 / core 26 / jp-nlp 78 / search 20 / tts 58 / dictionary 15 / lyric-parser 30，fail 0）、`check:architecture` 五条 `violations=0 exemptions=0`、`check:renderer` 72/72、`check:app-shell` 5/5、`build` ✓ 且产物含两把锁、`dev:cli -- search 兄` 正常（读路径不受影响）、Prettier/ESLint 在最后一次编辑后重跑零命中。
- [x] **AC7** dev 态实机：一次完整重建（1850/1850、failed 0）+ 一次中途取消 + 一次 CLI 并发拒绝；`data/` 下无 lock / `.tmp` 残留。**按已确认强度未跑打包态**（登记为不修项 1）。
- [x] **AC8** 未改索引写路径内部形状（`packages/indexer/src/index.ts` = 55 增 0 删）⇒ **不要求用户重建索引**。库校验：`song_lyrics` 103,072 / 重复组 2 / `lyric_tokens` 549,926 / token 重复组 0 / `song_state` 1850 / `quick_check` ok。

## Constraints

- `packages/*` **不得**依赖 Electron / Renderer / UI（根 AGENTS 硬约束）⇒ 锁只用 Node 文件系统语义，不引 Electron API。
- 不新增 package、不引 `utilityProcess`、不做通用 JobRegistry（ADR-0038「明确不做」）。
- **不给 dev 留 `--multiple` 逃生门**：本仓纪律是不为开发辅助环境保留第二条实现路径；需要多实例的场景由"复用已有实例"替代。
- 不改索引库 schema（心跳锁表方案已被否决，理由见 design）。
- 不引入 `better-sqlite3` 的长事务持锁（会把同进程其它短写入全挡成 `SQLITE_BUSY`）。

## Non-goals

- 不修「五十音词面板点视频行 → 404 静默暂停音乐」（已于 0.39.1 修完并归档）。
- 不做 VACUUM / 文件瘦身，不做索引库备份与恢复策略。
- 不改召回与排序口径（碰不到 `@okashi/search` 的候选编排；若碰到必须过 `pnpm check:search-recall`，且**绝不许改 golden**）。
- 不做"多 profile 共享一库"的可配置能力 —— 本任务只保证不会同时写。
- 不动全局默认音量 0.2 与 ADR-0031 的已知债。

## Notes

- 决策出处（用户 2026-10-03 逐条采纳）：闸门做**两层**（Electron 单实例 + 索引库文件级锁）/ 跨进程锁落 **`@okashi/indexer`**（并同步更正本 prd 的 R5）/ 形状为**锁文件 O_EXCL + pid + 心跳 + 陈旧接管** / 后到者**直接拒绝并给出持有者** / 第二实例**聚焦已有窗口 + stderr 给原因** / 验收按 **dev 态三项 + CLI 并发拒绝**。
- 定位过程用的一次性只读诊断脚本已按仓库纪律删除，结论全部回填本文件；复现判据以 PID 与只读 SQL 为准，不看 UI 与截图。
- 本任务与「音量补偿」批次刻意分离：那边的 prd 要求 `main/**` **零 diff**，把单实例锁折进去会直接破坏该验收标准，也让两边回归面无法界定。
