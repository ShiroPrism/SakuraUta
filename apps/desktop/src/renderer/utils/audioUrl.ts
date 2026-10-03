/**
 * 媒体资源的进程内 HTTP 地址。
 *
 * 端点由 `main/handlers/mediaHandlers.ts` 提供。拼接只在本模块出现一次 ——
 * 全局播放器（`useAudioPlayer`）与单句播放（`useShadowReading` 的 `resolveAudioUrl`）
 * 必须指向同一份 URL 规则，否则"同一句歌词试听与整曲播放音源不同"这类偏差无法察觉。
 *
 * 0.41.0（ADR-0042）：`remote:` 曲目**单点分流**到 `/api/remote-audio`（main 侧动态解析
 * 播放直链 + Range 直通）—— 全局播放 / 单句试听 / 五十音试听自动全部生效，无第二实现。
 */
import { isRemoteSongId } from '@okashi/core';
import { API_BASE } from './apiBase.js';

export const getSongAudioUrl = (songId: string): string =>
  isRemoteSongId(songId)
    ? `${API_BASE}/api/remote-audio?songId=${encodeURIComponent(songId)}`
    : `${API_BASE}/api/audio-file?songId=${encodeURIComponent(songId)}`;
