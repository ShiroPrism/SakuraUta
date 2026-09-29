import path from 'node:path';
import Database from 'better-sqlite3';
import { resolveIndexColumn } from '@okashi/core';

/**
 * 视频条目的路径解析与 MIME 判定。
 *
 * 为什么不塞进 `fileResolver.ts`：那是字幕/音频共用的大模块，本期由另一位实现者
 * 独占改动（它要在那里加字幕分支与 `media_kind` 排除条件），把视频侧单独成文件
 * 可以让两条改动线的写入集完全不交。代价是**被接受的轻微重复**：
 * 只读库句柄与路径缓存这里各有一份，与 `fileResolver.getReadOnlyDb:153` /
 * `clearPathCaches:179` 同形，需要清理时各自调用自己的那个。
 */

// arch-gate:allow-single-db-entry 现状：与 fileResolver 同形，本模块另持一份只读池（审计 A-07）。
// 由 C2（.trellis/tasks/09-29-single-db-entry）收敛到 main/services/indexDb.ts 后删除本豁免。
// 与 fileResolver 同形：better-sqlite3 是同步 API，每次 open/close 都阻塞事件循环，
// 而 `<video>` 一次播放会发多个 Range 请求 → 句柄必须复用。
const readOnlyDbCache = new Map<string, Database.Database>();

function getReadOnlyDb(dbPath: string): Database.Database {
  let db = readOnlyDbCache.get(dbPath);
  if (!db) {
    db = new Database(dbPath, { readonly: true });
    db.pragma('journal_mode = WAL');
    readOnlyDbCache.set(dbPath, db);
  }
  return db;
}

/** 进程退出时收掉只读句柄（与 `fileResolver.closeReadOnlyDbs` 同形，各关各的）。 */
export function closeVideoReadOnlyDbs(): void {
  for (const db of readOnlyDbCache.values()) {
    try {
      db.close();
    } catch {
      // ignore
    }
  }
  readOnlyDbCache.clear();
}

// songId → 视频路径。索引重建期间路径不会变（与音频侧同一口径）。
const videoPathCache = new Map<string, string | null>();

export function clearVideoPathCaches(): void {
  videoPathCache.clear();
}

/**
 * `song_state.media_kind` 是后加列（ADR-0027）。旧库在首次索引（`ensureSchema`）之前没有它，
 * 而本模块是读路径、可能先于任何一次索引被调用 —— 与 `fileResolver.resolveAudioPath` 同一时序问题。
 * 没有该列时**不可能存在视频条目**，因此直接判定为「无视频」，而不是让 SQL 抛错。
 */
function hasColumn(db: Database.Database, table: string, column: string): boolean {
  const columns = db.prepare(`PRAGMA table_info(${table});`).all() as Array<{ name: string }>;
  return columns.some((item) => item.name === column);
}

/**
 * 按 `songId` 解析视频文件路径。
 *
 * 只对**视频条目**生效：查询必须带 `media_kind = 'video'`，这样「音频 songId 打到视频端点」
 * 会自然拿不到任何行（→ 404），比事后按扩展名判断可靠得多。
 *
 * 命中的路径来自 `song_state.media_path` —— 视频条目下这一列存的是**视频文件**
 * （ADR-0030 §2：中性列名，与 `resolveAudioPath` 读的是**同一列**，靠 `media_kind` 分派）。
 */
export async function resolveVideoPath(dbPath: string, songId: string): Promise<string | null> {
  if (!dbPath || !songId.trim()) {
    return null;
  }

  const cacheKey = `${dbPath}::${songId}`;
  if (videoPathCache.has(cacheKey)) {
    return videoPathCache.get(cacheKey) ?? null;
  }

  const db = getReadOnlyDb(dbPath);
  let result: string | null = null;
  if (hasColumn(db, 'song_state', 'media_kind')) {
    // 列名 0.30.0 由 `audio_path` 改为 `media_path`（ADR-0030 §2）→ 现名优先、旧名兜底。
    const mediaColumn = resolveIndexColumn(db, 'song_state', 'media_path', 'audio_path');
    const row = db
      .prepare(`SELECT ${mediaColumn} AS path FROM song_state WHERE song_id = ? AND media_kind = 'video' LIMIT 1`)
      .get(songId) as { path?: string } | undefined;
    result = row?.path ?? null;
  }

  videoPathCache.set(cacheKey, result);
  return result;
}

/**
 * 视频 MIME（独立函数，**不复用** `getAudioMimeType`）：后者对 `.mkv` 返回
 * `application/octet-stream`，而 Chromium 需要一个可识别的视频 MIME 才走媒体管线
 * （ADR-0028 §决策）。
 */
export function getVideoMimeType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.mkv') return 'video/x-matroska';
  if (ext === '.mp4') return 'video/mp4';
  if (ext === '.webm') return 'video/webm';
  return 'application/octet-stream';
}
