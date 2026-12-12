/**
 * 设置页「Anki 音频切片工具（ffmpeg）」状态与下载管理。
 *
 * 与分词词典保持同一轮询模式：下载进行中每 800ms 轮询 `GET /api/anki/ffmpeg`，
 * 完成后立即停止轮询，组件卸载时清理定时器。
 */

import { onMounted, onUnmounted, ref } from 'vue';

import type { FfmpegDownloadResponse, FfmpegRemoveResponse, FfmpegStatus } from '@shared/types/anki.js';
import { t } from '../i18n/index.js';
import { ApiError, apiErrorMessage, apiGet, apiPost } from '../utils/apiClient.js';

const POLL_INTERVAL_MS = 800;

export function useFfmpegStatus() {
  const status = ref<FfmpegStatus | null>(null);
  const isLoading = ref(false);
  const isRemoving = ref(false);
  const error = ref('');

  let pollTimer: number | null = null;

  const stopPolling = (): void => {
    if (pollTimer !== null) {
      window.clearInterval(pollTimer);
      pollTimer = null;
    }
  };

  const startPolling = (): void => {
    if (pollTimer !== null) {
      return;
    }
    pollTimer = window.setInterval(() => {
      void load({ silent: true });
    }, POLL_INTERVAL_MS);
  };

  const load = async (options?: { silent?: boolean }): Promise<void> => {
    if (!options?.silent) {
      isLoading.value = true;
    }
    try {
      const payload = await apiGet<FfmpegStatus>('/api/anki/ffmpeg', t('settings.anki.ffmpegLoadRequest'));
      status.value = payload;
      if (!options?.silent) {
        error.value = '';
      }
      if (payload.downloading) {
        startPolling();
      } else {
        stopPolling();
      }
    } catch (loadError) {
      if (!options?.silent) {
        error.value = t('settings.anki.ffmpegLoadFailed', {
          detail:
            loadError instanceof ApiError
              ? `HTTP ${loadError.status}`
              : loadError instanceof Error
                ? loadError.message
                : t('tts.unknownError')
        });
      }
    } finally {
      if (!options?.silent) {
        isLoading.value = false;
      }
    }
  };

  const download = async (): Promise<void> => {
    error.value = '';
    try {
      await apiPost<FfmpegDownloadResponse>('/api/anki/ffmpeg/download', t('settings.anki.ffmpegDownloadRequest'), {});
      await load({ silent: true });
      startPolling();
    } catch (downloadError) {
      error.value =
        downloadError instanceof ApiError
          ? apiErrorMessage(downloadError, t('settings.anki.ffmpegDownloadFailed'))
          : downloadError instanceof Error
            ? downloadError.message
            : t('settings.anki.ffmpegDownloadFailed');
    }
  };

  const remove = async (): Promise<void> => {
    error.value = '';
    isRemoving.value = true;
    try {
      await apiPost<FfmpegRemoveResponse>('/api/anki/ffmpeg/remove', t('settings.anki.ffmpegRemoveRequest'), {});
      await load({ silent: true });
    } catch (removeError) {
      await load({ silent: true });
      error.value =
        removeError instanceof ApiError
          ? apiErrorMessage(removeError, t('settings.anki.ffmpegRemoveFailed'))
          : removeError instanceof Error
            ? removeError.message
            : t('settings.anki.ffmpegRemoveFailed');
    } finally {
      isRemoving.value = false;
    }
  };

  onMounted(() => {
    void load();
  });

  onUnmounted(() => {
    stopPolling();
  });

  return {
    status,
    isLoading,
    isRemoving,
    error,
    load,
    download,
    remove
  };
}
