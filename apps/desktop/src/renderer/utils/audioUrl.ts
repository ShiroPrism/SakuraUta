/**
 * 媒体资源的进程内 HTTP 地址。
 *
 * 端点由 `main/handlers/mediaHandlers.ts` 提供。拼接只在本模块出现一次 ——
 * 全局播放器（`useAudioPlayer`）与单句播放（`useShadowReading` 的 `resolveAudioUrl`）
 * 必须指向同一份 URL 规则，否则"同一句歌词试听与整曲播放音源不同"这类偏差无法察觉。
 *
 * 0.41.0（ADR-0042）：`remote:` 曲目**单点分流**到 `/api/remote-audio`（main 侧动态解析
 * 播放直链 + Range 直通）—— 全局播放 / 单句试听自动全部生效，无第二实现。
 */
import { isRemoteSongId } from '@okashi/core';
import { API_BASE } from './apiBase.js';

const encodeAudioSongId = (songId: string): string => encodeURIComponent(songId).replace(/'/g, '%27');

export const getSongAudioUrl = (songId: string): string => {
  const encodedSongId = encodeAudioSongId(songId);
  return isRemoteSongId(songId)
    ? `${API_BASE}/api/remote-audio?songId=${encodedSongId}`
    : `${API_BASE}/api/audio-file?songId=${encodedSongId}`;
};

/**
 * 比较两条音频地址是否指向同一首歌曲。
 *
 * `<audio>.currentSrc` 由浏览器按 WHATWG URL 规范归一化（例如 query 里的 `'` 会变成 `%27`），
 * 不能与未归一化字符串做脆性直等；这里优先精确比较，再比对解析后的 origin / pathname / songId。
 */
export const isSameAudioUrl = (left: string, right: string): boolean => {
  if (!left || !right) {
    return false;
  }
  if (left === right) {
    return true;
  }
  try {
    const a = new URL(left);
    const b = new URL(right);
    return (
      a.origin === b.origin &&
      a.pathname === b.pathname &&
      a.searchParams.get('songId') === b.searchParams.get('songId')
    );
  } catch {
    return false;
  }
};
