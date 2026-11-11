/**
 * 设置页「分词词典」（ADR-0020）的数据获取。
 *
 * 与曲库重建同一种模式：**长任务由主进程持有进度，renderer 定时轮询状态端点**。
 * 不引入 SSE/WebSocket/IPC 事件流——仓库里只应有这一种进度机制。
 *
 * 轮询只在确实有下载在跑时开启，下载结束即停，避免空闲时反复打接口。
 */

import { onMounted, onUnmounted, ref } from 'vue';

import type {
  TokenizerDictionariesResponse,
  TokenizerDictionaryItem,
  TokenizerDictionaryLanguageState,
  TokenizerDictionarySelectResponse
} from '@shared/types/tokenizerDictionary.js';
import { ApiError, apiErrorMessage, apiGet, apiPost } from '../utils/apiClient.js';

const POLL_INTERVAL_MS = 800;

const EMPTY_STATE: TokenizerDictionaryLanguageState = { desired: '', effective: '', rebuildRequired: false };

export function useTokenizerDictionaries() {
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
      applyPayload(await apiGet<TokenizerDictionariesResponse>('/api/tokenizer-dictionaries', '加载分词词典'));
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
        error.value = `加载分词词典失败：${
          loadError instanceof ApiError
            ? `HTTP ${loadError.status}`
            : loadError instanceof Error
              ? loadError.message
              : '未知错误'
        }`;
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
      await apiPost('/api/tokenizer-dictionaries/download', '下载分词词典', { id });
      await load({ silent: true });
      startPolling();
    } catch (downloadError) {
      // 收敛前两个兜底本就不同（HTTP 失败='无法开始下载'，非 Error='下载失败'），逐字保留、不统一。
      error.value = `${
        downloadError instanceof ApiError
          ? apiErrorMessage(downloadError, '无法开始下载')
          : downloadError instanceof Error
            ? downloadError.message
            : '下载失败'
      }`;
    }
  };

  const select = async (id: string): Promise<void> => {
    error.value = '';
    notice.value = '';
    try {
      const payload = await apiPost<TokenizerDictionarySelectResponse>(
        '/api/tokenizer-dictionaries/select',
        '切换分词词典',
        { id }
      );
      await load({ silent: true });
      notice.value = payload.rebuildRequired
        ? '已切换。需在「音乐库」执行一次重建，新词典才会对索引生效。'
        : '已切换（当前索引已是该词典口径）。';
    } catch (selectError) {
      error.value = `${
        selectError instanceof ApiError
          ? apiErrorMessage(selectError, '切换失败')
          : selectError instanceof Error
            ? selectError.message
            : '切换失败'
      }`;
    }
  };

  /** 删除本地词典；返回是否成功，供确认弹窗决定是否关闭。 */
  const remove = async (id: string): Promise<boolean> => {
    error.value = '';
    notice.value = '';
    try {
      await apiPost('/api/tokenizer-dictionaries/remove', '删除分词词典', { id });
      await load({ silent: true });
      notice.value = '已删除本地词典。';
      return true;
    } catch (removeError) {
      // 删除可能已部分生效（例如目录已删、缓存清理失败）；先刷新一次状态再报错。
      await load({ silent: true });
      error.value = `${
        removeError instanceof ApiError
          ? apiErrorMessage(removeError, '删除失败')
          : removeError instanceof Error
            ? removeError.message
            : '删除失败'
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

  onMounted(() => {
    unsubscribeLibraryUpdated =
      window.okashi?.onLibraryUpdated?.((payload) => {
        if (payload.reason !== 'rebuild') {
          return;
        }
        const wasRebuildRequired = jaState.value.rebuildRequired || zhState.value.rebuildRequired;
        void load({ silent: true }).then(() => {
          // 面板挂着「需重建」提示时，重建成功即任务完成——就地收敛文案，
          // 否则会与已消失的横幅 / 已切换的「使用中」徽标互相矛盾。
          if (wasRebuildRequired && !jaState.value.rebuildRequired && !zhState.value.rebuildRequired) {
            notice.value = '重建完成，新词典已生效。';
          }
        });
      }) ?? null;
  });

  onUnmounted(() => {
    unsubscribeLibraryUpdated?.();
    unsubscribeLibraryUpdated = null;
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
    remove
  };
}
