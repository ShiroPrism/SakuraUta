import { ref, computed, onMounted } from 'vue';

export interface SongMeta {
  songId: string;
  title: string;
  artist: string;
  album: string;
  hasCover: boolean;
  fileSize: number;
  modifiedAt: number;
  duration: number;
}

interface SongListItem {
  songId: string;
  audioPath: string;
  fileSize?: number;
  modifiedAt?: number;
  duration?: number;
}

// Parse basic info from songId (format: "Artist - Title")
function parseSongId(songId: string): { title: string; artist: string } {
  const parts = songId.split(' - ');
  if (parts.length >= 2) {
    return {
      artist: parts[0] || 'Unknown Artist',
      title: parts.slice(1).join(' - ')
    };
  }
  return {
    artist: 'Unknown Artist',
    title: songId
  };
}

export function useSongList() {
  const songs = ref<SongMeta[]>([]);
  const isLoading = ref(false);
  const error = ref('');

  const songCount = computed(() => songs.value.length);

  const fetchSongs = async () => {
    isLoading.value = true;
    error.value = '';

    try {
      const res = await fetch('http://localhost:3001/api/songs');
      if (!res.ok) {
        throw new Error('Failed to fetch songs');
      }

      const data = await res.json() as { songs: SongListItem[] };
      
      // Immediately populate list with parsed songId info (no API calls needed)
      songs.value = data.songs.map((item) => {
        const { title, artist } = parseSongId(item.songId);
        return {
          songId: item.songId,
          title,
          artist,
          album: '',
          hasCover: true, // Assume has cover, let img onError handle missing
          fileSize: Number(item.fileSize ?? 0),
          modifiedAt: Number(item.modifiedAt ?? 0),
          duration: Number(item.duration ?? 0)
        };
      });
    } catch (err) {
      error.value = err instanceof Error ? err.message : '加载歌曲列表失败';
    } finally {
      isLoading.value = false;
    }
  };

  const refreshSongs = () => {
    return fetchSongs();
  };

  onMounted(() => {
    fetchSongs();
  });

  return {
    songs,
    songCount,
    isLoading,
    error,
    fetchSongs,
    refreshSongs
  };
}
