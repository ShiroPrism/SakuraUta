/**
 * 索引库（`data/okashi.sqlite`）的**唯一连接入口**（ADR-0038 决策 2）。
 *
 * 纪律：
 * - `openIndexRead(dbPath)`：只读、按路径池化。
 * - `openIndexReadOnce(dbPath)`：一次性只读连接（调用方负责 `close()`）。
 * - `openIndexWrite(dbPath)`：每次新建并应用写 pragma（调用方负责 `close()`）。
 * - 调用方**不得** `close()` 只读池返回的连接（池化句柄归本模块所有）。
 */
import Database from 'better-sqlite3';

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
  const db = new Database(dbPath);
  applyWritePragmas(db);
  return db;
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
