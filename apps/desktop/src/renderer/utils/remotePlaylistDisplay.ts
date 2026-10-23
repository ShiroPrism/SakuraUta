/**
 * 在线歌单的展示口径（ADR-0042）：平台名与同步时间的格式化。
 *
 * 左栏歌单列表（`PlaylistListPanel`）与右侧头部（`PlaylistView`）共用同一份 —— 两处若各写一份，
 * 平台名或时间格式会静默分叉。纯展示函数，无状态。
 */

import { parseRemoteSongId } from '@okashi/core';
import type { RemotePlaylistDetailTrack } from '@shared/types/remote.js';

const PLATFORM_LABELS: Record<string, string> = {
  netease: '网易云',
  tencent: 'QQ音乐',
  kuwo: '酷我',
  kugou: '酷狗'
};

/** 在线歌单「音频」列的四种展示态。 */
export type RemoteRowAudioState = 'local' | 'restricted' | 'online' | 'unavailable';

/**
 * 远程曲目 → 音频展示态（唯一映射）。
 *
 * `playable=false` 是导入期的平台受限标记，不是播放期的绝对不可播判据：当前账号的登录态、
 * 权益与运行时取源都可能在点击后才给出结果。因此只有无法构造远程身份的条目才是
 * `unavailable`；provider 是否可取源仍由主进程的运行时解析裁决，renderer 不维护第二份
 * 平台白名单。历史已本地化条目仍优先显示为 `local`；产品不再产生新的本地化关联（ADR-0050）。
 */
export const remoteTrackAudioState = (
  track: Pick<RemotePlaylistDetailTrack, 'songId' | 'localSongId' | 'playable'>
): RemoteRowAudioState => {
  if (track.localSongId) {
    return 'local';
  }
  const identity = parseRemoteSongId(track.songId);
  if (!identity) {
    return 'unavailable';
  }
  return track.playable ? 'online' : 'restricted';
};

/** 音频展示态文案：受限不等于不可发起取源。 */
export const remoteAudioLabel = (audio: RemoteRowAudioState | undefined): string => {
  if (audio === 'local') return '本地';
  if (audio === 'online') return '在线';
  if (audio === 'restricted') return 'VIP';
  return '—';
};

/** 来源平台 id → 展示名；未知 id 原样返回（不吞成"未知平台"）。 */
export const platformLabel = (provider: string): string => PLATFORM_LABELS[provider] ?? provider;

/** 上次同步时间（毫秒时间戳）→ `YYYY-MM-DD HH:mm`；`0` / 非法值 → `—`。 */
export const formatSyncedAt = (ms: number): string => {
  if (!ms) {
    return '—';
  }
  const date = new Date(ms);
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
};
