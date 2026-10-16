/**
 * 远程目录的**读面**（ADR-0042）：列表 / 详情 / 单曲元数据 / 封面引用。
 *
 * 纪律：
 * - 只读，经 `indexDb.openIndexRead`（池化句柄**不得 close**）；
 * - SQL 不在这里手写 —— 用 `@okashi/indexer` 的读助手（与写路径同源、单一实现）；
 * - **schema 未建时返回空**（远程表由首次在线导入由 indexer 创建）：全新库/未导入过 = 空列表，
 *   是正常状态而不是失败（失败仍按 ADR-0011 显式抛错）。
 */

import type Database from 'better-sqlite3';
import {
  readRemotePlaylistRow,
  readRemotePlaylistSummaries,
  readRemotePlaylistTracks,
  readRemoteTrackRecord,
  readRemoteTrackRecords
} from '@okashi/indexer';

import type { RemotePlaylistDetail, RemotePlaylistSummary } from '@shared/types/remote.js';
import { PLATFORM_LABELS } from '@okashi/music-import';
import { parseLrcMetadataContent, type ParsedLrcMetadataContent } from './fileResolver.js';
import { getCacheStates } from './remoteAudioCacheService.js';
import { openIndexRead } from './indexDb.js';

export type { RemotePlaylistDetail, RemotePlaylistDetailTrack, RemotePlaylistSummary } from '@shared/types/remote.js';

export interface RemoteTrackMeta {
  title: string;
  artists: string[];
}

/** 远程表是否已建（未建 = 从未在线导入过；合法空态）。 */
function hasRemoteTables(db: Database.Database): boolean {
  const row = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'remote_playlists'").get() as
    { name?: string } | undefined;
  return Boolean(row?.name);
}

function withRemoteDb<T>(dbPath: string, fallback: T, run: (db: Database.Database) => T): T {
  if (!dbPath) {
    return fallback;
  }
  let db: Database.Database;
  try {
    db = openIndexRead(dbPath);
  } catch {
    // 库文件尚不存在（从未索引过）：合法空态。
    return fallback;
  }
  if (!hasRemoteTables(db)) {
    return fallback;
  }
  return run(db);
}

export function listRemotePlaylists(dbPath: string): RemotePlaylistSummary[] {
  return withRemoteDb(dbPath, [], (db) =>
    readRemotePlaylistSummaries(db).map((record) => ({
      rowId: record.rowId,
      provider: record.provider,
      externalPlaylistId: record.externalPlaylistId,
      name: record.name,
      coverUrl: record.coverUrl,
      lastSyncedAt: record.lastSyncedAt,
      createdAt: record.createdAt,
      trackCount: record.trackCount
    }))
  );
}

export function getRemotePlaylistDetail(dbPath: string, playlistId: number): RemotePlaylistDetail | null {
  return withRemoteDb(dbPath, null, (db) => {
    const playlist = readRemotePlaylistRow(db, playlistId);
    if (!playlist) {
      return null;
    }
    const tracks = readRemotePlaylistTracks(db, playlistId).map((track) => ({
      songId: track.songId,
      title: track.title,
      artists: track.artists,
      album: track.album,
      durationMs: track.durationMs,
      lyricState: track.lyricState,
      playable: track.playable,
      unplayableReason: track.unplayableReason,
      localSongId: track.localSongId,
      coverPicId: track.picId
    }));
    // 缓存状态（ADR-0042 决策 6）：详情页「缓存」列；单独查询不 touch（不干扰 LRU）。
    const cacheStates = getCacheStates(
      dbPath,
      tracks.map((track) => track.songId)
    );
    return {
      playlist: {
        rowId: playlist.rowId,
        provider: playlist.provider,
        externalPlaylistId: playlist.externalPlaylistId,
        name: playlist.name,
        coverUrl: playlist.coverUrl,
        description: playlist.description,
        sourceUrl: playlist.sourceUrl,
        lastSyncedAt: playlist.lastSyncedAt,
        createdAt: playlist.createdAt,
        trackCount: tracks.length
      },
      tracks: tracks.map((track) => ({ ...track, cacheState: cacheStates.get(track.songId) ?? 'none' }))
    };
  });
}

/** 同步的「已知歌词」（只补缺不覆盖，Q11）：songId → LRC。 */
export function getRemoteLyricMap(dbPath: string, songIds: string[]): Map<string, string> {
  const result = new Map<string, string>();
  if (songIds.length === 0) {
    return result;
  }
  return withRemoteDb(dbPath, result, (db) => {
    for (const record of readRemoteTrackRecords(db, songIds)) {
      if (record.lyricState === 'ok' && record.lyricLrc && record.lyricLrc.trim().length > 0) {
        result.set(record.songId, record.lyricLrc);
      }
    }
    return result;
  });
}

export interface RemoteDownloadTrackPayload {
  songId: string;
  provider: string;
  externalId: string;
  title: string;
  artists: string[];
  playable: boolean;
  /** 时长（完整性判定用；ADR-0045）。 */
  durationMs: number;
  sourceProvider: string | null;
  sourceId: string | null;
  /** 导入期实际取源的解析通道（ADR-0043）；`null` = 平台官方通道 / 旧库既有行。 */
  sourceChannel: string | null;
  lyricLrc: string;
}

/**
 * 下载为本地的曲目载荷：只收「歌词已收」且**未下载**的曲目 ——
 * 无歌词曲目落盘后不会入库（无 `.lrc` 配对，ADR-0041/0042），徒增文件。
 */
export function getRemoteDownloadTracks(dbPath: string, songIds: string[]): RemoteDownloadTrackPayload[] {
  return withRemoteDb(dbPath, [], (db) =>
    readRemoteTrackRecords(db, songIds)
      .filter(
        (record) =>
          record.lyricState === 'ok' &&
          record.lyricLrc !== null &&
          record.lyricLrc.trim().length > 0 &&
          record.localSongId === null
      )
      .map((record) => ({
        songId: record.songId,
        provider: record.provider,
        externalId: record.externalId,
        title: record.title,
        artists: record.artists,
        playable: record.playable,
        durationMs: record.durationMs,
        sourceProvider: record.sourceProvider,
        sourceId: record.sourceId,
        sourceChannel: record.sourceChannel,
        lyricLrc: record.lyricLrc as string
      }))
  );
}

/**
 * 现存远程曲目 songId（缓存孤儿清理用）；`null` = 无法判定（库或远程表未建）→ 调用方跳过孤儿清理。
 */
export function listRemoteSongIds(dbPath: string): string[] | null {
  if (!dbPath) {
    return null;
  }
  let db: Database.Database;
  try {
    db = openIndexRead(dbPath);
  } catch {
    return null;
  }
  if (!hasRemoteTables(db)) {
    return null;
  }
  const rows = db.prepare('SELECT song_id AS songId FROM remote_tracks').all() as Array<{ songId: string }>;
  return rows.map((row) => row.songId);
}

/** 批量读远程曲目元数据（搜索命中的展示标题来源；本地条目不经这里）。 */
export function getRemoteTrackMetaMap(dbPath: string, songIds: string[]): Map<string, RemoteTrackMeta> {
  const result = new Map<string, RemoteTrackMeta>();
  if (songIds.length === 0) {
    return result;
  }
  return withRemoteDb(dbPath, result, (db) => {
    for (const record of readRemoteTrackRecords(db, songIds)) {
      result.set(record.songId, { title: record.title, artists: record.artists });
    }
    return result;
  });
}

/** 读单曲记录（播放解析 / 封面解析用）。 */
export function getRemoteTrackRecord(dbPath: string, songId: string) {
  return withRemoteDb(dbPath, null, (db) => readRemoteTrackRecord(db, songId));
}

/**
 * 远程曲目的展示元数据（`/api/song-metadata` 的远程分支，ADR-0042）：
 * 形状与本地条目一致（`SongMetadata`），底栏 / 全屏面板标题因此不再回落到 songId 原文。
 */
export function getRemoteSongMetadata(
  dbPath: string,
  songId: string
): { songId: string; title: string; artist: string; album: string; hasCover: boolean } | null {
  const record = getRemoteTrackRecord(dbPath, songId);
  if (!record) {
    return null;
  }
  return {
    songId: record.songId,
    title: record.title,
    artist: record.artists.join('、'),
    album: record.album ?? '',
    hasCover: Boolean(record.picId)
  };
}

/**
 * 远程曲目的歌词元信息（`/api/lyrics-metadata` 的远程分支，ADR-0042）：
 * 从 `remote_tracks.lyric_lrc` 用**与本地文件同一份解析**生成 tags + entries
 * （在线歌词是 Sakura_Uta 的正式数据，命中上下文/歌词元信息面板与本地条目同口径）。
 */
export function getRemoteLyricsMetadata(
  dbPath: string,
  songId: string
): (ParsedLrcMetadataContent & { sourcePath: string }) | null {
  const record = getRemoteTrackRecord(dbPath, songId);
  if (!record || !record.lyricLrc || record.lyricLrc.trim().length === 0) {
    return null;
  }
  const parsed = parseLrcMetadataContent(record.lyricLrc);
  const label = PLATFORM_LABELS[record.provider as keyof typeof PLATFORM_LABELS] ?? record.provider;
  return {
    sourcePath: `在线歌词（${label}）`,
    tags: parsed.tags,
    entries: parsed.entries
  };
}

/** 读歌单封面 URL（歌单封面是平台侧 CDN URL，存于 `remote_playlists.cover_url`）。 */
export function getRemotePlaylistCoverUrl(dbPath: string, playlistId: number): string | null {
  return withRemoteDb(dbPath, null, (db) => readRemotePlaylistRow(db, playlistId)?.coverUrl ?? null);
}
