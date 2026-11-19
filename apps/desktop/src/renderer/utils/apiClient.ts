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
import type { RemotePlaylistDetail, RemotePlaylistsResponse } from '@shared/types/remote.js';
import type { LibraryRevisionSnapshot } from '@shared/types/library.js';
import type {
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
import { API_BASE } from './apiBase.js';

/**
 * HTTP 层错误。
 *
 * `detail` = 服务端 `{error}` 里的文案。**有 detail 时 `message` 就是它本身**，不拼任何前缀 ——
 * 因为多处 UI 直接展示 `message`，而 `workspaceConfig.validateLibraryPaths` 的曲库路径
 * 文案是前端契约（该文件 `:259` 明写「逐条错误文案是前端契约，不得改动」）。拼前缀会让它们失真。
 *
 * 读不到 `{error}` 时 `detail` 为 `null`，`message` 回落 `${label}失败（HTTP n）`。
 */
export class ApiError extends Error {
  readonly status: number;
  readonly detail: string | null;

  constructor(message: string, status: number, detail: string | null = null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.detail = detail;
  }
}

function buildQuery(params: Record<string, string | number | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === '') {
      continue;
    }
    search.set(key, String(value));
  }
  return search.toString();
}

/** 错误体是 best-effort：不是所有非 2xx 都带 JSON，读不到就当没有文案。 */
async function readErrorDetail(response: Response): Promise<string | null> {
  try {
    const payload = (await response.json()) as { error?: unknown };
    return typeof payload?.error === 'string' && payload.error.length > 0 ? payload.error : null;
  } catch {
    return null;
  }
}

async function request<T>(path: string, label: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API_BASE}${path}`, init);
  } catch (error) {
    // 浏览器对“请求行过长 / 连接被断开”只给一个模糊的 `Failed to fetch`，
    // 用户无法据此行动。把这一层翻译成可读文案；网络真故障仍保留原始信息。
    const overflow = path.startsWith('/api/word-stats') && path.length > 64 * 1024;
    if (error instanceof TypeError && (/failed to fetch/i.test(error.message) || overflow)) {
      throw new ApiError(`${label}失败：请求过大或连接被中断`, 0);
    }
    throw error;
  }
  if (!response.ok) {
    const detail = await readErrorDetail(response);
    throw new ApiError(detail ?? `${label}失败（HTTP ${response.status}）`, response.status, detail);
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
export function apiGet<T>(path: string, label: string): Promise<T> {
  return request<T>(path, label);
}

export function apiPost<T>(path: string, label: string, body?: unknown): Promise<T> {
  return request<T>(path, label, sendInit('POST', body));
}

export function apiPut<T>(path: string, label: string, body?: unknown): Promise<T> {
  return request<T>(path, label, sendInit('PUT', body));
}

export function apiDelete<T>(path: string, label: string): Promise<T> {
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
    return error.detail ?? fallback;
  }
  if (error instanceof Error && error.message) {
    return error.message;
  }
  return fallback;
}

export interface SearchWordStatsQuery {
  lang?: WordStatsLanguage;
  scope: WordStatsScope;
  pos: WordStatsPosFilter;
  sort?: WordStatsSort;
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
    return request<SearchApiResponse>(`/api/search?${params.toString()}`, '搜索请求');
  },

  /** 歌词词频统计（ADR-0013）：口径与整形见 `main/handlers/queryHandlers.ts`。 */
  wordStats(query: SearchWordStatsQuery): Promise<WordStatsApiResponse> {
    // playlist 的 songIds 是用户队列的全量快照，长度可到十几万字符；放进 query
    // 会超过 HTTP 请求行上限并被浏览器报成“Failed to fetch”。动态集合走请求体。
    if (query.scope === 'playlist') {
      return request<WordStatsApiResponse>(
        '/api/word-stats',
        '词频统计请求',
        sendInit('POST', {
          lang: query.lang,
          scope: query.scope,
          pos: query.pos,
          sort: query.sort,
          songIds: query.songIds,
          limit: query.limit,
          offset: query.offset
        })
      );
    }
    const qs = buildQuery({
      lang: query.lang,
      scope: query.scope,
      pos: query.pos,
      sort: query.sort,
      songIds: query.songIds && query.songIds.length > 0 ? query.songIds.join(',') : undefined,
      songId: query.songId,
      limit: query.limit,
      offset: query.offset
    });
    return request<WordStatsApiResponse>(`/api/word-stats?${qs}`, '词频统计请求');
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
      '歌词时间轴请求'
    );
    return payload.lines ?? [];
  },

  /** 歌词语法 sidecar：所有文件解析与校验都在 main，renderer 只消费五态结果。 */
  lyricGrammar(songId: string): Promise<GrammarSidecarResult> {
    return request<GrammarSidecarResult>(`/api/lyric-grammar?songId=${encodeURIComponent(songId)}`, '语法分析请求');
  },

  /** 保存本地 LRC 时间轴编辑（ADR-0069）。文件写入与 sidecar 重投影都在 main。 */
  editLyricsTimeline(input: LyricsTimelineEditRequest): Promise<LyricsTimelineEditResponse> {
    return apiPost<LyricsTimelineEditResponse>('/api/lyrics-timeline', '保存歌词时间轴', input);
  },

  /** 撤销当前会话内最近一次歌词时间轴保存。 */
  undoLyricsTimeline(songId: string): Promise<LyricsTimelineUndoResponse> {
    return apiPost<LyricsTimelineUndoResponse>('/api/lyrics-timeline/undo', '撤销歌词时间轴保存', {
      songId
    });
  },

  /**
   * 曲库版本**探测**通道（ADR-0018）：事件推送仍是 IPC（见 useDerivedDataRefresh）。
   * 双域快照（catalog / token）—— 事件丢失后两域要能分别收敛。
   */
  libraryRevision(): Promise<LibraryRevisionSnapshot> {
    return request<LibraryRevisionSnapshot>('/api/library-revision', '曲库版本探测');
  },

  /** 在线歌单列表（ADR-0042）：远程目录读面，`remoteLibraryService` 组装。 */
  remotePlaylists(): Promise<RemotePlaylistsResponse> {
    return request<RemotePlaylistsResponse>('/api/remote-playlists', '在线歌单列表请求');
  },

  /** 在线歌单详情（ADR-0042）：歌单元数据 + 曲目（歌词/音频/缓存状态）。 */
  remotePlaylistDetail(playlistId: number): Promise<RemotePlaylistDetail> {
    return request<RemotePlaylistDetail>(
      `/api/remote-playlists/detail?id=${encodeURIComponent(String(playlistId))}`,
      '在线歌单详情请求'
    );
  },

  /** 删除在线歌单记录（不删本地文件）：孤儿远程曲目与其歌词投影由 main/indexer 清理。 */
  remotePlaylistDelete(playlistId: number): Promise<{ deleted: true; removedTracks: number; retainedTracks: number }> {
    return apiDelete(`/api/remote-playlists?id=${encodeURIComponent(String(playlistId))}`, '删除在线歌单');
  },

  /** 同步在线歌单（批 2，ADR-0042）：成员/元数据刷新，歌词只补缺。 */
  remotePlaylistSync(playlistId: number): Promise<{ started: boolean }> {
    return request<{ started: boolean }>('/api/remote-playlists/sync', '同步在线歌单', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: playlistId })
    });
  },

  /** 时长回写（播放器实测时长，ADR-0004）。 */
  updateSongDuration(songId: string, durationSec: number): Promise<{ ok: boolean }> {
    return request<{ ok: boolean }>('/api/song-duration', '时长回写', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ songId, durationSec })
    });
  }
};
