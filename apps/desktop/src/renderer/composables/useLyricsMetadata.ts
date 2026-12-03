import { getCurrentScope, onScopeDispose, ref, watch, type Ref } from 'vue';
import type { TokenDetail } from '@shared/types/tokenization.js';
import type { TokenLang } from '@shared/types/tokenize.js';
import type { LyricsEditTokenRef } from '@shared/types/lyrics.js';
import { t } from '../i18n/index.js';
import { ApiError, apiGet } from '../utils/apiClient.js';
import { withRequestTimeout, RequestTimeoutError } from '../utils/requestTimeout.js';
import { getCorpusRevision, onCorpusChanged } from './useLibraryRevision.js';

/** 单次歌词元信息请求的超时；超时后自动重发一次（第二次仍超时才算失败）。 */
export const LYRICS_METADATA_REQUEST_TIMEOUT_MS = 10_000;

export interface LyricsMetadataTag {
  key: string;
  label: string;
  value: string;
  rawText: string;
  /** 标签值可安全打开的外链；当前仅 YouTube 音源标签提供。 */
  href?: string;
}

export interface LyricsMetadataEntry {
  time: number;
  timestampLabel: string;
  rawText: string;
  /** 该行路由语种；主进程 `/api/lyrics-metadata` 提供。 */
  language?: TokenLang | null;
  translationText?: string;
  /** 按分词口径生成的句级罗马音（与左侧分词面板同源）。 */
  romajiText?: string;
  /** 与 `/api/line-tokens` 同源的入库词元；无索引数据时为空（面板按纯文本降级）。 */
  tokens?: TokenDetail[];
  /** 仅本地 LRC：该显示条目对应的源文件时间戳 token。 */
  editGroup?: LyricsEditTokenRef[];
}

export interface LyricsFileMetadata {
  songId: string;
  sourcePath: string;
  sourcePlatform?: string;
  /** 来源是真实本地文件还是在线歌词；决定“歌词来源”是否可定位到文件管理器。 */
  sourceKind: 'local-file' | 'online';
  tags: LyricsMetadataTag[];
  entries: LyricsMetadataEntry[];
  /** 仅本地 LRC：保存前冲突检测用的内容指纹。 */
  sourceFingerprint?: string;
  /** 只有本地音频 `.lrc` 为 true；远程/字幕为 false。 */
  editable?: boolean;
}

interface CachedLyricsMetadata {
  metadata: LyricsFileMetadata;
  revision: number;
}

interface UseLyricsMetadataOptions {
  /**
   * 播放上下文的目标：自动跟随当前播放歌曲加载。
   *
   * 搜索上下文（命中歌曲）不走这个 ref —— 它按需调 `ensureLyricsMetadata`，
   * 两个上下文读同一份 songId 键缓存（ADR-0023）。
   */
  primarySongId: Ref<string>;
  /** 测试注入用：覆盖单次请求超时，默认 `LYRICS_METADATA_REQUEST_TIMEOUT_MS`。 */
  timeoutMs?: number;
}

/**
 * 按 songId 归属的歌词文件元信息缓存（`/api/lyrics-metadata`）。
 *
 * 与 `useSongLyrics` 同一模式：一个缓存、多个读者。读者各自用 computed 投影自己那个 songId，
 * 因此"正在播放的歌"与"搜索命中的歌"不会互相顶掉对方的元信息。
 */
export function useLyricsMetadata(options: UseLyricsMetadataOptions) {
  const metadataBySongId = ref<Record<string, CachedLyricsMetadata>>({});
  const loadingSongIds = ref<Record<string, true>>({});
  const errorBySongId = ref<Record<string, string>>({});
  /** 同一 songId 的在途请求：两个上下文可能同时需要同一首歌。 */
  const pendingRequests = new Map<string, Promise<LyricsFileMetadata | null>>();
  /** 同一 songId 的请求世代：保存后的强制刷新必须压掉旧的在途响应。 */
  const requestGenerationBySongId = new Map<string, number>();
  /** 曲库变更时推进；旧 epoch 的响应不得再写缓存或清掉新请求的 loading。 */
  let cacheEpoch = 0;

  const timeoutMs = options.timeoutMs ?? LYRICS_METADATA_REQUEST_TIMEOUT_MS;

  const ensureLyricsMetadataInternal = async (
    songId: string,
    alreadyRetried: boolean
  ): Promise<LyricsFileMetadata | null> => {
    const normalizedSongId = songId.trim();
    if (!normalizedSongId) {
      return null;
    }

    const cached = metadataBySongId.value[normalizedSongId];
    if (cached && cached.revision === getCorpusRevision()) {
      return cached.metadata;
    }
    if (cached) {
      const nextMetadata = { ...metadataBySongId.value };
      delete nextMetadata[normalizedSongId];
      metadataBySongId.value = nextMetadata;
    }

    const pending = pendingRequests.get(normalizedSongId);
    if (pending) {
      return pending;
    }

    loadingSongIds.value = { ...loadingSongIds.value, [normalizedSongId]: true };
    errorBySongId.value = { ...errorBySongId.value, [normalizedSongId]: '' };
    const requestRevision = getCorpusRevision();
    const requestEpoch = cacheEpoch;
    const requestGeneration = (requestGenerationBySongId.get(normalizedSongId) ?? 0) + 1;
    requestGenerationBySongId.set(normalizedSongId, requestGeneration);
    const isCurrentRequest = () =>
      requestEpoch === cacheEpoch &&
      requestRevision === getCorpusRevision() &&
      requestGenerationBySongId.get(normalizedSongId) === requestGeneration;

    const request = (async (): Promise<LyricsFileMetadata | null> => {
      try {
        const payload = await withRequestTimeout(
          apiGet<LyricsFileMetadata>(
            `/api/lyrics-metadata?songId=${encodeURIComponent(normalizedSongId)}`,
            t('lyrics.errors.loadMetadataRequest')
          ),
          timeoutMs,
          t('lyrics.errors.loadMetadataTimeout')
        );
        if (!isCurrentRequest()) {
          return null;
        }
        metadataBySongId.value = {
          ...metadataBySongId.value,
          [normalizedSongId]: { metadata: payload, revision: requestRevision }
        };
        return payload;
      } catch (error) {
        if (!isCurrentRequest()) {
          return null;
        }
        if (error instanceof RequestTimeoutError) {
          // 同 `useSongLyrics`：超时先摘掉死登记，再重发一次（no-store 不会命中坏缓存条目）。
          pendingRequests.delete(normalizedSongId);
          if (!alreadyRetried) {
            return ensureLyricsMetadataInternal(normalizedSongId, true);
          }
          errorBySongId.value = {
            ...errorBySongId.value,
            [normalizedSongId]: error.message
          };
          return null;
        }
        // 收敛前非 2xx 走 `throw new Error('加载歌词元信息失败')`，即**不展示服务端文案**。
        // 这条错误语义按 Q15 原样保留：ApiError 一律映射回固定文案，其余错误仍取 message。
        errorBySongId.value = {
          ...errorBySongId.value,
          [normalizedSongId]:
            error instanceof ApiError || !(error instanceof Error)
              ? t('lyrics.errors.loadMetadataFailed')
              : error.message
        };
        return null;
      } finally {
        if (isCurrentRequest()) {
          const nextLoading = { ...loadingSongIds.value };
          delete nextLoading[normalizedSongId];
          loadingSongIds.value = nextLoading;
        }
      }
    })();

    pendingRequests.set(normalizedSongId, request);
    try {
      return await request;
    } finally {
      // 曲库变更会 clear 后立刻为同一首歌发起新请求；旧请求收尾时不得删掉新请求的登记。
      if (pendingRequests.get(normalizedSongId) === request) {
        pendingRequests.delete(normalizedSongId);
      }
    }
  };

  const ensureLyricsMetadata = (songId: string): Promise<LyricsFileMetadata | null> =>
    ensureLyricsMetadataInternal(songId, false);

  /**
   * 源文件保存后的强制刷新：绕过旧缓存与同歌在途请求，立即读取新文件。
   * 只作废这一首的世代，不影响其它歌曲的缓存。
   */
  const refreshLyricsMetadata = async (songId: string): Promise<LyricsFileMetadata | null> => {
    const normalizedSongId = songId.trim();
    if (!normalizedSongId) {
      return null;
    }
    requestGenerationBySongId.set(normalizedSongId, (requestGenerationBySongId.get(normalizedSongId) ?? 0) + 1);
    pendingRequests.delete(normalizedSongId);
    const nextMetadata = { ...metadataBySongId.value };
    delete nextMetadata[normalizedSongId];
    metadataBySongId.value = nextMetadata;
    const nextLoading = { ...loadingSongIds.value };
    delete nextLoading[normalizedSongId];
    loadingSongIds.value = nextLoading;
    const nextError = { ...errorBySongId.value };
    delete nextError[normalizedSongId];
    errorBySongId.value = nextError;
    return ensureLyricsMetadata(normalizedSongId);
  };

  /** 保存接口已返回新文件内容时直接上屏；后续 catalog 事件仍会按版本重取。 */
  const applyLyricsMetadata = (metadata: LyricsFileMetadata): void => {
    const normalizedSongId = metadata.songId.trim();
    if (!normalizedSongId) {
      return;
    }
    requestGenerationBySongId.set(normalizedSongId, (requestGenerationBySongId.get(normalizedSongId) ?? 0) + 1);
    pendingRequests.delete(normalizedSongId);
    metadataBySongId.value = {
      ...metadataBySongId.value,
      [normalizedSongId]: { metadata, revision: getCorpusRevision() }
    };
    const nextLoading = { ...loadingSongIds.value };
    delete nextLoading[normalizedSongId];
    loadingSongIds.value = nextLoading;
    const nextError = { ...errorBySongId.value };
    delete nextError[normalizedSongId];
    errorBySongId.value = nextError;
  };

  const getLyricsMetadata = (songId: string): LyricsFileMetadata | null => {
    const cached = metadataBySongId.value[songId];
    if (!cached || cached.revision !== getCorpusRevision()) {
      return null;
    }
    return cached.metadata;
  };

  const isLoadingLyricsMetadata = (songId: string): boolean => loadingSongIds.value[songId] === true;

  const getLyricsMetadataError = (songId: string): string => errorBySongId.value[songId] ?? '';

  // 只有 catalog 变化才作废元信息：歌词文件未改动时（view/tokens 事件）保留原内容。
  const stopCorpusSubscription = onCorpusChanged(({ catalogChanged }) => {
    if (!catalogChanged) {
      return;
    }
    cacheEpoch += 1;
    metadataBySongId.value = {};
    loadingSongIds.value = {};
    errorBySongId.value = {};
    pendingRequests.clear();

    const primarySongId = options.primarySongId.value.trim();
    if (primarySongId) {
      void ensureLyricsMetadata(primarySongId);
    }
  });
  if (getCurrentScope()) {
    onScopeDispose(() => {
      stopCorpusSubscription();
    });
  }

  // 播放上下文保持改造前的自动跟随行为：切歌即确保元信息已加载。
  watch(
    options.primarySongId,
    (songId) => {
      if (songId) {
        void ensureLyricsMetadata(songId);
      }
    },
    { immediate: true }
  );

  return {
    ensureLyricsMetadata,
    refreshLyricsMetadata,
    applyLyricsMetadata,
    getLyricsMetadata,
    isLoadingLyricsMetadata,
    getLyricsMetadataError
  };
}
