/**
 * renderer 的**唯一业务传输入口**（ADR-0038 决策 3 / 审计 A-05）。
 *
 * 纪律：
 * - **业务数据一律走进程内 HTTP**（`127.0.0.1:3001`）。此前每个 composable 各自写
 *   `window.okashi?.x ? IPC : fetch` 二选一，同一业务有两条通道与两套形状容错 ——
 *   传输决策收敛到本模块一处，业务侧不再出现「选哪条通道」的判断。
 * - **媒体字节**例外：`<audio>` / `<video>` / CSS 只能走 URL，见 `utils/audioUrl.ts` /
 *   `utils/mediaUrl.ts`（ADR-0038 决策 3 的显式例外）。
 * - **原生面**仍走 `window.okashi` 且**必须**走 IPC：文件对话框、窗口控制、事件订阅
 *   （`useDerivedDataRefresh` 的 `onLibraryUpdated`、`useWindowControls` 等）。
 */
import type { GroupedSearchResult, SearchQueryMeta } from '@shared/types/search.js';
import type { GojuuonSongLine } from '@shared/types/gojuuon.js';
import type { WordStatsApiResponse, WordStatsPosFilter, WordStatsScope } from '@shared/types/wordStats.js';

const API_BASE = 'http://127.0.0.1:3001';

/** HTTP 层错误（C6 会把「业务失败」也显式化，届时统一在此扩展）。 */
export class ApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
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

async function request<T>(path: string, label: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${API_BASE}${path}`, init);
  if (!response.ok) {
    throw new ApiError(`${label}失败（HTTP ${response.status}）`, response.status);
  }
  return (await response.json()) as T;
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
