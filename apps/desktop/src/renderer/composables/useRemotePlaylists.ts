import { ref, watch, type Ref } from 'vue';
import { apiErrorMessage, apiGet, apiPost } from '../utils/apiClient.js';
import type { RemoteDownloadStatus, RemotePlaylistDetail, RemotePlaylistSummary } from '@shared/types/remote.js';

/**
 * 在线歌单视图的状态与取数（ADR-0042）。
 *
 * - 列表与详情**分开持有**：列表是视图进入时的全量，详情随路由 query（`?id=`）切换；
 * - 刷新时机：进入视图、切选歌单、点刷新；**同步 / 下载完成后**（批 2）同样整体刷新
 *   —— 同步经导入进度轮询到终态后刷新，下载经下载进度轮询到终态后刷新；
 * - 不含任何平台域名、不直接 fetch：传输一律走 `utils/apiClient`（HTTP-first）。
 */

interface UseRemotePlaylistsOptions {
  /** 路由 query 选中的歌单行 id（null = 列表态）。 */
  selectedId: Ref<number | null>;
  /** 当前是否停留在歌单视图（离开即停自动重取；回到视图刷新）。 */
  isActive: Ref<boolean>;
}

export function useRemotePlaylists(options: UseRemotePlaylistsOptions) {
  const playlists = ref<RemotePlaylistSummary[]>([]);
  const detail = ref<RemotePlaylistDetail | null>(null);
  const isLoadingList = ref(false);
  const isLoadingDetail = ref(false);
  const error = ref('');

  /** 下载为本地（批 2）：进度快照 + 是否在飞（含启动窗口）。 */
  const downloadStatus = ref<RemoteDownloadStatus | null>(null);
  /** 同步（批 2）：转圈判据（导入任务轮询到终态前为 true）。 */
  const isSyncing = ref(false);

  let downloadPollTimer: ReturnType<typeof setTimeout> | null = null;
  let syncPollToken = 0;

  const stopActionPolling = (): void => {
    syncPollToken += 1;
    if (downloadPollTimer !== null) {
      clearTimeout(downloadPollTimer);
      downloadPollTimer = null;
    }
  };

  const loadList = async (): Promise<void> => {
    if (isLoadingList.value) {
      return;
    }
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
  };

  const loadDetail = async (playlistId: number): Promise<void> => {
    if (isLoadingDetail.value) {
      return;
    }
    isLoadingDetail.value = true;
    error.value = '';
    try {
      detail.value = await apiGet<RemotePlaylistDetail>(
        `/api/remote-playlists/detail?id=${encodeURIComponent(String(playlistId))}`,
        '加载在线歌单详情'
      );
    } catch (err) {
      detail.value = null;
      error.value = apiErrorMessage(err, '加载在线歌单详情失败');
    } finally {
      isLoadingDetail.value = false;
    }
  };

  /** 手动 / 回到视图时的整体刷新（列表 + 当前详情）。 */
  const refresh = async (): Promise<void> => {
    await loadList();
    const id = options.selectedId.value;
    if (id) {
      await loadDetail(id);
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

  /** 同步：POST 启动后轮询导入进度（与导入视图同一条状态源），终态刷新详情。 */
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
    if (id === null) {
      detail.value = null;
      return;
    }
    void loadDetail(id);
  });

  return {
    playlists,
    detail,
    isLoadingList,
    isLoadingDetail,
    error,
    downloadStatus,
    isSyncing,
    refresh,
    loadList,
    loadDetail,
    syncPlaylist,
    downloadAll,
    downloadTrack
  };
}
