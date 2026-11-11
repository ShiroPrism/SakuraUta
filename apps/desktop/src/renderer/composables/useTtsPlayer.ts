import { ref, watch, type Ref } from 'vue';

import type { TtsSpeakKind, TtsStatus } from '@shared/types/tts.js';
import { API_BASE } from '../utils/apiBase.js';
import { apiGet } from '../utils/apiClient.js';

export interface UseTtsPlayerOptions {
  /**
   * 全局输出设置的音量（ADR-0031）：注入 `useAudioPlayer` 那**同一份 ref**，
   * TTS 只是被它扇出的又一个媒体实例，**不自持第二份音量状态**。
   */
  volume: Ref<number>;
  /**
   * 插曲原语（ADR-0034）：TTS 朗读是插曲机制的第二个触发源（消费者，**不是第五条 lane**）。
   * 起播前对「正在响的一路」`beginInterlude`；播完 / 停止 / 失败后 `endInterlude`；
   * 上下文消失（切歌 / 关面板 / 切左栏页签）时 `abandonInterlude`（停掉朗读且不恢复）。
   */
  beginInterlude: () => void;
  endInterlude: () => void;
  abandonInterlude: () => void;
}

// ── 模块级单例 ────────────────────────────────────────────────────────────────
// 朗读按钮散在多个组件（释义弹窗 / 分词面板当前行卡片），它们共读同一份播放状态，
// 与 useWindowControls 的「两栏共读一份」同构：状态归模块，装配（音量 + 插曲回调）
// 归组合根一次注入（「装配一次、不覆盖」，与 useVideoPlayer 的 playbackOptions 同规则）。
const playingKey = ref('');
/** 合成中的 key（loading 态）：首次合成实测 ~4.8s 冷载 / 热态 ~1.7s，必须可见。 */
const synthesizingKey = ref('');
/** 当前引擎离线（VOICEVOX 没启动 / 端口不通，或 edge-tts 在线端点不可达）：按钮置灰的判据。刷新时机 = 弹窗/面板挂载、speak 结果、设置页「检测」与切换引擎后。 */
const engineOffline = ref(false);

let ttsAudio: HTMLAudioElement | null = null;
let objectUrl: string | null = null;
let activeController: AbortController | null = null;
/**
 * 播放请求世代号（与 useAudioPlayer.playGeneration / useShadowReading.playbackGeneration 同形）：
 * fetch 合成与 `play()` 都是挂起点，之后每一次写状态前都必须确认自己没被更新的请求取代。
 */
let playbackGeneration = 0;
let assembled: UseTtsPlayerOptions | null = null;

/** 清掉当前朗读（在飞请求 abort、元素静音、objectURL 回收），不触碰插曲记录。 */
const clearCurrent = (): void => {
  playingKey.value = '';
  synthesizingKey.value = '';

  const controller = activeController;
  activeController = null;
  controller?.abort();

  if (ttsAudio) {
    ttsAudio.pause();
    ttsAudio.removeAttribute('src');
    // 显式 load() 让元素真正卸掉旧资源（只 removeAttribute 不会触发卸载）。
    ttsAudio.load();
  }
  if (objectUrl) {
    URL.revokeObjectURL(objectUrl);
    objectUrl = null;
  }
};

/**
 * 懒建 `<audio>`：模块 import 不产生副作用（renderer 单测在 Node 下跑，没有 Audio 构造器）。
 * ended / error 都以「playingKey 还在」为守卫 —— clearCurrent 先清 key 再动元素，
 * 所以停止/切换触发的元素事件不会二次收尾插曲。
 */
const ensureAudio = (): HTMLAudioElement => {
  if (ttsAudio) {
    return ttsAudio;
  }
  const element = new Audio();
  const finishInterlude = (): void => {
    if (!playingKey.value) {
      return;
    }
    clearCurrent();
    assembled?.endInterlude();
  };
  element.addEventListener('ended', finishInterlude);
  element.addEventListener('error', finishInterlude);
  ttsAudio = element;
  return element;
};

/**
 * 朗读一段文本。
 *
 * - 同 key 再点 = 停止（含合成中）：结束本次插曲，恢复被暂停的那一路；
 * - 异 key = 立即切换：放弃旧请求。旧插曲**不在这里收尾** —— 紧接着的 `beginInterlude`
 *   在插曲进行中是无操作（ADR-0034），被暂停的那一路保持暂停，等新一段播完统一恢复；
 * - 失败（含引擎离线 503）= 本次插曲结束：恢复被暂停的那一路。
 */
const speak = async (text: string, key: string, kind: TtsSpeakKind): Promise<void> => {
  const trimmed = text.trim();
  if (!assembled || !trimmed || !key) {
    return;
  }

  if (playingKey.value === key || synthesizingKey.value === key) {
    stop();
    return;
  }

  const generation = (playbackGeneration += 1);
  clearCurrent();
  assembled.beginInterlude();

  synthesizingKey.value = key;
  const controller = new AbortController();
  activeController = controller;

  try {
    // **媒体字节例外**（登记在 `utils/apiClient.ts` 头部清单）：响应体是音频 blob，还要带
    // AbortController 与 generation 守卫 —— apiClient 是纯 JSON 契约，结构上承接不了，
    // 刻意保留裸 fetch。但基址仍取自 `utils/apiBase.ts`：基址只允许有一份真相。
    const response = await fetch(`${API_BASE}/api/tts/speak`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: trimmed, kind }),
      signal: controller.signal
    });
    if (generation !== playbackGeneration) {
      return;
    }

    if (!response.ok) {
      // 503 = 当前引擎离线（VOICEVOX 未启动 / 端口不通，或 edge-tts 端点不可达；可恢复，UI 据此置灰）；
      // 错误正文是 `{ error, code }`。
      if (response.status === 503) {
        engineOffline.value = true;
      }
      const payload = (await response.json().catch(() => null)) as { error?: string } | null;
      throw new Error(payload?.error ?? `HTTP ${response.status}`);
    }

    const blob = await response.blob();
    if (generation !== playbackGeneration) {
      return;
    }

    engineOffline.value = false;
    objectUrl = URL.createObjectURL(blob);
    const element = ensureAudio();
    element.src = objectUrl;
    synthesizingKey.value = '';
    playingKey.value = key;
    await element.play();
    // 起播成功后不再写状态：ended/error 事件负责收尾。
  } catch (speakError) {
    // 被更新的请求取代（切 key / 停止 / abandon）时静默退出：那次打断是我们自己造成的。
    if (generation !== playbackGeneration) {
      return;
    }
    if ((speakError as { name?: string } | null | undefined)?.name === 'AbortError') {
      return;
    }
    clearCurrent();
    assembled.endInterlude();
  }
};

/** 停止当前朗读（同 key 再点的语义）：结束本次插曲并恢复被暂停的那一路。 */
const stop = (): void => {
  if (!playingKey.value && !synthesizingKey.value) {
    return;
  }
  playbackGeneration += 1;
  clearCurrent();
  assembled?.endInterlude();
};

/** 只停指定 key 的朗读（组件卸载时收尾自己发起的那段，不误伤别的入口）。 */
const stopKey = (key: string): void => {
  if (key && (playingKey.value === key || synthesizingKey.value === key)) {
    stop();
  }
};

/**
 * 上下文消失（切歌 / 关面板 / 切左栏页签）：停掉朗读且**不恢复**（ADR-0034 的 dismiss 语义）。
 * 没有朗读在进行时是无操作 —— 插曲记录可能属于弹窗（词卡）那条触发源，别替它收尾。
 */
const abandon = (): void => {
  if (!playingKey.value && !synthesizingKey.value) {
    return;
  }
  playbackGeneration += 1;
  clearCurrent();
  assembled?.abandonInterlude();
};

/** 刷新引擎在线状态（按钮置灰判据）。失败一律按离线处理 —— 按钮宁可置灰也不假装可用。 */
const refreshEngineState = async (): Promise<void> => {
  try {
    const status = await apiGet<TtsStatus>('/api/tts/status', '读取引擎状态');
    engineOffline.value = status.state !== 'online';
  } catch {
    // 收敛前非 2xx 与网络失败都归到「一律按离线处理」，语义不变。
    engineOffline.value = true;
  }
};

/**
 * TTS 朗读播放器（模块级单例）。
 *
 * 组合根调用一次 `useTtsPlayer(options)` 完成装配（音量注入 + 插曲回调）；
 * 组件侧无参调用只拿共享状态（`playingKey` / `synthesizingKey` / `engineOffline`）与动作。
 */
export function useTtsPlayer(options?: UseTtsPlayerOptions) {
  if (options && !assembled) {
    assembled = options;
    // 音量实时跟随（ADR-0031 的扇出落点）：与影子实例的 `watch(volume, …, { immediate: true })` 同形。
    watch(
      options.volume,
      (value) => {
        ensureAudio().volume = Math.min(1, Math.max(0, value));
      },
      { immediate: true }
    );
  }

  return {
    playingKey,
    synthesizingKey,
    engineOffline,
    speak,
    stop,
    stopKey,
    abandon,
    refreshEngineState
  };
}
