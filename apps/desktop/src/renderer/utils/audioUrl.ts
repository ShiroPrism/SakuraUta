/**
 * 媒体资源的进程内 HTTP 地址。
 *
 * 端点由 `main/handlers/mediaHandlers.ts` 提供。拼接只在本模块出现一次 ——
 * 全局播放器（`useAudioPlayer`）与单句播放（`useShadowReading` 的 `resolveAudioUrl`）
 * 必须指向同一份 URL 规则，否则"同一句歌词试听与整曲播放音源不同"这类偏差无法察觉。
 */
import { API_BASE } from './apiBase.js';

export const getSongAudioUrl = (songId: string): string =>
  `${API_BASE}/api/audio-file?songId=${encodeURIComponent(songId)}`;
