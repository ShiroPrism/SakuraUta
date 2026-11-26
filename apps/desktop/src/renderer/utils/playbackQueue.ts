import type { SongListRow } from '../composables/useSongList.js';
import type {
  PlayTrackQueuePayload,
  PlaybackQueueMode,
  PlaybackQueueSource,
  TrackQueueEntry
} from '@shared/types/playbackQueue.js';
import type { SearchMediaFilter } from '@shared/types/search.js';

/** `SongListPanel` 的播放事件载荷：点击发生时可见列表的浅拷贝快照。 */
export interface SongListPlayPayload {
  song: SongListRow;
  visibleSongs: SongListRow[];
}

export const searchQueueSource = (query: string, mediaFilter: SearchMediaFilter = 'all'): PlaybackQueueSource => ({
  kind: 'search',
  label: `搜索结果 · ${query.trim() || '未命名查询'}${
    mediaFilter === 'audio' ? ' · 仅音频' : mediaFilter === 'video' ? ' · 仅视频' : ''
  }`
});

export const libraryQueueSource = (): PlaybackQueueSource => ({
  kind: 'library',
  label: '歌曲 · 整个曲库'
});

export const folderQueueSource = (directoryLabel: string): PlaybackQueueSource => ({
  kind: 'folder',
  label: `文件夹 · ${directoryLabel.trim() || '未选择目录'}`
});

export const onlinePlaylistQueueSource = (playlistName: string): PlaybackQueueSource => ({
  kind: 'online-playlist',
  label: `在线歌单 · ${playlistName.trim() || '未命名歌单'}`
});

/**
 * 展示行 → 曲目队列条目。`SongListRow` 是 View 的展示类型，不能直接进共享队列类型；
 * 本地行恒可播；远程行只有 `remote.audio === 'unavailable'` 才禁止发起播放。
 *
 * `restricted` 表示导入期的平台受限事实，不得在点击前拦截 —— 当前账号的登录态与权益
 * 只能在 `/api/remote-audio` 运行时裁决。失败时播放器停在该曲并显式报错。
 */
export const toTrackQueueEntries = (rows: SongListRow[]): TrackQueueEntry[] =>
  rows.map((row) => ({
    mode: 'tracks',
    songId: row.songId,
    title: row.title,
    artist: row.artist,
    album: row.album,
    durationSec: row.duration,
    mediaKind: 'audio',
    audioSource: row.audioSource,
    playable: row.remote ? row.remote.audio !== 'unavailable' : true
  }));

/** 列表播放载荷 → 组合根载荷。目标下标优先取点击行在快照中的位置。 */
export const buildTrackQueuePayload = (
  payload: SongListPlayPayload,
  source: PlaybackQueueSource
): PlayTrackQueuePayload => {
  const entries = toTrackQueueEntries(payload.visibleSongs);
  const rowIndex = payload.visibleSongs.indexOf(payload.song);
  const targetIndex = rowIndex >= 0 ? rowIndex : entries.findIndex((entry) => entry.songId === payload.song.songId);
  return {
    entries,
    source,
    targetSongId: payload.song.songId,
    targetIndex: targetIndex >= 0 ? targetIndex : undefined
  };
};

/**
 * 曲目队列的时长口径：未知（0 / 非有限值）显示 `--:--`。
 * 命中队列的时间戳仍由 `formatTime` 负责，二者语义不同。
 */
export const formatQueueDuration = (seconds: number): string => {
  if (!Number.isFinite(seconds) || seconds <= 0) {
    return '--:--';
  }
  const safe = Math.max(0, Math.floor(seconds));
  return `${Math.floor(safe / 60)}:${String(safe % 60).padStart(2, '0')}`;
};

/**
 * 主 `<audio>` 自然结束后的唯一自动推进判据。
 *
 * 只认「曲目队列 + 当前项仍是刚结束的媒体 + 后面还有项」。命中队列不自动前进；
 * 最后一首结束停在原地；迟到/陈旧的 `ended` 因 songId 不匹配而被挡掉。
 */
export const shouldAutoAdvanceTrackQueue = (input: {
  mode: PlaybackQueueMode;
  currentIndex: number;
  queueLength: number;
  currentEntrySongId: string | null;
  endedSongId: string;
}): boolean =>
  input.mode === 'tracks' &&
  input.endedSongId.length > 0 &&
  input.currentEntrySongId === input.endedSongId &&
  input.currentIndex >= 0 &&
  input.currentIndex < input.queueLength - 1;

/** 全屏曲目队列定位按钮的可用判据：仅 tracks 模式且游标落在队列范围内。 */
export const canLocateQueueTrack = (input: {
  mode: PlaybackQueueMode;
  currentIndex: number;
  queueLength: number;
}): boolean =>
  input.mode === 'tracks' &&
  Number.isInteger(input.currentIndex) &&
  input.currentIndex >= 0 &&
  input.currentIndex < input.queueLength;

/**
 * 点击的是否就是当前主播放目标。
 *
 * 列表行只按 songId 判；曲目队列还要比下标，因为同一首歌可能在快照里出现多次。
 * 命中时不重新起播，改走全局播放/暂停按钮的同一出口。
 */
export const isCurrentPlaybackTarget = (input: {
  targetSongId: string;
  currentSongId: string;
  targetQueueIndex?: number;
  currentQueueIndex?: number;
}): boolean => {
  if (!input.currentSongId || input.targetSongId !== input.currentSongId) {
    return false;
  }
  if (input.targetQueueIndex === undefined) {
    return true;
  }
  return input.targetQueueIndex === input.currentQueueIndex;
};

export const unplayableTrackMessage = (entry: TrackQueueEntry): string => `无法播放「${entry.title}」：该曲目不可取源`;
