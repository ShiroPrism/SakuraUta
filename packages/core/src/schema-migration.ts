/**
 * 索引库（`data/okashi.sqlite`）schema 标识符的迁移与兼容解析（ADR-0030 §3）。
 *
 * ## 为什么这段知识住在 `@okashi/core`
 *
 * 「哪个列应该叫什么」是**跨进程共享的持久化契约**，不是某一侧的实现细节：
 *
 * - 写路径权威点：`packages/indexer` 的 `ensureSchema()`（任何一次 index / rebuild 后必定收敛）；
 * - 读路径自愈点：`apps/desktop` main 的 `songLibraryService.ensureSongMetadataColumns()`
 *   —— `ensureSchema()` 只在 indexer 侧调用，而读路径是纯只读的、**可能先于任何一次索引运行**。
 *   缺它就会出现「用户升级后打开应用就查不到歌」。
 *
 * 两者分处不同包（desktop 刻意不依赖 `@okashi/indexer` —— 那会把 `jp-nlp` / lindera 原生绑定
 * 与 `music-metadata` 一起打进 main 进程），因此若各写一份，就有了**两份会漂移的改名清单** ——
 * 而消除这类漂移正是本次重构的目的。放在 `core` 里即可只写一份：`core` 无运行时依赖、
 * 已是 desktop 依赖、且它本来就持有 `MEDIA_KINDS`（`media_kind` 列的值域契约），同一类归属。
 *
 * ⚠️ 这里用**结构化类型** `SchemaMigrationDb` 而不是 `better-sqlite3` 的 `Database`，
 * 就是为了让 `core` 不引入任何 DB 依赖。
 */

/** 迁移器需要的最小 DB 能力（结构化类型，见文件头说明）。 */
export interface SchemaMigrationDb {
  prepare(sql: string): { all(): unknown[] };
  exec(sql: string): void;
}

/** 一对「旧名 → 现名」。 */
export interface SchemaRenamePair {
  readonly legacy: string;
  readonly current: string;
}

/**
 * `song_state` 的列改名（ADR-0030 §2）。
 *
 * 旧名对视频条目**说谎**：`lrc_path` 存的是字幕、`audio_path` 存的是视频文件。
 * 现名用中性上位词：`text_*` 同时覆盖歌词与字幕，`media_*` 同时覆盖音频与视频。
 */
export const SONG_STATE_RENAMES: readonly SchemaRenamePair[] = [
  { legacy: 'lrc_path', current: 'text_path' },
  { legacy: 'audio_path', current: 'media_path' },
  { legacy: 'lrc_mtime_ms', current: 'text_mtime_ms' },
  { legacy: 'audio_mtime_ms', current: 'media_mtime_ms' }
];

/**
 * 字幕源登记表的改名。表名与两列一起改（ADR-0030 §2）：
 * `subtitle_source` 是全库唯一游离于 `song_` / `lyric_` / `line_` 词根族之外的主库表，
 * 且列 `video_song_id` 带着全仓唯一的 `video_` 前缀（值本身已带 `video:` 命名空间前缀，
 * 列名不必再重复一次）。
 *
 * ⚠️ `format` / `lang_suffix` / `is_primary` / `mtime_ms` / `size_bytes` **不改**。
 */
export const LEGACY_SUBTITLE_TABLE = 'subtitle_source';
export const SUBTITLE_TABLE = 'song_subtitles';
export const SUBTITLE_RENAMES: readonly SchemaRenamePair[] = [
  { legacy: 'video_song_id', current: 'song_id' },
  { legacy: 'path', current: 'subtitle_path' }
];

/** 表是否存在（`sqlite_master` 探测）。 */
function hasTable(db: SchemaMigrationDb, table: string): boolean {
  const rows = db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = '${table}';`).all() as Array<{
    name: string;
  }>;
  return rows.length > 0;
}

/** 表的现有列名集合（表不存在时为空集）。 */
function columnNames(db: SchemaMigrationDb, table: string): Set<string> {
  const rows = db.prepare(`PRAGMA table_info(${table});`).all() as Array<{ name: string }>;
  return new Set(rows.map((row) => row.name));
}

/**
 * 解析「该用哪个列名读」：**现名优先 → 旧名兜底 → 现名**（都没有时返回现名，让查询自然报错而不是静默取错列）。
 *
 * 这是 ADR-0030 §3 的第三层（只读兜底）：即使迁移没能执行（库只读、迁移抛错），
 * 只读路径也不会立刻崩掉。⚠️ **它是有期限的过渡态** —— 下一次任意索引运行后库必定收敛到现名，
 * 届时散落在调用方的旧名分支应当删除，否则会变成新的考古层。
 */
export function resolveIndexColumn(
  db: SchemaMigrationDb,
  table: string,
  current: string,
  legacy: string
): string {
  const columns = columnNames(db, table);
  return columns.has(current) ? current : columns.has(legacy) ? legacy : current;
}

/** 一次迁移做了什么（供日志与测试断言）。 */
export interface SchemaMigrationReport {
  renamedTable: boolean;
  renamedColumns: string[];
}

/**
 * 幂等、**双向可重入**的 schema 标识符迁移（ADR-0030 §3）。
 *
 * 语义：
 * - 旧名存在且现名不存在 → `RENAME`（保留数据、自动改写依赖索引与视图）；
 * - 现名已存在（新库、或已迁移过）→ 不动；
 * - 两者都不存在（全新库）→ 不动，后续 `CREATE TABLE` 直接建成现名；
 * - 反复调用安全。
 *
 * ⚠️ **顺序是硬要求**：表改名必须在列改名**之前**。反过来的话，`subtitle_source` 的两列
 * 会被先改名，然后整张表才被改名 —— 中间态下若任一步失败，旧代码面对的是「表还是旧名、
 * 但列已是新名」的组合，比不改更难排查。
 *
 * ⚠️ 调用方必须在**任何 `CREATE TABLE IF NOT EXISTS` 之前**调用它。否则
 * `CREATE TABLE IF NOT EXISTS song_subtitles` 会先建出一张空的新表，
 * 使 `RENAME TO` 因「现名已存在」被跳过 —— 结果是旧数据被留在一张没人读的表里。
 */
export function migrateIndexSchemaIdentifiers(db: SchemaMigrationDb): SchemaMigrationReport {
  const report: SchemaMigrationReport = { renamedTable: false, renamedColumns: [] };

  if (hasTable(db, LEGACY_SUBTITLE_TABLE) && !hasTable(db, SUBTITLE_TABLE)) {
    db.exec(`ALTER TABLE ${LEGACY_SUBTITLE_TABLE} RENAME TO ${SUBTITLE_TABLE};`);
    report.renamedTable = true;
  }

  const renameColumns = (table: string, pairs: readonly SchemaRenamePair[]): void => {
    if (!hasTable(db, table)) {
      return;
    }
    const columns = columnNames(db, table);
    for (const { legacy, current } of pairs) {
      if (columns.has(legacy) && !columns.has(current)) {
        db.exec(`ALTER TABLE ${table} RENAME COLUMN ${legacy} TO ${current};`);
        columns.delete(legacy);
        columns.add(current);
        report.renamedColumns.push(`${table}.${legacy}→${current}`);
      }
    }
  };

  renameColumns('song_state', SONG_STATE_RENAMES);
  renameColumns(SUBTITLE_TABLE, SUBTITLE_RENAMES);

  return report;
}
