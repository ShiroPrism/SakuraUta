import { ref, watch, onBeforeUnmount } from 'vue';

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
  audioDir?: string;
  lyricsDir?: string;
  samePath?: boolean;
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
  audioDir?: string;
  lyricsDir?: string;
  samePath?: boolean;
}

interface UseSettingsOptions {
  setError: (message: string) => void;
  clearError: () => void;
  persistUiSettings: () => void;
}

export function useSettings(options: UseSettingsOptions) {
  const settingsAudioPath = ref('');
  const settingsLyricsPath = ref('');
  const useSameLyricsPath = ref(true);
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

  let rebuildPollTimer: number | null = null;

  const stopRebuildPolling = () => {
    if (rebuildPollTimer !== null) {
      window.clearInterval(rebuildPollTimer);
      rebuildPollTimer = null;
    }
  };

  const loadBackendSettings = async () => {
    try {
      const response = await fetch('http://localhost:3001/api/settings');
      if (!response.ok) {
        return;
      }

      const payload = (await response.json()) as LoadSettingsPayload;
      if (typeof payload.audioDir === 'string' && payload.audioDir.trim()) {
        settingsAudioPath.value = payload.audioDir;
      }
      if (typeof payload.lyricsDir === 'string' && payload.lyricsDir.trim()) {
        settingsLyricsPath.value = payload.lyricsDir;
      }
      if (typeof payload.samePath === 'boolean') {
        useSameLyricsPath.value = payload.samePath;
      }
      isRebuilding.value = Boolean(payload.rebuildInProgress);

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
    } catch {
      // ignore backend settings read failure
    }
  };

  const startRebuildPolling = () => {
    if (rebuildPollTimer !== null) {
      return;
    }

    rebuildPollTimer = window.setInterval(async () => {
      await loadBackendSettings();
      if (!isRebuilding.value) {
        stopRebuildPolling();
      }
    }, 1200);
  };

  const applyLibraryPath = async () => {
    if (isRebuilding.value) {
      return;
    }

    const audioDir = settingsAudioPath.value.trim();
    if (!audioDir) {
      options.setError('请先填写音乐文件绝对路径');
      return;
    }

    const lyricsDir = useSameLyricsPath.value ? audioDir : settingsLyricsPath.value.trim();
    if (!lyricsDir) {
      options.setError('请先填写歌词文件绝对路径');
      return;
    }

    isRebuilding.value = true;
    options.clearError();
    try {
      const response = await fetch('http://localhost:3001/api/settings/library', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          audioDir,
          lyricsDir,
          samePath: useSameLyricsPath.value
        })
      });

      const payload = (await response.json()) as UpdateLibraryPayload;
      if (!response.ok) {
        throw new Error(payload.error || '更新路径失败');
      }

      settingsAudioPath.value = payload.audioDir ?? audioDir;
      settingsLyricsPath.value = payload.lyricsDir ?? lyricsDir;
      useSameLyricsPath.value = payload.samePath ?? useSameLyricsPath.value;
      options.persistUiSettings();
    } catch (updateError) {
      options.setError(`更新失败: ${updateError instanceof Error ? updateError.message : '未知错误'}`);
    } finally {
      await loadBackendSettings();
      if (!isRebuilding.value) {
        stopRebuildPolling();
      }
    }
  };

  const browseLibraryPath = async () => {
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
        settingsAudioPath.value = selectedPath;
        if (useSameLyricsPath.value) {
          settingsLyricsPath.value = selectedPath;
        }
        options.persistUiSettings();
      }
    } catch (pickError) {
      options.setError(`打开目录选择器失败: ${pickError instanceof Error ? pickError.message : '未知错误'}`);
    }
  };

  const browseLyricsPath = async () => {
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
        settingsLyricsPath.value = selectedPath;
        options.persistUiSettings();
      }
    } catch (pickError) {
      options.setError(`打开目录选择器失败: ${pickError instanceof Error ? pickError.message : '未知错误'}`);
    }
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
    settingsAudioPath,
    settingsLyricsPath,
    useSameLyricsPath,
    isRebuilding,
    rebuildStatus,
    ankiConnectUrl,
    ankiDeckName,
    ankiMediaPath,
    ankiNoteType,
    applyLibraryPath,
    browseLibraryPath,
    browseLyricsPath,
    browseAnkiMediaPath,
    loadBackendSettings,
    startRebuildPolling,
    stopRebuildPolling
  };
}
