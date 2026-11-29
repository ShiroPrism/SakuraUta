import type { ExternalAudioPreference } from '@okashi/core';

/**
 * 外链音源偏好与在线歌单可见性设置（ADR-0080）。
 *
 * - `externalAudioPreference`：首次按操作系统语言初始化（`zh-CN` → `'netease'`，其余 → `'youtube'`）；
 * - `showOnlinePlaylists`：默认 `false`（侧栏隐藏「在线歌单」且检索/词频过滤远程曲目）。
 */
export interface OnlineServicesSettings {
  externalAudioPreference: ExternalAudioPreference;
  showOnlinePlaylists: boolean;
}

export interface OnlineServicesSettingsPatch {
  externalAudioPreference?: ExternalAudioPreference;
  showOnlinePlaylists?: boolean;
}
