import { computed, ref, type Ref } from 'vue';
import type { GojuuonLinePlayPayload, GojuuonLinePlayState } from '@shared/types/gojuuon.js';
import { useShadowReading } from './useShadowReading.js';

interface UseGojuuonLinePlaybackOptions {
  volume: Ref<number>;
  /** 启动单句播放前暂停全局播放器。 */
  pauseMainAudio: () => void;
}

/**
 * 五十音单句播放：第二个影子实例（自有音频 URL，与全局播放器相互独立）。
 *
 * 启动时暂停全局播放；句尾自动停止；结束后全局不自动恢复、不写最近播放。
 * 状态机的输入是歌词行点击载荷（key = `${songId}@${time}`）。
 */
export function useGojuuonLinePlayback(options: UseGojuuonLinePlaybackOptions) {
  const gojuuonAudioUrl = ref('');
  const {
    isShadowPlaying,
    isShadowPaused,
    shadowActiveKey,
    playSingleLine,
    pauseShadowReading,
    resumeShadowReading,
    stopShadowReading
  } = useShadowReading({
    activeAudioUrl: gojuuonAudioUrl,
    volume: options.volume,
    pauseMainAudio: options.pauseMainAudio
  });

  const linePlayState = computed<GojuuonLinePlayState>(() => ({
    activeKey: shadowActiveKey.value,
    isPlaying: isShadowPlaying.value,
    isPaused: isShadowPaused.value
  }));

  // 状态机路由（设计 §3）：同 key 点播放中 = 暂停，点暂停中 = 继续；其余情况切换播放该句
  const playLine = (payload: GojuuonLinePlayPayload) => {
    if (shadowActiveKey.value === payload.key) {
      if (isShadowPaused.value) {
        resumeShadowReading();
      } else {
        pauseShadowReading();
      }
      return;
    }
    gojuuonAudioUrl.value = `http://localhost:3001/api/audio-file?songId=${encodeURIComponent(payload.songId)}`;
    playSingleLine(payload.time, payload.end, payload.key);
  };

  return {
    linePlayState,
    playLine,
    stopGojuuonLine: stopShadowReading
  };
}
