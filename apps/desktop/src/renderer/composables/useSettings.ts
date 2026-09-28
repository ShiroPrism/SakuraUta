import { ref, watch, onBeforeUnmount } from 'vue';

import type { TtsSettings, TtsSettingsPatch } from '@shared/types/tts.js';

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
}

interface UseSettingsOptions {
  setError: (message: string) => void;
  clearError: () => void;
  persistUiSettings: () => void;
}

export function useSettings(options: UseSettingsOptions) {
  const settingsAudioDirs = ref<string[]>([]);
  const settingsLyricsDirs = ref<string[]>([]);
  /**
   * 视频目录（ADR-0027 §4）：空数组 = 不扫视频，是合法状态，与音频/歌词目录
   * 「至少一个」的校验刻意不同（见 applyLibraryPath）。
   */
  const settingsVideoDirs = ref<string[]>([]);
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
  const ankiMediaPath = ref('');
  const ankiNoteType = ref('eggrolls-JLPT10k-v3');

  // TTS 设置（settings.json `tts` 节）：引擎路径手填（空串 = 自动探测）、声线 id、语速。
  // 引擎/模型/缓存的**运行时**状态不在这里 —— 那是设置页子面板的 useTtsEngine 的职责。
  const ttsEnginePath = ref('');
  const ttsVoiceId = ref('');
  const ttsSpeed = ref(1);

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
      const response = await fetch('http://localhost:3001/api/settings/rebuild-status');
      if (!response.ok) {
        return;
      }

      applyRebuildStatus((await response.json()) as RebuildStatusPayload);
    } catch {
      // ignore rebuild status read failure
    }
  };

  const loadBackendSettings = async () => {
    try {
      const response = await fetch('http://localhost:3001/api/settings');
      if (!response.ok) {
        return;
      }

      const payload = (await response.json()) as LoadSettingsPayload;
      if (Array.isArray(payload.audioDirs)) {
        settingsAudioDirs.value = payload.audioDirs.filter((v) => typeof v === 'string' && v.trim());
      }
      if (Array.isArray(payload.lyricsDirs)) {
        settingsLyricsDirs.value = payload.lyricsDirs.filter((v) => typeof v === 'string' && v.trim());
      }
      if (Array.isArray(payload.videoDirs)) {
        settingsVideoDirs.value = payload.videoDirs.filter((v) => typeof v === 'string' && v.trim());
      }
      if (payload.tts) {
        ttsEnginePath.value = typeof payload.tts.enginePath === 'string' ? payload.tts.enginePath : '';
        ttsVoiceId.value = typeof payload.tts.voiceId === 'string' ? payload.tts.voiceId : '';
        ttsSpeed.value =
          typeof payload.tts.speed === 'number' && Number.isFinite(payload.tts.speed) ? payload.tts.speed : 1;
      }
      applyRebuildStatus(payload);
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

    isRebuilding.value = true;
    options.clearError();
    try {
      const response = await fetch('http://localhost:3001/api/settings/library', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          audioDirs,
          lyricsDirs,
          videoDirs
        })
      });

      const payload = (await response.json()) as UpdateLibraryPayload;
      if (!response.ok) {
        throw new Error(payload.error || '更新路径失败');
      }

      if (Array.isArray(payload.audioDirs)) {
        settingsAudioDirs.value = payload.audioDirs;
      }
      if (Array.isArray(payload.lyricsDirs)) {
        settingsLyricsDirs.value = payload.lyricsDirs;
      }
      if (Array.isArray(payload.videoDirs)) {
        settingsVideoDirs.value = payload.videoDirs;
      }
      options.persistUiSettings();
    } catch (updateError) {
      options.setError(`更新失败: ${updateError instanceof Error ? updateError.message : '未知错误'}`);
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
        options.persistUiSettings();
      }
    } catch (pickError) {
      options.setError(`打开目录选择器失败: ${pickError instanceof Error ? pickError.message : '未知错误'}`);
    }
  };

  const removeAudioDir = (index: number) => {
    settingsAudioDirs.value = settingsAudioDirs.value.filter((_, i) => i !== index);
    options.persistUiSettings();
  };

  const removeLyricsDir = (index: number) => {
    settingsLyricsDirs.value = settingsLyricsDirs.value.filter((_, i) => i !== index);
    options.persistUiSettings();
  };

  const removeVideoDir = (index: number) => {
    settingsVideoDirs.value = settingsVideoDirs.value.filter((_, i) => i !== index);
    options.persistUiSettings();
  };

  const browseAnkiMediaPath = async () => {
    if (!window.okashi?.pickLibraryDirectory) {
      options.setError('当前模式不支持系统目录选择，请在桌面应用中使用该功能');
      return;
    }
    try {
      const selectedPath = await window.okashi.pickLibraryDirectory();
      if (selectedPath) {
        ankiMediaPath.value = selectedPath;
        options.persistUiSettings();
      }
    } catch (pickError) {
      options.setError(`打开目录选择器失败: ${pickError instanceof Error ? pickError.message : '未知错误'}`);
    }
  };

  /**
   * TTS 设置的写入（patch 语义，任意子集；独立于 `/api/settings/library`，**不触发重建**）。
   * 回包是服务端归一化后的最新值，直接覆盖本地三个 ref。返回值供调用方决定要不要
   * 跟动作（例如手填路径保存后重测引擎状态）；失败原因走 setError。
   */
  const saveTtsSettings = async (patch: TtsSettingsPatch): Promise<boolean> => {
    try {
      const response = await fetch('http://localhost:3001/api/settings/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch)
      });
      const payload = (await response.json()) as { success?: boolean; tts?: TtsSettings; error?: string };
      if (!response.ok || !payload.tts) {
        throw new Error(payload.error || '保存 TTS 设置失败');
      }
      ttsEnginePath.value = payload.tts.enginePath;
      ttsVoiceId.value = payload.tts.voiceId;
      ttsSpeed.value = payload.tts.speed;
      return true;
    } catch (saveError) {
      options.setError(`保存 TTS 设置失败: ${saveError instanceof Error ? saveError.message : '未知错误'}`);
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
    isRebuilding,
    rebuildStatus,
    ankiConnectUrl,
    ankiDeckName,
    ankiMediaPath,
    ankiNoteType,
    ttsEnginePath,
    ttsVoiceId,
    ttsSpeed,
    saveTtsSettings,
    applyLibraryPath,
    browseAudioDir,
    browseLyricsDir,
    browseVideoDir,
    removeAudioDir,
    removeLyricsDir,
    removeVideoDir,
    browseAnkiMediaPath,
    loadBackendSettings,
    loadRebuildStatus,
    startRebuildPolling,
    stopRebuildPolling
  };
}
