import { ref, watch, type Ref } from 'vue';
import { apiClient, apiErrorMessage, apiGet, apiPost } from '../utils/apiClient.js';
import { pickPlaylistAfterDelete } from './onlinePlaylistEntry.js';
import type { RemoteDownloadStatus, RemotePlaylistDetail, RemotePlaylistSummary } from '@shared/types/remote.js';

/**
 * 在线歌单视图的状态与取数（ADR-0042）。
 *
 * - 列表与详情**分开持有**：列表是视图进入时的全量，详情随路由 query（`?id=`）切换；
 * - 刷新时机：进入视图、切选歌单、点刷新；**同步 / 下载完成后**（批 2）同样整体刷新
 *   —— 同步经导入进度轮询到终态后刷新，下载经下载进度轮询到终态后刷新；
 * - 不含任何平台域名、不直接 fetch：传输一律走 `utils/apiClient`（HTTP-first）。
 * - **选中兜底**：进入视图且无有效 query 选中时，回落到「上次选中」（localStorage 记忆，仍存在才用），
 *   再否则落列表第一个 —— **本地解析，不写回路由 query**（裸 `#/playlists` 保持裸）；详情页因此恒有落点，
 *   不需要「返回歌单列表」。视图消费导出的 `effectiveSelectedId`。
 */

/** 「上次选中歌单」的记忆键（行 id）；与 route query 是两回事：query 是页内真相，本键是跨进入/重启的兜底。 */
const REMEMBERED_PLAYLIST_KEY = 'okashi:playlist-selection';

const readRememberedPlaylistId = (): number | null => {
  try {
    const raw = localStorage.getItem(REMEMBERED_PLAYLIST_KEY);
    if (!raw) {
      return null;
    }
    const parsed = Number(raw);
    return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
  } catch {
    return null;
  }
};

const rememberPlaylistId = (id: number): void => {
  try {
    localStorage.setItem(REMEMBERED_PLAYLIST_KEY, String(id));
  } catch {
    // ignore storage write failure
  }
};

interface UseRemotePlaylistsOptions {
  /** 路由 query 选中的歌单行 id（null = 未显式选中）。 */
  selectedId: Ref<number | null>;
  /** 当前是否停留在歌单视图（离开即停自动重取；回到视图刷新）。 */
  isActive: Ref<boolean>;
  /** 写回路由 query 的选中歌单（null = 裸 `#/playlists`）。 */
  selectPlaylist: (id: number | null) => void;
}

/** 尾随 single-flight：同刻至多一请求在飞；飞行中再来的请求合并成固定的一拍尾随。 */
export function useSingleFlight(): <T>(operation: () => Promise<T>) => Promise<T> {
  let pending: Promise<unknown> | null = null;
  let trailing: Promise<unknown> | null = null;
  return <T>(operation: () => Promise<T>): Promise<T> => {
    // 已有刷新在飞时，本次请求必须排队再跑一拍。复用旧请求会漏掉“请求发出后”才落库的
    // 新歌单，导入完成后的自动选中就会找不到目标。
    if (trailing) {
      return trailing as Promise<T>;
    }
    if (pending) {
      const settled = pending.then(
        () => operation(),
        () => operation()
      );
      const queued = settled.then((value) => {
        pending = null;
        return value;
      });
      trailing = queued;
      void queued.finally(() => {
        pending = null;
        if (trailing === queued) {
          trailing = null;
        }
      });
      return queued;
    }
    const request = operation();
    pending = request;
    request.finally(() => {
      if (pending === request) {
        pending = null;
      }
    });
    return request;
  };
}

export function useRemotePlaylists(options: UseRemotePlaylistsOptions) {
  const playlists = ref<RemotePlaylistSummary[]>([]);
  const detail = ref<RemotePlaylistDetail | null>(null);
  const isLoadingList = ref(false);
  const isLoadingDetail = ref(false);
  const error = ref('');
  /** 删除操作中的独立状态：同步 / 下载 / 删除按钮共用 busy 判据。 */
  const isDeleting = ref(false);
  const deleteError = ref('');

  /**
   * **生效的**选中歌单 id：显式 query（有效时）→ 上次记忆（仍存在）→ 列表第一个。
   *
   * 兜底**只在本模块内解析**（不写回路由 query）—— 与「文件夹」页的回落链同形制：route query
   * 只承载**用户显式选择**，`#/playlists` 裸进时不应被改写成 `?id=`（`check:app-shell` 的
   * 「页面 hash 等于 `#/<view>`」冒烟即钉这条）。视图的选中高亮 / `contextKey` 消费它。
   */
  const effectiveSelectedId = ref<number | null>(null);

  /** 下载为本地（批 2）：进度快照 + 是否在飞（含启动窗口）。 */
  const downloadStatus = ref<RemoteDownloadStatus | null>(null);
  /** 同步（批 2）：转圈判据（导入任务轮询到终态前为 true）。 */
  const isSyncing = ref(false);

  let downloadPollTimer: ReturnType<typeof setTimeout> | null = null;
  let syncPollToken = 0;
  let detailRequestToken = 0;
  const runListRequest = useSingleFlight();

  const stopActionPolling = (): void => {
    syncPollToken += 1;
    if (downloadPollTimer !== null) {
      clearTimeout(downloadPollTimer);
      downloadPollTimer = null;
    }
  };

  /** 解析「生效的选中」：显式 query（有效时）→ 上次记忆（仍存在）→ 列表第一个。 */
  const resolveSelection = (): number | null => {
    const list = playlists.value;
    const explicit = options.selectedId.value;

    if (explicit !== null && list.some((item) => item.rowId === explicit)) {
      return explicit;
    }
    if (list.length === 0) {
      return null;
    }

    const remembered = readRememberedPlaylistId();
    return (list.find((item) => item.rowId === remembered) ?? list[0])?.rowId ?? null;
  };

  /** 解析并写入 `effectiveSelectedId` + 记忆键（不写路由 query）。 */
  const applySelection = (): number | null => {
    const id = resolveSelection();
    effectiveSelectedId.value = id;
    if (id !== null) {
      rememberPlaylistId(id);
    }
    return id;
  };

  const loadList = async (): Promise<void> => {
    await runListRequest(async () => {
      isLoadingList.value = true;
      error.value = '';
      try {
        const payload = await apiGet<{ playlists?: unknown }>('/api/remote-playlists', '加载在线歌单列表');
        playlists.value = Array.isArray(payload.playlists) ? (payload.playlists as RemotePlaylistSummary[]) : [];
      } catch (err) {
        error.value = apiErrorMessage(err, '加载在线歌单列表失败');
      } finally {
        isLoadingList.value = false;
      }
      applySelection();
    });
  };

  const loadDetail = async (playlistId: number): Promise<void> => {
    const token = ++detailRequestToken;
    isLoadingDetail.value = true;
    error.value = '';
    try {
      const payload = await apiGet<RemotePlaylistDetail>(
        `/api/remote-playlists/detail?id=${encodeURIComponent(String(playlistId))}`,
        '加载在线歌单详情'
      );
      if (token === detailRequestToken) {
        detail.value = payload;
      }
    } catch (err) {
      if (token === detailRequestToken) {
        detail.value = null;
        error.value = apiErrorMessage(err, '加载在线歌单详情失败');
      }
    } finally {
      if (token === detailRequestToken) {
        isLoadingDetail.value = false;
      }
    }
  };

  /** 手动 / 回到视图时的整体刷新（列表 + 当前详情）。 */
  const refresh = async (): Promise<void> => {
    await loadList();
    if (effectiveSelectedId.value !== null) {
      await loadDetail(effectiveSelectedId.value);
    }
  };

  /** 下载进度轮询：running 时每 1s 一拍；进终态刷新一次（localSongId/缓存列随之更新）。 */
  const pollDownload = async (): Promise<void> => {
    try {
      const status = await apiGet<RemoteDownloadStatus>('/api/remote-playlists/download-status', '下载进度');
      downloadStatus.value = status;
      if (status.state === 'running') {
        downloadPollTimer = setTimeout(() => void pollDownload(), 1000);
        return;
      }
      downloadPollTimer = null;
      if (status.state === 'done') {
        await refresh();
      }
    } catch (err) {
      downloadPollTimer = null;
      error.value = apiErrorMessage(err, '获取下载进度失败');
    }
  };

  /** 下载（整单 / 指定曲目）：POST 预校验失败（400/404/409）直接显式报错。 */
  const startDownload = async (input: { songIds?: string[] } = {}): Promise<void> => {
    const id = options.selectedId.value;
    if (!id) {
      return;
    }
    error.value = '';
    try {
      const result = await apiPost<{ started: boolean; total: number }>(
        '/api/remote-playlists/download',
        '下载到本地',
        { playlistId: id, ...(input.songIds ? { songIds: input.songIds } : {}) }
      );
      downloadStatus.value = {
        state: 'running',
        total: result.total,
        completed: 0,
        failed: 0,
        startedAt: Date.now(),
        finishedAt: 0
      };
      if (downloadPollTimer !== null) {
        clearTimeout(downloadPollTimer);
      }
      void pollDownload();
    } catch (err) {
      error.value = apiErrorMessage(err, '无法开始下载');
    }
  };

  const downloadAll = (): Promise<void> => startDownload();

  const downloadTrack = (songId: string): Promise<void> => startDownload({ songIds: [songId] });

  /**
   * 删除在线歌单（行 + 成员 + 本次失去全部引用且未下载的远程曲目与投影）。
   * 失败保留当前列表 / 详情；成功后刷新列表并选中相邻项，空列表清理失效的 `?id=`。
   */
  const deletePlaylist = async (playlistId: number): Promise<boolean> => {
    if (isDeleting.value) {
      return false;
    }
    const deletedIndex = playlists.value.findIndex((item) => item.rowId === playlistId);
    isDeleting.value = true;
    deleteError.value = '';
    try {
      try {
        await apiClient.remotePlaylistDelete(playlistId);
      } catch (err) {
        deleteError.value = apiErrorMessage(err, '删除在线歌单失败');
        return false;
      }

      // 后端已确认删除：即使随后列表刷新失败，也不让已删行继续留在页面里。
      playlists.value = playlists.value.filter((item) => item.rowId !== playlistId);
      // `loadList` 自身把失败落到 `error`（不抛出）；即使刷新失败，也按本地剩余项收口，
      // 不让用户误以为删除失败。
      await loadList();
      // single-flight 可能复用删除前已发出的列表请求：后端已确认删除，陈旧响应里若还带着
      // 该行也不能让它复活（否则相邻选中会落回刚删掉的歌单）。
      playlists.value = playlists.value.filter((item) => item.rowId !== playlistId);
      const nextId = pickPlaylistAfterDelete(deletedIndex, playlists.value);
      if (nextId === null) {
        // 空态没有新详情请求可用来推进 token：显式作废在飞的旧详情，避免它在删除后
        // 用被删歌单的响应把 `detail` 重新填回来。
        detailRequestToken += 1;
        isLoadingDetail.value = false;
        detail.value = null;
        effectiveSelectedId.value = null;
        options.selectPlaylist(null);
        return true;
      }
      options.selectPlaylist(nextId);
      effectiveSelectedId.value = nextId;
      rememberPlaylistId(nextId);
      await loadDetail(nextId);
      return true;
    } finally {
      isDeleting.value = false;
    }
  };

  const clearDeleteError = (): void => {
    deleteError.value = '';
  };

  /** 同步：POST 启动后轮询导入进度（与导入弹窗同一条状态源），终态刷新详情。 */
  const syncPlaylist = async (): Promise<void> => {
    const id = options.selectedId.value;
    if (!id || isSyncing.value) {
      return;
    }
    error.value = '';
    try {
      await apiPost<{ started: boolean }>('/api/remote-playlists/sync', '同步在线歌单', { id });
    } catch (err) {
      error.value = apiErrorMessage(err, '同步失败');
      return;
    }

    isSyncing.value = true;
    const token = ++syncPollToken;
    const poll = async (): Promise<void> => {
      if (token !== syncPollToken) {
        return;
      }
      try {
        const status = await apiGet<{ progress?: { state?: string; error?: string } }>(
          '/api/import/status',
          '同步进度'
        );
        if (token !== syncPollToken) {
          return;
        }
        if (status.progress?.state === 'running') {
          setTimeout(() => void poll(), 1500);
          return;
        }
        isSyncing.value = false;
        // 同步失败必须显式可见（例如与索引族重写类任务互斥：索引运行中不允许起同步）。
        if (status.progress?.state === 'failed') {
          error.value = status.progress.error || '同步失败';
        }
        await refresh();
      } catch {
        if (token === syncPollToken) {
          isSyncing.value = false;
        }
      }
    };
    setTimeout(() => void poll(), 1200);
  };

  watch(
    () => options.isActive.value,
    (active) => {
      if (!active) {
        stopActionPolling();
        isSyncing.value = false;
        return;
      }
      void refresh();
    },
    { immediate: true }
  );

  watch(options.selectedId, (id) => {
    if (!options.isActive.value) {
      return;
    }
    // 用户显式选择（query 有效）→ 取它并记为「上次选中」。
    if (id !== null) {
      effectiveSelectedId.value = id;
      rememberPlaylistId(id);
      void loadDetail(id);
      return;
    }
    // query 被清空（裸 `#/playlists`）→ 回落本地解析（记忆 → 第一个），不写回 query。
    const fallback = applySelection();
    if (fallback === null) {
      detail.value = null;
      return;
    }
    void loadDetail(fallback);
  });

  return {
    playlists,
    detail,
    effectiveSelectedId,
    isLoadingList,
    isLoadingDetail,
    error,
    downloadStatus,
    isSyncing,
    isDeleting,
    deleteError,
    refresh,
    loadList,
    loadDetail,
    syncPlaylist,
    downloadAll,
    downloadTrack,
    deletePlaylist,
    clearDeleteError
  };
}
