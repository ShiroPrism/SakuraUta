import { computed, type Ref } from 'vue';
import type { GojuuonLinePlayPayload, GojuuonLinePlayState } from '@shared/types/gojuuon.js';
import { useShadowReading } from './useShadowReading.js';
import { getSongAudioUrl } from '../utils/audioUrl.js';

interface UseGojuuonLinePlaybackOptions {
  volume: Ref<number>;
  /** 启动单句播放前暂停全局播放器。 */
  pauseMainAudio: () => void;
  /** 启动单句播放前让另一个影子实例（搜索/歌词面板的单句播放）静默。 */
  stopOtherPlayback?: () => void;
}

/**
 * 五十音单句播放：第二个影子实例（按载荷里的 songId 取音频，与全局播放器相互独立）。
 *
 * 启动时暂停全局播放；句尾自动停止；结束后全局不自动恢复、不写最近播放。
 * 状态机的输入是歌词行点击载荷（key = `${songId}@${time}`）。
 */
export function useGojuuonLinePlayback(options: UseGojuuonLinePlaybackOptions) {
  const {
    isShadowPlaying,
    isShadowPaused,
    shadowActiveKey,
    playSingleLine,
    pauseShadowReading,
    resumeShadowReading,
    stopShadowReading
  } = useShadowReading({
    resolveAudioUrl: getSongAudioUrl,
    volume: options.volume,
    pauseMainAudio: options.pauseMainAudio,
    stopOtherPlayback: options.stopOtherPlayback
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
    playSingleLine(payload.time, payload.end, payload.key, payload.songId);
  };

  return {
    linePlayState,
    playLine,
    stopGojuuonLine: stopShadowReading,
    // 以领域名转出影子的暂停/恢复，使它成为与主 audio / 影子一 / 视频平级的第四路
    // （`usePlaybackInterlude` 的 lane 按这组形状取用，ADR-0034）。
    pauseGojuuonLine: pauseShadowReading,
    resumeGojuuonLine: resumeShadowReading
  };
}
