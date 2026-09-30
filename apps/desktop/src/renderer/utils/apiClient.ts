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
 *   前四类是 ADR-0038 决策 3 的显式例外；`cover-file` 亦已在该决策中点名。
 * - **原生面**仍走 `window.okashi` 且**必须**走 IPC：文件对话框、窗口控制、事件订阅
 *   （`useDerivedDataRefresh` 的 `onLibraryUpdated`、`useWindowControls` 等）。
 */
import type { GroupedSearchResult, SearchQueryMeta } from '@shared/types/search.js';
import type { GojuuonSongLine } from '@shared/types/gojuuon.js';
import type { WordStatsApiResponse, WordStatsPosFilter, WordStatsScope } from '@shared/types/wordStats.js';
import { API_BASE } from './apiBase.js';

/**
 * HTTP 层错误。
 *
 * `detail` = 服务端 `{error}` 里的文案。**有 detail 时 `message` 就是它本身**，不拼任何前缀 ——
 * 因为多处 UI 直接展示 `message`，而 `workspaceConfig.validateLibraryPaths` 的六条曲库路径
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
  const response = await fetch(`${API_BASE}${path}`, init);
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
 * 把传输失败翻译成用户文案的**唯一规则**：服务端给了 `{error}` 就用它，否则用调用点自己的默认文案。
 *
 * 语义刻意与各调用点收敛前的 `payload.error || '<默认文案>'` **逐字等价** —— 没有 `{error}` 时
 * 必须回落到调用点的默认文案，而不是 `ApiError.message`（那会带上「（HTTP 400）」尾巴）。
 *
 * 此前这条规则在每个 composable 各写一遍，`useTtsEngine` 还另有一个 `readErrorMessage`；
 * 那是同一条规则的多份实现。
 */
export function apiErrorMessage(error: unknown, fallback: string): string {
  return error instanceof ApiError && error.detail ? error.detail : fallback;
}

export interface SearchApiResponse {
  results: GroupedSearchResult[];
  query?: SearchQueryMeta;
}

export interface SearchWordStatsQuery {
  scope: WordStatsScope;
  pos: WordStatsPosFilter;
  songIds?: string[];
  limit?: number;
}

export const apiClient = {
  /** 搜索：召回与排序都在 main 侧完成（ADR-0009/0017），renderer 只呈现。 */
  search(word: string): Promise<SearchApiResponse> {
    return request<SearchApiResponse>(`/api/search?word=${encodeURIComponent(word)}`, '搜索请求');
  },

  /** 歌词词频统计（ADR-0013）：口径与整形见 `main/handlers/queryHandlers.ts`。 */
  wordStats(query: SearchWordStatsQuery): Promise<WordStatsApiResponse> {
    const qs = buildQuery({
      scope: query.scope,
      pos: query.pos,
      songIds: query.songIds && query.songIds.length > 0 ? query.songIds.join(',') : undefined,
      limit: query.limit
    });
    return request<WordStatsApiResponse>(`/api/word-stats?${qs}`, '词频统计请求');
  },

  /** 歌词时间轴（含注音 / 罗马音 / 字幕自带结束时间，ADR-0032/0033）。 */
  async songLines(songId: string): Promise<GojuuonSongLine[]> {
    const payload = await request<{ lines?: GojuuonSongLine[] }>(
      `/api/song-lines?songId=${encodeURIComponent(songId)}`,
      '歌词时间轴请求'
    );
    return payload.lines ?? [];
  },

  /** 曲库版本**探测**通道（ADR-0018）：事件推送仍是 IPC（见 useDerivedDataRefresh）。 */
  libraryRevision(): Promise<{ revision: number }> {
    return request<{ revision: number }>('/api/library-revision', '曲库版本探测');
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
