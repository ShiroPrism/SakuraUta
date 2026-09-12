# Design — indexer 两阶段扫描

## 模块划分

```
packages/indexer/src/
├── scanner.ts   ← 新增：纯文件系统域（不 import SQLite / jp-nlp / lyric-parser）
│   ├── normalizeScanArgs / ScanOptions（自 index.ts 迁入）
│   ├── walkAndPair(audioDirs, lyricsDirs)        → SongFile[]（scanSongFiles 兼容层用）
│   ├── scanLibrary({audioDirs, lyricsDirs, statConcurrency}) → ScanOutcome
│   ├── mapWithConcurrency（自 index.ts 迁入并导出）
│   └── isPathUnderRoot(filePath, root)（删除豁免前缀判定，resolve + NFC + lowercase）
└── index.ts     ← 保留 SqliteIndexer / 公共 API；re-export type SongFile
```

```typescript
// scanner.ts 核心类型
export interface SongFile { songId: string; lrcPath: string; audioPath: string; }
export interface ScannedSong extends SongFile {
  lrcMtimeMs: number; audioMtimeMs: number; fileSizeBytes: number;
}
export interface ScanOutcome { songs: ScannedSong[]; unavailableDirs: string[]; }
```

## scanLibrary 流程（阶段一）

1. **根解析与去重**：audioDirs / lyricsDirs 各自按序去重（path.resolve 精确匹配）；合并为 `Map<resolvedRoot, {asAudio, asLyrics}>`，同一根只 walk 一次。
2. **串行遍历**：根与根之间、目录与目录之间均串行（深度优先，同一时刻 ≤1 个 readdir）。根 readdir 失败（ENOENT/ENOTDIR/EPERM）→ `unavailableDirs.push(root)`；子目录 readdir 失败 → warn + 该根标记 unavailable，继续兄弟目录。
3. **内存配对**：audio 按 baseKey first-wins（+warn）；lrc 按 baseKey 查 audio；songId 跨 lyricsDirs 重复 first-wins（+warn）；按 songId 排序。配对记录携带 lrc/audio 各自所属根。
4. **受限 stat**：每首配对歌曲产生 lrc、audio 两个独立 stat 任务，`mapWithConcurrency` 池上限 `statConcurrency` → 峰值 fs 并发 = 池大小。任一 stat 失败 → 所属根入 unavailableDirs + 该歌曲本轮跳过（不产出、不判删除——由豁免兜底）。
5. 产出 `ScanOutcome`：stat 成功的歌曲（含 mtime/size）+ unavailableDirs（resolved 路径）。

`walkAndPair` = 步骤 1–3（不 stat），`scanSongFiles` 公共 API 语义不变（变为容忍不可用根 + 路径 resolve 为绝对路径）。

## SqliteIndexer 接入（阶段二）

- `scanConcurrency` → scanLibrary 的 statConcurrency；新增 `processConcurrency`（默认 4）→ `prepareBatchForCommit` 的 LRC readFile/parse 池。
- `index()`：
  - removed = previous keys − scanned keys，**排除** lrc_path/audioPath 落在任一 unavailableDir 前缀下的歌曲（`isPathUnderRoot`）。
  - changed 判据：!prev || lrcMtimeMs/lrcPath 变 || audioMtimeMs/audioPath/**fileSizeBytes** 变。
  - `audioUnchanged`（保时长）同步加 fileSizeBytes。
  - summary 增加 `unavailableDirs`（可选字段）。
- `rebuild()`：读取 existingStates 后计算 protectedIds =（previous 中不可用根下 && 本轮未被重新扫到）的 songId；用 TEMP TABLE `rebuild_protected_ids` 执行「DELETE ... WHERE song_id NOT IN (SELECT ...)」（lyric_tokens 经 song_lyrics 子查询），protected 为空时走原全量 DELETE 快路径；随后照常分批重建，时长回填逻辑不变。

## 并发模型（重构后）

| 阶段 | 并发 | 上限来源 |
|---|---|---|
| 目录遍历 readdir | 串行（≤1） | 固定 |
| 文件 stat | 池 | `scanConcurrency`（默认 4，env `OKASHI_SCAN_CONCURRENCY`） |
| LRC readFile+parse | 池（批内） | `processConcurrency`（默认 4，未暴露 env） |
| SQLite 提交 | 每 commitEverySongs 首一个事务 | `commitEverySongs` |

对照旧实现：旧版所有目录 `Promise.all` 并行递归 + 全部歌曲 stat `Promise.all`，`scanConcurrency` 同时控制 stat 与 LRC 解析；新版峰值 fs 并发显式有界且遍历零并发。

## 测试策略

- `test/scanner.test.ts`（新增）：遍历去重（mock `fsPromises.readdir` 计数）、lyrics first-wins、根缺失、子目录 readdir 失败、stat 失败、stat 池并发上限。
- `test/indexer.test.ts`（扩充）：size 变化触发重索引（`fs.utimes` 钉住 mtime）、目录消失后 index/rebuild 不删记录（真实 rm 目录）、大量文件（200 首）二次全跳过。
- 生产代码使用 `import fsPromises from 'node:fs/promises'` 属性访问形式，保证 `mock.method(fsPromises, ...)` 可拦截；不注入 fs 接口抽象。

## 已知行为变化（记录进 change-log）

1. `scanSongFiles` 对不可访问根不再整体抛错（返回可配对部分 + warn）。
2. 根路径统一 resolve 为绝对路径后入库（songId 不受影响）。
3. `OKASHI_SCAN_CONCURRENCY` 语义收窄为 fs stat 池上限。
4. 跨 lyricsDirs 重复 songId 从 last-wins 变为 first-wins + warn。
