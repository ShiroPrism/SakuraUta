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
