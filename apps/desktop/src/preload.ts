import { contextBridge, ipcRenderer } from 'electron';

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
  }
};

contextBridge.exposeInMainWorld('okashi', api);

declare global {
  interface Window {
    okashi: typeof api;
  }
}
