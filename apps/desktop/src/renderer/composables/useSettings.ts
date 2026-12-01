import { ref, watch, onBeforeUnmount } from 'vue';
import type { ExternalAudioPreference } from '@okashi/core';
import type { OnlineServicesSettings, OnlineServicesSettingsPatch } from '@shared/types/onlineServices.js';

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
import { apiDelete, apiErrorMessage, apiGet, apiPost } from '../utils/apiClient.js';

interface RebuildProgress {
  totalSongs: number;
  processedSongs: number;
  failedSongs: number;
  currentSongId: string;
  message: string;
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
  rebuildInProgress?: boolean;
  rebuildProgress?: {
    totalSongs?: number;
    processedSongs?: number;
    failedSongs?: number;
    currentSongId?: string;
    message?: string;
    completed?: boolean;
    startedAt?: number;
    finishedAt?: number;
  };
  indexInProgress?: boolean;
  indexPending?: boolean;
  indexDeferredReason?: string;
  lastIndexError?: string;
}

interface RebuildStatusPayload {
  rebuildInProgress?: boolean;
  rebuildProgress?: {
    totalSongs?: number;
    processedSongs?: number;
    failedSongs?: number;
    currentSongId?: string;
    message?: string;
    completed?: boolean;
    startedAt?: number;
    finishedAt?: number;
  };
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
  /** 增量索引的运行 / 排队状态；与重建状态分开，索引中允许继续保存。 */
  const isIndexing = ref(false);
  const indexPending = ref(false);
  const indexDeferredReason = ref<'' | 'dictionary-rebuild-required'>('');
  const lastIndexError = ref('');
  const isApplyingLibrary = ref(false);
  const libraryNotice = ref('');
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
  const isBackendSettingsLoaded = ref(false);

  let rebuildPollTimer: number | null = null;
  /** 保存后至少轮询一小段：主进程的索引守卫是异步的，第一拍可能还没置位。 */
  let rebuildPollUntil = 0;
  /** 是否已经看到本轮保存后的索引活动（用于在完成后收起“正在索引…”）。 */
  let indexNoticeArmed = false;

  const INDEX_NOTICE = '已保存，正在索引…';
  const DEFERRED_NOTICE = '路径已保存；词典待重建，重建完成后会自动索引新目录。';

  const stopRebuildPolling = () => {
    if (rebuildPollTimer !== null) {
      window.clearInterval(rebuildPollTimer);
      rebuildPollTimer = null;
    }
    rebuildPollUntil = 0;
  };

  const hasPollingWork = () =>
    isRebuilding.value || isIndexing.value || indexPending.value || Date.now() < rebuildPollUntil;

  const applyRebuildStatus = (payload: RebuildStatusPayload) => {
    const previousDeferred = indexDeferredReason.value;
    isRebuilding.value = Boolean(payload.rebuildInProgress);
    isIndexing.value = Boolean(payload.indexInProgress);
    indexPending.value = Boolean(payload.indexPending);
    indexDeferredReason.value =
      payload.indexDeferredReason === 'dictionary-rebuild-required' ? 'dictionary-rebuild-required' : '';
    lastIndexError.value = typeof payload.lastIndexError === 'string' ? payload.lastIndexError : '';

    if (indexDeferredReason.value === 'dictionary-rebuild-required') {
      indexNoticeArmed = true;
      if (!libraryNotice.value || libraryNotice.value === INDEX_NOTICE) {
        libraryNotice.value = DEFERRED_NOTICE;
      }
    } else if (previousDeferred === 'dictionary-rebuild-required' && libraryNotice.value === DEFERRED_NOTICE) {
      libraryNotice.value = '';
    }

    if (payload.rebuildProgress) {
      rebuildStatus.value = {
        totalSongs: Number(payload.rebuildProgress.totalSongs ?? 0),
        processedSongs: Number(payload.rebuildProgress.processedSongs ?? 0),
        failedSongs: Number(payload.rebuildProgress.failedSongs ?? 0),
        currentSongId: String(payload.rebuildProgress.currentSongId ?? ''),
        message: String(payload.rebuildProgress.message ?? ''),
        completed: Boolean(payload.rebuildProgress.completed ?? false),
        startedAt: Number(payload.rebuildProgress.startedAt ?? 0),
        finishedAt: Number(payload.rebuildProgress.finishedAt ?? 0)
      };
    }

    if (
      indexNoticeArmed &&
      !isRebuilding.value &&
      !isIndexing.value &&
      !indexPending.value &&
      indexDeferredReason.value === ''
    ) {
      if (libraryNotice.value === INDEX_NOTICE) {
        libraryNotice.value = '';
      }
      indexNoticeArmed = false;
    }
  };

  const loadRebuildStatus = async () => {
    try {
      applyRebuildStatus(await apiGet<RebuildStatusPayload>('/api/settings/rebuild-status', '读取重建状态'));
    } catch {
      // ignore rebuild status read failure
    }
  };

  const loadBackendSettings = async () => {
    try {
      const payload = await apiGet<LoadSettingsPayload>('/api/settings', '读取后端设置');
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
      applyRebuildStatus(payload);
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
    if (isRebuilding.value || isApplyingLibrary.value) {
      return;
    }

    const audioDirs = settingsAudioDirs.value.map((d) => d.trim()).filter((d) => d.length > 0);
    if (audioDirs.length === 0) {
      options.setError('请先添加至少一个音频文件夹');
      return;
    }

    const lyricsDirs = settingsLyricsDirs.value.map((d) => d.trim()).filter((d) => d.length > 0);
    if (lyricsDirs.length === 0) {
      options.setError('请先添加至少一个歌词文件夹');
      return;
    }

    // 视频目录可以为空（不扫视频）；只有非空时才由后端校验「绝对路径 + 可访问」。
    const videoDirs = settingsVideoDirs.value.map((d) => d.trim()).filter((d) => d.length > 0);
    const subtitleDirs = settingsSubtitleDirs.value.map((d) => d.trim()).filter((d) => d.length > 0);
    const webdavConnections = settingsWebDavConnections.value.map(({ id, roots }) => ({
      id,
      roots: roots.map((root) => ({ ...root, roles: [...root.roles] }))
    }));

    isApplyingLibrary.value = true;
    options.clearError();
    libraryNotice.value = '';
    indexNoticeArmed = false;
    try {
      const payload = await apiPost<UpdateLibraryPayload>('/api/settings/library', '更新路径', {
        audioDirs,
        lyricsDirs,
        videoDirs,
        subtitleDirs,
        webdavConnections
      });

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
        libraryNotice.value = DEFERRED_NOTICE;
      } else {
        libraryNotice.value = INDEX_NOTICE;
        // 主进程的词典守卫是异步的：先进入“索引中”并保留最小轮询窗口，
        // 不因第一拍状态还没置位就停止轮询。
        isIndexing.value = true;
        indexNoticeArmed = true;
        startRebuildPolling(3000);
      }
      options.persistUiSettings();
      libraryDraftDirty.value = false;
    } catch (updateError) {
      // `apiErrorMessage` 取到的正是 `validateLibraryPaths` 的曲库路径文案
      // （400 + `{error}`，前端契约，逐字不变）；没有服务端文案时回落 '更新路径失败'，
      // 与收敛前 `throw new Error(payload.error || '更新路径失败')` 等价。
      options.setError(`更新失败: ${apiErrorMessage(updateError, '更新路径失败')}`);
    } finally {
      isApplyingLibrary.value = false;
      await loadRebuildStatus();
      if (hasPollingWork()) {
        startRebuildPolling();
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
      options.setError('正在保存媒体库目录，请完成后再重建');
      return;
    }
    if (isIndexing.value) {
      options.setError('索引进行中，请完成后再重建');
      return;
    }

    isRebuilding.value = true;
    options.clearError();
    libraryNotice.value = '';
    try {
      await apiPost('/api/settings/rebuild', '重建索引');
      startRebuildPolling();
    } catch (rebuildError) {
      options.setError(`重建失败: ${apiErrorMessage(rebuildError, '重建索引失败')}`);
    } finally {
      await loadRebuildStatus();
      if (!hasPollingWork()) {
        stopRebuildPolling();
      }
    }
  };

  const browseAudioDir = async () => {
    if (isRebuilding.value) {
      return;
    }

    if (!window.okashi?.pickLibraryDirectory) {
      options.setError('当前模式不支持系统目录选择，请在桌面应用中使用该功能');
      return;
    }

    try {
      const selectedPath = await window.okashi.pickLibraryDirectory();
      if (selectedPath) {
        settingsAudioDirs.value = [...settingsAudioDirs.value, selectedPath];
        libraryDraftDirty.value = true;
        options.persistUiSettings();
      }
    } catch (pickError) {
      options.setError(`打开目录选择器失败: ${pickError instanceof Error ? pickError.message : '未知错误'}`);
    }
  };

  const browseLyricsDir = async () => {
    if (isRebuilding.value) {
      return;
    }

    if (!window.okashi?.pickLibraryDirectory) {
      options.setError('当前模式不支持系统目录选择，请在桌面应用中使用该功能');
      return;
    }

    try {
      const selectedPath = await window.okashi.pickLibraryDirectory();
      if (selectedPath) {
        settingsLyricsDirs.value = [...settingsLyricsDirs.value, selectedPath];
        libraryDraftDirty.value = true;
        options.persistUiSettings();
      }
    } catch (pickError) {
      options.setError(`打开目录选择器失败: ${pickError instanceof Error ? pickError.message : '未知错误'}`);
    }
  };

  const browseVideoDir = async () => {
    if (isRebuilding.value) {
      return;
    }

    if (!window.okashi?.pickLibraryDirectory) {
      options.setError('当前模式不支持系统目录选择，请在桌面应用中使用该功能');
      return;
    }

    try {
      const selectedPath = await window.okashi.pickLibraryDirectory();
      if (selectedPath) {
        settingsVideoDirs.value = [...settingsVideoDirs.value, selectedPath];
        libraryDraftDirty.value = true;
        options.persistUiSettings();
      }
    } catch (pickError) {
      options.setError(`打开目录选择器失败: ${pickError instanceof Error ? pickError.message : '未知错误'}`);
    }
  };

  const browseSubtitleDir = async () => {
    if (isRebuilding.value) {
      return;
    }

    if (!window.okashi?.pickLibraryDirectory) {
      options.setError('当前模式不支持系统目录选择，请在桌面应用中使用该功能');
      return;
    }

    try {
      const selectedPath = await window.okashi.pickLibraryDirectory();
      if (selectedPath) {
        settingsSubtitleDirs.value = [...settingsSubtitleDirs.value, selectedPath];
        libraryDraftDirty.value = true;
        options.persistUiSettings();
      }
    } catch (pickError) {
      options.setError(`打开目录选择器失败: ${pickError instanceof Error ? pickError.message : '未知错误'}`);
    }
  };

  const removeAudioDir = (index: number) => {
    settingsAudioDirs.value = settingsAudioDirs.value.filter((_, i) => i !== index);
    libraryDraftDirty.value = true;
    options.persistUiSettings();
  };

  const removeLyricsDir = (index: number) => {
    settingsLyricsDirs.value = settingsLyricsDirs.value.filter((_, i) => i !== index);
    libraryDraftDirty.value = true;
    options.persistUiSettings();
  };

  const removeVideoDir = (index: number) => {
    settingsVideoDirs.value = settingsVideoDirs.value.filter((_, i) => i !== index);
    libraryDraftDirty.value = true;
    options.persistUiSettings();
  };

  const removeSubtitleDir = (index: number) => {
    settingsSubtitleDirs.value = settingsSubtitleDirs.value.filter((_, i) => i !== index);
    libraryDraftDirty.value = true;
    options.persistUiSettings();
  };

  /** 根目录仍是设置页草稿：只有「保存并索引」才写入并参与索引。 */
  const updateWebDavConnectionRoots = (connections: WebDavConnectionView[]) => {
    settingsWebDavConnections.value = connections;
    libraryDraftDirty.value = true;
  };

  /** 连接元数据 / 凭据立即保存；不触发重建，也不把连接本身算作媒体库草稿。 */
  const saveWebDavConnection = async (input: WebDavConnectionSaveInput): Promise<WebDavConnectionView> => {
    const payload = await apiPost<{ connection?: WebDavConnectionView }>(
      '/api/webdav/connections',
      '保存 WebDAV 连接',
      input
    );
    if (!payload.connection) {
      throw new Error('保存 WebDAV 连接失败');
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
      '删除 WebDAV 连接'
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
        '保存 TTS 设置',
        patch
      );
      // 200 但缺 `tts` 也是失败：收敛前是 `!response.ok || !payload.tts` 同一个分支，保留。
      if (!payload.tts) {
        throw new Error(payload.error || '保存 TTS 设置失败');
      }
      ttsSettings.value = normalizeTtsSettings(payload.tts);
      return true;
    } catch (saveError) {
      options.setError(`保存 TTS 设置失败: ${apiErrorMessage(saveError, '保存 TTS 设置失败')}`);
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
      }>('/api/settings/online-services', '保存外链与在线服务设置', patch);
      if (!payload.onlineServices) {
        throw new Error(payload.error || '保存外链与在线服务设置失败');
      }
      externalAudioPreference.value =
        payload.onlineServices.externalAudioPreference === 'netease' ? 'netease' : 'youtube';
      showOnlinePlaylists.value = payload.onlineServices.showOnlinePlaylists === true;
      return true;
    } catch (saveError) {
      options.setError(`保存外链与在线服务设置失败: ${apiErrorMessage(saveError, '保存外链与在线服务设置失败')}`);
      return false;
    } finally {
      isSavingOnlineServices.value = false;
    }
  };

  watch([isRebuilding, isIndexing, indexPending], () => {
    if (hasPollingWork()) {
      startRebuildPolling();
      return;
    }
    stopRebuildPolling();
  });

  onBeforeUnmount(() => {
    stopRebuildPolling();
  });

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
    indexPending,
    indexDeferredReason,
    lastIndexError,
    isApplyingLibrary,
    libraryNotice,
    rebuildStatus,
    ankiConnectUrl,
    ankiDeckName,
    ankiNoteType,
    ttsSettings,
    saveTtsSettings,
    externalAudioPreference,
    showOnlinePlaylists,
    isSavingOnlineServices,
    isBackendSettingsLoaded,
    saveOnlineServicesSettings,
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
