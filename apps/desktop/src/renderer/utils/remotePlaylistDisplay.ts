/**
 * 在线歌单的展示口径（ADR-0042）：平台名与同步时间的格式化。
 *
 * 左栏歌单列表（`PlaylistListPanel`）与右侧头部（`PlaylistView`）共用同一份 —— 两处若各写一份，
 * 平台名或时间格式会静默分叉。纯展示函数，无状态。
 */

const PLATFORM_LABELS: Record<string, string> = {
  netease: '网易云',
  tencent: 'QQ音乐',
  kuwo: '酷我',
  kugou: '酷狗'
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
