/**
 * 外链音源曲目（Linked-Source Track）的跨进程契约（ADR-0077）。
 *
 * 与 `remote:` 在线歌单曲目不同，外链音源曲目归属于本地 `song_state`：
 * - `song_id` 沿用基于歌词扫描根的相对路径；
 * - `source_id` 为受控来源标识（首期仅 `'external:youtube'`）；
 * - `media_path` 存放中立引用 `'youtube:<11位videoId>'`，不对应本地磁盘文件。
 */

export const YOUTUBE_EXTERNAL_SOURCE_ID = 'external:youtube' as const;
export const YOUTUBE_MEDIA_REF_PREFIX = 'youtube:' as const;

export type SongAudioSourceKind = 'local' | 'youtube';

const YOUTUBE_VIDEO_ID_REGEX = /^[A-Za-z0-9_-]{11}$/;

/** `song_state.source_id` 是否属于外链音源（非本地磁盘媒体，也非 WebDAV 连接）。 */
export function isExternalAudioSourceId(sourceId: string | null | undefined): boolean {
  return sourceId === YOUTUBE_EXTERNAL_SOURCE_ID;
}

/** 构造存入 `song_state.media_path` 的 YouTube 引用字符串。 */
export function formatYoutubeMediaRef(videoId: string): string {
  if (!YOUTUBE_VIDEO_ID_REGEX.test(videoId)) {
    throw new Error(`Invalid YouTube video ID: ${videoId}`);
  }
  return `${YOUTUBE_MEDIA_REF_PREFIX}${videoId}`;
}

/** 从 `song_state.media_path` 解析 11 位 YouTube Video ID；非法返回 `null`。 */
export function parseYoutubeMediaRef(mediaPath: string | null | undefined): string | null {
  if (typeof mediaPath !== 'string' || !mediaPath.startsWith(YOUTUBE_MEDIA_REF_PREFIX)) {
    return null;
  }
  const videoId = mediaPath.slice(YOUTUBE_MEDIA_REF_PREFIX.length);
  return YOUTUBE_VIDEO_ID_REGEX.test(videoId) ? videoId : null;
}

/**
 * 外链 YouTube 曲目的播放缓存键（ADR-0077）。
 *
 * 绑定 `songId + videoId`，确保用户修改 `.lrc` 内 `[yt:...]` 链接后旧缓存立即失效；
 * 播放读取、Anki 切音与启动孤儿清理必须共用同一函数。
 */
export function youtubeAudioCacheKey(songId: string, videoId: string): string {
  return `${songId}::yt:${videoId}`;
}
