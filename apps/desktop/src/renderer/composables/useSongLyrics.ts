import { ref } from 'vue';
import type { SongLine } from '../types/media.js';

/**
 * 当前歌曲的歌词行（`/api/song-lines`）。
 *
 * 切歌时由播放器（useAudioPlayer 的 onBeforeSwitchSong 之后）并行拉取，行数据供
 * 时间轴（useLyricsTimeline）与分词同步（useTokenization）共同消费，故独立成模块：
 * 谁都不拥有它、谁都要读它。
 */
export function useSongLyrics() {
  const songLines = ref<SongLine[]>([]);

  const fetchSongLines = async (songId: string) => {
    const response = await fetch(`http://localhost:3001/api/song-lines?songId=${encodeURIComponent(songId)}`);
    if (!response.ok) {
      throw new Error('加载歌词时间轴失败');
    }
    const payload = (await response.json()) as { lines?: SongLine[] };
    songLines.value = payload.lines ?? [];
  };

  return {
    songLines,
    fetchSongLines
  };
}
