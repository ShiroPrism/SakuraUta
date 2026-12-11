import { computed, getCurrentInstance, ref, watch, onBeforeUnmount } from 'vue';
import type { ExternalAudioPreference } from '@okashi/core';
import type { OnlineServicesSettings, OnlineServicesSettingsPatch } from '@shared/types/onlineServices.js';
import { isUiLocale, type UiLocale } from '@shared/types/locale.js';

import {
  TTS_ENGINES_BY_LANGUAGE,
  isTtsEngineId,
  type TtsEngineId,
  type TtsLanguage,
  type TtsLanguageSettings,
  type TtsSettings,
  type TtsSettingsPatch
} from '@shared/types/tts.js';
import type { WebDavConnectionSaveInput, WebDavConnectionView, WebDavRootUpdateInput } from '@shared/types/webdav.js';
import {
  convertSimplifiedContentToTraditional,
  getUiLocale,
  setConvertSimplifiedContentToTraditional,
  setUiLocale,
  shouldConvertSimplifiedContent,
  t
} from '../i18n/index.js';
import { apiDelete, apiGet, apiPost, formatActionError } from '../utils/apiClient.js';

type RebuildPhase = 'preparing' | 'indexing' | 'done' | 'failed' | 'cancelled';

interface RebuildProgress {
  totalSongs: number;
  processedSongs: number;
  failedSongs: number;
  currentSongId: string;
  message: string;
  phase?: RebuildPhase;
  completed: boolean;
  startedAt: number;
  finishedAt: number;
}

interface LoadSettingsPayload {
  audioDirs?: string[];
  lyricsDirs?: string[];
  videoDirs?: string[];
  subtitleDirs?: string[];
  webdavConnections?: WebDavConnectionView[];
  /** TTS 设置（settings.json `tts` 节的归一化形状），随 `/api/settings` 一并下发。 */
  tts?: TtsSettings;
  /** 外链音源偏好与在线歌单可见性（ADR-0080），随 `/api/settings` 一并下发。 */
  onlineServices?: OnlineServicesSettings;
  /** 界面显示语言（ADR-0083），随 `/api/settings` 一并下发。 */
  locale?: UiLocale;
  /** 繁中界面是否将简中 LRC / SUTA 学习者文本转换为繁中显示。 */
  convertSimplifiedContentToTraditional?: boolean;
  rebuildInProgress?: boolean;
  startupCheckInProgress?: boolean;
  rebuildProgress?: {
    totalSongs?: number;
    processedSongs?: number;
    failedSongs?: number;
    currentSongId?: string;
    message?: string;
    phase?: RebuildPhase;
    completed?: boolean;
    startedAt?: number;
    finishedAt?: number;
  };
  indexProgress?: {
    totalSongs?: number;
    processedSongs?: number;
    failedSongs?: number;
    currentSongId?: string;
    message?: string;
    phase?: RebuildPhase;
    completed?: boolean;
    startedAt?: number;
    finishedAt?: number;
  };
  indexInProgress?: boolean;
  indexPending?: boolean;
  indexDeferredReason?: string;
  lastIndexError?: string;
  backgroundPhase?: {
    active?: boolean;
    step?: 'reproject' | 'backfill' | 'enrich' | null;
    processed?: number;
    total?: number;
    lastError?: string;
  };
}

interface RebuildStatusPayload {
  rebuildInProgress?: boolean;
  startupCheckInProgress?: boolean;
  rebuildProgress?: {
    totalSongs?: number;
    processedSongs?: number;
    failedSongs?: number;
    currentSongId?: string;
    message?: string;
    phase?: RebuildPhase;
    completed?: boolean;
    startedAt?: number;
    finishedAt?: number;
  };
  indexProgress?: LoadSettingsPayload['indexProgress'];
  indexInProgress?: boolean;
  indexPending?: boolean;
  indexDeferredReason?: string;
  lastIndexSummary?: {
    scannedSongs: number;
    indexedSongs: number;
    skippedSongs: number;
    removedSongs: number;
    failedSongs: number;
    durationMs: number;
  } | null;
  lastIndexError?: string;
  backgroundPhase?: LoadSettingsPayload['backgroundPhase'];
}

interface UpdateLibraryPayload {
  error?: string;
  mode?: 'index' | 'deferred-rebuild';
  deferredReason?: 'dictionary-rebuild-required' | null;
  audioDirs?: string[];
  lyricsDirs?: string[];
  videoDirs?: string[];
  subtitleDirs?: string[];
  webdavConnections?: WebDavRootUpdateInput[];
}

interface UseSettingsOptions {
  setError: (message: string) => void;
  clearError: () => void;
  persistUiSettings: () => void;
}

function normalizeWebDavConnections(value: unknown): WebDavConnectionView[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.flatMap((item) => {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) {
      return [];
    }
    const connection = item as Partial<WebDavConnectionView>;
    if (
      typeof connection.id !== 'string' ||
      typeof connection.label !== 'string' ||
      typeof connection.baseUrl !== 'string' ||
      typeof connection.username !== 'string' ||
      typeof connection.hasPassword !== 'boolean' ||
      !Array.isArray(connection.roots)
    ) {
      return [];
    }
    const roots = connection.roots.flatMap((root) => {
      if (
        typeof root !== 'object' ||
        root === null ||
        typeof (root as { remotePath?: unknown }).remotePath !== 'string' ||
        typeof (root as { enabled?: unknown }).enabled !== 'boolean' ||
        !Array.isArray((root as { roles?: unknown }).roles) ||
        !(root as { roles: unknown[] }).roles.every((role) => role === 'video' || role === 'subtitle')
      ) {
        return [];
      }
      return [
        {
          remotePath: String((root as { remotePath: string }).remotePath),
          enabled: Boolean((root as { enabled: boolean }).enabled),
          roles: (root as { roles: Array<'video' | 'subtitle'> }).roles
        }
      ];
    });
    return [
      {
        id: connection.id,
        label: connection.label,
        baseUrl: connection.baseUrl,
        username: connection.username,
        hasPassword: connection.hasPassword,
        roots
      }
    ];
  });
}

function cloneWebDavConnections(connections: WebDavConnectionView[]): WebDavConnectionView[] {
  return connections.map((connection) => ({
    ...connection,
    roots: connection.roots.map((root) => ({ ...root, roles: [...root.roles] }))
  }));
}

/** TTS 设置的默认值（与主进程 `workspaceConfig` 的口径一致：逐语言 edge / 语速 1.0；端口 50021）。 */
const DEFAULT_TTS_SETTINGS: TtsSettings = {
  languages: {
    ja: { engineId: 'edge', speed: 1, voiceByEngine: {} },
    en: { engineId: 'edge', speed: 1, voiceByEngine: {} },
    zh: { engineId: 'edge', speed: 1, voiceByEngine: {} },
    ko: { engineId: 'edge', speed: 1, voiceByEngine: {} }
  },
  voicevox: { port: 50021 }
};

function normalizeTtsLanguageSettings(
  language: TtsLanguage,
  value: TtsLanguageSettings | undefined
): TtsLanguageSettings {
  const allowedEngines = TTS_ENGINES_BY_LANGUAGE[language];
  const engineId: TtsEngineId =
    allowedEngines.length === 1
      ? allowedEngines[0]
      : isTtsEngineId(value?.engineId) && allowedEngines.includes(value.engineId)
        ? value.engineId
        : 'edge';
  const speed = typeof value?.speed === 'number' && Number.isFinite(value.speed) ? value.speed : 1;
  const voiceByEngine: Partial<Record<TtsEngineId, string>> = {};
  for (const id of allowedEngines) {
    const voiceId = value?.voiceByEngine?.[id];
    if (typeof voiceId === 'string' && voiceId) {
      voiceByEngine[id] = voiceId;
    }
  }
  return { engineId, speed, voiceByEngine };
}

/**
 * 把 `/api/settings` 下发的 `tts` 节归一化成前端形状：只认新字段，缺失一律走默认值。
 * 后端已在读取时把旧全局字段迁移到 `languages.ja`；前端只认逐语言结构（ADR-0064）。
 *
 * 非日语只允许 edge；每语言的声音按该语言可用引擎独立归一。
 */
const normalizeTtsSettings = (value: TtsSettings | undefined): TtsSettings => {
  const port =
    typeof value?.voicevox?.port === 'number' && Number.isFinite(value.voicevox.port)
      ? value.voicevox.port
      : DEFAULT_TTS_SETTINGS.voicevox.port;

  return {
    languages: {
      ja: normalizeTtsLanguageSettings('ja', value?.languages?.ja),
      en: normalizeTtsLanguageSettings('en', value?.languages?.en),
      zh: normalizeTtsLanguageSettings('zh', value?.languages?.zh),
      ko: normalizeTtsLanguageSettings('ko', value?.languages?.ko)
    },
    voicevox: { port }
  };
};

export function useSettings(options: UseSettingsOptions) {
  const settingsAudioDirs = ref<string[]>([]);
  const settingsLyricsDirs = ref<string[]>([]);
  /**
   * 视频目录（ADR-0027 §4）：空数组 = 不扫视频，是合法状态，与音频/歌词目录
   * 「至少一个」的校验刻意不同（见 applyLibraryPath）。
   */
  const settingsVideoDirs = ref<string[]>([]);
  const settingsSubtitleDirs = ref<string[]>([]);
  const settingsWebDavConnections = ref<WebDavConnectionView[]>([]);
  const persistedWebDavConnections = ref<WebDavConnectionView[]>([]);
  /** 媒体库是否存在尚未保存的用户修改；只服务设置页导航提示，不持久化。 */
  const libraryDraftDirty = ref(false);
  const isRebuilding = ref(false);
  /** 启动目录变更检测中：静默轮询，不触发顶部「媒体库索引中」提示条。 */
  const isStartupChecking = ref(false);
  /** 增量索引的运行 / 排队状态；与重建状态分开，索引中允许继续保存。 */
  const isIndexing = ref(false);
  const indexPending = ref(false);
  const indexDeferredReason = ref<'' | 'dictionary-rebuild-required'>('');
  const lastIndexError = ref('');
  const isApplyingLibrary = ref(false);
  const isAutoApplyPending = ref(false);
  const isEnriching = ref(false);
  const enrichStatus = ref<{ processed: number; total: number }>({ processed: 0, total: 0 });
  const postRebuildEnrichPending = ref(false);
  const showEnrichBanner = computed(
    () => isEnriching.value && (enrichStatus.value.total > 0 || postRebuildEnrichPending.value)
  );
  const libraryNoticeKind = ref<'' | 'index' | 'deferred'>('');
  const libraryNotice = computed(() => {
    if (libraryNoticeKind.value === 'index') {
      return t('settings.library.indexNotice');
    }
    if (libraryNoticeKind.value === 'deferred') {
      return t('settings.library.deferredNotice');
    }
    return '';
  });
  const rebuildStatus = ref<RebuildProgress>({
    totalSongs: 0,
    processedSongs: 0,
    failedSongs: 0,
    currentSongId: '',
    message: '',
    completed: true,
    startedAt: 0,
    finishedAt: 0
  });
  const indexStatus = ref<RebuildProgress>({
    totalSongs: 0,
    processedSongs: 0,
    failedSongs: 0,
    currentSongId: '',
    message: '',
    phase: 'done',
    completed: true,
    startedAt: 0,
    finishedAt: 0
  });

  // Anki settings
  const ankiConnectUrl = ref('http://localhost:8765');
  const ankiDeckName = ref('eggrolls-JLPT10k-v3');
  /**
   * 空字符串 = 自动发现：主进程按字段形状 + 版本号在已装笔记类型里挑（不写死名字，
   * 也不自建模板）。卡组会随版本改名，任何硬编码的默认值都会过期。
   */
  const ankiNoteType = ref('');

  // TTS 设置（settings.json `tts` 节）：当前引擎、按引擎记忆的声音、语速；VOICEVOX 另有连接端口。
  // 引擎/声音/缓存的**运行时**状态不在这里 —— 那是设置页子面板的 useTtsEngine 的职责。
  const ttsSettings = ref<TtsSettings>({ ...DEFAULT_TTS_SETTINGS });
  const externalAudioPreference = ref<ExternalAudioPreference>('youtube');
  const showOnlinePlaylists = ref(false);
  const isSavingOnlineServices = ref(false);
  const uiLocale = ref<UiLocale>(getUiLocale());
  const isBackendSettingsLoaded = ref(false);

  let confirmedUiLocale = uiLocale.value;
  let confirmedConvertSimplifiedContentToTraditional = convertSimplifiedContentToTraditional.value;
  let uiLocaleIntentRevision = 0;
  let conversionPreferenceIntentRevision = 0;
  let uiLocaleStateRevision = 0;
  let conversionPreferenceStateRevision = 0;
  let uiSettingsSaveTail: Promise<void> = Promise.resolve();

  let rebuildPollTimer: number | null = null;
  /** 保存后至少轮询一小段：主进程的索引守卫是异步的，第一拍可能还没置位。 */
  let rebuildPollUntil = 0;
  /** 是否已经看到本轮保存后的索引活动（用于在完成后收起“正在索引…”）。 */
  let indexNoticeArmed = false;
  const AUTO_APPLY_LIBRARY_DEBOUNCE_MS = 600;
  let autoApplyLibraryTimer: ReturnType<typeof setTimeout> | null = null;
  let pendingAutoLibraryApply = false;

  let seenEnrichActiveAfterRebuild = false;

  const clearAutoLibraryApplyTimer = () => {
    if (autoApplyLibraryTimer !== null) {
      clearTimeout(autoApplyLibraryTimer);
      autoApplyLibraryTimer = null;
    }
    isAutoApplyPending.value = false;
  };

  const scheduleAutoLibraryApply = () => {
    clearAutoLibraryApplyTimer();
    if (isRebuilding.value) {
      return;
    }
    if (isApplyingLibrary.value) {
      pendingAutoLibraryApply = true;
      return;
    }
    isAutoApplyPending.value = true;
    autoApplyLibraryTimer = setTimeout(() => {
      autoApplyLibraryTimer = null;
      isAutoApplyPending.value = false;
      if (!libraryDraftDirty.value || isRebuilding.value) {
        return;
      }
      void applyLibraryPath();
    }, AUTO_APPLY_LIBRARY_DEBOUNCE_MS);
    (autoApplyLibraryTimer as unknown as { unref?: () => void }).unref?.();
  };

  /** UI 设置 patch 共用一条请求链，保证 HTTP 到达顺序与用户点击顺序一致。 */
  const enqueueUiSettingsSave = (operation: () => Promise<boolean>): Promise<boolean> => {
    const result = uiSettingsSaveTail.then(operation, operation);
    uiSettingsSaveTail = result.then(
      () => undefined,
      () => undefined
    );
    return result;
  };

  const stopRebuildPolling = () => {
    if (rebuildPollTimer !== null) {
      window.clearInterval(rebuildPollTimer);
      rebuildPollTimer = null;
    }
    rebuildPollUntil = 0;
  };

  const hasPollingWork = () =>
    isRebuilding.value ||
    isStartupChecking.value ||
    isIndexing.value ||
    isEnriching.value ||
    indexPending.value ||
    Date.now() < rebuildPollUntil;

  const applyRebuildStatus = (payload: RebuildStatusPayload) => {
    const previousDeferred = indexDeferredReason.value;
    const wasRebuilding = isRebuilding.value;
    isRebuilding.value = Boolean(payload.rebuildInProgress);
    isStartupChecking.value = Boolean(payload.startupCheckInProgress);
    isIndexing.value = Boolean(payload.indexInProgress);
    indexPending.value = Boolean(payload.indexPending);
    indexDeferredReason.value =
      payload.indexDeferredReason === 'dictionary-rebuild-required' ? 'dictionary-rebuild-required' : '';
    lastIndexError.value = typeof payload.lastIndexError === 'string' ? payload.lastIndexError : '';

    if (isRebuilding.value) {
      postRebuildEnrichPending.value = true;
      seenEnrichActiveAfterRebuild = false;
    } else if (wasRebuilding) {
      // 重建刚落幕到后台收敛链启动之间存在微秒/首拍间隙：延长最小轮询窗口防止提前停表。
      rebuildPollUntil = Math.max(rebuildPollUntil, Date.now() + 3000);
    }

    const bg = payload.backgroundPhase;
    const bgActive = Boolean(bg?.active);
    const bgEnriching =
      bgActive && (bg?.step === 'enrich' || (postRebuildEnrichPending.value && bg?.step === 'reproject'));
    isEnriching.value = bgEnriching;
    enrichStatus.value = {
      processed: Number(bg?.processed ?? 0),
      total: Number(bg?.total ?? 0)
    };
    if (bgEnriching) {
      seenEnrichActiveAfterRebuild = true;
    } else if (!isRebuilding.value && !bgActive && (seenEnrichActiveAfterRebuild || Date.now() >= rebuildPollUntil)) {
      postRebuildEnrichPending.value = false;
      seenEnrichActiveAfterRebuild = false;
    }

    if (indexDeferredReason.value === 'dictionary-rebuild-required') {
      indexNoticeArmed = true;
      if (!libraryNoticeKind.value || libraryNoticeKind.value === 'index') {
        libraryNoticeKind.value = 'deferred';
      }
    } else if (previousDeferred === 'dictionary-rebuild-required' && libraryNoticeKind.value === 'deferred') {
      libraryNoticeKind.value = '';
    }

    if (payload.rebuildProgress) {
      rebuildStatus.value = {
        totalSongs: Number(payload.rebuildProgress.totalSongs ?? 0),
        processedSongs: Number(payload.rebuildProgress.processedSongs ?? 0),
        failedSongs: Number(payload.rebuildProgress.failedSongs ?? 0),
        currentSongId: String(payload.rebuildProgress.currentSongId ?? ''),
        message: String(payload.rebuildProgress.message ?? ''),
        phase: payload.rebuildProgress.phase,
        completed: Boolean(payload.rebuildProgress.completed ?? false),
        startedAt: Number(payload.rebuildProgress.startedAt ?? 0),
        finishedAt: Number(payload.rebuildProgress.finishedAt ?? 0)
      };
    }
    if (payload.indexProgress) {
      indexStatus.value = {
        totalSongs: Number(payload.indexProgress.totalSongs ?? 0),
        processedSongs: Number(payload.indexProgress.processedSongs ?? 0),
        failedSongs: Number(payload.indexProgress.failedSongs ?? 0),
        currentSongId: String(payload.indexProgress.currentSongId ?? ''),
        message: String(payload.indexProgress.message ?? ''),
        phase: payload.indexProgress.phase,
        completed: Boolean(payload.indexProgress.completed ?? false),
        startedAt: Number(payload.indexProgress.startedAt ?? 0),
        finishedAt: Number(payload.indexProgress.finishedAt ?? 0)
      };
    }

    if (
      indexNoticeArmed &&
      !isRebuilding.value &&
      !isIndexing.value &&
      !indexPending.value &&
      indexDeferredReason.value === ''
    ) {
      if (libraryNoticeKind.value === 'index') {
        libraryNoticeKind.value = '';
      }
      indexNoticeArmed = false;
    }
  };

  const loadRebuildStatus = async () => {
    try {
      applyRebuildStatus(
        await apiGet<RebuildStatusPayload>(
          '/api/settings/rebuild-status',
          t('settings.library.loadRebuildStatusRequest')
        )
      );
    } catch {
      // ignore rebuild status read failure
    }
  };

  const loadBackendSettings = async () => {
    const uiLocaleRevisionAtStart = uiLocaleStateRevision;
    const conversionPreferenceRevisionAtStart = conversionPreferenceStateRevision;
    try {
      const payload = await apiGet<LoadSettingsPayload>(
        '/api/settings',
        t('settings.library.loadBackendSettingsRequest')
      );
      if (Array.isArray(payload.audioDirs)) {
        settingsAudioDirs.value = payload.audioDirs.filter((v) => typeof v === 'string' && v.trim());
      }
      if (Array.isArray(payload.lyricsDirs)) {
        settingsLyricsDirs.value = payload.lyricsDirs.filter((v) => typeof v === 'string' && v.trim());
      }
      if (Array.isArray(payload.videoDirs)) {
        settingsVideoDirs.value = payload.videoDirs.filter((v) => typeof v === 'string' && v.trim());
      }
      if (Array.isArray(payload.subtitleDirs)) {
        settingsSubtitleDirs.value = payload.subtitleDirs.filter((v) => typeof v === 'string' && v.trim());
      }
      settingsWebDavConnections.value = normalizeWebDavConnections(payload.webdavConnections);
      persistedWebDavConnections.value = cloneWebDavConnections(settingsWebDavConnections.value);
      if (payload.tts) {
        ttsSettings.value = normalizeTtsSettings(payload.tts);
      }
      if (payload.onlineServices) {
        externalAudioPreference.value =
          payload.onlineServices.externalAudioPreference === 'netease' ? 'netease' : 'youtube';
        showOnlinePlaylists.value = payload.onlineServices.showOnlinePlaylists === true;
      }
      // A slow startup GET must not overwrite a language or conversion intent
      // the user already changed while it was in flight.
      if (uiLocaleStateRevision === uiLocaleRevisionAtStart) {
        const loadedLocale = isUiLocale(payload.locale) ? payload.locale : uiLocale.value;
        uiLocale.value = loadedLocale;
        setUiLocale(loadedLocale);
        confirmedUiLocale = loadedLocale;
      }
      if (conversionPreferenceStateRevision === conversionPreferenceRevisionAtStart) {
        const loadedConversionPreference = payload.convertSimplifiedContentToTraditional === true;
        setConvertSimplifiedContentToTraditional(loadedConversionPreference);
        confirmedConvertSimplifiedContentToTraditional = loadedConversionPreference;
      }
      applyRebuildStatus(payload);
      clearAutoLibraryApplyTimer();
      pendingAutoLibraryApply = false;
      libraryDraftDirty.value = false;
      isBackendSettingsLoaded.value = true;
    } catch {
      // ignore backend settings read failure
    }
  };

  const startRebuildPolling = (minimumMs = 0) => {
    rebuildPollUntil = Math.max(rebuildPollUntil, Date.now() + minimumMs);
    if (rebuildPollTimer !== null) {
      return;
    }

    rebuildPollTimer = window.setInterval(async () => {
      await loadRebuildStatus();
      if (!hasPollingWork()) {
        stopRebuildPolling();
      }
    }, 750);
  };

  const applyLibraryPath = async () => {
    clearAutoLibraryApplyTimer();
    if (isRebuilding.value || isApplyingLibrary.value) {
      return;
    }

    const audioDirs = settingsAudioDirs.value.map((d) => d.trim()).filter((d) => d.length > 0);
    const lyricsDirs = settingsLyricsDirs.value.map((d) => d.trim()).filter((d) => d.length > 0);

    // 四类目录均允许为空；非空路径由后端校验「绝对路径 + 可访问」。
    const videoDirs = settingsVideoDirs.value.map((d) => d.trim()).filter((d) => d.length > 0);
    const subtitleDirs = settingsSubtitleDirs.value.map((d) => d.trim()).filter((d) => d.length > 0);
    const webdavConnections = settingsWebDavConnections.value.map(({ id, roots }) => ({
      id,
      roots: roots.map((root) => ({ ...root, roles: [...root.roles] }))
    }));

    isApplyingLibrary.value = true;
    options.clearError();
    libraryNoticeKind.value = '';
    indexNoticeArmed = false;
    try {
      const payload = await apiPost<UpdateLibraryPayload>(
        '/api/settings/library',
        t('settings.library.updatePathRequest'),
        {
          audioDirs,
          lyricsDirs,
          videoDirs,
          subtitleDirs,
          webdavConnections
        }
      );

      if (Array.isArray(payload.audioDirs)) {
        settingsAudioDirs.value = payload.audioDirs;
      }
      if (Array.isArray(payload.lyricsDirs)) {
        settingsLyricsDirs.value = payload.lyricsDirs;
      }
      if (Array.isArray(payload.videoDirs)) {
        settingsVideoDirs.value = payload.videoDirs;
      }
      if (Array.isArray(payload.subtitleDirs)) {
        settingsSubtitleDirs.value = payload.subtitleDirs;
      }
      if (Array.isArray(payload.webdavConnections)) {
        settingsWebDavConnections.value = normalizeWebDavConnections(payload.webdavConnections);
      }
      persistedWebDavConnections.value = cloneWebDavConnections(settingsWebDavConnections.value);
      if (payload.mode === 'deferred-rebuild') {
        libraryNoticeKind.value = 'deferred';
      } else {
        libraryNoticeKind.value = 'index';
        // 主进程的词典守卫是异步的：先进入“索引中”并保留最小轮询窗口，
        // 不因第一拍状态还没置位就停止轮询。
        isIndexing.value = true;
        indexStatus.value = {
          totalSongs: 0,
          processedSongs: 0,
          failedSongs: 0,
          currentSongId: '',
          message: '',
          phase: 'preparing',
          completed: false,
          startedAt: Date.now(),
          finishedAt: 0
        };
        indexNoticeArmed = true;
        startRebuildPolling(3000);
      }
      options.persistUiSettings();
      libraryDraftDirty.value = false;
    } catch (updateError) {
      // `formatActionError` 保留服务端 `validateLibraryPaths` 校验文案，同时避免无 detail 时拼出「更新失败：更新路径失败」。
      options.setError(formatActionError(t('settings.library.updatePathFailed'), updateError));
    } finally {
      isApplyingLibrary.value = false;
      await loadRebuildStatus();
      if (hasPollingWork()) {
        startRebuildPolling();
      }
      if (pendingAutoLibraryApply && !isRebuilding.value && libraryDraftDirty.value) {
        pendingAutoLibraryApply = false;
        scheduleAutoLibraryApply();
      }
    }
  };

  /**
   * 词典页底部的索引重建入口：显式全量重建。
   *
   * 索引任务不能被重建抢占；重建期间目录编辑由 `isRebuilding` 锁住。
   * 本方法只负责提交与状态轮询，进度仍由既有重建横幅 / 状态端点呈现。
   */
  const rebuildLibraryIndex = async (): Promise<void> => {
    if (isRebuilding.value) {
      return;
    }
    if (isApplyingLibrary.value) {
      options.setError(t('settings.library.rebuildingBlockedByApply'));
      return;
    }
    if (isIndexing.value) {
      options.setError(t('settings.library.rebuildingBlockedByIndex'));
      return;
    }

    isRebuilding.value = true;
    postRebuildEnrichPending.value = true;
    seenEnrichActiveAfterRebuild = false;
    options.clearError();
    libraryNoticeKind.value = '';
    try {
      await apiPost('/api/settings/rebuild', t('settings.library.rebuildRequest'));
      startRebuildPolling(3000);
    } catch (rebuildError) {
      options.setError(formatActionError(t('settings.library.rebuildRequestFailed'), rebuildError));
    } finally {
      await loadRebuildStatus();
      if (!hasPollingWork()) {
        stopRebuildPolling();
      }
    }
  };

  const browseDirInto = async (target: typeof settingsAudioDirs) => {
    if (isRebuilding.value) {
      return;
    }

    if (!window.okashi?.pickLibraryDirectory) {
      options.setError(t('settings.library.dirPickerUnsupported'));
      return;
    }

    try {
      const selectedPath = await window.okashi.pickLibraryDirectory();
      if (selectedPath) {
        target.value = [...target.value, selectedPath];
        libraryDraftDirty.value = true;
        options.persistUiSettings();
        scheduleAutoLibraryApply();
      }
    } catch (pickError) {
      options.setError(
        t('settings.library.dirPickerFailed', {
          message: pickError instanceof Error ? pickError.message : t('tts.unknownError')
        })
      );
    }
  };

  const browseAudioDir = () => browseDirInto(settingsAudioDirs);
  const browseLyricsDir = () => browseDirInto(settingsLyricsDirs);
  const browseVideoDir = () => browseDirInto(settingsVideoDirs);
  const browseSubtitleDir = () => browseDirInto(settingsSubtitleDirs);

  const removeAudioDir = (index: number) => {
    settingsAudioDirs.value = settingsAudioDirs.value.filter((_, i) => i !== index);
    libraryDraftDirty.value = true;
    options.persistUiSettings();
    scheduleAutoLibraryApply();
  };

  const removeLyricsDir = (index: number) => {
    settingsLyricsDirs.value = settingsLyricsDirs.value.filter((_, i) => i !== index);
    libraryDraftDirty.value = true;
    options.persistUiSettings();
    scheduleAutoLibraryApply();
  };

  const removeVideoDir = (index: number) => {
    settingsVideoDirs.value = settingsVideoDirs.value.filter((_, i) => i !== index);
    libraryDraftDirty.value = true;
    options.persistUiSettings();
    scheduleAutoLibraryApply();
  };

  const removeSubtitleDir = (index: number) => {
    settingsSubtitleDirs.value = settingsSubtitleDirs.value.filter((_, i) => i !== index);
    libraryDraftDirty.value = true;
    options.persistUiSettings();
    scheduleAutoLibraryApply();
  };

  /** 根目录改动先进入媒体库状态，并经短防抖自动保存并触发增量索引。 */
  const updateWebDavConnectionRoots = (connections: WebDavConnectionView[]) => {
    settingsWebDavConnections.value = connections;
    libraryDraftDirty.value = true;
    scheduleAutoLibraryApply();
  };

  /** 连接元数据 / 凭据立即保存；不触发重建，也不把连接本身算作媒体库草稿。 */
  const saveWebDavConnection = async (input: WebDavConnectionSaveInput): Promise<WebDavConnectionView> => {
    const payload = await apiPost<{ connection?: WebDavConnectionView }>(
      '/api/webdav/connections',
      t('settings.library.saveWebdavRequest'),
      input
    );
    if (!payload.connection) {
      throw new Error(t('settings.library.saveWebdavFailed'));
    }
    const connection = payload.connection;
    const existingDraft = settingsWebDavConnections.value.find((item) => item.id === connection.id);
    const draftConnection = existingDraft
      ? { ...connection, roots: existingDraft.roots.map((root) => ({ ...root, roles: [...root.roles] })) }
      : connection;
    const replace = (list: WebDavConnectionView[], next: WebDavConnectionView) =>
      list.some((item) => item.id === connection.id)
        ? list.map((item) => (item.id === connection.id ? next : item))
        : [...list, next];
    settingsWebDavConnections.value = replace(settingsWebDavConnections.value, draftConnection);
    persistedWebDavConnections.value = replace(persistedWebDavConnections.value, connection);
    return connection;
  };

  /** 删除连接立即生效：凭据 / 索引行 / 字幕缓存由主进程清理。 */
  const removeWebDavConnection = async (connectionId: string): Promise<void> => {
    await apiDelete<{ success?: boolean }>(
      `/api/webdav/connections?id=${encodeURIComponent(connectionId)}`,
      t('settings.library.deleteWebdavRequest')
    );
    settingsWebDavConnections.value = settingsWebDavConnections.value.filter(
      (connection) => connection.id !== connectionId
    );
    persistedWebDavConnections.value = persistedWebDavConnections.value.filter(
      (connection) => connection.id !== connectionId
    );
  };

  /**
   * TTS 设置的写入（patch 语义，任意子集；独立于 `/api/settings/library`，**不触发重建**）。
   * 回包是服务端归一化后的最新值，直接覆盖本地 `ttsSettings`。返回值供调用方决定要不要
   * 跟动作（例如改端口后重新「检测」）；失败原因走 setError。
   */
  const saveTtsSettings = async (patch: TtsSettingsPatch): Promise<boolean> => {
    try {
      const payload = await apiPost<{ success?: boolean; tts?: TtsSettings; error?: string }>(
        '/api/settings/tts',
        t('settings.voice.saveTtsRequest'),
        patch
      );
      // 200 但缺 `tts` 也是失败：收敛前是 `!response.ok || !payload.tts` 同一个分支，保留。
      if (!payload.tts) {
        throw new Error(payload.error || t('settings.voice.saveTtsFailed'));
      }
      ttsSettings.value = normalizeTtsSettings(payload.tts);
      return true;
    } catch (saveError) {
      options.setError(formatActionError(t('settings.voice.saveTtsFailed'), saveError));
      return false;
    }
  };

  /** 外链音源偏好与在线歌单可见性（独立于媒体库保存，不触发索引重建）。 */
  const saveOnlineServicesSettings = async (patch: OnlineServicesSettingsPatch): Promise<boolean> => {
    isSavingOnlineServices.value = true;
    try {
      const payload = await apiPost<{
        success?: boolean;
        onlineServices?: OnlineServicesSettings;
        error?: string;
      }>('/api/settings/online-services', t('settings.voice.saveOnlineServicesRequest'), patch);
      if (!payload.onlineServices) {
        throw new Error(payload.error || t('settings.voice.saveOnlineServicesFailed'));
      }
      externalAudioPreference.value =
        payload.onlineServices.externalAudioPreference === 'netease' ? 'netease' : 'youtube';
      showOnlinePlaylists.value = payload.onlineServices.showOnlinePlaylists === true;
      return true;
    } catch (saveError) {
      options.setError(formatActionError(t('settings.voice.saveOnlineServicesFailed'), saveError));
      return false;
    } finally {
      isSavingOnlineServices.value = false;
    }
  };

  /** 界面显示语言切换：先即时生效，再持久化并同步 Electron 原生菜单/对话框。 */
  const saveUiLocale = async (next: UiLocale): Promise<boolean> => {
    if (next === uiLocale.value) {
      return true;
    }
    const intentRevision = ++uiLocaleIntentRevision;
    uiLocaleStateRevision += 1;
    uiLocale.value = next;
    setUiLocale(next);

    return enqueueUiSettingsSave(async () => {
      try {
        const payload = await apiPost<{ success?: boolean; locale?: UiLocale; error?: string }>(
          '/api/settings/ui',
          undefined,
          {
            locale: next
          }
        );
        if (!isUiLocale(payload.locale)) {
          throw new Error(payload.error || t('errors.save_locale_failed'));
        }
        confirmedUiLocale = payload.locale;
        uiLocaleStateRevision += 1;
        if (intentRevision === uiLocaleIntentRevision) {
          uiLocale.value = payload.locale;
          setUiLocale(payload.locale);
        }
        return true;
      } catch (saveError) {
        if (intentRevision !== uiLocaleIntentRevision) {
          return false;
        }
        uiLocale.value = confirmedUiLocale;
        setUiLocale(confirmedUiLocale);
        uiLocaleStateRevision += 1;
        options.setError(formatActionError(t('errors.save_locale_failed'), saveError));
        return false;
      }
    });
  };

  /** 简中内容转换偏好独立保存；UI 是否生效只由 i18n 模块的单一 computed 判定。 */
  const saveConvertSimplifiedContentToTraditional = async (next: boolean): Promise<boolean> => {
    if (next === convertSimplifiedContentToTraditional.value) {
      return true;
    }
    const intentRevision = ++conversionPreferenceIntentRevision;
    conversionPreferenceStateRevision += 1;
    setConvertSimplifiedContentToTraditional(next);

    return enqueueUiSettingsSave(async () => {
      try {
        const payload = await apiPost<{
          success?: boolean;
          convertSimplifiedContentToTraditional?: boolean;
          error?: string;
        }>('/api/settings/ui', t('errors.save_ui_settings_failed'), {
          convertSimplifiedContentToTraditional: next
        });
        if (typeof payload.convertSimplifiedContentToTraditional !== 'boolean') {
          throw new Error(payload.error || t('errors.save_ui_settings_failed'));
        }
        confirmedConvertSimplifiedContentToTraditional = payload.convertSimplifiedContentToTraditional;
        conversionPreferenceStateRevision += 1;
        if (intentRevision === conversionPreferenceIntentRevision) {
          setConvertSimplifiedContentToTraditional(payload.convertSimplifiedContentToTraditional);
        }
        return true;
      } catch (saveError) {
        if (intentRevision !== conversionPreferenceIntentRevision) {
          return false;
        }
        setConvertSimplifiedContentToTraditional(confirmedConvertSimplifiedContentToTraditional);
        conversionPreferenceStateRevision += 1;
        options.setError(formatActionError(t('errors.save_ui_settings_failed'), saveError));
        return false;
      }
    });
  };

  watch([isRebuilding, isIndexing, isEnriching, indexPending, isStartupChecking], () => {
    if (hasPollingWork()) {
      startRebuildPolling();
      return;
    }
    stopRebuildPolling();
  });

  if (getCurrentInstance()) {
    onBeforeUnmount(() => {
      clearAutoLibraryApplyTimer();
      stopRebuildPolling();
    });
  }

  return {
    settingsAudioDirs,
    settingsLyricsDirs,
    settingsVideoDirs,
    settingsSubtitleDirs,
    settingsWebDavConnections,
    persistedWebDavConnections,
    libraryDraftDirty,
    isRebuilding,
    isIndexing,
    isEnriching,
    showEnrichBanner,
    indexPending,
    indexDeferredReason,
    lastIndexError,
    isApplyingLibrary,
    isAutoApplyPending,
    libraryNotice,
    rebuildStatus,
    indexStatus,
    enrichStatus,
    ankiConnectUrl,
    ankiDeckName,
    ankiNoteType,
    ttsSettings,
    saveTtsSettings,
    externalAudioPreference,
    showOnlinePlaylists,
    isSavingOnlineServices,
    uiLocale,
    convertSimplifiedContentToTraditional,
    shouldConvertSimplifiedContent,
    isBackendSettingsLoaded,
    saveOnlineServicesSettings,
    saveUiLocale,
    saveConvertSimplifiedContentToTraditional,
    applyLibraryPath,
    rebuildLibraryIndex,
    browseAudioDir,
    browseLyricsDir,
    browseVideoDir,
    browseSubtitleDir,
    removeAudioDir,
    removeLyricsDir,
    removeVideoDir,
    removeSubtitleDir,
    updateWebDavConnectionRoots,
    saveWebDavConnection,
    removeWebDavConnection,
    loadBackendSettings,
    loadRebuildStatus,
    startRebuildPolling,
    stopRebuildPolling
  };
}
