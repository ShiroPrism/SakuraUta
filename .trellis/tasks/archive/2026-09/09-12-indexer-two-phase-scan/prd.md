# 重构 indexer 扫描链路：两阶段扫描与有限并发（借鉴 SPlayer-Next）

## Goal

重构 `packages/indexer/src/index.ts` 的扫描链路，解决慢速 U 盘/移动存储扫描时 I/O 并发过高、可能导致掉盘的问题。借鉴 SPlayer-Next `native/audio-engine/src/scanner.rs` 的「目录遍历 → 文件状态判断 → changed files → expensive processing → batch commit」两阶段模型。

## Requirements

### 功能保留（不破坏现有能力）

- `scanSongFiles` 公共 API 签名与配对语义（baseKey 跨目录树配对、孤儿 lrc 忽略、audio first-wins）不变。
- 增量索引、LRC 解析、Lindera/token cache（ADR-0007 两阶段入库）、SQLite 四表 schema（黄金主测试契约）全部保留。
- 所有调用方（`packages/cli`、`apps/desktop` 子进程链路）不需要修改即可正常工作。

### 核心改造

1. **扫描与索引解耦**：新建 `packages/indexer/src/scanner.ts` 纯文件系统模块（不依赖 SQLite），`index.ts` 保留 `SqliteIndexer` 并调用它。
2. **去重遍历**：audioDirs / lyricsDirs resolve 后精确匹配相同的根只 walk 一次（同一 walk 结果同时供音频收集与歌词收集）。
3. **有限并发 + backpressure**：readdir 严格串行（根与根之间也串行）；stat 阶段用池（上限 = `scanConcurrency`）把配对成功文件逐个 stat（lrc/audio 各一个任务，峰值并发 = 池大小）；LRC 读取/解析用独立 `processConcurrency`（默认 4）；提交仍按 `commitEverySongs` 分批事务。
4. **先判状态后处理**：进入昂贵的 LRC/NLP/数据库处理前，先用 stat 结果 + previous song_state（path + mtime + audio size）判定 changed/unchanged/removed，只处理 changed。
5. **unavailable_dirs 防误删**（SPlayer「宁漏勿误」语义）：
   - 触发条件：根目录不可访问（readdir ENOENT/ENOTDIR/EPERM）；根内任一子目录 readdir 失败；任一配对文件 stat 失败。
   - 粒度：整个根目录。
   - 豁免：song_state 中 lrc_path 或 audio_path 落在不可用根前缀下的歌曲，本轮不判删除；`rebuild()` 同样不删这些行（其余照常全量重建）。
   - 部分可见仍处理：不可用根中成功配对且 stat 成功的歌曲照常走新增/变更入库。
6. **增量判据增强**：audio 侧 `path + mtime + size` 三等才跳过（FAT32 2 秒 mtime 粒度下 size 兜底）；lrc 侧维持 `path + mtime`（不动 schema）。`audioUnchanged` 保时长判断同步加 size。
7. **并发配置分职**：`scanConcurrency`（env `OKASHI_SCAN_CONCURRENCY`，默认 4）→ 仅文件系统 stat 池；新增可选 `processConcurrency`（默认 4）→ LRC 读取与批处理；本轮不暴露新 env。
8. **lyrics 侧对称去重**：跨 lyricsDirs 重复 songId first-wins + warn（与 audio 侧一致）。
9. **`IndexRunSummary` 增加可选字段 `unavailableDirs?: string[]`**，CLI summary JSON 自动透出；桌面端只解析已知字段不受影响。

### 非目标（本轮明确不做）

- 扫描取消 API；遍历阶段进度回调；跟随符号链接（维持现状跳过）；嵌套目录树复用（仅精确匹配去重）；`OKASHI_PROCESS_CONCURRENCY` env 透传；桌面端 UI 展示 unavailableDirs；stat 失败重试。

## Acceptance Criteria

- [ ] `pnpm typecheck`、`pnpm test`、`pnpm lint` 全绿。
- [ ] 新增测试覆盖：audioDir === lyricsDir 只遍历一次（readdir 计数断言）；重复 lyrics 根 first-wins；根目录不存在 → unavailableDirs 且不抛错；子目录 readdir 失败 → 根不可用且其余歌曲正常；stat 失败 → 对应根不可用、该歌曲跳过；audio size 变化（mtime 不变）触发重索引；大量文件二次 index 全跳过；扫描目录不可用时 index/rebuild 均不删已有 DB 记录。
- [ ] 现有测试（含 schema 黄金主、rebuild 保时长、增量/删除回归）全部通过。
- [ ] CLI 冒烟：`pnpm dev:cli -- index` 与 `pnpm dev:cli -- search <关键词>` 正常。
- [ ] 桌面端实测（playwright）：启动后搜索、歌曲列表正常。
- [ ] ADR-0016、change-log 0.17.0、CONTEXT.md 术语更新。

## References

- SPlayer-Next `native/audio-engine/src/scanner.rs` / `src/bindings/scanner.rs`（GitHub SPlayer-Dev/SPlayer-Next，dev 分支）
- 现有实现：`packages/indexer/src/index.ts`
- 调用方：`packages/cli/src/cli.ts`（直接 import）、`apps/desktop/src/main/services/libraryIndexer.ts`（spawn CLI 子进程）
