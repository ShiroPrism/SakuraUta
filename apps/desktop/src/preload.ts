import { contextBridge, ipcRenderer } from 'electron';
import type { AnkiCardPayload, AnkiLyricLine, AnkiSubmitResult } from './types/anki.js';

const api = {
  search: async (word: string) => {
    return await ipcRenderer.invoke('search', word);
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
  pickDictionaryDatabaseFile: async () => {
    return await ipcRenderer.invoke('pick-dictionary-database-file');
  },
  ankiGetSongLyrics: async (songId: string): Promise<AnkiLyricLine[]> => {
    return await ipcRenderer.invoke('anki-get-song-lyrics', songId);
  },
  ankiCheckConnect: async (url: string): Promise<boolean> => {
    return await ipcRenderer.invoke('anki-check-connect', url);
  },
  ankiSubmitCard: async (payload: AnkiCardPayload): Promise<AnkiSubmitResult> => {
    return await ipcRenderer.invoke('anki-submit-card', payload);
  }
};

contextBridge.exposeInMainWorld('okashi', api);
