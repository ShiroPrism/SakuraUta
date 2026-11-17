import { ref, watch, onBeforeUnmount } from 'vue';

import {
  TTS_ENGINES_BY_LANGUAGE,
  isTtsEngineId,
  type TtsEngineId,
  type TtsLanguage,
  type TtsLanguageSettings,
  type TtsSettings,
  type TtsSettingsPatch
} from '@shared/types/tts.js';
import type { WebDavSourceView } from '@shared/types/webdav.js';
import { apiErrorMessage, apiGet, apiPost } from '../utils/apiClient.js';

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
  webdavSources?: WebDavSourceView[];
  /** TTS 设置（settings.json `tts` 节的归一化形状），随 `/api/settings` 一并下发。 */
  tts?: TtsSettings;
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
}

interface UpdateLibraryPayload {
  error?: string;
  audioDirs?: string[];
  lyricsDirs?: string[];
  videoDirs?: string[];
  subtitleDirs?: string[];
  webdavSources?: WebDavSourceView[];
}

interface UseSettingsOptions {
  setError: (message: string) => void;
  clearError: () => void;
  persistUiSettings: () => void;
}

function normalizeWebDavSources(value: unknown): WebDavSourceView[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.flatMap((item) => {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) {
      return [];
    }
    const source = item as Partial<WebDavSourceView>;
    if (
      typeof source.id !== 'string' ||
      typeof source.label !== 'string' ||
      typeof source.baseUrl !== 'string' ||
      typeof source.username !== 'string' ||
      typeof source.hasPassword !== 'boolean' ||
      !Array.isArray(source.roots)
    ) {
      return [];
    }
    const roots = source.roots.flatMap((root) => {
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
        id: source.id,
        label: source.label,
        baseUrl: source.baseUrl,
        username: source.username,
        hasPassword: source.hasPassword,
        roots
      }
    ];
  });
}

function cloneWebDavSources(sources: WebDavSourceView[]): WebDavSourceView[] {
  return sources.map((source) => ({
    ...source,
    roots: source.roots.map((root) => ({ ...root }))
  }));
}

/** TTS 设置的默认值（与主进程 `workspaceConfig` 的口径一致：逐语言 edge / 语速 1.0；端口 50021）。 */
const DEFAULT_TTS_SETTINGS: TtsSettings = {
  languages: {
    ja: { engineId: 'edge', speed: 1, voiceByEngine: {} },
    en: { engineId: 'edge', speed: 1, voiceByEngine: {} }
  },
  voicevox: { port: 50021 }
};

function normalizeTtsLanguageSettings(
  language: TtsLanguage,
  value: TtsLanguageSettings | undefined
): TtsLanguageSettings {
  const engineId: TtsEngineId = language === 'en' ? 'edge' : isTtsEngineId(value?.engineId) ? value.engineId : 'edge';
  const speed = typeof value?.speed === 'number' && Number.isFinite(value.speed) ? value.speed : 1;
  const voiceByEngine: Partial<Record<TtsEngineId, string>> = {};
  for (const id of TTS_ENGINES_BY_LANGUAGE[language]) {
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
 * 英语只允许 edge；每语言的声音按该语言可用引擎独立归一。
 */
const normalizeTtsSettings = (value: TtsSettings | undefined): TtsSettings => {
  const port =
    typeof value?.voicevox?.port === 'number' && Number.isFinite(value.voicevox.port)
      ? value.voicevox.port
      : DEFAULT_TTS_SETTINGS.voicevox.port;

  return {
    languages: {
      ja: normalizeTtsLanguageSettings('ja', value?.languages?.ja),
      en: normalizeTtsLanguageSettings('en', value?.languages?.en)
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
  const settingsWebDavSources = ref<WebDavSourceView[]>([]);
  const persistedWebDavSources = ref<WebDavSourceView[]>([]);
  const removedWebDavSourceIds = ref<string[]>([]);
  /** 媒体库是否存在尚未保存的用户修改；只服务设置页导航提示，不持久化。 */
  const libraryDraftDirty = ref(false);
  const pendingWebDavPasswords = new Map<string, string>();
  const isRebuilding = ref(false);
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

  let rebuildPollTimer: number | null = null;

  const stopRebuildPolling = () => {
    if (rebuildPollTimer !== null) {
      window.clearInterval(rebuildPollTimer);
      rebuildPollTimer = null;
    }
  };

  const applyRebuildStatus = (payload: RebuildStatusPayload) => {
    isRebuilding.value = Boolean(payload.rebuildInProgress);

    if (!payload.rebuildProgress) {
      return;
    }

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
      settingsWebDavSources.value = normalizeWebDavSources(payload.webdavSources);
      persistedWebDavSources.value = cloneWebDavSources(settingsWebDavSources.value);
      removedWebDavSourceIds.value = [];
      pendingWebDavPasswords.clear();
      if (payload.tts) {
        ttsSettings.value = normalizeTtsSettings(payload.tts);
      }
      applyRebuildStatus(payload);
      libraryDraftDirty.value = false;
    } catch {
      // ignore backend settings read failure
    }
  };

  const startRebuildPolling = () => {
    if (rebuildPollTimer !== null) {
      return;
    }

    rebuildPollTimer = window.setInterval(async () => {
      await loadRebuildStatus();
      if (!isRebuilding.value) {
        stopRebuildPolling();
      }
    }, 750);
  };

  const applyLibraryPath = async () => {
    if (isRebuilding.value) {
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
    const webdavSources = settingsWebDavSources.value.map((source) => ({
      id: source.id,
      label: source.label,
      baseUrl: source.baseUrl,
      username: source.username,
      ...(pendingWebDavPasswords.has(source.id) ? { password: pendingWebDavPasswords.get(source.id) } : {}),
      roots: source.roots
    }));

    isRebuilding.value = true;
    options.clearError();
    try {
      const payload = await apiPost<UpdateLibraryPayload>('/api/settings/library', '更新路径', {
        audioDirs,
        lyricsDirs,
        videoDirs,
        subtitleDirs,
        webdavSources,
        removedWebdavSourceIds: removedWebDavSourceIds.value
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
      if (Array.isArray(payload.webdavSources)) {
        settingsWebDavSources.value = normalizeWebDavSources(payload.webdavSources);
      }
      persistedWebDavSources.value = cloneWebDavSources(settingsWebDavSources.value);
      removedWebDavSourceIds.value = [];
      pendingWebDavPasswords.clear();
      options.persistUiSettings();
      libraryDraftDirty.value = false;
    } catch (updateError) {
      // `apiErrorMessage` 取到的正是 `validateLibraryPaths` 的曲库路径文案
      // （400 + `{error}`，前端契约，逐字不变）；没有服务端文案时回落 '更新路径失败'，
      // 与收敛前 `throw new Error(payload.error || '更新路径失败')` 等价。
      options.setError(`更新失败: ${apiErrorMessage(updateError, '更新路径失败')}`);
    } finally {
      await loadRebuildStatus();
      if (!isRebuilding.value) {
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

  const updateWebDavSources = (sources: WebDavSourceView[], passwordUpdates: Record<string, string | null> = {}) => {
    settingsWebDavSources.value = sources;
    for (const [sourceId, password] of Object.entries(passwordUpdates)) {
      if (password === null) {
        pendingWebDavPasswords.delete(sourceId);
      } else {
        pendingWebDavPasswords.set(sourceId, password);
      }
    }
    removedWebDavSourceIds.value = removedWebDavSourceIds.value.filter(
      (id) => !sources.some((source) => source.id === id)
    );
    libraryDraftDirty.value = true;
  };

  const removeWebDavSource = (sourceId: string) => {
    settingsWebDavSources.value = settingsWebDavSources.value.filter((source) => source.id !== sourceId);
    pendingWebDavPasswords.delete(sourceId);
    if (!removedWebDavSourceIds.value.includes(sourceId)) {
      removedWebDavSourceIds.value = [...removedWebDavSourceIds.value, sourceId];
    }
    libraryDraftDirty.value = true;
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

  watch(isRebuilding, (next) => {
    if (next) {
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
    settingsWebDavSources,
    persistedWebDavSources,
    libraryDraftDirty,
    isRebuilding,
    rebuildStatus,
    ankiConnectUrl,
    ankiDeckName,
    ankiNoteType,
    ttsSettings,
    saveTtsSettings,
    applyLibraryPath,
    browseAudioDir,
    browseLyricsDir,
    browseVideoDir,
    browseSubtitleDir,
    removeAudioDir,
    removeLyricsDir,
    removeVideoDir,
    removeSubtitleDir,
    updateWebDavSources,
    removeWebDavSource,
    loadBackendSettings,
    loadRebuildStatus,
    startRebuildPolling,
    stopRebuildPolling
  };
}
