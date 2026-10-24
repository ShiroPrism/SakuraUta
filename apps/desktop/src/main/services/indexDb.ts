/**
 * 索引库（`data/okashi.sqlite`）的**唯一连接入口**（ADR-0038 决策 2）。
 *
 * 为什么要有这个模块（审计 A-07）：
 * - 此前 desktop 侧有 8 个 `new Database` 入口、三种连接纪律（常驻池 / 每次新开 /
 *   读路径以 rw 打开），两处 handler 直接开库；pragma 与 schema 收敛点各写各的。
 * - 「读路径以 rw 打开」的真实动机是**跑迁移**（`ensureSongStateSchema`），
 *   于是迁移与查询混在同一个连接里，无法判断某次打开到底会不会写库。
 *
 * 现在的纪律：
 * - `openIndexRead(dbPath)`：只读、按路径池化；**首次打开前**用一次性写连接把 schema 收敛掉
 *   （`migrateIndexSchemaIdentifiers` + `meta_*` 补列），此后查询路径永不写库。
 * - `openIndexReadOnce(dbPath, { migrateSchema: false })`：一次性只读连接，跳过 schema 写迁移，
 *   供只读 worker 使用；调用方必须保证常规读路径已完成收敛。
 * - `openIndexWrite(dbPath)`：每次新建，**调用方负责 `close()`**（写操作都是短事务）。
 * - 调用方**不得** `close()` 只读池返回的连接（池化句柄归本模块所有）。
 */
import Database from 'better-sqlite3';
import { migrateIndexSchemaIdentifiers } from '@okashi/core';

/** 只读连接池：better-sqlite3 是同步 API，每次 open/close 都阻塞事件循环；`<video>` 一次
 *  播放会发多个 Range 请求、歌曲列表会命中多次路径解析 —— 句柄必须复用。 */
const readOnlyDbs = new Map<string, Database.Database>();

/** 已完成 schema 收敛的库路径（进程内一次，替代此前「每次调用都探测/ALTER」的形态）。 */
const schemaConverged = new Set<string>();

/** 与 `packages/indexer` 的 `applyPerformancePragmas` 同源（写连接用）。 */
function applyWritePragmas(db: Database.Database): void {
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA synchronous = NORMAL;');
  db.exec('PRAGMA temp_store = MEMORY;');
  db.exec('PRAGMA mmap_size = 268435456;');
  db.exec('PRAGMA cache_size = -65536;');
  db.exec('PRAGMA wal_autocheckpoint = 1000;');
}

/** `song_state` 是否存在（全新库/未索引过时不存在，不能盲目 ALTER）。 */
function hasSongStateTable(db: Database.Database): boolean {
  const rows = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'song_state'")
    .all() as Array<{ name: string }>;
  return rows.length > 0;
}

/** `meta_*` 是后加列（元数据缓存）；在库已建表时才补，缺表时留给 indexer 的 ensureSchema 建。 */
function ensureSongMetadataColumns(db: Database.Database): void {
  const columnNames = new Set(
    (db.prepare('PRAGMA table_info(song_state)').all() as Array<{ name: string }>).map((column) => column.name)
  );
  if (!columnNames.has('meta_title')) {
    db.exec('ALTER TABLE song_state ADD COLUMN meta_title TEXT');
  }
  if (!columnNames.has('meta_artist')) {
    db.exec('ALTER TABLE song_state ADD COLUMN meta_artist TEXT');
  }
  if (!columnNames.has('meta_album')) {
    db.exec('ALTER TABLE song_state ADD COLUMN meta_album TEXT');
  }
  if (!columnNames.has('meta_has_cover')) {
    db.exec('ALTER TABLE song_state ADD COLUMN meta_has_cover INTEGER DEFAULT 0');
  }
}

/**
 * `remote_tracks` 的后加列（ADR-0043 决策 2.2 的落地层②：读路径自愈）。
 *
 * `source_channel` 记录导入期实际取源的解析通道（`gdstudio` = 平台只给试听片段时的换通道结果）。
 * 旧库无此列；读侧 `mapTrackRow` 已用 `?? null` 兜底，本处保证**首次打开**就补上，
 * 避免每次查询都依赖兜底分支。
 *
 * 与 `ensureSongMetadataColumns` 同理：`remote_tracks` 缺表时留给 indexer 的
 * `ensureRemoteSchema` 建，**不盲目ALTER**。
 */
function ensureRemoteTrackColumns(db: Database.Database): void {
  const hasTable =
    (
      db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'remote_tracks'").all() as Array<{
        name: string;
      }>
    ).length > 0;
  if (!hasTable) {
    return;
  }
  const columnNames = new Set(
    (db.prepare('PRAGMA table_info(remote_tracks)').all() as Array<{ name: string }>).map((column) => column.name)
  );
  if (!columnNames.has('source_channel')) {
    db.exec('ALTER TABLE remote_tracks ADD COLUMN source_channel TEXT');
  }
}

/**
 * 首次打开某个库路径时收敛一次 schema（ADR-0030 §3 的读路径自愈点）。
 *
 * ⚠️ 顺序与 indexer 的 `ensureSchema` 一致：改名迁移必须在任何 CREATE/ALTER 之前
 * （反过来的话「表还是旧名、列已是新名」的中间态会让人查不出问题）。
 *
 * ⚠️ **只有确实收敛过才标记完成**（2026-10-03 修复）：全新库首次打开时 `song_state`
 * 还不存在（由随后的 indexer 建表，其 CREATE 不含 `meta_*`），若此时就记「已收敛」，
 * 同进程内再也不会补列 —— 实测症状是索引跑完后 `/api/songs` 报
 * `no such column: meta_title`（外部歌单导入自测在临时新库上抓到；重启后首开会补列自愈）。
 * 未收敛就返回、下次打开重试，代价只是表出现前每次写连接多一次探测。
 */
function ensureSchemaConverged(dbPath: string): void {
  if (schemaConverged.has(dbPath)) {
    return;
  }
  const db = new Database(dbPath);
  try {
    applyWritePragmas(db);
    if (hasSongStateTable(db)) {
      migrateIndexSchemaIdentifiers(db);
      ensureSongMetadataColumns(db);
      ensureRemoteTrackColumns(db);
      schemaConverged.add(dbPath);
    }
  } finally {
    db.close();
  }
}

/** 只读连接（池化）。首次打开前确保 schema 已收敛。 */
export function openIndexRead(dbPath: string): Database.Database {
  const cached = readOnlyDbs.get(dbPath);
  if (cached) {
    return cached;
  }

  ensureSchemaConverged(dbPath);
  const db = new Database(dbPath, { readonly: true });
  db.pragma('journal_mode = WAL');
  readOnlyDbs.set(dbPath, db);
  return db;
}

/** 写连接（每次新建，调用方 `close()`）。 */
export function openIndexWrite(dbPath: string): Database.Database {
  ensureSchemaConverged(dbPath);
  const db = new Database(dbPath);
  applyWritePragmas(db);
  return db;
}

/**
 * 一次性只读连接（调用方 `close()`）。
 *
 * 用于单次查询（歌词行 / 行 token / 曲库列表）：池化对这些调用收益有限，
 * 而「不得 close 池句柄」的纪律对一次性读取反而容易踩错，故显式区分两种入口。
 */
export function openIndexReadOnce(dbPath: string, options?: { migrateSchema?: boolean }): Database.Database {
  const migrateSchema = options?.migrateSchema !== false;
  if (migrateSchema) {
    ensureSchemaConverged(dbPath);
  }
  const db = new Database(dbPath, { readonly: true });
  if (migrateSchema) {
    db.pragma('journal_mode = WAL');
  }
  return db;
}

/** 关闭全部只读池（历史入口名见 `fileResolver.closeReadOnlyDbs` / `videoResolver.closeVideoReadOnlyDbs`）。 */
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
