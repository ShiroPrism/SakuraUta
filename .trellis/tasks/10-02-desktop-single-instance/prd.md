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

- `song_lyrics` **103,072 行**，`COUNT(DISTINCT id)` 一致；重复组降到 **2**（源 LRC 里真实存在的同时间戳同文本行；重建日志对某曲提示 `ignored 111 duplicate timestamp lines`，属既有歌词文件自身重复，非本 bug）。
- `lyric_tokens` 按 `(lyric_id, token_index)` 的重复组 **0**。
- `PRAGMA quick_check` = `ok`；库 609 MB，其中 freelist 85 MB（可复用页，未回收文件尾部；VACUUM 属可选项，不在本任务范围）。
- `pnpm dev:cli -- search 兄` = 14 条命中，逐条互不相同。

## 结构性成因（本任务要关的三处口子）

1. **桌面端没有单实例锁。** `grep -rn "requestSingleInstanceLock|second-instance" apps/desktop/src/**` → **零命中**。任意次数的启动都会各起一个主进程。
2. **索引族的互斥是进程内的。** `apps/desktop/src/main/services/indexTaskRunner.ts:50` 的 `let currentTask` 是模块级变量，`:67-74` 的"同一时刻至多一个"判定只在**本进程**成立；两个进程各有一把自己的锁。ADR-0038 决策 1 立的是"族内同一时刻至多一个任务"，**没有跨进程那一层**，所以这不是实现偏离 ADR，而是 ADR 的口径本来就窄。
3. **CLI 与桌面端共用同一个索引库、却没有跨进程协调。** 本次修复本身就在演示这条：我在跑 `pnpm dev:cli -- rebuild` 时**只是碰巧**先把实例杀干净了才没出事。`packages/indexer/src/index.ts:450-459` / `:470-508` 的逐曲 `BEGIN; DELETE WHERE song_id=?; INSERT; COMMIT` 在单写者下是完备的，**双写者下不成立**（交错顺序无法保证任一方的 DELETE 覆盖到对方后提交的行）。

## Requirements

- **R1 第二实例必须"响亮地失败并退出"**，不得出现"半死但活着"的状态（本次事故正是旧实例的后台包装进程已报 `completed exit 0`，而 Electron 主进程仍在跑）。第一实例应获得窗口聚焦，其 3001/9222 服务不得中断。
- **R2 闸门要按"索引库文件"来判，而不是按 userData 目录或端口。** 真正互斥的资源是那个 `.sqlite`；换 `--user-data-dir`、改端口、dev 与打包态并存，都不该绕过它。
- **R3 索引族（index / rebuild / backfill-durations / enrich-tts）跨进程也必须至多一个写者**，覆盖"桌面端正在索引 + 同时敲 CLI"这一组合。被拒的一方必须给出**可读的拒绝原因**（现在 ADR-0038 已经要求同进程内抛 `索引族任务已在运行：…`，跨进程要同一等价的清晰度）。
- **R4 不得破坏既有开发流程**：崩溃 / 强杀后残留的锁**不能永久挡住下次启动**（必须能识别持有者已死并接管）；`pnpm dev:desktop:browser` 与既有测试/探针流程照常可用。
- **R5 单一实现纪律不破**：跨进程协调只能落在既有的唯一连接入口 `apps/desktop/src/main/services/indexDb.ts` 一侧（ADR-0038 边界 2），**不得**新增第二份 DB 打开路径、第二套锁文件、或新的 package / utilityProcess / 通用 JobRegistry（ADR-0038「明确不做」，要用先改 ADR）。
- **R6 文档同步**：ADR-0038 决策 1 需追加**带日期的修订注记**补上跨进程这一句（正文散文不改，`git diff --numstat docs/adr/` 的删除列除 Status 行外必须为 0）；行为写进 `apps/desktop/AGENTS.md`；面向用户的现象与取舍记 change-log。**不得**把「启动前先 `netstat` 查 5173/3001/9222」这条人工纪律当作最终解 —— 那是本次事故的既有防线，它失效过一次。

## Acceptance Criteria

- [ ] **AC1** 第一实例在跑时启动第二实例：第二实例**退出码非 0 且在日志里说明原因**；第一实例窗口获得聚焦、3001/9222 仍可访问；`Get-CimInstance Win32_Process -Filter "name='electron.exe'"` 里归属本仓的主进程数 **= 1**（判据取 PID，不看图标）。
- [ ] **AC2** 上一实例被强杀（留下未释放的锁/残留状态）后，`pnpm dev:desktop` 仍能正常启动，不需要任何手工清理。
- [ ] **AC3** 用**临时夹具库**（不得拿真实曲库根当"应当失败"的输入）构造两个并发索引写入者：后到者**被拒绝或排队**，跑完 `song_lyrics` 的 `(song_id, timestamp, original_text)` 重复组数 = 该夹具**单写者**跑出的基线值（当前真实库上的基线为 2，夹具上须自测得出）。
- [ ] **AC4** 桌面端索引任务进行中执行 `pnpm dev:cli -- index|rebuild` 指向同一库：要么明确拒绝、要么安全排队，**不得**静默并发；拒绝信息含当前持有者标识。
- [ ] **AC5** `pnpm check:architecture` 五条门禁仍 `violations=0 exemptions=0`（**零新增豁免**）；`pnpm check:app-shell` 5/5；`pnpm typecheck` 9/9；`pnpm --filter @okashi/desktop build` 通过。
- [ ] **AC6** 若改动触及 `main/**` 或 worker：按根 `AGENTS.md` 在**打包产物**上跑一次增量索引 + 一次重建 + 实测一次取消重建。
- [ ] **AC7** 本任务不要求重建索引即可交付；若实现改变了索引写路径，须在 change-log 里明确提示用户执行一次重建。

## Non-goals

- 不修「五十音词面板点视频行 → 404 静默暂停音乐」（`10-02` 另立；与本任务零重叠）。
- 不做 VACUUM / 文件瘦身，不做索引库备份与恢复策略。
- 不改召回与排序口径（碰不到 `@okashi/search` 的候选编排，若碰到就必须过 `pnpm check:search-recall`）。
- 不追求"多个 profile 共享一库的可配置能力"——本任务只保证不会同时写。

## Notes

- 定位过程用的一次性只读诊断脚本已按仓库纪律删除，结论全部回填本文件；复现判据请以 PID 与只读 SQL 为准，不要以 UI 截图为准。
- 本任务与「音量补偿」批次刻意分离：那边的 prd 要求 `main/**` **零 diff**，把单实例锁折进去会直接破坏该验收标准，也让两边回归面无法界定。
