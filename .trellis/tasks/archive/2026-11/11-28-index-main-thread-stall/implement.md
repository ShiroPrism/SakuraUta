# Implement: 增量索引期间主进程卡顿修复

## 0. 前置

- 读 `apps/desktop/AGENTS.md`、ADR-0038（决策 1/5 + 2026-10-03 修订注记）。
- `pnpm --filter @okashi/indexer build`（desktop 依赖其 dist）。

## 1. `IndexWriteMode` 扩展 + `openIndexWrite` timeout

- `packages/indexer/src/writeLock.ts:37-47` 加 `'metadata-backfill' | 'song-duration'`。
  拒绝消息若按 mode 生成文案，同步补文案。
- `apps/desktop/src/main/services/indexDb.ts:39-43` `new Database(dbPath, { timeout: 0 })`。
- 验证：`pnpm --filter @okashi/indexer test`（`write-lock.test.ts` 全通过）；`pnpm --filter @okashi/indexer build`。

## 2. W3 `updateDurationSec`（最小写点，先打通范式）

- 改 `songLibraryService.ts:504` 按设计走 `withIndexWriteLock('song-duration')`。
- 找到 `PUT /api/song-duration` handler，确认 busy 时的响应形状（200 + `{ok:false, reason:'busy'}`）。
- 测试：`apps/desktop/tests/main-thread-write-lock.test.mjs`（新）——临时目录建库，
  先用 `withIndexWriteLock` 占住锁（内部 `await new Promise(r=>setTimeout(r,300))`），
  并发调 `updateDurationSec`，断言 ≤100ms 返回 busy、不抛。
- 验证：该测试文件。

## 3. W2 `handleSongMetadata` 读走只读 + miss 走锁

- 按设计拆两段。
- 测试：同文件——锁空闲时命中/miss 行为与改前一致；锁住时 miss 返回 fallback 不写。
- 验证：同上。

## 4. W1 `startMetadataBackfill` 一次取锁一个事务

- 按设计重构：锁外读头 → `withIndexWriteLock('metadata-backfill')` 内一个事务。
- 测试：同文件——锁住时整体跳过、不抛；锁空闲时写回。
- 验证：同上。

## 5. `initializeServices` 条件化

- 改 `libraryIndexer.ts:296-312`。
- 验证：`pnpm --filter @okashi/desktop typecheck`；既有 `libraryIndexer` 源码断言不破坏。

## 6. 收尾

- `pnpm --filter @okashi/desktop test`、`pnpm check:architecture`。
- 实机（AC5）：改动一个 `.lrc` 触发增量索引，索引期间切歌、滚动列表；记录事件循环延迟
  （临时探针不入库）。
- 向父任务报告验收项。

## 回滚点

- 第 1 步改 `packages/indexer` 需重建 dist。
- 每个写点独立可回滚。
