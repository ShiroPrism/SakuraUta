/**
 * 网易云账号（renderer 侧）：状态 + 扫码登录 + 个人歌单取数与导入触发。
 *
 * 纪律（与 `useImport` 同族）：
 * - 不持域名、不直接 fetch、不经 IPC —— 业务传输一律走 `utils/apiClient`；
 * - 轮询生命周期归本模块：扫码轮询「关掉面板即停」，且用世代号防陈旧响应上屏；
 * - cookie 从不经过这里（响应体里也没有）。
 */

import { computed, ref, watch, type Ref } from 'vue';

import type {
  NeteaseAccountPlaylist,
  NeteaseAuthPlaylistsResponse,
  NeteaseAuthQrResponse,
  NeteaseAuthQrStatusResponse,
  NeteaseAuthStatusResponse,
  NeteaseQrUiStatus
} from '@shared/types/neteaseAuth.js';

import { t } from '../i18n/index.js';
import { API_BASE } from '../utils/apiBase.js';
import { apiErrorMessage, apiGet, apiPost } from '../utils/apiClient.js';

/** 扫码状态轮询间隔（快于导入进度——扫码是个交互动作，等待感要低）。 */
const QR_POLL_INTERVAL_MS = 2000;

export interface NeteaseQrSession {
  key: string;
  svg: string;
  state: NeteaseQrUiStatus;
}

export interface UseNeteaseAccountOptions {
  /**
   * 页面活跃判据。**只驱动扫码轮询的启停**；账号状态的生命周期由弹窗 / 页头显式控制。
   */
  isActive?: Ref<boolean>;
}

export function useNeteaseAccount(options: UseNeteaseAccountOptions = {}) {
  const status = ref<NeteaseAuthStatusResponse | null>(null);
  const playlists = ref<NeteaseAccountPlaylist[] | null>(null);
  const liked = ref<NeteaseAuthPlaylistsResponse['liked'] | null>(null);
  const qr = ref<NeteaseQrSession | null>(null);
  const isLoadingStatus = ref(false);
  const isLoadingPlaylists = ref(false);
  const isLoggingOut = ref(false);
  /** 正在触发导入 / 同步的条目（`playlistId` 或 `'liked'`）。 */
  const importingId = ref<string | null>(null);
  const error = ref('');

  let qrTimer: ReturnType<typeof setTimeout> | null = null;
  let qrToken = 0;

  const isLoggedIn = computed(() => status.value?.status === 'loggedIn');
  const avatarSrc = computed(() => {
    const uid = status.value?.profile?.uid;
    return uid ? `${API_BASE}/api/netease-auth/avatar?v=${encodeURIComponent(uid)}` : '';
  });

  const stopQrPolling = (): void => {
    qrToken += 1;
    if (qrTimer !== null) {
      clearTimeout(qrTimer);
      qrTimer = null;
    }
  };

  const loadPlaylists = async (): Promise<void> => {
    if (!isLoggedIn.value) {
      playlists.value = null;
      liked.value = null;
      return;
    }
    isLoadingPlaylists.value = true;
    try {
      const payload = await apiGet<NeteaseAuthPlaylistsResponse>(
        '/api/netease-auth/playlists',
        t('playlists.errors.accountPlaylistsRequest')
      );
      if (!isLoggedIn.value) {
        return;
      }
      playlists.value = payload.playlists;
      liked.value = payload.liked;
    } catch (err) {
      if (!isLoggedIn.value) {
        return;
      }
      playlists.value = null;
      liked.value = null;
      // 未登录 / 登录失效（401）不是错误态：入口由 status 决定；其余失败显式上屏。
      if (status.value?.status === 'loggedIn') {
        error.value = apiErrorMessage(err, t('playlists.errors.accountPlaylistsFailed'));
      }
    } finally {
      if (isLoggedIn.value) {
        isLoadingPlaylists.value = false;
      }
    }
  };

  /**
   * 取账号状态；`validate = true` 时先做一次网络校验（`/refresh`，顺带回写续期）。
   * 页面常驻状态只读本地会话快照；账号歌单仅在弹窗显式需要时加载。
   */
  const refreshStatus = async (options: { validate?: boolean; loadPlaylists?: boolean } = {}): Promise<void> => {
    isLoadingStatus.value = true;
    error.value = '';
    try {
      status.value = options.validate
        ? await apiPost<NeteaseAuthStatusResponse>(
            '/api/netease-auth/refresh',
            t('playlists.errors.refreshAuthRequest')
          )
        : await apiGet<NeteaseAuthStatusResponse>('/api/netease-auth/status', t('playlists.errors.authStatusRequest'));
      if (status.value.status === 'loggedIn' && options.loadPlaylists !== false) {
        void loadPlaylists();
      } else if (status.value.status !== 'loggedIn') {
        playlists.value = null;
        liked.value = null;
      }
    } catch (err) {
      error.value = apiErrorMessage(err, t('playlists.errors.authStatusFailed'));
    } finally {
      isLoadingStatus.value = false;
    }
  };

  const scheduleQrPoll = (): void => {
    const token = qrToken;
    qrTimer = setTimeout(() => void pollQr(token), QR_POLL_INTERVAL_MS);
  };

  const pollQr = async (token: number): Promise<void> => {
    const current = qr.value;
    if (!current || token !== qrToken) {
      return;
    }
    try {
      const payload = await apiGet<NeteaseAuthQrStatusResponse>(
        `/api/netease-auth/qr-status?key=${encodeURIComponent(current.key)}`,
        t('playlists.errors.qrStatusRequest')
      );
      if (token !== qrToken) {
        return;
      }
      if (payload.status === 'confirmed') {
        qr.value = null;
        stopQrPolling();
        await refreshStatus();
        return;
      }
      qr.value = { ...current, state: payload.status };
      if (payload.status !== 'expired') {
        scheduleQrPoll();
      }
    } catch (err) {
      if (token !== qrToken) {
        return;
      }
      // 单拍网络波动不放弃轮询（继续下一拍）；连续失败由用户取消。
      error.value = apiErrorMessage(err, t('playlists.errors.qrStatusFailed'));
      scheduleQrPoll();
    }
  };

  /** 开始扫码登录：取二维码（main 已渲染成 SVG）并进入轮询。 */
  const startLogin = async (): Promise<void> => {
    error.value = '';
    stopQrPolling();
    const token = qrToken;
    try {
      const payload = await apiPost<NeteaseAuthQrResponse>('/api/netease-auth/qr', t('playlists.errors.qrRequest'));
      // 请求在飞时弹窗可能已关闭 / 用户已取消；迟到的二维码不得重新出现。
      if (token !== qrToken) {
        return;
      }
      qr.value = { key: payload.key, svg: payload.svg, state: 'waiting' };
      scheduleQrPoll();
    } catch (err) {
      error.value = apiErrorMessage(err, t('playlists.errors.qrFailed'));
    }
  };

  const cancelLogin = (): void => {
    stopQrPolling();
    qr.value = null;
  };

  const logoutAccount = async (): Promise<void> => {
    cancelLogin();
    isLoggingOut.value = true;
    error.value = '';
    try {
      await apiPost('/api/netease-auth/logout', t('playlists.errors.logoutRequest'));
      playlists.value = null;
      liked.value = null;
      await refreshStatus();
    } catch (err) {
      error.value = apiErrorMessage(err, t('playlists.errors.logoutFailed'));
    } finally {
      isLoggingOut.value = false;
    }
  };

  const markImported = (playlistId: string): void => {
    playlists.value =
      playlists.value?.map((item) => (item.id === playlistId ? { ...item, imported: true } : item)) ?? null;
  };

  /**
   * 触发导入 / 同步：
   * - 未导入 → `POST /api/netease-auth/import`（账号导入，复用 import-online）；
   * - 已导入 → 既有同步端点（歌词只补缺、成员收敛，路径与在线歌单页完全一致）。
   * 返回 true = 任务已启动（调用方据此开始拉进度）。
   */
  const startPlaylistImport = async (playlist: NeteaseAccountPlaylist): Promise<boolean> => {
    importingId.value = playlist.id;
    error.value = '';
    try {
      if (playlist.imported && playlist.importedRowId !== undefined) {
        await apiPost('/api/remote-playlists/sync', t('playlists.errors.syncShortRequest'), {
          id: playlist.importedRowId
        });
      } else {
        await apiPost('/api/netease-auth/import', t('playlists.errors.importShortRequest'), {
          kind: 'playlist',
          playlistId: playlist.id,
          name: playlist.name
        });
        markImported(playlist.id);
      }
      return true;
    } catch (err) {
      error.value = apiErrorMessage(
        err,
        playlist.imported ? t('playlists.errors.syncFailed') : t('playlists.errors.importFailed')
      );
      return false;
    } finally {
      importingId.value = null;
    }
  };

  /** 「我喜欢的音乐」同形入口。 */
  const startLikedImport = async (): Promise<boolean> => {
    importingId.value = 'liked';
    error.value = '';
    try {
      if (liked.value?.imported && liked.value.importedRowId !== undefined) {
        await apiPost('/api/remote-playlists/sync', t('playlists.errors.syncShortRequest'), {
          id: liked.value.importedRowId
        });
      } else {
        await apiPost('/api/netease-auth/import', t('playlists.errors.importShortRequest'), { kind: 'liked' });
        liked.value = { ...(liked.value ?? { imported: false }), imported: true };
      }
      return true;
    } catch (err) {
      error.value = apiErrorMessage(
        err,
        liked.value?.imported ? t('playlists.errors.syncFailed') : t('playlists.errors.importFailed')
      );
      return false;
    } finally {
      importingId.value = null;
    }
  };

  /** 离开视图时调用：停扫码轮询（进度轮询归 `useImport`）。 */
  const dispose = (): void => {
    cancelLogin();
  };

  // 离开在线歌单页时停扫码轮询（弹窗已不可见）；状态快照保留，回到页面只做本地读取。
  if (options.isActive) {
    watch(
      options.isActive,
      (active) => {
        if (!active) {
          dispose();
        }
      },
      { immediate: true }
    );
  }

  return {
    status,
    playlists,
    liked,
    qr,
    error,
    isLoggedIn,
    avatarSrc,
    isLoadingStatus,
    isLoadingPlaylists,
    isLoggingOut,
    importingId,

    refreshStatus,
    loadPlaylists,
    startLogin,
    cancelLogin,
    logoutAccount,
    startPlaylistImport,
    startLikedImport,
    dispose
  };
}

export type NeteaseAccountController = ReturnType<typeof useNeteaseAccount>;
