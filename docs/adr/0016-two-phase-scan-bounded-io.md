# ADR-0016: 两阶段扫描——有限并发 I/O 与不可用目录删除豁免

- **Status:** Accepted
- **Date:** 2026-09-12

## Context

用户报告：慢速 U 盘/移动存储（F:\music\jp，1356 首歌）扫描时 I/O 并发过高，可能导致掉盘。旧扫描链路（`packages/indexer/src/index.ts`）的问题：

1. **I/O 并发失控**：`scanSongFiles` 对所有 audioDirs/lyricsDirs 用 `Promise.all` 并行发起递归 `walkFiles`，每层目录再递归展开——目录树越深、根越多，瞬时 readdir 并发越高；随后又对全部歌曲 `Promise.all([stat(lrc), stat(audio)])`。对慢速 U 盘是一次 I/O 风暴。
2. **同一目录树重复遍历**：`audioDir === lyricsDir`（本项目的默认配置，settings.json 即如此）时，同一棵树被完整 walk 两次。
3. **fail-closed 但脆弱**：任一 `readdir`/`stat` 抛错（U 盘掉线、权限、I/O 错误）→ 整轮 `index()` 抛异常。虽然不会误删（错误直接冒泡），但一次瞬时错误毁掉整轮扫描，且调用方（桌面端自动增量索引）只能整轮失败重来。
4. **`scanConcurrency` 一职多能**：同一个并发数同时控制 stat 池和 LRC 解析池，无法单独调低文件系统 I/O。
5. **增量判据偏弱**：audio 侧只比 path + mtime（`file_size_bytes` 已入库但未参与比较）；FAT32/exFAT（U 盘标配）mtime 只有 2 秒粒度，mtime 未变但内容已变的文件会漏检。
6. **扫描与索引耦合**：文件系统遍历、配对、stat 与 SQLite/NLP 处理全部堆在 index.ts（1138 行）里。

调研 SPlayer-Next（SPlayer-Dev/SPlayer-Next，`native/audio-engine/src/scanner.rs` + `src/bindings/scanner.rs`）的成熟模型：单线程串行 WalkDir 遍历 → 遍历中 stat（增量比对 mtime+size，未变化跳过）→ changed files 逐个昂贵处理 → 每 20 个一批回调 → Done 事件按差集计算删除；核心保护是 **unavailable_dirs**——根目录不存在、遍历出错、任一文件 stat 失败都会把整个扫描根标记为不可用，删除判定对不可用根前缀下的已有记录豁免（宁漏勿误）。其已知缺陷（路径未 normalize、取消语义不对称）在本次实现中规避。

## Decision

**两阶段扫描模型（借鉴 SPlayer-Next，纯 TypeScript，不引入 Rust）：**

1. **扫描与索引解耦**：新增 `packages/indexer/src/scanner.ts` 纯文件系统模块（不依赖 SQLite/NLP/LRC 解析）。`index.ts` 保留 `SqliteIndexer` 与全部公共 API（`scanSongFiles` 签名不变，内部委托 `walkAndPair`）。
2. **并发模型**（明确分职，默认对齐 SPlayer 的单请求模型）：
   - 目录遍历 readdir：**严格串行**（根与根之间、目录与目录之间，深度优先，同一时刻 ≤1 个目录枚举）；
   - 文件 stat：受限池，上限 `scanConcurrency`（env `OKASHI_SCAN_CONCURRENCY`，**默认 1 即串行**），任务粒度为单文件（每首配对歌曲产生 lrc/audio 两个独立 stat 任务）；
   - LRC 读取与解析：独立池 `processConcurrency`（`SqliteIndexerOptions` 可选字段，env `OKASHI_PROCESS_CONCURRENCY`，**默认 1 即串行**）；
   - backfill 时长解码（music-metadata）：默认 1 即串行（env `OKASHI_PROCESS_CONCURRENCY` 调高）；
   - SQLite 提交：每 `commitEverySongs` 首歌曲一个事务（不变）。
   - **每驱动器熔断器（DriveCircuit）**：同一驱动器（`path.parse().root`）连续 3 次 I/O 失败（readdir/stat/readFile/parseFile 任一）→ 跳闸，本轮剩余请求全部快速失败，不再向死盘发送成百上千个注定失败的 I/O。跳闸 run 级不可恢复（下一轮扫描/进程重建）；任何一次成功复位连续计数；驱动器之间相互隔离。熔断器贯穿阶段一（遍历+stat）与阶段二（LRC 读取）共享——扫描期掉线的盘，入库期直接快速失败，配合删除豁免实现「本轮止损、下轮续传」。
   - **查询路径同步串行化**（主进程，与 indexer 同病同治）：桌面端 `/api/songs` 的 metadata 补全曾以 4 worker 并发 `parseFile` 轰击库盘（入库后首次刷新必掉盘的根因）。现改为「立即返回缓存行 + songId fallback，缺失行由后台串行（per-drive 互斥 `runExclusivePerDrive`，与封面解析共享队列）补全写库，完成后发事件驱动前端自动刷新」；封面 `/api/cover-file` 响应头从 `no-store` 改为 `max-age=3600`（封面按 size+mtime 落盘缓存、内容稳定），列表刷新不再重打库盘。曲库变更（增量索引/重建/时长回填/metadata 补全完成）经 `libraryEvents` → IPC `library-index-updated` 推送，renderer 自动刷新歌曲列表。
3. **根去重**：audioDirs/lyricsDirs 各自按序去除 resolve 后精确重复的根，再合并为唯一根集合；同一根既当 audio 又当 lyrics 时只 walk 一次（同一份文件列表同时供两侧 baseKey 收集）。
4. **先判状态后处理**：阶段一产出 `ScanOutcome { songs: ScannedSong[], unavailableDirs }`（含 mtime/size）；`index()` 先与 `song_state` 比对得出 changed/removed，只对 changed 进入昂贵阶段。增量判据：lrc 侧 path + mtime；audio 侧 **path + mtime + size**（`audioUnchanged` 保时长判断同步加 size）。
5. **unavailable_dirs 删除豁免**（SPlayer 宁漏勿误语义）：
   - 触发条件（任一即整根不可用）：根目录 readdir 失败（未挂载/ENOTDIR/权限）；根内任一子目录 readdir 失败；任一配对文件 stat 失败。
   - 子目录失败时部分可见仍处理：其余兄弟目录正常产出歌曲。
   - `index()`：previous 中本轮没见到、且 lrc_path 或 audio_path 落在不可用根前缀下（`isPathUnderRoot`：resolve + NFC + lowercase 后 `path.relative` 判定，避免 `D:\Music2` 误命中 `D:\Music`）的歌曲豁免删除。
   - `rebuild()`：不可用根下且本轮未被重新扫到的歌曲，用 TEMP TABLE `rebuild_protected_ids` 从 `DELETE ... NOT IN` 中排除——rebuild 不得因 U 盘掉线清空曲库；其余照常全量重建，时长回填（ADR-0011）不变。
   - `IndexRunSummary` 新增可选字段 `unavailableDirs?: string[]`，CLI summary JSON 自动透出（桌面端只解析已知字段，天然兼容）。
6. **lyrics 侧对称去重**：跨 lyricsDirs 重复 songId 从 last-wins（静默覆盖）改为 first-wins + warn，与 audio 侧一致。

**明确放弃的替代方案**（grilling 定案记录）：嵌套目录树复用（baseKey 语义会随根变化，风险大于收益）；遍历即 stat（Node stat 非 walkdir 免费产物，会多 stat 孤儿文件）；生产代码注入 fs 接口抽象（测试用 `node:test` 的 `mock.method(fsPromises, ...)` + 属性访问形式 import 即可拦截，不过度设计）；跟随符号链接（维持跳过现状，防环）；扫描取消 API/遍历进度回调（本轮非目标）。

## Consequences

**优点：**
- **默认配置下任何时刻对同一驱动器最多 1 个未完成 I/O 请求**（indexer 与主进程查询路径皆然），对齐 SPlayer 的单请求模型。实测同一块反复掉线的 U 盘（SPlayer 扫描不掉、旧版实现必掉）：旧并发模式（stat×4 + readFile×4）每轮失败 1300+；串行 + 熔断后 1356 首 stat 配对 30.9s、LRC 全量入库、时长解码 119s、富化 52094 行——**全管道零失败、盘全程在线**。查询路径同样实测：清空 1356 首 metadata 缓存后刷新歌曲列表，`/api/songs` 63ms 秒回（旧实现 4 路并发解析挂 1-2 分钟并掉盘），后台串行补全全程盘在线，完成后前端自动刷新（无需手动点刷新）。
- 掉盘后熔断器让本轮快速止损（剩余请求不再轰击死盘，掉盘「后续全部失败、拖很久」的问题消除）；删除豁免保住已有索引，下一轮自动续传（实测闪断盘跨轮净进展）。
- 同根 audio/lyrics 只遍历一次，I/O 总量近乎减半。
- `scanConcurrency` / `processConcurrency` 语义清晰：默认保守（U 盘友好），健康盘用户可分别调高。
- scanner.ts 不碰 DB，扫描域可独立单测（readdir 计数、stat 失败、并发上限、熔断跳闸均可用 mock 验证）。

**代价/行为变化：**
- `scanSongFiles` 对不可访问根不再整体抛错（返回可配对部分 + warn）——语义从 fail-closed 变为容忍，调用方需知晓。
- 根路径统一 resolve 为绝对路径后入库（songId 不受影响；song_state 中的 path 字段形态从「随输入」变为绝对路径）。
- 跨 lyricsDirs 重复 songId 的胜者从「数组顺序 last」变为「first + warn」。
- 不可用根的部分歌曲可能延迟一轮入库（宁漏勿误的直接代价，用户接受）。
- rebuild 的删除语句在存在保护歌曲时多一层 TEMP TABLE 子查询（仅不可用根场景，正常路径零开销）。
- 默认串行使健康大库的扫描/入库耗时升高（1356 首实测：索引 30.9s + 时长 119s，可接受）；需要吞吐时显式调高两个并发 env。
- 熔断跳闸 run 级不可恢复：跳闸后同盘剩余文件本轮一律失败（快速、零 I/O），依赖下一轮扫描续传。

**遗留：**
- 桌面端 UI 尚未展示 `unavailableDirs`（数据已通过 CLI summary JSON 进入管道，留给后续任务）。
- 遍历阶段无进度回调（total 在遍历结束才可知，与 SPlayer 相同限制）。
- Node 的 `readdir(withFileTypes)` 不返回 mtime/size（不同于 Windows `FindFirstFileW`/walkdir），stat 阶段不可省略；若未来追求极致可评估原生枚举 API，但当前串行 stat 已实测稳定。
