import type Database from 'better-sqlite3';
import { ensureRemoteSchema } from './remote.js';
import { ensureWordStatsSchema } from './wordStats.js';

export function applyPerformancePragmas(db: Database.Database): void {
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA synchronous = NORMAL;');
  db.exec('PRAGMA temp_store = MEMORY;');
  db.exec('PRAGMA mmap_size = 268435456;'); // 256MB memory-mapped I/O
  db.exec('PRAGMA cache_size = -65536;'); // 64MB page cache (negative = KB)
  db.exec('PRAGMA wal_autocheckpoint = 1000;'); // checkpoint every 1000 pages
}

export function ensureIndexSchema(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS song_lyrics (
      id INTEGER PRIMARY KEY,
      song_id TEXT NOT NULL,
      timestamp REAL NOT NULL,
      original_text TEXT NOT NULL,
      media_kind TEXT NOT NULL DEFAULT 'audio',
      end_sec REAL
    );
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS lyric_tokens (
      lyric_id INTEGER NOT NULL,
      token_index INTEGER NOT NULL,
      surface TEXT NOT NULL,
      reading TEXT,
      base_form TEXT NOT NULL,
      pos TEXT,
      lang TEXT NOT NULL DEFAULT 'ja',
      PRIMARY KEY (lyric_id, token_index),
      FOREIGN KEY (lyric_id) REFERENCES song_lyrics(id) ON DELETE CASCADE
    );
  `);

  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_song_lyrics_song_id_time
    ON song_lyrics(song_id, timestamp);
  `);

  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_lyric_tokens_base_form
    ON lyric_tokens(base_form);
  `);

  // reading 索引：searchAny 的 base_form OR reading 跨形召回（可愛い↔かわいい↔カワイイ）
  // 依赖两列都有索引，否则 OR 退化为全表扫描。
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_lyric_tokens_reading
    ON lyric_tokens(reading);
  `);

  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_lyric_tokens_surface
    ON lyric_tokens(surface);
  `);

  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_lyric_tokens_lyric_id
    ON lyric_tokens(lyric_id);
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS line_token_cache (
      text_key TEXT PRIMARY KEY,
      tokens_json TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS song_state (
      song_id TEXT PRIMARY KEY,
      text_path TEXT NOT NULL,
      media_path TEXT NOT NULL,
      text_mtime_ms INTEGER NOT NULL,
      media_mtime_ms INTEGER NOT NULL,
      file_size_bytes INTEGER NOT NULL DEFAULT 0,
      modified_at_ms INTEGER NOT NULL DEFAULT 0,
      duration_sec REAL NOT NULL DEFAULT 0,
      updated_at INTEGER NOT NULL,
      first_seen_at INTEGER NOT NULL DEFAULT 0,
      media_kind TEXT NOT NULL DEFAULT 'audio',
      source_id TEXT,
      text_source_id TEXT,
      remote_text_path TEXT,
      media_etag TEXT,
      media_last_modified TEXT,
      text_etag TEXT,
      text_last_modified TEXT,
      text_content_hash TEXT,
      meta_title TEXT,
      meta_artist TEXT,
      meta_album TEXT,
      meta_has_cover INTEGER DEFAULT 0
    );
  `);

  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_song_state_source_media_path
    ON song_state(source_id, media_path);
  `);
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_song_state_text_source
    ON song_state(text_source_id);
  `);

  // 字幕源登记表（ADR-0027 §2 / ADR-0030 §2）：**纯诊断**，记录一份视频下的全部字幕文件
  // （含落选者），不参与任何查询路径、不参与增量判定。
  db.exec(`
    CREATE TABLE IF NOT EXISTS song_subtitles (
      song_id TEXT NOT NULL,
      subtitle_path TEXT NOT NULL,
      format TEXT NOT NULL,
      lang_suffix TEXT,
      is_primary INTEGER NOT NULL DEFAULT 0,
      mtime_ms INTEGER NOT NULL DEFAULT 0,
      size_bytes INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (song_id, subtitle_path)
    );
  `);

  // 词频统计派生表（ADR-0071）。只建表，读路径不回填；表缺失/版本不符由 search
  // 抛 `not_ready`，第一次 rebuild 或增量 index 会构建。
  ensureWordStatsSchema(db);

  // 远程曲目目录（ADR-0042）：三张**用户数据表**（ADR-0011 的分层概念）。
  // rebuild 是枚举式 DELETE（只清 lyric_tokens/song_lyrics/song_state/song_subtitles），
  // 不触碰它们；歌词经 `remote:` 投影进派生表，可幂等重投影再生。
  ensureRemoteSchema(db);
}
