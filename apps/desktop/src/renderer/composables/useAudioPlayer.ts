import { ref, type Ref } from 'vue';
import type { SearchHitItem as SearchHit } from '@shared/types/search.js';
import { getSongAudioUrl } from '../utils/audioUrl.js';

interface UseAudioPlayerOptions {
  // The player only reads queue entries; the readonly ref keeps this option
  // covariant so callers can pass queues of narrower entry types (e.g. QueueEntry).
  playbackQueue: Readonly<Ref<SearchHit[]>>;
  /**
   * 当前队列游标。**所有权在队列侧**（usePlaybackQueue）：删除队列条目会引起游标平移，
   * 那是队列语义；播放器只读写传入的 ref，不再自己创建。
   */
  currentQueueIndex: Ref<number>;
  /** 确保某首歌的歌词行已加载（按 songId 缓存，重复调用不重复请求）。 */
  ensureSongLines: (songId: string) => Promise<unknown>;
  findQueueIndex: (target: SearchHit) => number;
  getEffectiveLyricTime: (lineTime: number) => number;
  onBeforeSwitchSong: () => void;
  setError: (message: string) => void;
  clearError: () => void;
}

export function useAudioPlayer(options: UseAudioPlayerOptions) {
  const audioPlayer = ref<HTMLAudioElement | null>(null);
  const activeAudioUrl = ref('');
  const playingSongId = ref('');
  const currentPlayTime = ref(0);
  const duration = ref(0);
  const isPlaying = ref(false);
  const currentPlayingHit = ref<SearchHit | null>(null);
  const volume = ref(0.2);
  const playbackRate = ref(1);

  const ensureAudioReady = async (audio: HTMLAudioElement) => {
    if (audio.readyState >= 1) {
      return;
    }

    await new Promise<void>((resolve, reject) => {
      const onLoadedMetadata = () => {
        cleanup();
        resolve();
      };

      const onError = () => {
        cleanup();
        reject(new Error('音频加载失败'));
      };

      const cleanup = () => {
        audio.removeEventListener('loadedmetadata', onLoadedMetadata);
        audio.removeEventListener('error', onError);
      };

      audio.addEventListener('loadedmetadata', onLoadedMetadata, { once: true });
      audio.addEventListener('error', onError, { once: true });
    });
  };

  const playResult = async (result: SearchHit) => {
    options.clearError();

    try {
      const resolvedAudioUrl = getSongAudioUrl(result.songId);

      const shouldResetSource = activeAudioUrl.value !== resolvedAudioUrl;
      if (shouldResetSource) {
        activeAudioUrl.value = resolvedAudioUrl;
        playingSongId.value = result.songId;
        options.onBeforeSwitchSong();
        // Fire lyrics fetch in parallel with audio loading — the server
        // can handle both concurrently now that DB connections are cached
        // and metadata is lazily persisted (no repeated parseFile blocking).
        void options.ensureSongLines(result.songId);
      }

      const audio = audioPlayer.value;
      if (!audio) {
        throw new Error('播放器初始化失败');
      }

      if (shouldResetSource) {
        audio.load();
      }

      await ensureAudioReady(audio);
      audio.currentTime = Math.max(0, result.time);
      currentPlayTime.value = audio.currentTime;
      await audio.play();
      currentPlayingHit.value = { ...result };
      options.currentQueueIndex.value = options.findQueueIndex(result);
    } catch (playError) {
      options.setError(`播放失败: ${playError instanceof Error ? playError.message : '未知错误'}`);
    }
  };

  const playPrevious = async () => {
    if (options.currentQueueIndex.value <= 0) {
      return;
    }

    const targetIndex = options.currentQueueIndex.value - 1;
    const target = options.playbackQueue.value[targetIndex];
    if (!target) {
      return;
    }
    await playResult(target);
  };

  const playNext = async () => {
    const targetIndex = options.currentQueueIndex.value + 1;
    const target = options.playbackQueue.value[targetIndex];
    if (!target) {
      return;
    }
    await playResult(target);
  };

  const onLyricLineClick = async (targetTime: number) => {
    const audio = audioPlayer.value;
    if (!audio || !activeAudioUrl.value) {
      return;
    }

    audio.currentTime = options.getEffectiveLyricTime(targetTime);
    currentPlayTime.value = audio.currentTime;
    if (audio.paused) {
      await audio.play();
    }
  };

  const togglePlay = async () => {
    const audio = audioPlayer.value;
    if (!audio || !activeAudioUrl.value) {
      return;
    }

    if (audio.paused) {
      await audio.play();
      return;
    }
    audio.pause();
  };

  const onSeek = (event: Event) => {
    const audio = audioPlayer.value;
    if (!audio) {
      return;
    }
    const target = event.target as HTMLInputElement;
    audio.currentTime = Number(target.value);
    currentPlayTime.value = audio.currentTime;
  };

  const onVolumeChange = (event: Event) => {
    const audio = audioPlayer.value;
    const target = event.target as HTMLInputElement;
    const value = Number(target.value);
    volume.value = Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : volume.value;
    if (audio) {
      audio.volume = volume.value;
    }
  };

  const onPlaybackRateChange = (event: Event) => {
    const audio = audioPlayer.value;
    const target = event.target as HTMLInputElement;
    const value = Number(target.value);
    playbackRate.value = Number.isFinite(value) ? Math.min(2.0, Math.max(0.5, value)) : playbackRate.value;
    if (audio) {
      audio.playbackRate = playbackRate.value;
    }
  };

  const setVolume = (value: number) => {
    const audio = audioPlayer.value;
    volume.value = Math.min(1, Math.max(0, value));
    if (audio) {
      audio.volume = volume.value;
    }
  };

  const setPlaybackRate = (value: number) => {
    const audio = audioPlayer.value;
    playbackRate.value = Math.min(2.0, Math.max(0.5, Math.round(value * 10) / 10));
    if (audio) {
      audio.playbackRate = playbackRate.value;
    }
  };

  const handleAudioTimeUpdate = () => {
    if (!audioPlayer.value) {
      return;
    }
    currentPlayTime.value = audioPlayer.value.currentTime;
  };

  const handleLoadedMetadata = () => {
    if (!audioPlayer.value) {
      duration.value = 0;
      return;
    }
    duration.value = audioPlayer.value.duration ?? 0;
    audioPlayer.value.volume = volume.value;
    audioPlayer.value.playbackRate = playbackRate.value;

    // Write duration back to the DB so the song list sort/display uses it
    // without re-parsing the audio file — see ADR-004.
    const songId = playingSongId.value;
    const dur = duration.value;
    if (songId && dur > 0) {
      fetch('http://localhost:3001/api/song-duration', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ songId, durationSec: dur })
      }).catch(() => {
        // Fire-and-forget — best-effort cache write.
      });
    }
  };

  return {
    audioPlayer,
    activeAudioUrl,
    playingSongId,
    currentPlayTime,
    duration,
    isPlaying,
    currentQueueIndex: options.currentQueueIndex,
    currentPlayingHit,
    volume,
    playbackRate,
    playResult,
    playPrevious,
    playNext,
    onLyricLineClick,
    togglePlay,
    onSeek,
    onVolumeChange,
    onPlaybackRateChange,
    setVolume,
    setPlaybackRate,
    handleAudioTimeUpdate,
    handleLoadedMetadata
  };
}
