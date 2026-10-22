import type { QueueEntry } from './search.js';

export type PlaybackQueueMode = 'hits' | 'tracks';

export type PlaybackQueueSourceKind = 'search' | 'library' | 'folder' | 'online-playlist';

export interface PlaybackQueueSource {
  kind: PlaybackQueueSourceKind;
  /** 已组装好的界面文案，例如「文件夹 · jp/AAA」。 */
  label: string;
}

export interface HitQueueEntry extends QueueEntry {
  mode: 'hits';
}

/**
 * 曲目队列条目。
 *
 * `playable` 只表达「该条目是否绝对不可发起播放」，不是导入期 `remote_tracks.playable`
 * 的镜像。`playable=false` 的条目**仍留在队列里**：点击或自动推进到它时停住并报错，
 * 不从快照中静默剔除。
 */
export interface TrackQueueEntry {
  mode: 'tracks';
  songId: string;
  title: string;
  artist: string;
  album: string;
  durationSec: number;
  mediaKind: 'audio';
  playable: boolean;
}

export type PlaybackQueueEntry = HitQueueEntry | TrackQueueEntry;

export type PlaybackQueue =
  | {
      mode: 'hits';
      source: PlaybackQueueSource;
      entries: HitQueueEntry[];
    }
  | {
      mode: 'tracks';
      source: PlaybackQueueSource;
      entries: TrackQueueEntry[];
    };

/** 从列表入口装载曲目队列时交给组合根的完整载荷。 */
export interface PlayTrackQueuePayload {
  entries: TrackQueueEntry[];
  source: PlaybackQueueSource;
  targetSongId: string;
  /**
   * 被点击行在快照里的下标。来源列表理论上可含重复 songId，因此优先用下标定位；
   * 缺省时才回落到 songId 查找。
   */
  targetIndex?: number;
}
