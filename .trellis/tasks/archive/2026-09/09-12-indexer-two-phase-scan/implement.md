# Implement — 09-12-indexer-two-phase-scan

## 执行记录

1. **scanner.ts（新增，~320 行）**：`resolveRootUsages`（根 resolve + 精确去重 + audio/lyrics 复用标记）、`walkRootSerially`（串行深度优先，子目录失败容忍 + hadTraversalError）、`walkAndPairCandidates`（baseKey 配对，audio/lyrics 双侧 first-wins + warn）、`scanLibrary`（stat 任务池，单文件粒度，失败 → 所属根不可用 + 跳过该歌曲）、`isPathUnderRoot`（resolve + NFC + lowercase + path.relative 前缀判定）。
2. **index.ts（1138 → ~1085 行，扫描逻辑全部迁出）**：
   - `scanSongFiles` 变薄壳（normalizeScanArgs + walkAndPair），公共签名不变；`SongFile` 类型迁至 scanner 并 re-export。
   - `index()`：`runScan()` 替代 `getSongStates()`；removed 计算加 `isExemptFromRemoval` 豁免；changed 判据加 `fileSizeBytes`；`audioUnchanged` 加 size；summary 加 `unavailableDirs`。
   - `rebuild()`：TEMP TABLE `rebuild_protected_ids` 实现「DELETE ... NOT IN」豁免删除；时长回填（ADR-0011）不变。
   - `prepareBatchForCommit` 的 LRC 解析池从 `scanConcurrency` 改为新增的 `processConcurrency`（默认 4）。
   - fs 访问改为 `import fsPromises from 'node:fs/promises'` 属性访问（保证 node:test mock.method 可拦截）。
3. **测试**：新增 `test/scanner.test.ts`（7 用例：配对/遍历去重计数/lyrics first-wins/根缺失/子目录失败/stat 失败/stat 池上限）；`test/indexer.test.ts` 扩至 11 用例（size 变化重索引、目录消失 index/rebuild 不删、stat 失败不删、200 首二轮全跳过）。合计 18 用例全绿。

## 验证

- `pnpm typecheck` / `pnpm lint` 全绿；`pnpm test` indexer 18/18。
- CLI 冒烟（真实 F 盘 1356 首）：全量扫描 stat 13.7s；驱动器离线时 `index` → `unavailableDirs` 透出、`removedSongs=0`、39 首记录无损；闪断驱动器跨轮净进展 8→10→39；`enrich-tokens` 1894 行、`search 呼吸` 命中 5 首。
- 桌面端（playwright 连 http://127.0.0.1:5173）：启动、搜索「呼吸」5 首命中（词性/读音正常）、点击播放《化けの花》、歌词假名注音实时联动。

## 偏离记录

- 冒烟期间真实 F 盘反复掉线（硬件级劣化，PowerShell 亦无法访问），非代码问题；恰好现场验证了 unavailable_dirs 保护。
- 一次 CLI 无 env 冒烟误用默认 `data/library`（不存在）删除了 9 条旧残留记录（路径在 F:\ 下、不属任何扫描根）——与 SPlayer 语义一致（配置不匹配 → 删除），已确认非豁免逻辑缺陷。

## 补充：本地目录复测（D:\Music\jp，14 首，2026-09-12）

F 盘持续掉线后按用户指示切换本地目录复测全链路：

- CLI：首轮 `index` scanned=14/indexed=14/removed=39（F 盘旧记录随配置移除，语义正确）；二轮 indexed=0/skipped=14（增量跳过在真实本地盘验证）；`enrich-tokens` 621 行零失败；`search 後悔` 命中「水槽 - MONOCHROME」。
- 桌面端（settings.json 改为 D:\Music\jp，playwright 实测）：搜索「後悔」（原形/读音/词性正常）、点击命中行真实播放（进度推进至 0:29+）、歌词「後悔(こうかい)は嘘(うそ)にした」带 ruby 注音实时联动。
- 结论：稳定磁盘上全链路（扫描→索引→富化→搜索→播放→歌词）无回归。

## 第二轮修复：串行默认 + 驱动器熔断（用户实测 U 盘仍掉盘）

用户实测反馈：新链路下 U 盘仍在「遍历完目录、开始 stat 时」掉盘，后续全部失败；SPlayer 扫同盘不掉 → 排除盘质量，锁定为**并发 I/O 访问模式**问题（SPlayer 全程单请求：walkdir 枚举免费带元数据、probe 串行；我们的 stat×4 池 + LRC readFile×4 池 + backfill×4 池都是 overlapped 轰击）。

修复（grilling 定案后实施）：

1. **默认并发全部改 1（串行）**：scanConcurrency / processConcurrency / backfill concurrency；CLI 与桌面端不再强制注入 `'4'`（env 未设置时透传 undefined，让默认值生效）。
2. **新增 `DriveCircuit`（scanner.ts）**：每驱动器连续 3 次 I/O 失败跳闸 → 本轮剩余请求快速失败；跳闸 run 级不可恢复、成功复位计数、驱动器隔离。贯穿阶段一（readdir/stat）与阶段二（LRC readFile）共享同一实例（`ScanOutcome.circuit`）；backfill 独立实例。
3. **暴露 `OKASHI_PROCESS_CONCURRENCY` env**（第一轮的非目标 reversal：默认降为 1 后健康盘需要提速旋钮）。
4. 测试 18 → 22：DriveCircuit 单元（跳闸/复位/隔离）、默认串行峰值 ≤1、熔断后剩余 stat 不再发起（callCount 断言）、index 阶段二熔断快速失败（readFile callCount=3 断言）。

**F 盘复测（决定性）**：`index` 1356 首 scanned / **failed=0** / 30.9s；`backfill-durations` **1356/1356 成功** / 119s；`enrich-tokens` 52094 行 0 失败；`search 呼吸` 多曲命中；**盘全程在线**（旧并发模式同盘每轮失败 1300+）。文档同步：ADR-0016、change-log 0.17.0、README env 表。

## 第三轮修复：查询路径串行化 + 曲库变更自动刷新（用户实测刷新列表仍掉盘）

用户实测反馈：入库完成后在歌曲库点「刷新」，U 盘立刻掉盘；入库后前端不自动刷新。定位出**第三个并发轰击点**（主进程查询链路，非 indexer 子进程）：

- `songLibraryService.handleAllSongs`：metadata 缺失行以 **4 worker 并发 parseFile** 解析（入库后首次刷新 = 1356 路对库盘的并发轰击）。
- `fileResolver.resolveCoverSource`：封面解析（stat + parseFile + 8×access）随列表 4 路并发，且 `/api/cover-file` 响应 `no-store` 每次刷新全量重打。
- 前端无任何「曲库已更新」通知机制（用户只能手动刷新）。

修复（4 项）：

1. `/api/songs` 改「秒回 + 后台串行补全」：缺失行先返回 songId fallback，`startMetadataBackfill` 后台逐首（per-drive 互斥）补全写库，完成后 `emitLibraryUpdated`；防重入。
2. `fileResolver` 新增 `runExclusivePerDrive`（每驱动器串行执行器）：封面解析与 metadata 补全共享同一 per-drive 队列。
3. `/api/cover-file` 响应头 `no-store` → `max-age=3600`。
4. 自动刷新 IPC 链路：`libraryEvents.ts`（新）→ 四个完成点（index/rebuild/backfill/metadata 补全）emit → `main/index.ts` `webContents.send('library-index-updated')` → preload `onLibraryUpdated` → App.vue 订阅 `refreshSongs()`（onBeforeUnmount 取消订阅）；`env.d.ts` 类型同步。

**实测（playwright + 真实 F 盘，清空 1356 首 metadata 复现掉盘场景）**：
- `/api/songs` **63ms** 返回 1356 首（旧实现此刻 4 路并发解析挂 1-2 分钟并掉盘）。
- 后台串行补全 1356 首全程 F 盘在线（650/1356 → 1356/1356 监控确认）。
- 自动刷新铁证：注入 fetch 计数器，手动刷新 1 次后，补全完成时**无任何操作**出现自动 fetch（+47.8s），后续事件再触发一次（+21.7s），计数稳定无循环。
- 期间发现并处理两个测试环境问题：TRAE 沙箱拦截 Electron 写 userData 目录导致进程被杀（改非沙箱启动）；旧 Electron 实例残留占端口（StopCommand 不杀子进程树，需端口级清理）。

验证：`pnpm typecheck` / `pnpm lint` / indexer 22 测试全绿；`pnpm --filter @okashi/desktop build` 通过。文档同步：ADR-0016（查询路径小节）、change-log 0.17.0（3.5 节）。
