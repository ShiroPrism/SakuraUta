/**
 * 远程曲目目录（在线歌单的持久化承载，ADR-0042）。
 *
 * 三张表是**用户数据表**（ADR-0011 的分层概念）：`rebuild` 的枚举式 DELETE 不触碰它们；
 * 歌词经 `remote:` songId **投影**进 `song_lyrics` / `lyric_tokens`（派生数据，可幂等再生）。
 *
 * 本模块只承载：DDL、行级读写助手（纯函数，接受调用方给的 db 句柄）。
 * - 写路径：主要由 `SqliteIndexer` 的方法在索引库写锁内调用（`index.ts`）；
 *   用户数据表的行级删除助手 `deleteRemotePlaylistRow` 因 main 侧短写需要单独导出，
 *   事务与写锁仍由调用方持有；
 * - 读路径：桌面端 `remoteLibraryService` 用只读连接调用同一份 SQL（不抄第二份）。
 */

import type Database from 'better-sqlite3';
import { REMOTE_LYRIC_STATES, buildRemoteSongId, parseRemoteSongId, type RemoteLyricState } from '@okashi/core';
import { invalidateWordStatsMeta } from './wordStats.js';

/** 歌词状态：单一来源在 `@okashi/core`（跨包契约，ADR-0042）。 */
export { REMOTE_LYRIC_STATES };
export type { RemoteLyricState };

/**
 * 幂等补列（ADR-0043 决策 2.2 的落地层①）。
 *
 * SQLite 的 `ALTER TABLE ... ADD COLUMN` 不支持 `IF NOT EXISTS`，故先查 `PRAGMA table_info`。
 * 旧库（ADR-0043 之前建的）缺该列时在此补上，**数据完整保留，不需重建索引**（ADR-0030）。
 */
function ensureColumn(db: Database.Database, table: string, column: string, declType: string): void {
  const info = db.pragma(`table_info(${table})`) as Array<{ name: string }>;
  if (info.some((column_) => column_.name === column)) {
    return;
  }
  db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${declType}`);
}

export function ensureRemoteSchema(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS remote_playlists (
      id INTEGER PRIMARY KEY,
      provider TEXT NOT NULL,
      external_playlist_id TEXT NOT NULL,
      name TEXT NOT NULL,
      cover_url TEXT,
      description TEXT,
      source_url TEXT,
      last_synced_at INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      UNIQUE (provider, external_playlist_id)
    );
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS remote_tracks (
      song_id TEXT PRIMARY KEY,
      provider TEXT NOT NULL,
      external_id TEXT NOT NULL,
      title TEXT NOT NULL,
      artists_json TEXT NOT NULL DEFAULT '[]',
      album TEXT,
      duration_ms INTEGER NOT NULL DEFAULT 0,
      pic_id TEXT,
      playable INTEGER NOT NULL DEFAULT 1,
      unplayable_reason TEXT,
      source_provider TEXT,
      source_id TEXT,
      source_channel TEXT,
      lyric_lrc TEXT,
      lyric_state TEXT NOT NULL DEFAULT 'missing',
      local_song_id TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
  `);

  // ADR-0043 决策 2.2：新增列走「补列」而非重建（旧库已有数据须保留）。
  // 落地三层（ADR-0030）：① `ensureRemoteSchema`（只在 indexer 跑）② 读路径自愈点 ③ 缺列兜底。
  // 旧库的既有行 `source_channel` 为 NULL，语义 = 「走平台官方通道」，与 ADR-0043 之前一致。
  ensureColumn(db, 'remote_tracks', 'source_channel', 'TEXT');

  db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_remote_tracks_provider_external
    ON remote_tracks(provider, external_id);
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS remote_playlist_tracks (
      playlist_id INTEGER NOT NULL,
      song_id TEXT NOT NULL,
      position INTEGER NOT NULL,
      PRIMARY KEY (playlist_id, song_id)
    );
  `);

  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_remote_playlist_tracks_song
    ON remote_playlist_tracks(song_id);
  `);
}

export interface RemotePlaylistMeta {
  provider: string;
  externalId: string;
  name: string;
  coverUrl?: string | null;
  description?: string | null;
  sourceUrl?: string | null;
}

/** 逐曲 upsert 的输入（worker 侧逐曲落库，取消后已落进度保留）。 */
export interface RemoteTrackInput {
  provider: string;
  externalId: string;
  title: string;
  artists: string[];
  album?: string | null;
  durationMs?: number | null;
  picId?: string | null;
  playable?: boolean;
  unplayableReason?: string | null;
  sourceProvider?: string | null;
  sourceId?: string | null;
  /**
   * 导入期实际取源的**解析通道**（ADR-0043 决策 2.2）。
   * `null` = 旧库既有行 / 走平台官方通道（与 ADR-0043 之前语义一致）。
   */
  sourceChannel?: string | null;
  lyricLrc?: string | null;
  lyricState: RemoteLyricState;
}

export interface RemotePlaylistRecord {
  rowId: number;
  provider: string;
  externalPlaylistId: string;
  name: string;
  coverUrl: string | null;
  description: string | null;
  sourceUrl: string | null;
  lastSyncedAt: number;
  createdAt: number;
}

export interface RemotePlaylistSummary extends RemotePlaylistRecord {
  trackCount: number;
}

export interface RemoteTrackRecord {
  songId: string;
  provider: string;
  externalId: string;
  title: string;
  artists: string[];
  album: string | null;
  durationMs: number;
  picId: string | null;
  playable: boolean;
  unplayableReason: string | null;
  sourceProvider: string | null;
  sourceId: string | null;
  /** 实际取源的解析通道（ADR-0043）；`null` = 平台官方通道 / 旧库既有行。 */
  sourceChannel: string | null;
  lyricLrc: string | null;
  lyricState: RemoteLyricState;
  localSongId: string | null;
  updatedAt: number;
}

function parseArtists(json: string): string[] {
  try {
    const parsed: unknown = JSON.parse(json);
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : [];
  } catch {
    return [];
  }
}

function isLyricState(value: unknown): value is RemoteLyricState {
  return typeof value === 'string' && (REMOTE_LYRIC_STATES as readonly string[]).includes(value);
}

interface RemotePlaylistRowShape {
  id: number;
  provider: string;
  external_playlist_id: string;
  name: string;
  cover_url: string | null;
  description: string | null;
  source_url: string | null;
  last_synced_at: number;
  created_at: number;
  track_count?: number;
}

function mapPlaylistRow(row: RemotePlaylistRowShape): RemotePlaylistRecord {
  return {
    rowId: row.id,
    provider: row.provider,
    externalPlaylistId: row.external_playlist_id,
    name: row.name,
    coverUrl: row.cover_url,
    description: row.description,
    sourceUrl: row.source_url,
    lastSyncedAt: row.last_synced_at,
    createdAt: row.created_at
  };
}

interface RemoteTrackRowShape {
  song_id: string;
  provider: string;
  external_id: string;
  title: string;
  artists_json: string;
  album: string | null;
  duration_ms: number;
  pic_id: string | null;
  playable: number;
  unplayable_reason: string | null;
  source_provider: string | null;
  source_id: string | null;
  /** ADR-0043 新增列；旧库可能无此列（读路径兜底为 `null`）。 */
  source_channel?: string | null;
  lyric_lrc: string | null;
  lyric_state: string;
  local_song_id: string | null;
  updated_at: number;
}

function mapTrackRow(row: RemoteTrackRowShape): RemoteTrackRecord {
  return {
    songId: row.song_id,
    provider: row.provider,
    externalId: row.external_id,
    title: row.title,
    artists: parseArtists(row.artists_json),
    album: row.album,
    durationMs: row.duration_ms,
    picId: row.pic_id,
    playable: row.playable !== 0,
    unplayableReason: row.unplayable_reason,
    sourceProvider: row.source_provider,
    sourceId: row.source_id,
    sourceChannel: row.source_channel ?? null,
    lyricLrc: row.lyric_lrc,
    lyricState: isLyricState(row.lyric_state) ? row.lyric_state : 'missing',
    localSongId: row.local_song_id,
    updatedAt: row.updated_at
  };
}

/** upsert 歌单行，返回本地行 id。`last_synced_at` 每次写入刷新为 `now`。 */
export function upsertRemotePlaylistRow(db: Database.Database, meta: RemotePlaylistMeta, now: number): number {
  db.prepare(
    `
      INSERT INTO remote_playlists
        (provider, external_playlist_id, name, cover_url, description, source_url, last_synced_at, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(provider, external_playlist_id) DO UPDATE SET
        name = excluded.name,
        cover_url = excluded.cover_url,
        description = excluded.description,
        source_url = excluded.source_url,
        last_synced_at = excluded.last_synced_at
    `
  ).run(
    meta.provider,
    meta.externalId,
    meta.name,
    meta.coverUrl ?? null,
    meta.description ?? null,
    meta.sourceUrl ?? null,
    now,
    now
  );

  const row = db
    .prepare('SELECT id FROM remote_playlists WHERE provider = ? AND external_playlist_id = ?')
    .get(meta.provider, meta.externalId) as { id: number } | undefined;
  if (!row) {
    throw new Error(`remote_playlists upsert 后未找到行：${meta.provider}/${meta.externalId}`);
  }
  return row.id;
}

/** upsert 曲目行（songId 由 provider + externalId 派生；`updated_at` 刷新）。 */
export function upsertRemoteTrackRow(db: Database.Database, track: RemoteTrackInput, now: number): string {
  const songId = buildRemoteSongId(track.provider, track.externalId);
  db.prepare(
    `
      INSERT INTO remote_tracks
        (song_id, provider, external_id, title, artists_json, album, duration_ms, pic_id,
         playable, unplayable_reason, source_provider, source_id, source_channel,
         lyric_lrc, lyric_state, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(song_id) DO UPDATE SET
        title = excluded.title,
        artists_json = excluded.artists_json,
        album = excluded.album,
        duration_ms = excluded.duration_ms,
        pic_id = excluded.pic_id,
        playable = excluded.playable,
        unplayable_reason = excluded.unplayable_reason,
        source_provider = excluded.source_provider,
        source_id = excluded.source_id,
        source_channel = excluded.source_channel,
        lyric_lrc = excluded.lyric_lrc,
        lyric_state = excluded.lyric_state,
        updated_at = excluded.updated_at
    `
  ).run(
    songId,
    track.provider,
    track.externalId,
    track.title,
    JSON.stringify(track.artists),
    track.album ?? null,
    Math.max(0, Math.round(track.durationMs ?? 0)),
    track.picId ?? null,
    track.playable === false ? 0 : 1,
    track.unplayableReason ?? null,
    track.sourceProvider ?? null,
    track.sourceId ?? null,
    track.sourceChannel ?? null,
    track.lyricLrc ?? null,
    track.lyricState,
    now,
    now
  );
  return songId;
}

/** 整体替换歌单成员与顺序（position = 数组下标）。 */
export function replaceRemotePlaylistTracks(db: Database.Database, playlistId: number, songIds: string[]): void {
  db.prepare('DELETE FROM remote_playlist_tracks WHERE playlist_id = ?').run(playlistId);
  const insert = db.prepare('INSERT INTO remote_playlist_tracks (playlist_id, song_id, position) VALUES (?, ?, ?)');
  songIds.forEach((songId, index) => {
    insert.run(playlistId, songId, index);
  });
}

/**
 * 列出「缺投影」的曲目（收敛式重投影的取数口，ADR-0042 决策 7 的 2026-10-05 修订注记）：
 * 有权威歌词、**未退役**（未本地化）、且 `song_lyrics` 里尚无该 songId 的投影行。
 *
 * 缺投影 = 需要补投影；已退役投影的曲目**必须排除** —— 否则收敛会把双身份复活
 * （同一首歌在搜索里同时以本地与远程出现、词频翻倍，与决策 4 相悖）。
 */
export function listRemoteTracksMissingProjection(db: Database.Database): Array<{ songId: string; lyricLrc: string }> {
  const rows = db
    .prepare(
      `SELECT t.song_id AS songId, t.lyric_lrc AS lyricLrc
       FROM remote_tracks t
       WHERE t.lyric_state = 'ok'
         AND t.lyric_lrc IS NOT NULL
         AND length(trim(t.lyric_lrc)) > 0
         AND t.local_song_id IS NULL
         AND NOT EXISTS (SELECT 1 FROM song_lyrics l WHERE l.song_id = t.song_id)`
    )
    .all() as Array<{ songId: string; lyricLrc: string }>;
  return rows;
}

/** 读单曲记录（含歌词文本与能力标记）。 */
export function readRemoteTrackRecord(db: Database.Database, songId: string): RemoteTrackRecord | null {
  const row = db.prepare('SELECT * FROM remote_tracks WHERE song_id = ?').get(songId) as
    RemoteTrackRowShape | undefined;
  return row ? mapTrackRow(row) : null;
}

/** 批量读曲目记录（搜索结果 / 队列的展示元数据来源）。 */
export function readRemoteTrackRecords(db: Database.Database, songIds: string[]): RemoteTrackRecord[] {
  if (songIds.length === 0) {
    return [];
  }
  const placeholders = songIds.map(() => '?').join(', ');
  const rows = db
    .prepare(`SELECT * FROM remote_tracks WHERE song_id IN (${placeholders})`)
    .all(...songIds) as RemoteTrackRowShape[];
  return rows.map(mapTrackRow);
}

/** 歌单列表（含曲目数）。 */
export function readRemotePlaylistSummaries(db: Database.Database): RemotePlaylistSummary[] {
  const rows = db
    .prepare(
      `
        SELECT p.*, COUNT(pt.song_id) AS track_count
        FROM remote_playlists p
        LEFT JOIN remote_playlist_tracks pt ON pt.playlist_id = p.id
        GROUP BY p.id
        ORDER BY p.created_at DESC
      `
    )
    .all() as RemotePlaylistRowShape[];
  return rows.map((row) => ({ ...mapPlaylistRow(row), trackCount: Number(row.track_count ?? 0) }));
}

/** 读歌单行（不存在返回 null）。 */
export function readRemotePlaylistRow(db: Database.Database, playlistId: number): RemotePlaylistRecord | null {
  const row = db.prepare('SELECT * FROM remote_playlists WHERE id = ?').get(playlistId) as
    RemotePlaylistRowShape | undefined;
  return row ? mapPlaylistRow(row) : null;
}

/** 读歌单成员（按 position 排序的完整曲目记录）。 */
export function readRemotePlaylistTracks(db: Database.Database, playlistId: number): RemoteTrackRecord[] {
  const rows = db
    .prepare(
      `
        SELECT t.*
        FROM remote_playlist_tracks pt
        JOIN remote_tracks t ON t.song_id = pt.song_id
        WHERE pt.playlist_id = ?
        ORDER BY pt.position ASC
      `
    )
    .all(playlistId) as RemoteTrackRowShape[];
  return rows.map(mapTrackRow);
}

export interface DeleteRemotePlaylistResult {
  deleted: boolean;
  removedTrackIds: string[];
  retainedTrackIds: string[];
}

/**
 * 删除一张在线歌单及其**本次失去归属**的孤儿远程曲目。
 *
 * 调用方负责事务与索引库写锁。判定只针对删除前捕获的成员 songId，刻意不复用全局
 * `findOrphanRemoteSongIds` —— 后者会把与本次删除无关的历史孤儿一并清掉。
 *
 * 保留优先级：仍被其他歌单引用 > 历史已本地化（`local_song_id IS NOT NULL`）> 孤儿。
 */
export function deleteRemotePlaylistRow(db: Database.Database, playlistId: number): DeleteRemotePlaylistResult {
  const playlist = db.prepare('SELECT id FROM remote_playlists WHERE id = ?').get(playlistId) as
    { id: number } | undefined;
  if (!playlist) {
    return { deleted: false, removedTrackIds: [], retainedTrackIds: [] };
  }

  const memberRows = db
    .prepare('SELECT song_id AS songId FROM remote_playlist_tracks WHERE playlist_id = ? ORDER BY position ASC')
    .all(playlistId) as Array<{ songId: string }>;
  const memberSongIds = memberRows.map((row) => row.songId);

  db.prepare('DELETE FROM remote_playlist_tracks WHERE playlist_id = ?').run(playlistId);
  db.prepare('DELETE FROM remote_playlists WHERE id = ?').run(playlistId);

  const classify = db.prepare(
    `SELECT
       t.local_song_id AS localSongId,
       EXISTS (
         SELECT 1 FROM remote_playlist_tracks pt WHERE pt.song_id = t.song_id
       ) AS referenced
     FROM remote_tracks t
     WHERE t.song_id = ?`
  );

  const removedTrackIds: string[] = [];
  const retainedTrackIds: string[] = [];
  for (const songId of memberSongIds) {
    const row = classify.get(songId) as { localSongId: string | null; referenced: number } | undefined;
    if (!row) {
      continue;
    }
    if (row.referenced !== 0 || row.localSongId !== null) {
      retainedTrackIds.push(songId);
    } else {
      removedTrackIds.push(songId);
    }
  }

  if (removedTrackIds.length > 0) {
    deleteLyricsForSongIds(db, removedTrackIds);
    deleteRemoteTrackRows(db, removedTrackIds);
    // 统计表由独立后台 light 任务重建；先作废 meta，避免删除后继续展示旧词表。
    invalidateWordStatsMeta(db);
  }

  return { deleted: true, removedTrackIds, retainedTrackIds };
}

/** 孤儿：不属于任何歌单、且没有本地下载链接的远程曲目。 */
export function findOrphanRemoteSongIds(db: Database.Database): string[] {
  const rows = db
    .prepare(
      `
        SELECT song_id AS songId FROM remote_tracks
        WHERE local_song_id IS NULL
          AND song_id NOT IN (SELECT song_id FROM remote_playlist_tracks)
      `
    )
    .all() as Array<{ songId: string }>;
  return rows.map((row) => row.songId);
}

/** 删除曲目行（投影的清理由调用方负责，保持「行 / 投影」两件事显式）。 */
export function deleteRemoteTrackRows(db: Database.Database, songIds: string[]): void {
  if (songIds.length === 0) {
    return;
  }
  const placeholders = songIds.map(() => '?').join(', ');
  db.prepare(`DELETE FROM remote_tracks WHERE song_id IN (${placeholders})`).run(...songIds);
}

/** 删除一组 songId 的歌词投影（先 token 后行，不依赖 FK 级联：`foreign_keys` pragma 未启用）。 */
export function deleteLyricsForSongIds(db: Database.Database, songIds: string[]): void {
  if (songIds.length === 0) {
    return;
  }
  const placeholders = songIds.map(() => '?').join(', ');
  db.prepare(
    `DELETE FROM lyric_tokens WHERE lyric_id IN (SELECT id FROM song_lyrics WHERE song_id IN (${placeholders}))`
  ).run(...songIds);
  db.prepare(`DELETE FROM song_lyrics WHERE song_id IN (${placeholders})`).run(...songIds);
}

/** 标记远程曲目为历史已本地化（ADR-0042；产品不再产生新值，ADR-0050）：写 `local_song_id`。 */
export function markRemoteTrackDownloadedRow(
  db: Database.Database,
  songId: string,
  localSongId: string,
  now: number
): boolean {
  const result = db
    .prepare('UPDATE remote_tracks SET local_song_id = ?, updated_at = ? WHERE song_id = ?')
    .run(localSongId, now, songId);
  return result.changes > 0;
}

/** 该 songId 是否已有歌词投影。 */
export function hasLyricsProjection(db: Database.Database, songId: string): boolean {
  const row = db.prepare('SELECT COUNT(*) AS count FROM song_lyrics WHERE song_id = ?').get(songId) as
    { count: number } | undefined;
  return Number(row?.count ?? 0) > 0;
}

/** 解析远程 songId 的 provider（供展示 / 排查；不合法返回 null）。 */
export function providerOfRemoteSongId(songId: string): string | null {
  return parseRemoteSongId(songId)?.provider ?? null;
}
