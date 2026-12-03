import { computed, getCurrentScope, onScopeDispose, ref, watch, type Ref } from 'vue';
import type { GrammarSidecarResult } from '@okashi/core';
import { t } from '../i18n/index.js';
import { apiClient } from '../utils/apiClient.js';
import { getCorpusRevision, onCorpusChanged } from './useLibraryRevision.js';

interface CachedGrammarSidecar {
  result: GrammarSidecarResult;
  revision: number;
}

interface UseGrammarSidecarOptions {
  songId: Ref<string>;
  /** 视频条目不得发起语法分析请求（reader 也会返回 unsupported，这里提前省一次 I/O）。 */
  disabled?: Readonly<Ref<boolean>>;
}

export interface GrammarSidecarRequestOptions {
  force?: boolean;
  preserveExisting?: boolean;
}

/**
 * 语法 sidecar 的按 songId 缓存。
 *
 * - 请求只走 `apiClient.lyricGrammar`，文件读取与校验全在 main；
 * - 缓存随曲库版本失效（songId 是相对路径，换库后同 id 不代表同一份 LRC）；
 * - 切换歌曲时立即清掉旧结果，异步响应按请求世代丢弃，避免串歌。
 */
export function useGrammarSidecar(options: UseGrammarSidecarOptions) {
  const result = ref<GrammarSidecarResult | null>(null);
  const isLoading = ref(false);
  const error = ref('');
  const cacheBySongId = new Map<string, CachedGrammarSidecar>();
  let requestGeneration = 0;
  let currentSongId = '';

  const request = async (songId: string, requestOptions?: GrammarSidecarRequestOptions): Promise<void> => {
    const generation = ++requestGeneration;
    const previousSongId = currentSongId;
    currentSongId = songId;
    if (!songId || options.disabled?.value) {
      result.value = null;
      isLoading.value = false;
      error.value = '';
      return;
    }

    const revision = getCorpusRevision();
    const cached = requestOptions?.force ? undefined : cacheBySongId.get(songId);
    if (cached && cached.revision === revision) {
      result.value = cached.result;
      error.value = '';
      isLoading.value = false;
      return;
    }

    const keepExisting = Boolean(
      requestOptions?.preserveExisting && previousSongId === songId && result.value !== null
    );
    if (!keepExisting) {
      // 切歌时应立刻清屏；同歌重载（版本变化）也先显示加载态，不能保留旧 sidecar。
      result.value = null;
      error.value = '';
      isLoading.value = true;
    }
    try {
      const nextResult = await apiClient.lyricGrammar(songId);
      if (generation !== requestGeneration || currentSongId !== songId || options.disabled?.value) {
        return;
      }
      if (getCorpusRevision() !== revision) {
        isLoading.value = false;
        return;
      }
      const unchanged =
        keepExisting && result.value !== null && JSON.stringify(result.value) === JSON.stringify(nextResult);
      const settledResult = unchanged && result.value !== null ? result.value : nextResult;
      cacheBySongId.set(songId, { result: settledResult, revision });
      if (!unchanged) {
        result.value = nextResult;
      }
      error.value = '';
    } catch (reason) {
      if (generation !== requestGeneration || currentSongId !== songId) {
        return;
      }
      error.value = reason instanceof Error ? reason.message : t('grammar.errors.requestFailed');
    } finally {
      if (generation === requestGeneration) {
        isLoading.value = false;
      }
    }
  };

  /**
   * 外部 sidecar 文件没有文件监听；重新打开学习面板时静默绕过缓存重验，
   * 期间保留已有结果，避免进度条分点与详情视图闪烁。
   */
  const refresh = async (): Promise<void> => {
    const songId = options.songId.value;
    if (!songId || options.disabled?.value) {
      return;
    }
    cacheBySongId.delete(songId);
    await request(songId, { force: true, preserveExisting: true });
  };

  watch(
    [options.songId, () => options.disabled?.value ?? false],
    ([songId, isDisabled]) => {
      if (isDisabled) {
        requestGeneration += 1;
        currentSongId = '';
        // Sidecar 是外部文件，应用内没有文件监听。面板关闭即作废本首缓存；
        // 再次打开必须重新读取，避免外部新增/删除/损坏 JSON 后仍命中旧结果。
        cacheBySongId.clear();
        result.value = null;
        isLoading.value = false;
        error.value = '';
        return;
      }
      // 切歌必须先清掉旧 analysis；同曲重试则保留错误直到请求完成，
      // 否则 error 清空的同一帧会让面板闪回空态。
      if (songId !== currentSongId) {
        result.value = null;
      }
      void request(songId);
    },
    // `sync`: 切歌时旧分析必须先于下一帧清掉，否则 panel 会在新请求发出前短暂
    // 显示上一首歌的 block（跨歌串数据）。这是纯本地状态清理，不引入第二套时钟。
    { immediate: true, flush: 'sync' }
  );

  // 只有 catalog 变化才作废语法结果：enrich（tokens）不改 LRC 原文，重取只会让面板闪一次空；
  // 时长/metadata（view）与本面板无关。重取期间页签由 `shouldResetGrammarTab` 保持。
  const stopCorpusSubscription = onCorpusChanged(({ catalogChanged }) => {
    if (!catalogChanged) {
      return;
    }
    requestGeneration += 1;
    cacheBySongId.clear();
    const songId = options.songId.value;
    if (songId && !options.disabled?.value) {
      void request(songId);
    } else {
      result.value = null;
      isLoading.value = false;
    }
  });

  if (getCurrentScope()) {
    onScopeDispose(() => {
      requestGeneration += 1;
      stopCorpusSubscription();
    });
  }

  const analysis = computed(() => (result.value?.status === 'ready' ? result.value.analysis : null));

  return {
    result,
    analysis,
    isLoading,
    error,
    request,
    refresh
  };
}
