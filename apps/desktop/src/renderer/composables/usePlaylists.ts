import { ref, onMounted } from 'vue';
import type { Playlist } from '../types/ui.js';
import { MOCK_PLAYLISTS } from '../data/mockData.js';

const PLAYLISTS_STORAGE_KEY = 'okashi:playlists';

export function usePlaylists() {
  const playlists = ref<Playlist[]>([...MOCK_PLAYLISTS]);

  const loadFromStorage = () => {
    try {
      const raw = localStorage.getItem(PLAYLISTS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Playlist[];
        if (Array.isArray(parsed) && parsed.length > 0) {
          playlists.value = parsed;
          return;
        }
      }
    } catch {
      // Ignore malformed storage
    }
    playlists.value = [...MOCK_PLAYLISTS];
  };

  const persistToStorage = () => {
    try {
      localStorage.setItem(PLAYLISTS_STORAGE_KEY, JSON.stringify(playlists.value));
    } catch {
      // Ignore storage write failure
    }
  };

  const createPlaylist = (name: string, description?: string) => {
    const playlist: Playlist = {
      id: `playlist-${Date.now()}`,
      name: name || '未命名播放列表',
      description,
      songIds: [],
      createdAt: Date.now(),
      updatedAt: Date.now()
    };
    playlists.value.unshift(playlist);
    persistToStorage();
    return playlist;
  };

  const deletePlaylist = (id: string) => {
    playlists.value = playlists.value.filter((p) => p.id !== id);
    persistToStorage();
  };

  const addPlaylist = (playlist: Playlist) => {
    playlists.value.unshift(playlist);
    persistToStorage();
  };

  const getPlaylistById = (id: string) => {
    return playlists.value.find((p) => p.id === id);
  };

  onMounted(() => {
    loadFromStorage();
  });

  return {
    playlists,
    createPlaylist,
    deletePlaylist,
    addPlaylist,
    getPlaylistById
  };
}
