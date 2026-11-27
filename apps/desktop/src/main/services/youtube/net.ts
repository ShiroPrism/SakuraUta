import { Platform } from 'youtubei.js';
import { RemoteMediaError } from '../remoteMediaError.js';
import { evaluatePlayerScriptInSandbox } from '../youtubeSandbox.js';

export interface YoutubeFormatLike {
  itag: number;
  url?: string;
  signature_cipher?: string;
  cipher?: string;
  mime_type: string;
  bitrate?: number;
  average_bitrate?: number;
  content_length?: number;
  has_audio: boolean;
  has_video: boolean;
  is_dubbed?: boolean;
  is_auto_dubbed?: boolean;
  is_descriptive?: boolean;
  audio_track?: {
    audio_is_default?: boolean;
    display_name?: string;
    id?: string;
  };
}

/**
 * 选择最高可用非会员原声纯音频轨（ADR-0077，纯函数可独立单测）。
 * 优先级：原声轨过滤 → `itag 251` (Opus ~128kbps) > 高码率 Opus > `itag 140` (AAC) > 最高码率纯音频。
 */
export function pickBestYoutubeAudioFormat<T extends YoutubeFormatLike>(formats: readonly T[]): T | null {
  const audioOnly = formats.filter((item) => item.has_audio && !item.has_video);
  if (audioOnly.length === 0) {
    return null;
  }

  // 排除配音/旁白轨，仅在存在原声或默认轨时收窄候选集合
  const nonDubbed = audioOnly.filter(
    (item) =>
      !item.is_dubbed &&
      !item.is_auto_dubbed &&
      !item.is_descriptive &&
      (!item.audio_track || item.audio_track.audio_is_default !== false)
  );
  const pool = nonDubbed.length > 0 ? nonDubbed : audioOnly;

  const isOpus = (item: T) => item.mime_type.toLowerCase().includes('opus');
  const bitrateOf = (item: T) => Number(item.average_bitrate ?? item.bitrate ?? 0);

  const itag251 = pool.find((item) => item.itag === 251);
  if (itag251) {
    return itag251;
  }

  const opusFormats = pool.filter(isOpus).sort((a, b) => bitrateOf(b) - bitrateOf(a));
  if (opusFormats.length > 0) {
    return opusFormats[0];
  }

  const itag140 = pool.find((item) => item.itag === 140);
  if (itag140) {
    return itag140;
  }

  return [...pool].sort((a, b) => bitrateOf(b) - bitrateOf(a))[0] ?? null;
}

/**
 * 将 YouTube 上游异常 / Playability 状态映射为结构化 `RemoteMediaError`（ADR-0011）。
 */
export function mapYoutubePlaybackError(error: unknown): RemoteMediaError {
  if (error instanceof RemoteMediaError) {
    return error;
  }
  const message = error instanceof Error ? error.message : String(error);
  const upper = message.toUpperCase();

  if (
    upper.includes('LOGIN_REQUIRED') ||
    upper.includes('SIGN IN TO CONFIRM') ||
    upper.includes('BOT') ||
    upper.includes('AGE_CHECK_REQUIRED') ||
    upper.includes('AGE_VERIFICATION_REQUIRED')
  ) {
    return new RemoteMediaError(
      'youtube_login_required',
      `YouTube 要求验证登录（当前网络或代理 IP 可能受限）：${message}`
    );
  }

  if (
    upper.includes('UNPLAYABLE') ||
    upper.includes('PRIVATE') ||
    upper.includes('VIDEO UNAVAILABLE') ||
    upper.includes('LIVE_STREAM_OFFLINE') ||
    upper.includes('NOT AVAILABLE IN YOUR COUNTRY') ||
    upper.includes('CONTENT_CHECK_REQUIRED')
  ) {
    return new RemoteMediaError('youtube_unplayable', `该 YouTube 视频不可播放或受地区限制：${message}`);
  }

  if (upper.includes('TIMEOUT') || upper.includes('ABORT')) {
    return new RemoteMediaError('upstream_failed', `连接 YouTube 音频服务超时：${message}`);
  }

  return new RemoteMediaError('upstream_failed', `YouTube 音频解析失败：${message}`);
}

let shimInstalled = false;
export function ensurePlatformShimInstalled(): void {
  if (shimInstalled) {
    return;
  }
  shimInstalled = true;
  Platform.shim.eval = async (data, env) => evaluatePlayerScriptInSandbox(data, env);
}

const NET_SESSION_PARTITION = 'memory:okashi-youtube-net';
let youtubeNetSession: import('electron').Session | null = null;

/**
 * Electron 主进程代理感知 fetch：使用独立内存 session 配合 `credentials: 'omit'`
 * 自动继承系统代理并隔离 Google Cookie 污染；非 Electron 环境回退全局 `fetch`。
 */
export const youtubeFetch: typeof fetch = async (input, init) => {
  if (process.versions.electron) {
    let netSession = youtubeNetSession;
    if (!netSession) {
      try {
        const { app, session } = await import('electron');
        if (!app.isReady()) {
          await app.whenReady();
        }
        netSession = session.fromPartition(NET_SESSION_PARTITION, { cache: false });
        youtubeNetSession = netSession;
      } catch {
        // 非 Electron 或会话不可用时回退全局 fetch
      }
    }
    if (netSession) {
      const mergedInit = { ...init, credentials: 'omit' as const };
      return netSession.fetch(
        input as Parameters<typeof netSession.fetch>[0],
        mergedInit as Parameters<typeof netSession.fetch>[1]
      );
    }
  }
  return fetch(input, init);
};

export function base64ToUint8Array(base64: string): Uint8Array {
  const std = base64.replace(/-/g, '+').replace(/_/g, '/');
  return new Uint8Array(Buffer.from(std, 'base64'));
}
