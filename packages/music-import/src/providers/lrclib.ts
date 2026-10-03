import { normalizeForMatch } from '../match.js';
import { ImportError } from '../types.js';

/**
 * LRCLIB 歌词源（design.md §5）：`/api/search` + 归一化标题/艺人**精确匹配**，只收 `syncedLyrics`。
 *
 * - 请求头带 `User-Agent`；
 * - 429 读 `Retry-After` 退避一次后重试；
 * - 超时 10s（可注入覆盖，便于测试）；
 * - base URL 导出常量（为自建实例留口）；
 * - `plainLyrics`（无时间戳）不可用（本应用需要逐行时间轴），命中返回 `null`。
 */

export const LRCLIB_BASE_URL = 'https://lrclib.net';
export const LRCLIB_USER_AGENT = 'okashi/0.9.3 (+https://github.com/whitehair-failure/Sakura_Uta)';
export const LRCLIB_TIMEOUT_MS = 10_000;
const DEFAULT_RETRY_AFTER_MS = 1_000;
const MAX_RETRY_AFTER_MS = 60_000;

export interface LrclibQuery {
  title: string;
  artists: string[];
  /** 预留：若拿到时长可升级为 `/api/get` + 时长精确匹配。 */
  durationMs?: number;
}

export interface LrclibClient {
  /** 命中返回带时间轴的 LRC 文本；无匹配返回 `null`；传输失败抛 `ImportError('network')`。 */
  findLyrics(query: LrclibQuery): Promise<string | null>;
}

export interface LrclibClientOptions {
  fetch?: typeof fetch;
  baseUrl?: string;
  userAgent?: string;
  timeoutMs?: number;
  /** 可注入 sleep（测试零等待）。 */
  sleep?: (ms: number) => Promise<void>;
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError';
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** 解析 `Retry-After`（秒数或 HTTP 日期），换算为毫秒并设上下限。 */
export function parseRetryAfter(value: string | null, now = Date.now()): number {
  if (!value) return DEFAULT_RETRY_AFTER_MS;

  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.min(seconds * 1000, MAX_RETRY_AFTER_MS);
  }

  const date = Date.parse(value);
  if (!Number.isNaN(date)) {
    return Math.min(Math.max(date - now, 0), MAX_RETRY_AFTER_MS);
  }

  return DEFAULT_RETRY_AFTER_MS;
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

class LrclibHttpClient implements LrclibClient {
  constructor(
    private readonly fetchImpl: typeof fetch,
    private readonly baseUrl: string,
    private readonly userAgent: string,
    private readonly timeoutMs: number,
    private readonly sleep: (ms: number) => Promise<void>
  ) {}

  private async attempt(url: string): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      return await this.fetchImpl(url, {
        headers: { 'User-Agent': this.userAgent, Accept: 'application/json' },
        signal: controller.signal
      });
    } catch (error) {
      if (isAbortError(error)) {
        throw new ImportError('network', 'LRCLIB 请求超时');
      }
      throw new ImportError('network', `LRCLIB 请求失败：${messageOf(error)}`);
    } finally {
      clearTimeout(timer);
    }
  }

  async findLyrics(query: LrclibQuery): Promise<string | null> {
    const params = new URLSearchParams();
    params.set('track_name', query.title);
    const artistText = query.artists.filter(Boolean).join(' ');
    if (artistText) params.set('artist_name', artistText);
    const url = `${this.baseUrl}/api/search?${params.toString()}`;

    let response = await this.attempt(url);
    if (response.status === 429) {
      await this.sleep(parseRetryAfter(response.headers.get('retry-after')));
      response = await this.attempt(url);
      if (response.status === 429) {
        throw new ImportError('network', 'LRCLIB 限流（429）');
      }
    }

    if (!response.ok) {
      throw new ImportError('network', `LRCLIB HTTP ${response.status}`);
    }

    let data: unknown;
    try {
      data = await response.json();
    } catch {
      throw new ImportError('network', 'LRCLIB 返回无法解析');
    }
    if (!Array.isArray(data)) {
      return null;
    }

    const targetTitle = normalizeForMatch(query.title);
    const targetArtists = query.artists.map(normalizeForMatch).filter(Boolean);

    for (const entry of data) {
      if (!entry || typeof entry !== 'object') continue;
      const record = entry as Record<string, unknown>;

      const synced = asString(record.syncedLyrics);
      if (!synced.trim()) continue; // 只收 syncedLyrics

      if (normalizeForMatch(asString(record.trackName)) !== targetTitle) continue;

      const artistName = normalizeForMatch(asString(record.artistName));
      if (targetArtists.length > 0 && (!artistName || !targetArtists.includes(artistName))) {
        continue;
      }

      return synced;
    }

    return null;
  }
}

/** 创建 LRCLIB 客户端（测试注入 `fetch` 与 `sleep` 即零网络）。 */
export function createLrclibClient(options: LrclibClientOptions = {}): LrclibClient {
  return new LrclibHttpClient(
    options.fetch ?? fetch,
    options.baseUrl ?? LRCLIB_BASE_URL,
    options.userAgent ?? LRCLIB_USER_AGENT,
    options.timeoutMs ?? LRCLIB_TIMEOUT_MS,
    options.sleep ?? defaultSleep
  );
}
