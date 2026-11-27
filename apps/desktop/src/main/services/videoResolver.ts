import path from 'node:path';

import { openIndexRead } from './indexDb.js';

/**
 * 视频条目的路径解析与 MIME 判定。
 *
 * 句柄归 `indexDb` 池所有（ADR-0038 决策 2）：`<video>` 一次播放会发多个 Range 请求，
 * 句柄必须复用，但池只留一份。
 */
const getReadOnlyDb = openIndexRead;

export type VideoSource =
  | { kind: 'local'; path: string; sizeBytes: number }
  | { kind: 'webdav'; connectionId: string; remotePath: string; sizeBytes: number };

// songId → 视频来源。索引重建期间路径不会变（与音频侧同一口径）。
const videoSourceCache = new Map<string, VideoSource | null>();

export function clearVideoPathCaches(): void {
  videoSourceCache.clear();
}

/**
 * 按 `songId` 解析视频文件路径。
 *
 * 只对**视频条目**生效：查询必须带 `media_kind = 'video'`，这样「音频 songId 打到视频端点」
 * 会自然拿不到任何行（→ 404），比事后按扩展名判断可靠得多。
 */
export async function resolveVideoSource(dbPath: string, songId: string): Promise<VideoSource | null> {
  if (!dbPath || !songId.trim()) {
    return null;
  }

  const cacheKey = `${dbPath}::${songId}`;
  if (videoSourceCache.has(cacheKey)) {
    return videoSourceCache.get(cacheKey) ?? null;
  }

  const db = getReadOnlyDb(dbPath);
  let result: VideoSource | null = null;
  const row = db
    .prepare(
      `SELECT media_path AS path, source_id AS connectionId, file_size_bytes AS sizeBytes
       FROM song_state WHERE song_id = ? AND media_kind = 'video' LIMIT 1`
    )
    .get(songId) as { path?: string; connectionId?: string | null; sizeBytes?: number } | undefined;
  if (row?.path) {
    result = row.connectionId
      ? {
          kind: 'webdav',
          connectionId: row.connectionId,
          remotePath: row.path,
          sizeBytes: Math.max(0, Number(row.sizeBytes ?? 0))
        }
      : { kind: 'local', path: row.path, sizeBytes: Math.max(0, Number(row.sizeBytes ?? 0)) };
  }

  videoSourceCache.set(cacheKey, result);
  return result;
}

export async function resolveVideoPath(dbPath: string, songId: string): Promise<string | null> {
  const source = await resolveVideoSource(dbPath, songId);
  return source?.kind === 'local' ? source.path : null;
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
