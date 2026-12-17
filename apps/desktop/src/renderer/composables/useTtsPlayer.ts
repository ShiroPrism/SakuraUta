import { ref, watch, type Ref } from 'vue';

import {
  TTS_MAX_SPEAK_TEXT_LENGTH,
  TTS_LANGUAGES,
  type TtsLanguage,
  type TtsSpeakKind,
  type TtsStatus
} from '@shared/types/tts.js';
import { t } from '../i18n/index.js';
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

/** 朗读队列的一行：`lineKey` 是行身份（高亮 / 按钮态），相邻行必须不同。 */
export interface TtsSpeechLine {
  /** 合成文本 = 行原文；调用方只需保证去空白后非空（空行由队列跳过）。 */
  text: string;
  lineKey: string;
}

interface QueueSegment {
  /** 段 key = `${lineKey}#${chunkIndex}`；单行未切块时是 `#0`。 */
  key: string;
  lineKey: string;
  /** 行序号（0 基，只数可朗读行）：同行的切块共享它。 */
  lineIndex: number;
  text: string;
}

// ── 模块级单例 ────────────────────────────────────────────────────────────────
// 朗读按钮散在多个组件（释义弹窗 / 分词面板当前行卡片 / 歌词元信息 / 分词调试页），
// 它们共读同一份播放状态，与 useWindowControls 的「两栏共读一份」同构：
// 状态归模块，装配（音量 + 插曲回调）归组合根一次注入（「装配一次、不覆盖」，与
// useVideoPlayer 的 playbackOptions 同规则）。
const playingKey = ref('');
/** 合成中的 key（loading 态）：首次合成实测 ~4.8s 冷载 / 热态 ~1.7s，必须可见。 */
const synthesizingKey = ref('');
/** 当前正在合成/播放的**行**（单行朗读时 = 段 key）：队列切块时同一行共享它。 */
const activeLineKey = ref('');
/**
 * 按语言的引擎离线状态：日语 VOICEVOX 离线不能把英语 edge 按钮一起置灰，反之亦然。
 * 按钮用 `isEngineOffline(lang)` 取自己那一格。
 */
const engineOfflineByLanguage = ref<Record<TtsLanguage, boolean>>({ ja: false, en: false, zh: false, ko: false });
/** 朗读队列（ADR-0037 决策 7）：逐句顺序 + 下一句预取；同一时刻只允许一条队列。 */
const isQueueActive = ref(false);
const activeQueueKey = ref('');
/** 队列进度：当前读到第几行（1 基）/ 可朗读总行数（空行不计）。 */
const queueCurrent = ref(0);
const queueTotal = ref(0);

let ttsAudio: HTMLAudioElement | null = null;
let objectUrl: string | null = null;
let activeController: AbortController | null = null;
/**
 * 播放请求世代号（与 useAudioPlayer.playGeneration / useShadowReading.playbackGeneration 同形）：
 * fetch 合成与 `play()` 都是挂起点，之后每一次写状态前都必须确认自己没被更新的请求取代。
 */
let playbackGeneration = 0;
let assembled: UseTtsPlayerOptions | null = null;

// 队列运行态（不放进 ref：界面只消费上面的进度与行身份）。
let queueSegments: QueueSegment[] = [];
let queueIndex = 0;
let queueKind: TtsSpeakKind = 'line';
/** 队列的语言在创建时固定：一行歌词只用一个语言的声音。 */
let queueLanguage: TtsLanguage = 'ja';
/** 预取深度 1：单槽 blob；播放第 i 段时预取第 i+1 段。 */
let prefetched: { key: string; blob: Blob } | null = null;
let prefetchController: AbortController | null = null;
/** 在飞的预取任务：轮到该段时直接 await，避免同一段合成两次。 */
let prefetchTask: { key: string; promise: Promise<Blob | null> } | null = null;

/** 清空队列运行态（不碰音频元素与插曲记录）。 */
const resetQueue = (): void => {
  isQueueActive.value = false;
  activeQueueKey.value = '';
  queueSegments = [];
  queueIndex = 0;
  queueCurrent.value = 0;
  queueTotal.value = 0;
  prefetched = null;
  prefetchTask = null;
  const controller = prefetchController;
  prefetchController = null;
  controller?.abort();
};

const revokeObjectUrl = (): void => {
  if (objectUrl) {
    URL.revokeObjectURL(objectUrl);
    objectUrl = null;
  }
};

/** 清掉当前朗读（在飞请求 abort、元素静音、objectURL 回收、队列清空），不触碰插曲记录。 */
const clearCurrent = (): void => {
  playingKey.value = '';
  synthesizingKey.value = '';
  activeLineKey.value = '';
  resetQueue();

  const controller = activeController;
  activeController = null;
  controller?.abort();

  if (ttsAudio) {
    ttsAudio.pause();
    ttsAudio.removeAttribute('src');
    // 显式 load() 让元素真正卸掉旧资源（只 removeAttribute 不会触发卸载）。
    ttsAudio.load();
  }
  revokeObjectUrl();
};

/**
 * 懒建 `<audio>`：模块 import 不产生副作用（renderer 单测在 Node 下跑，没有 Audio 构造器）。
 * ended / error 都以「playingKey 还在」为守卫 —— clearCurrent 先清 key 再动元素，
 * 所以停止/切换触发的元素事件不会二次收尾插曲。
 * 队列播放时由 ended 推进下一段，最后一段播完才收尾插曲。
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
  element.addEventListener('ended', () => {
    if (isQueueActive.value) {
      advanceQueue();
      return;
    }
    finishInterlude();
  });
  element.addEventListener('error', () => {
    if (isQueueActive.value) {
      failQueue();
      return;
    }
    finishInterlude();
  });
  ttsAudio = element;
  return element;
};

/**
 * 合成一段文本并返回音频字节。
 *
 * **媒体字节例外**（登记在 `utils/apiClient.ts` 头部清单）：响应体是音频 blob，还要带
 * AbortController 与 generation 守卫 —— apiClient 是纯 JSON 契约，结构上承接不了，
 * 刻意保留裸 fetch。但基址仍取自 `utils/apiBase.ts`：基址只允许有一份真相。
 */
const requestSpeech = async (
  text: string,
  kind: TtsSpeakKind,
  lang: TtsLanguage,
  signal?: AbortSignal,
  purpose?: 'anki-word'
): Promise<Blob> => {
  const response = await fetch(`${API_BASE}/api/tts/speak`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ lang, text, kind, ...(purpose ? { purpose } : {}) }),
    signal
  });
  if (!response.ok) {
    // 503 = 该语言当前引擎离线（VOICEVOX 未启动 / 端口不通，或 edge-tts 端点不可达；可恢复）；
    // 错误正文是 `{ error, code }`。
    if (response.status === 503) {
      engineOfflineByLanguage.value = { ...engineOfflineByLanguage.value, [lang]: true };
    }
    const payload = (await response.json().catch(() => null)) as { error?: string; code?: string } | null;
    throw Object.assign(new Error(payload?.error ?? `HTTP ${response.status}`), { code: payload?.code });
  }
  engineOfflineByLanguage.value = { ...engineOfflineByLanguage.value, [lang]: false };
  return response.blob();
};

/** 切块优先断在这些字符之后（避免把词切成两半）。 */
const SPEECH_BREAK_CHARS = new Set([
  '、',
  '。',
  '，',
  '．',
  '！',
  '？',
  '!',
  '?',
  '…',
  '・',
  '：',
  '；',
  ':',
  ';',
  '」',
  '』',
  '）',
  ')',
  ' ',
  '\n',
  '\t'
]);

/**
 * 按单次合成上限切块（ADR-0037 决策 7）：超长单行在内部拆成多段连续朗读，
 * 界面仍视为同一行。纯函数，供队列与单测复用。
 */
export const splitSpeechText = (text: string): string[] => {
  if (text.length <= TTS_MAX_SPEAK_TEXT_LENGTH) {
    return [text];
  }

  const chunks: string[] = [];
  let rest = text;
  const minCut = TTS_MAX_SPEAK_TEXT_LENGTH - 60;

  while (rest.length > TTS_MAX_SPEAK_TEXT_LENGTH) {
    let cut = TTS_MAX_SPEAK_TEXT_LENGTH;
    for (let i = TTS_MAX_SPEAK_TEXT_LENGTH; i > minCut; i -= 1) {
      if (SPEECH_BREAK_CHARS.has(rest[i - 1] ?? '')) {
        cut = i;
        break;
      }
    }
    const piece = rest.slice(0, cut).trim();
    if (piece) {
      chunks.push(piece);
    }
    rest = rest.slice(cut).trimStart();
  }

  const tail = rest.trim();
  if (tail) {
    chunks.push(tail);
  }
  return chunks.length > 0 ? chunks : [text];
};

/**
 * 朗读一段文本。
 *
 * - 同 key 再点 = 停止（含合成中）：结束本次插曲，恢复被暂停的那一路；
 * - 异 key = 立即切换：放弃旧请求（含队列）。旧插曲**不在这里收尾** —— 紧接着的
 *   `beginInterlude` 在插曲进行中是无操作（ADR-0034），被暂停的那一路保持暂停，
 *   等新一段播完统一恢复；
 * - 失败（含引擎离线 503）= 本次插曲结束：恢复被暂停的那一路。
 */
const speak = async (
  text: string,
  key: string,
  kind: TtsSpeakKind,
  lang: TtsLanguage,
  options?: { purpose?: 'anki-word'; onError?: (code: string | undefined) => void }
): Promise<void> => {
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

  activeLineKey.value = key;
  synthesizingKey.value = key;
  const controller = new AbortController();
  activeController = controller;

  try {
    const blob = await requestSpeech(trimmed, kind, lang, controller.signal, options?.purpose);
    if (generation !== playbackGeneration) {
      return;
    }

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
    const code = (speakError as { code?: unknown } | null)?.code;
    options?.onError?.(typeof code === 'string' ? code : undefined);
  }
};

/** 预取下一段；失败不打断队列（轮到该段时再取一次，失败才按真正的失败收尾）。 */
const prefetchSegment = async (segment: QueueSegment, generation: number, lang: TtsLanguage): Promise<void> => {
  prefetchController?.abort();
  const controller = new AbortController();
  prefetchController = controller;
  prefetched = null;

  const promise = requestSpeech(segment.text, queueKind, lang, controller.signal).catch(() => null);
  prefetchTask = { key: segment.key, promise };

  try {
    const blob = await promise;
    if (generation !== playbackGeneration || !isQueueActive.value || !blob) {
      return;
    }
    prefetched = { key: segment.key, blob };
  } finally {
    // 只清自己：期间可能已开始下一段的预取。
    if (prefetchTask?.promise === promise) {
      prefetchTask = null;
    }
  }
};

/** 队列失败收尾：停掉朗读并恢复被插曲暂停的那一路（与单片失败同语义）。 */
const failQueue = (): void => {
  playbackGeneration += 1;
  clearCurrent();
  assembled?.endInterlude();
};

/** 播完一段：推进到下一段；最后一段结束才收尾插曲。 */
const advanceQueue = (): void => {
  if (!isQueueActive.value) {
    return;
  }
  queueIndex += 1;
  if (queueIndex >= queueSegments.length) {
    playbackGeneration += 1;
    clearCurrent();
    assembled?.endInterlude();
    return;
  }
  void playQueueSegment(playbackGeneration);
};

/** 播放队列的第 `queueIndex` 段（合成命中预取则直接播）。 */
async function playQueueSegment(generation: number): Promise<void> {
  if (generation !== playbackGeneration || !isQueueActive.value) {
    return;
  }
  const segment = queueSegments[queueIndex];
  if (!segment) {
    failQueue();
    return;
  }

  queueCurrent.value = segment.lineIndex + 1;
  activeLineKey.value = segment.lineKey;
  synthesizingKey.value = segment.key;
  playingKey.value = '';

  const controller = new AbortController();
  activeController = controller;

  try {
    let blob: Blob | null = null;
    if (prefetched?.key === segment.key) {
      blob = prefetched.blob;
      prefetched = null;
    } else if (prefetchTask?.key === segment.key) {
      // 预取还在飞：等它，避免同一段同时发两次合成请求。
      blob = await prefetchTask.promise;
      if (generation !== playbackGeneration || !isQueueActive.value) {
        return;
      }
      if (prefetched?.key === segment.key) {
        blob = blob ?? prefetched.blob;
        prefetched = null;
      }
    }
    if (!blob) {
      blob = await requestSpeech(segment.text, queueKind, queueLanguage, controller.signal);
    }
    if (generation !== playbackGeneration || !isQueueActive.value) {
      return;
    }

    revokeObjectUrl();
    objectUrl = URL.createObjectURL(blob);
    const element = ensureAudio();
    element.src = objectUrl;
    synthesizingKey.value = '';
    playingKey.value = segment.key;

    // 边播边合成下一段：首段之后的等待被当前段的播放时间遮住。
    const next = queueSegments[queueIndex + 1];
    if (next) {
      void prefetchSegment(next, generation, queueLanguage);
    }

    await element.play();
  } catch (playError) {
    if (generation !== playbackGeneration) {
      return;
    }
    if ((playError as { name?: string } | null | undefined)?.name === 'AbortError') {
      return;
    }
    failQueue();
  }
}

/**
 * 朗读一组行（朗读队列）：按传入顺序逐行、逐块连续播放。
 *
 * - 同 `queueKey` 再点 = 停止；异 `queueKey` = 立即切换（旧队列放弃）；
 * - 空文本行跳过（调用方无需预过滤）；单行超过合成上限时内部切块；
 * - 队列不循环、不暂停、不续播（ADR-0037 决策 7）。
 */
const speakLines = async (
  lines: TtsSpeechLine[],
  kind: TtsSpeakKind,
  queueKey: string,
  lang: TtsLanguage
): Promise<void> => {
  if (!assembled || !queueKey) {
    return;
  }

  if (isQueueActive.value && activeQueueKey.value === queueKey) {
    stop();
    return;
  }

  const segments: QueueSegment[] = [];
  let lineOrdinal = -1;
  for (const line of lines) {
    const text = line.text.trim();
    if (!line.lineKey || !text) {
      continue;
    }
    lineOrdinal += 1;
    splitSpeechText(text).forEach((chunk, chunkIndex) => {
      segments.push({
        key: `${line.lineKey}#${chunkIndex}`,
        lineKey: line.lineKey,
        lineIndex: lineOrdinal,
        text: chunk
      });
    });
  }
  if (segments.length === 0) {
    return;
  }

  const generation = (playbackGeneration += 1);
  clearCurrent();
  assembled.beginInterlude();

  isQueueActive.value = true;
  activeQueueKey.value = queueKey;
  queueKind = kind;
  queueLanguage = lang;
  queueSegments = segments;
  queueIndex = 0;
  queueTotal.value = lineOrdinal + 1;
  queueCurrent.value = 1;

  await playQueueSegment(generation);
};

/** 停止当前朗读（同 key 再点的语义）：结束本次插曲并恢复被暂停的那一路。 */
const stop = (): void => {
  if (!playingKey.value && !synthesizingKey.value && !isQueueActive.value) {
    return;
  }
  playbackGeneration += 1;
  clearCurrent();
  assembled?.endInterlude();
};

/** 只停指定 key 的朗读（组件卸载时收尾自己发起的那段，不误伤别的入口）。 */
const stopKey = (key: string): void => {
  if (key && (playingKey.value === key || synthesizingKey.value === key || activeLineKey.value === key)) {
    stop();
  }
};

/** 只停朗读队列：没有队列在进行时是无操作（不误伤单行朗读）。 */
const stopQueue = (): void => {
  if (!isQueueActive.value) {
    return;
  }
  stop();
};

/**
 * 上下文消失（切歌 / 关面板 / 切左栏页签）：停掉朗读且**不恢复**（ADR-0034 的 dismiss 语义）。
 * 没有朗读在进行时是无操作 —— 插曲记录可能属于弹窗（词卡）那条触发源，别替它收尾。
 */
const abandon = (): void => {
  if (!playingKey.value && !synthesizingKey.value && !isQueueActive.value) {
    return;
  }
  playbackGeneration += 1;
  clearCurrent();
  assembled?.abandonInterlude();
};

/**
 * 刷新引擎在线状态（按钮置灰判据）。失败一律按离线处理 —— 按钮宁可置灰也不假装可用。
 * 传入语言只刷新该语言；不传则两种语言都刷新（面板不知道当前行语言时使用）。
 */
const refreshEngineState = async (lang?: TtsLanguage): Promise<void> => {
  const languages: TtsLanguage[] = lang ? [lang] : [...TTS_LANGUAGES];
  await Promise.all(
    languages.map(async (language) => {
      try {
        const status = await apiGet<TtsStatus>(`/api/tts/status?lang=${language}`, t('tts.loadStatusRequest'));
        engineOfflineByLanguage.value = {
          ...engineOfflineByLanguage.value,
          [language]: status.state !== 'online'
        };
      } catch {
        // 非 2xx 与网络失败都归到「一律按离线处理」，语义不变。
        engineOfflineByLanguage.value = { ...engineOfflineByLanguage.value, [language]: true };
      }
    })
  );
};

const isEngineOffline = (lang: TtsLanguage): boolean => engineOfflineByLanguage.value[lang];

/**
 * TTS 朗读播放器（模块级单例）。
 *
 * 组合根调用一次 `useTtsPlayer(options)` 完成装配（音量注入 + 插曲回调）；
 * 组件侧无参调用只拿共享状态与动作。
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
    activeLineKey,
    engineOfflineByLanguage,
    isEngineOffline,
    isQueueActive,
    activeQueueKey,
    queueCurrent,
    queueTotal,
    speak,
    speakLines,
    stop,
    stopKey,
    stopQueue,
    abandon,
    refreshEngineState
  };
}
