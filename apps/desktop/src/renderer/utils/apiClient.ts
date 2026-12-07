/**
 * renderer 的**唯一业务传输入口**（ADR-0038 决策 3 / 审计 A-05）。
 *
 * 纪律：
 * - **业务数据一律走进程内 HTTP**。基址只有 `utils/apiBase.ts` 一份（业务 JSON 与媒体字节共用）。
 *   此前每个 composable 各自写 `window.okashi?.x ? IPC : fetch` 二选一，同一业务有两条通道与
 *   两套形状容错 —— 传输决策收敛到本模块一处，业务侧不再出现「选哪条通道」的判断。
 * - **媒体字节例外**（刻意不进本模块，因为本模块是纯 JSON 契约）：
 *   - `<audio src>` → `utils/audioUrl.ts`（`/api/audio-file`）
 *   - `<video src>`（Range 流式，ADR-0028）→ `utils/mediaUrl.ts`（`/api/video-file`）
 *   - `<img src>` / CSS `background-image` → `utils/coverUrl.ts`（`/api/cover-file`）
 *   - `POST /api/tts/speak`：响应体是音频 blob，带 AbortController 与 generation 守卫
 *     （`useTtsPlayer`）。性质同上，只是触发动作是 POST 而非媒体元素的 src。
 *   - `GET /api/netease-auth/avatar`（ADR-0045）：账号头像的 `<img>` 字节流。同为「元素只能吃 URL」
 *     的媒体字节，由 main 代理以避免 renderer 直连外部音乐平台域名。
 *   前三类是 ADR-0038 决策 3 点名的媒体字节例外；`/api/tts/speak` 与之同类（响应体是音频），
 *   只是触发动作是 POST 而非媒体元素的 src，故一并登记在此，避免被当成"漏收"。
 * - **原生面**仍走 `window.okashi` 且**必须**走 IPC：文件对话框、窗口控制、事件订阅
 *   （`useDerivedDataRefresh` 的 `onLibraryUpdated`、`useWindowControls` 等）。
 */
import {
  SEARCH_PAGE_DEFAULT_HITS,
  type SearchApiResponse,
  type SearchMode,
  type SearchPageRequest
} from '@shared/types/search.js';
import type { LibraryRevisionSnapshot } from '@shared/types/library.js';
import type {
  LyricsAudioSourcesEditRequest,
  LyricsAudioSourcesEditResponse,
  LyricsTimelineEditRequest,
  LyricsTimelineEditResponse,
  LyricsTimelineUndoResponse
} from '@shared/types/lyrics.js';
import type {
  WordStatsApiResponse,
  WordStatsLanguage,
  WordStatsPosFilter,
  WordStatsScope,
  WordStatsSort
} from '@shared/types/wordStats.js';
import type { GrammarSidecarResult } from '@okashi/core';
import type { SongLine } from '../types/media.js';
import { t, translateErrorCode } from '../i18n/index.js';
import { API_BASE } from './apiBase.js';

export type ApiErrorParams = Record<string, string | number>;

/**
 * HTTP 层错误。
 *
 * `detail` = 服务端 `{error}` 里的文案，`code`/`params` = 可选结构化错误码与插值参数。
 * **有 detail 时 `message` 就是它本身**，不拼任何前缀 ——
 * 多处展示由 `apiErrorMessage` 优先按 `code` 本地化，缺失时回落到 `detail ?? fallback`。
 *
 * 读不到 `{error}` 时 `detail` 为 `null`，`message` 回落 `${label}失败（HTTP n）`。
 */
export class ApiError extends Error {
  readonly status: number;
  readonly detail: string | null;
  readonly code: string | null;
  readonly params: ApiErrorParams | null;

  constructor(
    message: string,
    status: number,
    detail: string | null = null,
    code: string | null = null,
    params: ApiErrorParams | null = null
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.detail = detail;
    this.code = code;
    this.params = params;
  }
}

interface ParsedErrorPayload {
  detail: string | null;
  code: string | null;
  params: ApiErrorParams | null;
}

function normalizeErrorParams(value: unknown): ApiErrorParams | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }
  const normalized: ApiErrorParams = {};
  let hasEntries = false;
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry === 'string' || (typeof entry === 'number' && Number.isFinite(entry))) {
      normalized[key] = entry;
      hasEntries = true;
    }
  }
  return hasEntries ? normalized : null;
}

/** 错误体是 best-effort：不是所有非 2xx 都带 JSON，读不到就当没有文案。 */
async function readErrorPayload(response: Response): Promise<ParsedErrorPayload> {
  try {
    const payload = (await response.json()) as { error?: unknown; code?: unknown; params?: unknown };
    return {
      detail: typeof payload?.error === 'string' && payload.error.length > 0 ? payload.error : null,
      code: typeof payload?.code === 'string' && payload.code.length > 0 ? payload.code : null,
      params: normalizeErrorParams(payload?.params)
    };
  } catch {
    return { detail: null, code: null, params: null };
  }
}

async function request<T>(path: string, label = t('common.api.defaultRequest'), init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    // `/api/*` 的 JSON 全是实时数据，主进程也从不发 `Cache-Control`；Chromium 默认的
    // 启发式缓存会在一次传输中断后留下坏条目，此后同 URL 的默认 fetch 会永久等待
    // 响应体而不重发（实测 `/api/song-lines` 因此死锁）。显式 no-store；调用方若自带
    // `cache` 策略（当前无）以调用方为准。
    response = await fetch(`${API_BASE}${path}`, { ...init, cache: init?.cache ?? 'no-store' });
  } catch (error) {
    if (error instanceof TypeError && /failed to fetch/i.test(error.message)) {
      throw new ApiError(t('common.api.networkInterrupted', { label }), 0, null, 'network_interrupted', null);
    }
    throw error;
  }
  if (!response.ok) {
    const { detail, code, params } = await readErrorPayload(response);
    throw new ApiError(
      detail ?? t('common.api.httpStatusFailed', { label, status: response.status }),
      response.status,
      detail,
      code,
      params
    );
  }
  return (await response.json()) as T;
}

function sendInit(method: string, body?: unknown): RequestInit {
  return {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body)
  };
}

/**
 * 通用业务请求。
 *
 * 刻意**不**为每个端点包一个具名方法：本模块收敛的是**传输决策**（基址、错误模型、JSON 解析），
 * 不是端点清单。绝大多数端点只有一个调用点，再包一层只是把路径字符串从 composable 搬到这里，
 * 既不减少重复也丢掉就近可读性。只有需要额外整形的端点（如 `songLines` 解包 `{lines}`）
 * 才值得具名方法。
 */
export function apiGet<T>(path: string, label?: string): Promise<T> {
  return request<T>(path, label);
}

export function apiPost<T>(path: string, label?: string, body?: unknown): Promise<T> {
  return request<T>(path, label, sendInit('POST', body));
}

export function apiPatch<T>(path: string, label?: string, body?: unknown): Promise<T> {
  return request<T>(path, label, sendInit('PATCH', body));
}

export function apiDelete<T>(path: string, label?: string): Promise<T> {
  return request<T>(path, label, sendInit('DELETE'));
}

/**
 * 把传输失败翻译成用户文案的**唯一规则**，语义与各调用点收敛前逐字等价：
 *
 * 1. `ApiError` → 服务端给了 `{error}` 就用它，否则用调用点自己的默认文案。
 *    注意这里**不能**回落到 `ApiError.message` —— 没有 detail 时 message 带「（HTTP 400）」尾巴，
 *    而收敛前显示的是纯默认文案。
 * 2. 其它 `Error`（网络失败等）→ 用它自己的 message，与收敛前 `err.message` 一致。
 * 3. 非 Error → 默认文案。
 *
 * 此前这条规则在每个 composable 各写一遍（`payload.error || 'X'`），`useTtsEngine` 还另有一个
 * `readErrorMessage` —— 同一条规则的多份实现。
 */
export function apiErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof ApiError) {
    const localized = translateErrorCode(error.code, error.params);
    if (localized) {
      return localized;
    }
    return error.detail ?? fallback;
  }
  if (error instanceof Error && error.message) {
    return error.message;
  }
  return fallback;
}

/**
 * 带动作前缀的错误文案格式化，避免 detail 或内层 Error 与前缀文案重复拼接（如「导入失败：导入失败」）。
 */
export function formatActionError(prefix: string, error: unknown, fallback = t('common.api.unknownError')): string {
  const detail =
    error instanceof ApiError
      ? (translateErrorCode(error.code, error.params) ?? error.detail ?? '')
      : error instanceof Error
        ? error.message
        : '';
  if (!detail) {
    return prefix;
  }
  if (detail === prefix || detail.startsWith(`${prefix}：`) || detail.startsWith(`${prefix}:`)) {
    return detail;
  }
  return t('common.api.actionErrorWithDetail', { prefix, detail: detail || fallback });
}

export interface SearchWordStatsQuery {
  lang?: WordStatsLanguage;
  scope: WordStatsScope;
  pos: WordStatsPosFilter;
  sort?: WordStatsSort;
  initial?: string;
  singleOnly?: boolean;
  songIds?: string[];
  songId?: string;
  limit?: number;
  offset?: number;
}

export const apiClient = {
  /** 搜索：召回与排序都在 main 侧完成（ADR-0009/0017/0054），renderer 只呈现。 */
  search(word: string, mode: SearchMode = 'vocabulary', page?: SearchPageRequest): Promise<SearchApiResponse> {
    const params = new URLSearchParams({ word, mode });
    if (page?.cursor) {
      params.set('cursor', page.cursor);
    }
    params.set('limit', String(page?.limit ?? SEARCH_PAGE_DEFAULT_HITS));
    if (page?.mediaFilter && page.mediaFilter !== 'all') {
      params.set('media', page.mediaFilter);
    }
    return request<SearchApiResponse>(`/api/search?${params.toString()}`, t('common.api.requests.search'));
  },

  /** 词频统计（ADR-0013 / ADR-0071）：POST-only，动态集合也只走请求体。 */
  wordStats(query: SearchWordStatsQuery): Promise<WordStatsApiResponse> {
    return apiPost<WordStatsApiResponse>('/api/word-stats', t('common.api.requests.wordStats'), {
      lang: query.lang,
      scope: query.scope,
      pos: query.pos,
      sort: query.sort,
      initial: query.initial,
      singleOnly: query.singleOnly,
      songIds: query.songIds,
      songId: query.songId,
      limit: query.limit,
      offset: query.offset
    });
  },

  /**
   * 歌词时间轴（含注音 / 罗马音 / 字幕自带结束时间，ADR-0032/0033）。
   *
   * 返回**完整**行形状：`/api/song-lines` 只有一个响应形状，而此前这里把它声明成某个消费方
   * 够用的窄视图（只有 `time` / `rawText?`），导致 `useSongLyrics` 无法复用本方法、只能自己
   * 再拼一次 URL 与解包 —— 那就是被收掉的第二份实现（ADR-0039 的类型窄化教训）。
   * 别按消费方的需要再收窄本方法的返回类型：端点只有一个形状，收窄会立刻催生第二份实现。
   */
  async songLines(songId: string): Promise<SongLine[]> {
    const payload = await request<{ lines?: SongLine[] }>(
      `/api/song-lines?songId=${encodeURIComponent(songId)}`,
      t('common.api.requests.songLines')
    );
    return payload.lines ?? [];
  },

  /** 歌词语法 sidecar：所有文件解析与校验都在 main，renderer 只消费五态结果。 */
  lyricGrammar(songId: string): Promise<GrammarSidecarResult> {
    return request<GrammarSidecarResult>(
      `/api/lyric-grammar?songId=${encodeURIComponent(songId)}`,
      t('common.api.requests.lyricGrammar')
    );
  },

  /** 保存本地 LRC 时间轴编辑（ADR-0069）。文件写入与 sidecar 重投影都在 main。 */
  editLyricsTimeline(input: LyricsTimelineEditRequest): Promise<LyricsTimelineEditResponse> {
    return apiPost<LyricsTimelineEditResponse>(
      '/api/lyrics-timeline',
      t('common.api.requests.editLyricsTimeline'),
      input
    );
  },

  /** 保存 `.suta` 学习包的外链（网易云 / YouTube）。 */
  editLyricsAudioSources(input: LyricsAudioSourcesEditRequest): Promise<LyricsAudioSourcesEditResponse> {
    return apiPost<LyricsAudioSourcesEditResponse>(
      '/api/lyrics-audio-sources',
      t('common.api.requests.editLyricsAudioSources'),
      input
    );
  },

  /** 撤销当前会话内最近一次歌词时间轴保存。 */
  undoLyricsTimeline(songId: string): Promise<LyricsTimelineUndoResponse> {
    return apiPost<LyricsTimelineUndoResponse>(
      '/api/lyrics-timeline/undo',
      t('common.api.requests.undoLyricsTimeline'),
      {
        songId
      }
    );
  },

  /**
   * 曲库版本**探测**通道（ADR-0018）：事件推送仍是 IPC（见 useDerivedDataRefresh）。
   * 双域快照（catalog / token）—— 事件丢失后两域要能分别收敛。
   */
  libraryRevision(): Promise<LibraryRevisionSnapshot> {
    return request<LibraryRevisionSnapshot>('/api/library-revision', t('common.api.requests.libraryRevision'));
  },

  /** 删除在线歌单记录（不删本地文件）：孤儿远程曲目与其歌词投影由 main/indexer 清理。 */
  remotePlaylistDelete(playlistId: number): Promise<{ deleted: true; removedTracks: number; retainedTracks: number }> {
    return apiDelete(
      `/api/remote-playlists?id=${encodeURIComponent(String(playlistId))}`,
      t('common.api.requests.remotePlaylistDelete')
    );
  },

  /** 时长回写（播放器实测时长，ADR-0004）。 */
  updateSongDuration(songId: string, durationSec: number): Promise<{ ok: boolean }> {
    return request<{ ok: boolean }>('/api/song-duration', undefined, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ songId, durationSec })
    });
  },

  /** 获取主进程最近记录的音频流加载错误（用于 `<audio>` 仅报通用 error 时补充可读提示）。 */
  getAudioError(songId: string): Promise<{ error: string | null }> {
    return request<{ error: string | null }>(`/api/audio-error?songId=${encodeURIComponent(songId)}`);
  }
};
