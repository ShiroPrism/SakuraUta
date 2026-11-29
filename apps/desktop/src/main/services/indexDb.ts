/**
 * 索引库（`data/okashi.sqlite`）的**唯一连接入口**（ADR-0038 决策 2）。
 *
 * 纪律：
 * - `openIndexRead(dbPath)`：只读、按路径池化。
 * - `openIndexReadOnce(dbPath)`：一次性只读连接（调用方负责 `close()`）。
 * - `openIndexWrite(dbPath)`：每次新建并应用写 pragma（调用方负责 `close()`）。
 * - `runIndexWrite(dbPath, mode, run)`：**主进程短写的统一入口** —— 取跨进程写锁、开写连接、
 *   跑同步 `run`、关闭连接；拿不到锁时返回 `locked` 而不是同步等待。新增写点必须用它
 *   （`remotePlaylistService` 的既有手写形态是同一语义，可后续迁移）。
 * - 调用方**不得** `close()` 只读池返回的连接（池化句柄归本模块所有）。
 */
import Database from 'better-sqlite3';
import { isIndexWriteLockedError, withIndexWriteLock, type IndexWriteMode } from '@okashi/indexer';

/** 只读连接池：better-sqlite3 是同步 API，每次 open/close 都阻塞事件循环；`<video>` 一次
 *  播放会发多个 Range 请求、歌曲列表会命中多次路径解析 —— 句柄必须复用。 */
const readOnlyDbs = new Map<string, Database.Database>();

/** 与 `packages/indexer` 的 `applyPerformancePragmas` 同源（写连接用）。 */
function applyWritePragmas(db: Database.Database): void {
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA synchronous = NORMAL;');
  db.exec('PRAGMA temp_store = MEMORY;');
  db.exec('PRAGMA mmap_size = 268435456;');
  db.exec('PRAGMA cache_size = -65536;');
  db.exec('PRAGMA wal_autocheckpoint = 1000;');
}

/** 只读连接（池化）。 */
export function openIndexRead(dbPath: string): Database.Database {
  const cached = readOnlyDbs.get(dbPath);
  if (cached) {
    return cached;
  }

  const db = new Database(dbPath, { readonly: true });
  readOnlyDbs.set(dbPath, db);
  return db;
}

/** 写连接（每次新建，调用方 `close()`）。 */
export function openIndexWrite(dbPath: string): Database.Database {
  // `timeout: 0` = 不再走 better-sqlite3 默认的 5s busy handler：
  // 主线程上的任何同步等待都是整条事件循环冻结（ADR-0038 修订注记 2026-11-28）。
  // 合法的写者都必须先持 `withIndexWriteLock`，锁内没有并发写者；漏取锁的写点会
  // 立即得到 `SQLITE_BUSY`，由调用方按普通错误处理。
  const db = new Database(dbPath, { timeout: 0 });
  applyWritePragmas(db);
  return db;
}

export type IndexWriteOutcome<T> = { ok: true; value: T } | { ok: false; reason: 'locked' | 'skipped' };

/**
 * 主进程短写的统一入口：取锁 → 开写连接 → 跑同步 `run` → 关连接。
 *
 * 为什么需要它（ADR-0038 决策 2/5 的 2026-11-28 修订注记）：
 * - 主线程与索引 worker **共用同一个 `process.pid`**，`withIndexWriteLock` 的 pid 判据
 *   在这里天然是 try-acquire：worker 持锁时立即抛 `IndexWriteLockedError`（0ms），
 *   不会像裸 `openIndexWrite` 那样被 SQLite 的 5s busy handler 同步冻结。
 * - 把「取锁 + 开库 + close + busy→`locked`」收敛成一份实现，避免每个写点各写一遍
 *   （`remotePlaylistService` 的既有形态是同一套语义，可后续迁移）。
 *
 * ⚠️ `run` **必须是同步的**：写锁窗口内不得 `await`（`better-sqlite3` 是同步 API，
 * 锁内挂起只会把锁持有时间拉长、并让 `finally` 释放时机不可控）。慢 I/O（读音频头、
 * 读配置）一律在调用本函数**之前**完成。
 *
 * `skipWhen` 用于"任务已经开跑就跳过本轮"：取锁前先判一次（省钱），取锁后再判一次
 * （覆盖取锁窗口里刚好有任务启动的竞态）。
 */
export async function runIndexWrite<T>(
  dbPath: string,
  mode: IndexWriteMode,
  run: (db: Database.Database) => T,
  options?: { skipWhen?: () => boolean }
): Promise<IndexWriteOutcome<T>> {
  if (options?.skipWhen?.()) {
    return { ok: false, reason: 'skipped' };
  }
  try {
    return await withIndexWriteLock(dbPath, mode, async (): Promise<IndexWriteOutcome<T>> => {
      if (options?.skipWhen?.()) {
        return { ok: false, reason: 'skipped' };
      }
      const db = openIndexWrite(dbPath);
      try {
        return { ok: true, value: run(db) };
      } finally {
        db.close();
      }
    });
  } catch (error) {
    if (isIndexWriteLockedError(error)) {
      return { ok: false, reason: 'locked' };
    }
    throw error;
  }
}

/**
 * 一次性只读连接（调用方 `close()`）。
 */
export function openIndexReadOnce(dbPath: string): Database.Database {
  return new Database(dbPath, { readonly: true });
}

/** 关闭全部只读池。 */
export function closeIndexReadDbs(): void {
  for (const db of readOnlyDbs.values()) {
    try {
      db.close();
    } catch {
      // ignore
    }
  }
  readOnlyDbs.clear();
}
