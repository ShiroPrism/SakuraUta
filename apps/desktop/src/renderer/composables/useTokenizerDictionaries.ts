/**
 * 设置页「分词词典」（ADR-0020）的数据获取。
 *
 * 与曲库重建同一种模式：**长任务由主进程持有进度，renderer 定时轮询状态端点**。
 * 不引入 SSE/WebSocket/IPC 事件流——仓库里只应有这一种进度机制。
 *
 * 轮询只在确实有下载在跑时开启，下载结束即停，避免空闲时反复打接口。
 */

import { onMounted, onUnmounted, ref, watch, type Ref } from 'vue';

import type {
  TokenizerDictionariesResponse,
  TokenizerDictionaryItem,
  TokenizerDictionaryLanguageState,
  TokenizerDictionaryRestoreResponse,
  TokenizerDictionarySelectResponse
} from '@shared/types/tokenizerDictionary.js';
import { t } from '../i18n/index.js';
import { ApiError, apiErrorMessage, apiGet, apiPost } from '../utils/apiClient.js';

const POLL_INTERVAL_MS = 800;

const EMPTY_STATE: TokenizerDictionaryLanguageState = { desired: '', effective: '', rebuildRequired: false };

export interface UseTokenizerDictionariesOptions {
  isEnriching?: Ref<boolean>;
  isRebuilding?: Ref<boolean>;
}

export function useTokenizerDictionaries(options?: UseTokenizerDictionariesOptions) {
  const items = ref<TokenizerDictionaryItem[]>([]);
  const bindingVersion = ref('');
  const jaState = ref<TokenizerDictionaryLanguageState>({ ...EMPTY_STATE });
  const zhState = ref<TokenizerDictionaryLanguageState>({ ...EMPTY_STATE });
  const rebuilding = ref(false);

  const isLoading = ref(false);
  const error = ref('');
  /** 本次操作成功后的提示（例如"已切换，需重建索引"）。 */
  const notice = ref('');

  let pollTimer: number | null = null;

  const stopPolling = (): void => {
    if (pollTimer !== null) {
      window.clearInterval(pollTimer);
      pollTimer = null;
    }
  };

  const applyPayload = (payload: TokenizerDictionariesResponse): void => {
    items.value = Array.isArray(payload.items) ? payload.items : [];
    bindingVersion.value = payload.bindingVersion;
    jaState.value = payload.ja;
    zhState.value = payload.zh;
    rebuilding.value = payload.rebuilding;
  };

  const load = async (options?: { silent?: boolean }): Promise<void> => {
    if (!options?.silent) {
      isLoading.value = true;
    }
    try {
      applyPayload(
        await apiGet<TokenizerDictionariesResponse>(
          '/api/tokenizer-dictionaries',
          t('dictionary.tokenizer.loadRequest')
        )
      );
      if (!options?.silent) {
        error.value = '';
      }
      // 有下载在跑就续上轮询；都跑完了就停。
      if (items.value.some((item) => item.downloading)) {
        startPolling();
      } else {
        stopPolling();
      }
    } catch (loadError) {
      if (!options?.silent) {
        // 收敛前非 2xx 抛固定 `HTTP n`、不读服务端错误体，该语义逐字保留（不展示 ApiError.detail）。
        error.value = t('dictionary.tokenizer.loadFailed', {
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

  const startPolling = (): void => {
    if (pollTimer !== null) {
      return;
    }
    pollTimer = window.setInterval(() => {
      void load({ silent: true });
    }, POLL_INTERVAL_MS);
  };

  const download = async (id: string): Promise<void> => {
    error.value = '';
    notice.value = '';
    try {
      await apiPost('/api/tokenizer-dictionaries/download', t('dictionary.tokenizer.downloadRequest'), { id });
      await load({ silent: true });
      startPolling();
    } catch (downloadError) {
      // 收敛前两个兜底本就不同（HTTP 失败='无法开始下载'，非 Error='下载失败'），逐字保留、不统一。
      error.value = `${
        downloadError instanceof ApiError
          ? apiErrorMessage(downloadError, t('dictionary.tokenizer.cannotStartDownload'))
          : downloadError instanceof Error
            ? downloadError.message
            : t('dictionary.tokenizer.downloadFailed')
      }`;
    }
  };

  const select = async (id: string): Promise<void> => {
    error.value = '';
    notice.value = '';
    try {
      const payload = await apiPost<TokenizerDictionarySelectResponse>(
        '/api/tokenizer-dictionaries/select',
        t('dictionary.tokenizer.selectRequest'),
        { id }
      );
      await load({ silent: true });
      notice.value = payload.rebuildRequired
        ? t('dictionary.tokenizer.selectNoticeRebuild')
        : t('dictionary.tokenizer.selectNoticeReady');
    } catch (selectError) {
      error.value = `${
        selectError instanceof ApiError
          ? apiErrorMessage(selectError, t('dictionary.tokenizer.selectFailed'))
          : selectError instanceof Error
            ? selectError.message
            : t('dictionary.tokenizer.selectFailed')
      }`;
    }
  };

  /** 删除本地词典；返回是否成功，供确认弹窗决定是否关闭。 */
  const remove = async (id: string): Promise<boolean> => {
    error.value = '';
    notice.value = '';
    try {
      await apiPost('/api/tokenizer-dictionaries/remove', t('dictionary.tokenizer.removeRequest'), { id });
      await load({ silent: true });
      notice.value = t('dictionary.tokenizer.removeNoticeDone');
      return true;
    } catch (removeError) {
      // 删除可能已部分生效（例如目录已删、缓存清理失败）；先刷新一次状态再报错。
      await load({ silent: true });
      error.value = `${
        removeError instanceof ApiError
          ? apiErrorMessage(removeError, t('dictionary.tokenizer.removeFailed'))
          : removeError instanceof Error
            ? removeError.message
            : t('dictionary.tokenizer.removeFailed')
      }`;
      return false;
    }
  };

  const restore = async (id: string): Promise<boolean> => {
    error.value = '';
    notice.value = '';
    try {
      await apiPost<TokenizerDictionaryRestoreResponse>(
        '/api/tokenizer-dictionaries/restore',
        t('dictionary.tokenizer.restoreRequest'),
        { id }
      );
      await load({ silent: true });
      notice.value = t('dictionary.tokenizer.restoreNoticeDone');
      return true;
    } catch (restoreError) {
      await load({ silent: true });
      error.value = `${
        restoreError instanceof ApiError
          ? apiErrorMessage(restoreError, t('dictionary.tokenizer.restoreFailed'))
          : restoreError instanceof Error
            ? restoreError.message
            : t('dictionary.tokenizer.restoreFailed')
      }`;
      return false;
    }
  };

  // 重建完成 → 主进程先回填生效值（`commitTokenizerDictionaryEffective`）、再广播
  // `library-updated('rebuild')`（`libraryIndexer.launchLibraryRebuildTask`）。
  // 面板停留在设置页时若不自刷新，「已选 X，索引仍是 Y」的提示会一直挂着，
  // 直到重新进入页面（用户 2026-10-05 报告）。
  // 只在 `'rebuild'` 取数：生效值只有重建这一个来源；其余事件（enrich / metadata /
  // index / reproject）高频且与本面板数据无关，每个都刷是白刷。
  let unsubscribeLibraryUpdated: (() => void) | null = null;
  const awaitingEnrichAfterRebuild = ref(false);
  let seenEnrichForRebuildNotice = false;
  let enrichFallbackTimer: ReturnType<typeof setTimeout> | null = null;

  const clearEnrichFallbackTimer = (): void => {
    if (enrichFallbackTimer !== null) {
      clearTimeout(enrichFallbackTimer);
      enrichFallbackTimer = null;
    }
  };

  const resolveRebuildEnrichNotice = (): void => {
    clearEnrichFallbackTimer();
    awaitingEnrichAfterRebuild.value = false;
    seenEnrichForRebuildNotice = false;
    notice.value = t('dictionary.tokenizer.rebuildFinishedNotice');
  };

  if (options?.isEnriching) {
    watch(options.isEnriching, (enriching) => {
      if (!awaitingEnrichAfterRebuild.value) {
        return;
      }
      if (enriching) {
        seenEnrichForRebuildNotice = true;
        clearEnrichFallbackTimer();
        return;
      }
      if (seenEnrichForRebuildNotice) {
        resolveRebuildEnrichNotice();
      }
    });
  }

  onMounted(() => {
    unsubscribeLibraryUpdated =
      window.okashi?.onLibraryUpdated?.((payload) => {
        if (payload.reason === 'enrich') {
          if (awaitingEnrichAfterRebuild.value) {
            resolveRebuildEnrichNotice();
          }
          return;
        }
        if (payload.reason !== 'rebuild') {
          return;
        }
        const wasRebuildRequired = jaState.value.rebuildRequired || zhState.value.rebuildRequired;
        void load({ silent: true }).then(() => {
          // 面板挂着「需重建」提示时，基础索引完成先进入后台分词提示，
          // 等 enrich 完成（事件或轮询状态落回 false）再收敛为最终完成文案。
          if (wasRebuildRequired && !jaState.value.rebuildRequired && !zhState.value.rebuildRequired) {
            awaitingEnrichAfterRebuild.value = true;
            seenEnrichForRebuildNotice = Boolean(options?.isEnriching?.value);
            notice.value = t('dictionary.tokenizer.rebuildEnrichingNotice');
            clearEnrichFallbackTimer();
            if (options?.isEnriching && !options.isEnriching.value && !options?.isRebuilding?.value) {
              enrichFallbackTimer = setTimeout(() => {
                enrichFallbackTimer = null;
                if (awaitingEnrichAfterRebuild.value && !options.isEnriching?.value && !options.isRebuilding?.value) {
                  resolveRebuildEnrichNotice();
                }
              }, 3500);
              (enrichFallbackTimer as unknown as { unref?: () => void }).unref?.();
            }
          }
        });
      }) ?? null;
  });

  onUnmounted(() => {
    unsubscribeLibraryUpdated?.();
    unsubscribeLibraryUpdated = null;
    clearEnrichFallbackTimer();
    stopPolling();
  });

  return {
    items,
    bindingVersion,
    jaState,
    zhState,
    rebuilding,
    isLoading,
    error,
    notice,
    load,
    download,
    select,
    remove,
    restore
  };
}
