import { contextBridge, ipcRenderer } from 'electron';
import type { AnkiCardPayload, AnkiLyricLine, AnkiSubmitResult } from '@shared/types/anki.js';
import type { LibraryUpdatedPayload } from '@shared/types/library.js';
import type { WordStatsQuery, WordStatsApiResponse } from '@shared/types/wordStats.js';

const api = {
  search: async (word: string) => {
    return await ipcRenderer.invoke('search', word);
  },
  wordStats: async (query: WordStatsQuery): Promise<WordStatsApiResponse> => {
    return await ipcRenderer.invoke('word-stats', query);
  },
  resolveAudioPath: async (songId: string) => {
    return await ipcRenderer.invoke('resolve-audio-path', songId);
  },
  getAppInfo: async () => {
    return await ipcRenderer.invoke('get-app-info');
  },
  pickLibraryDirectory: async () => {
    return await ipcRenderer.invoke('pick-library-directory');
  },
  pickYomitanZipFile: async () => {
    return await ipcRenderer.invoke('pick-yomitan-zip-file');
  },
  /** TTS 设置页「导入本地 .vvm」的文件选择对话框（导入本身走 POST /api/tts/models/import）。 */
  pickVvmModelFile: async () => {
    return await ipcRenderer.invoke('pick-vvm-model-file');
  },
  ankiGetSongLyrics: async (songId: string): Promise<AnkiLyricLine[]> => {
    return await ipcRenderer.invoke('anki-get-song-lyrics', songId);
  },
  ankiCheckConnect: async (url: string): Promise<boolean> => {
    return await ipcRenderer.invoke('anki-check-connect', url);
  },
  ankiSubmitCard: async (payload: AnkiCardPayload): Promise<AnkiSubmitResult> => {
    return await ipcRenderer.invoke('anki-submit-card', payload);
  },
  windowMinimize: async () => {
    await ipcRenderer.invoke('window-minimize');
  },
  windowMaximize: async () => {
    await ipcRenderer.invoke('window-maximize');
  },
  windowClose: async () => {
    await ipcRenderer.invoke('window-close');
  },
  windowIsMaximized: async () => {
    return await ipcRenderer.invoke('window-is-maximized');
  },
  onWindowMaximizedChange: (callback: (isMaximized: boolean) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, isMaximized: boolean) => callback(isMaximized);
    ipcRenderer.on('window-maximized-state', handler);
    return () => {
      ipcRenderer.off('window-maximized-state', handler);
    };
  },
  windowToggleFullscreen: async (): Promise<boolean> => {
    return await ipcRenderer.invoke('window-toggle-fullscreen');
  },
  windowIsFullscreen: async (): Promise<boolean> => {
    return await ipcRenderer.invoke('window-is-fullscreen');
  },
  windowExitFullscreen: async () => {
    await ipcRenderer.invoke('window-exit-fullscreen');
  },
  /**
   * 窗口底色（`frame: false` 时尺寸过渡期露出的区域）跟随主题。
   * 入参只有两个合法值（亮 `#fafafa` / 暗 `#111113`，主进程侧有白名单校验）；
   * 返回的是**主进程回读的实际生效值**，供探针比对两侧真值。
   */
  windowSetBackgroundColor: async (color: string): Promise<string> => {
    return await ipcRenderer.invoke('window-set-background-color', color);
  },
  onWindowFullscreenChange: (callback: (isFullScreen: boolean) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, isFullScreen: boolean) => callback(isFullScreen);
    ipcRenderer.on('window-fullscreen-state', handler);
    return () => {
      ipcRenderer.off('window-fullscreen-state', handler);
    };
  },
  onLibraryUpdated: (callback: (payload: LibraryUpdatedPayload) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, payload: LibraryUpdatedPayload) => callback(payload);
    ipcRenderer.on('library-index-updated', handler);
    return () => {
      ipcRenderer.off('library-index-updated', handler);
    };
  },
  getLibraryRevision: async (): Promise<number> => {
    return await ipcRenderer.invoke('library-revision');
  }
};

contextBridge.exposeInMainWorld('okashi', api);
