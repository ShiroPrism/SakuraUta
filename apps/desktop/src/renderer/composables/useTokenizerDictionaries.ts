/**
 * 设置页「分词词典」（ADR-0020）的数据获取。
 *
 * 与曲库重建同一种模式：**长任务由主进程持有进度，renderer 定时轮询状态端点**。
 * 不引入 SSE/WebSocket/IPC 事件流——仓库里只应有这一种进度机制。
 *
 * 轮询只在确实有下载在跑时开启，下载结束即停，避免空闲时反复打接口。
 */

import { onUnmounted, ref } from 'vue';

import type {
  TokenizerDictionariesResponse,
  TokenizerDictionaryItem,
  TokenizerDictionarySelectResponse
} from '@shared/types/tokenizerDictionary.js';

const API_BASE = 'http://localhost:3001/api/tokenizer-dictionaries';
const POLL_INTERVAL_MS = 800;

export function useTokenizerDictionaries() {
  const items = ref<TokenizerDictionaryItem[]>([]);
  const bindingVersion = ref('');
  const desired = ref('');
  const effective = ref('');
  const rebuildRequired = ref(false);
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
    desired.value = payload.desired;
    effective.value = payload.effective;
    rebuildRequired.value = payload.rebuildRequired;
    rebuilding.value = payload.rebuilding;
  };

  const load = async (options?: { silent?: boolean }): Promise<void> => {
    if (!options?.silent) {
      isLoading.value = true;
    }
    try {
      const response = await fetch(API_BASE);
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      applyPayload((await response.json()) as TokenizerDictionariesResponse);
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
        error.value = `加载分词词典失败：${loadError instanceof Error ? loadError.message : '未知错误'}`;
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
      const response = await fetch(`${API_BASE}/download`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id })
      });
      const payload = (await response.json()) as { error?: string };
      if (!response.ok) {
        throw new Error(payload.error || '无法开始下载');
      }
      await load({ silent: true });
      startPolling();
    } catch (downloadError) {
      error.value = `${downloadError instanceof Error ? downloadError.message : '下载失败'}`;
    }
  };

  const select = async (id: string): Promise<void> => {
    error.value = '';
    notice.value = '';
    try {
      const response = await fetch(`${API_BASE}/select`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id })
      });
      const payload = (await response.json()) as TokenizerDictionarySelectResponse & { error?: string };
      if (!response.ok) {
        throw new Error(payload.error || '切换失败');
      }
      await load({ silent: true });
      notice.value = payload.rebuildRequired
        ? '已切换。需在「音乐库」执行一次重建，新词典才会对索引生效。'
        : '已切换（当前索引已是该词典口径）。';
    } catch (selectError) {
      error.value = `${selectError instanceof Error ? selectError.message : '切换失败'}`;
    }
  };

  onUnmounted(() => {
    stopPolling();
  });

  return {
    items,
    bindingVersion,
    desired,
    effective,
    rebuildRequired,
    rebuilding,
    isLoading,
    error,
    notice,
    load,
    download,
    select
  };
}
