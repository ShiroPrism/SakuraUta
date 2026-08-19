import { ref, onMounted } from 'vue';
import type { RecentlyPlayedItem } from '../types/ui.js';
import { MOCK_RECENTLY_PLAYED } from '../data/mockData.js';

const RECENTLY_PLAYED_STORAGE_KEY = 'okashi:recently-played';
const MAX_RECENTLY_PLAYED = 30;

export function useRecentlyPlayed() {
  const recentlyPlayed = ref<RecentlyPlayedItem[]>([...MOCK_RECENTLY_PLAYED]);

  const loadFromStorage = () => {
    try {
      const raw = localStorage.getItem(RECENTLY_PLAYED_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as RecentlyPlayedItem[];
        if (Array.isArray(parsed) && parsed.length > 0) {
          recentlyPlayed.value = parsed;
          return;
        }
      }
    } catch {
      // Ignore malformed storage
    }
    recentlyPlayed.value = [...MOCK_RECENTLY_PLAYED];
  };

  const persistToStorage = () => {
    try {
      localStorage.setItem(RECENTLY_PLAYED_STORAGE_KEY, JSON.stringify(recentlyPlayed.value));
    } catch {
      // Ignore storage write failure
    }
  };

  const recordRecentlyPlayed = (songId: string, title: string, artist: string, coverUrl?: string) => {
    const existingIndex = recentlyPlayed.value.findIndex((item) => item.songId === songId);
    if (existingIndex !== -1) {
      recentlyPlayed.value.splice(existingIndex, 1);
    }

    recentlyPlayed.value.unshift({
      songId,
      title,
      artist,
      coverUrl,
      playedAt: Date.now()
    });

    if (recentlyPlayed.value.length > MAX_RECENTLY_PLAYED) {
      recentlyPlayed.value = recentlyPlayed.value.slice(0, MAX_RECENTLY_PLAYED);
    }

    persistToStorage();
  };

  const clearRecentlyPlayed = () => {
    recentlyPlayed.value = [];
    persistToStorage();
  };

  onMounted(() => {
    loadFromStorage();
  });

  return {
    recentlyPlayed,
    recordRecentlyPlayed,
    clearRecentlyPlayed
  };
}
