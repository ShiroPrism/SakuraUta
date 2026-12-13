import Database from 'better-sqlite3';
import { MEDIA_KINDS, isExternalAudioSourceId, isMediaKind, type MediaKind } from '@okashi/core';
import { isPathUnderRoot, type ScanOutcome, type ScannedSong, type SubtitleFileRecord } from './scanner.js';
import { invalidateWordStatsMeta } from './wordStats.js';
import { withIndexWriteLock } from './writeLock.js';

export interface SongState extends ScannedSong {
  modifiedAtMs: number;
  durationSec: number;
  /**
   * 首次入库时间（毫秒时间戳）——「默认排序」（入库顺序）的排序键。
   *
   * 只在**首次 INSERT** 时取 `Date.now()`；重复 upsert 不改写它，`rebuild` 靠 `readSongStates`
   * 读回并回填（同 `durationSec` 的跨重建保留做法）。扫描产物恒为 `0`（未知），由
   * `upsertSongState` 在写库时补成 `Date.now()`。
   */
  firstSeenAt: number;
}

export function toSongState(song: ScannedSong): SongState {
  return { ...song, modifiedAtMs: song.mediaMtimeMs, durationSec: 0, firstSeenAt: 0 };
}

/**
 * 按视频条目归组本轮扫到的字幕源（含落选者），供 `song_subtitles` 落库。
 */
export function groupSubtitleFilesBySong(outcome: ScanOutcome): Map<string, SubtitleFileRecord[]> {
  const grouped = new Map<string, SubtitleFileRecord[]>();
  for (const source of outcome.subtitleFiles) {
    const list = grouped.get(source.songId) ?? [];
    list.push(source);
    grouped.set(source.songId, list);
  }
  return grouped;
}

/**
 * 删除豁免（ADR-0016，借鉴 SPlayer-Next unavailable_dirs 语义）：
 * 条目的 lrc 或 audio 路径落在任一不可用根下时，本轮不得判删除。
 * 视频条目的语义不变：`textPath` 是字幕、`mediaPath` 是视频（ADR-0027 §3 的列名重载）。
 */
export function isExemptFromRemoval(
  song: Pick<SongState, 'textPath' | 'mediaPath' | 'sourceId' | 'textSourceId'>,
  unavailableDirs: string[],
  unavailableMediaSourceIds: string[],
  unavailableTextSourceIds: string[]
): boolean {
  const mediaUnavailable = isExternalAudioSourceId(song.sourceId)
    ? false
    : song.sourceId
      ? unavailableMediaSourceIds.includes(song.sourceId)
      : unavailableDirs.some((root) => isPathUnderRoot(song.mediaPath, root));
  const textUnavailable = song.textSourceId
    ? unavailableTextSourceIds.includes(song.textSourceId)
    : unavailableDirs.some((root) => isPathUnderRoot(song.textPath, root));
  return mediaUnavailable || textUnavailable;
}

export function hasRemoteChangeValidator(
  song: Pick<
    SongState,
    | 'sourceId'
    | 'textSourceId'
    | 'mediaEtag'
    | 'mediaLastModified'
    | 'textEtag'
    | 'textLastModified'
    | 'textContentHash'
  >
): boolean {
  const mediaOk = !song.sourceId || Boolean(song.mediaEtag || song.mediaLastModified);
  // 远端字幕没有 ETag/Last-Modified 时仍以内容哈希作为有效变更判据（缓存键也用它），
  // 否则每轮增量都会把同一份字幕重新下载一次。
  const textOk = !song.textSourceId || Boolean(song.textEtag || song.textLastModified || song.textContentHash);
  return mediaOk && textOk;
}

export function songStateChanged(previous: SongState | undefined, current: SongState): boolean {
  if (!previous) {
    return true;
  }
  const previousSourceId = previous.sourceId ?? null;
  const currentSourceId = current.sourceId ?? null;
  const previousTextSourceId = previous.textSourceId ?? null;
  const currentTextSourceId = current.textSourceId ?? null;
  const previousRemoteTextPath = previous.remoteTextPath ?? null;
  const currentRemoteTextPath = current.remoteTextPath ?? null;
  const previousMediaEtag = previous.mediaEtag ?? null;
  const currentMediaEtag = current.mediaEtag ?? null;
  const previousMediaLastModified = previous.mediaLastModified ?? null;
  const currentMediaLastModified = current.mediaLastModified ?? null;
  const previousTextEtag = previous.textEtag ?? null;
  const currentTextEtag = current.textEtag ?? null;
  const previousTextLastModified = previous.textLastModified ?? null;
  const currentTextLastModified = current.textLastModified ?? null;
  const previousTextContentHash = previous.textContentHash ?? null;
  const currentTextContentHash = current.textContentHash ?? null;
  if (
    previous.textMtimeMs !== current.textMtimeMs ||
    previous.mediaMtimeMs !== current.mediaMtimeMs ||
    previous.fileSizeBytes !== current.fileSizeBytes ||
    previous.textPath !== current.textPath ||
    previous.mediaPath !== current.mediaPath ||
    previousSourceId !== currentSourceId ||
    previousTextSourceId !== currentTextSourceId ||
    previousRemoteTextPath !== currentRemoteTextPath ||
    previousMediaEtag !== currentMediaEtag ||
    previousMediaLastModified !== currentMediaLastModified ||
    previousTextEtag !== currentTextEtag ||
    previousTextLastModified !== currentTextLastModified ||
    previousTextContentHash !== currentTextContentHash
  ) {
    return true;
  }
  const isRemoteSource =
    (current.sourceId !== undefined && !isExternalAudioSourceId(current.sourceId)) ||
    current.textSourceId !== undefined;
  return isRemoteSource && !hasRemoteChangeValidator(current);
}

/**
 * `media_kind` 的读取口径（ADR-0030 N8）：这是全库唯一一处「DB 裸 TEXT → MediaKind」的入口。
 *
 * - 合法值 → 原样使用；
 * - **缺列 / 缺值** → `'audio'`；
 * - **非法值** → 同样按 `'audio'` 兜底，但每个索引器实例**只告警一次**。
 */
export function createMediaKindResolver(): (raw: string | undefined) => MediaKind {
  let warnedInvalidMediaKind = false;
  return (raw: string | undefined): MediaKind => {
    if (raw === undefined || raw === null) {
      return 'audio';
    }
    if (isMediaKind(raw)) {
      return raw;
    }
    if (!warnedInvalidMediaKind) {
      warnedInvalidMediaKind = true;
      console.warn(
        `[indexer] song_state.media_kind 出现非预期取值 ${JSON.stringify(raw)}，本轮按 'audio' 兜底；` +
          `合法取值为 ${MEDIA_KINDS.join(' / ')}（ADR-0030 N8）`
      );
    }
    return 'audio';
  };
}

export function readSongStates(
  db: Database.Database,
  resolveMediaKind: (raw: string | undefined) => MediaKind
): Map<string, SongState> {
  const rows = db
    .prepare(
      `
        SELECT song_id, text_path, media_path, text_mtime_ms, media_mtime_ms, file_size_bytes, modified_at_ms,
               duration_sec, first_seen_at, media_kind, source_id, text_source_id, remote_text_path,
               media_etag, media_last_modified, text_etag, text_last_modified, text_content_hash
        FROM song_state
      `
    )
    .all() as Array<{
    song_id: string;
    text_path: string;
    media_path: string;
    text_mtime_ms: number;
    media_mtime_ms: number;
    file_size_bytes?: number;
    modified_at_ms?: number;
    duration_sec?: number;
    first_seen_at?: number;
    media_kind?: string;
    source_id?: string | null;
    text_source_id?: string | null;
    remote_text_path?: string | null;
    media_etag?: string | null;
    media_last_modified?: string | null;
    text_etag?: string | null;
    text_last_modified?: string | null;
    text_content_hash?: string | null;
  }>;

  const map = new Map<string, SongState>();
  for (const row of rows) {
    map.set(row.song_id, {
      songId: row.song_id,
      textPath: row.text_path,
      mediaPath: row.media_path,
      mediaKind: resolveMediaKind(row.media_kind),
      textMtimeMs: Number(row.text_mtime_ms),
      mediaMtimeMs: Number(row.media_mtime_ms),
      fileSizeBytes: Number(row.file_size_bytes ?? 0),
      modifiedAtMs: Number(row.modified_at_ms ?? 0),
      durationSec: Number(row.duration_sec ?? 0),
      firstSeenAt: Number(row.first_seen_at ?? 0),
      sourceId: row.source_id ?? undefined,
      textSourceId: row.text_source_id ?? undefined,
      remoteTextPath: row.remote_text_path ?? undefined,
      mediaEtag: row.media_etag ?? null,
      mediaLastModified: row.media_last_modified ?? null,
      textEtag: row.text_etag ?? null,
      textLastModified: row.text_last_modified ?? null,
      textContentHash: row.text_content_hash ?? null
    });
  }

  return map;
}

export function upsertSongState(
  db: Database.Database,
  song: SongState,
  options?: { preserveMetadata?: boolean }
): void {
  const metaResetClause = options?.preserveMetadata
    ? ''
    : `,
        meta_title = NULL,
        meta_artist = NULL,
        meta_album = NULL,
        meta_has_cover = 0`;
  db.prepare(
    `
      INSERT INTO song_state (
        song_id, text_path, media_path, media_kind, text_mtime_ms, media_mtime_ms, file_size_bytes,
        modified_at_ms, duration_sec, first_seen_at, updated_at, source_id, text_source_id, remote_text_path,
        media_etag, media_last_modified, text_etag, text_last_modified, text_content_hash
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(song_id) DO UPDATE SET
        text_path = excluded.text_path,
        media_path = excluded.media_path,
        media_kind = excluded.media_kind,
        text_mtime_ms = excluded.text_mtime_ms,
        media_mtime_ms = excluded.media_mtime_ms,
        file_size_bytes = excluded.file_size_bytes,
        modified_at_ms = excluded.modified_at_ms,
        duration_sec = excluded.duration_sec,
        updated_at = excluded.updated_at,
        source_id = excluded.source_id,
        text_source_id = excluded.text_source_id,
        remote_text_path = excluded.remote_text_path,
        media_etag = excluded.media_etag,
        media_last_modified = excluded.media_last_modified,
        text_etag = excluded.text_etag,
        text_last_modified = excluded.text_last_modified,
        text_content_hash = excluded.text_content_hash${metaResetClause}
    `
  ).run(
    song.songId,
    song.textPath,
    song.mediaPath,
    song.mediaKind,
    song.textMtimeMs,
    song.mediaMtimeMs,
    song.fileSizeBytes,
    song.modifiedAtMs,
    song.durationSec,
    // `first_seen_at` 刻意**不在** `DO UPDATE SET` 里：重复 upsert（增量索引 / 元数据回填）不得
    // 改写首次入库时间，只有 `rebuild` 经 `readSongStates` 回填的既往值才能保住它。
    song.firstSeenAt > 0 ? song.firstSeenAt : Date.now(),
    Date.now(),
    song.sourceId ?? null,
    song.textSourceId ?? null,
    song.remoteTextPath ?? null,
    song.mediaEtag ?? null,
    song.mediaLastModified ?? null,
    song.textEtag ?? null,
    song.textLastModified ?? null,
    song.textContentHash ?? null
  );
}

/**
 * 写入一份视频下的全部字幕源（含落选者）。`song_subtitles` 是**纯诊断表**，
 * 不参与任何查询路径；落选字幕不产生歌词行（ADR-0027 §2 / §4）。
 */
export function upsertSubtitleFiles(db: Database.Database, songId: string, sources: SubtitleFileRecord[]): void {
  db.prepare('DELETE FROM song_subtitles WHERE song_id = ?;').run(songId);
  if (sources.length === 0) {
    return;
  }
  const insert = db.prepare(
    `
      INSERT INTO song_subtitles (song_id, subtitle_path, format, lang_suffix, is_primary, mtime_ms, size_bytes)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `
  );
  for (const source of sources) {
    insert.run(
      source.songId,
      source.subtitlePath,
      source.format,
      source.langSuffix,
      source.isPrimary ? 1 : 0,
      source.mtimeMs,
      source.sizeBytes
    );
  }
}

export async function deleteWebDavConnection(
  dbPath: string,
  connectionId: string
): Promise<{ songs: number; lyrics: number; tokens: number; subtitles: number }> {
  return withIndexWriteLock(dbPath, 'webdav-connection-remove', async () => {
    const db = new Database(dbPath);
    try {
      const hasSongState =
        (
          db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'song_state'").all() as Array<{
            name: string;
          }>
        ).length > 0;
      if (!hasSongState) {
        return { songs: 0, lyrics: 0, tokens: 0, subtitles: 0 };
      }
      const rows = db
        .prepare('SELECT song_id AS songId FROM song_state WHERE source_id = ? OR text_source_id = ?')
        .all(connectionId, connectionId) as Array<{ songId: string }>;
      const songIds = rows.map((row) => row.songId);
      if (songIds.length === 0) {
        return { songs: 0, lyrics: 0, tokens: 0, subtitles: 0 };
      }
      const placeholders = songIds.map(() => '?').join(', ');
      let tokens = 0;
      let lyrics = 0;
      let subtitles = 0;
      const remove = db.transaction(() => {
        tokens = db
          .prepare(
            `DELETE FROM lyric_tokens
             WHERE lyric_id IN (SELECT id FROM song_lyrics WHERE song_id IN (${placeholders}))`
          )
          .run(...songIds).changes;
        lyrics = db.prepare(`DELETE FROM song_lyrics WHERE song_id IN (${placeholders})`).run(...songIds).changes;
        subtitles = db.prepare(`DELETE FROM song_subtitles WHERE song_id IN (${placeholders})`).run(...songIds).changes;
        db.prepare(`DELETE FROM song_state WHERE song_id IN (${placeholders})`).run(...songIds);
      });
      remove();
      if (tokens > 0) {
        invalidateWordStatsMeta(db);
      }
      return { songs: songIds.length, lyrics, tokens, subtitles };
    } finally {
      db.close();
    }
  });
}
