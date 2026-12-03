import { computed, nextTick, onBeforeUnmount, onMounted, watch, type Ref } from 'vue';
import { isTtsLanguage, type TtsLanguage } from '@shared/types/tts.js';
import { t } from '../i18n/index.js';
import { buildSelectedLineSegments } from '../utils/lyricLines.js';
import { cancelSmoothScroll, smoothScrollTo } from '../utils/smoothScroll.js';
import type { LyricsFileMetadata, LyricsMetadataEntry } from './useLyricsMetadata.js';
import { ttsDisconnectedHint, ttsStopLabel } from '../utils/displayLabels.js';
import { useTtsPlayer, type TtsSpeechLine } from './useTtsPlayer.js';

export const SELECTED_MULTI_KEY = '__selected__';

export interface UseLyricsMetadataReadAloudOptions {
  metadata: () => LyricsFileMetadata | null;
  scrollerRef: Ref<HTMLDivElement | null>;
  selectedLineKeys: Ref<Set<string>>;
  shadowActiveKey: () => string;
  isShadowPlaying: () => boolean;
  playSingleLine: (startSec: number, endSec: number | null, key: string) => void;
  loopSingleLine: (startSec: number, endSec: number | null, key: string) => void;
  playMultipleSegments: (segments: { start: number; end: number | null }[], key: string) => void;
  loopMultipleSegments: (segments: { start: number; end: number | null }[], key: string) => void;
  stopShadowReading: () => void;
  buildEntryKey: (entry: { time: number; rawText: string }, index: number) => string;
  hasManualScrollIntent: () => boolean;
  resetManualScrollIntent: () => void;
  centerTolerancePx: number;
}

export function useLyricsMetadataReadAloud(options: UseLyricsMetadataReadAloudOptions) {
  const tts = useTtsPlayer();

  const getEntryEndTime = (index: number): number | null => {
    const entries = options.metadata()?.entries;
    if (!entries) return null;
    const next = entries[index + 1];
    return next ? Math.max(next.time - 0.2, 0) : null;
  };

  const isShadowActiveForSelected = computed(
    () => options.shadowActiveKey() === SELECTED_MULTI_KEY && options.isShadowPlaying()
  );

  /**
   * 原曲片段 vs TTS 朗读在本面板内互斥：起播任一方先**终止**另一方。
   * 用 `abandon` 而不是 `stop` —— 这是"切换声源"，不能把朗读插曲暂停的那一路再拉起来。
   */
  const killReadAloud = (): void => {
    if (tts.playingKey.value || tts.synthesizingKey.value || tts.isQueueActive.value) {
      tts.abandon();
    }
  };

  const playSingleLineForEntry = (entry: { time: number; rawText: string }, index: number) => {
    killReadAloud();
    const key = options.buildEntryKey(entry, index);
    options.playSingleLine(entry.time, getEntryEndTime(index), key);
  };

  const loopSingleLineForEntry = (entry: { time: number; rawText: string }, index: number) => {
    killReadAloud();
    const key = options.buildEntryKey(entry, index);
    options.loopSingleLine(entry.time, getEntryEndTime(index), key);
  };

  const buildSelectedSegments = () => {
    const metadata = options.metadata();
    if (!metadata) return [];
    const entries = metadata.entries;
    const selectedIndexes: number[] = [];
    entries.forEach((entry, index) => {
      if (options.selectedLineKeys.value.has(options.buildEntryKey(entry, index))) {
        selectedIndexes.push(index);
      }
    });
    return buildSelectedLineSegments(entries, selectedIndexes);
  };

  const playSelected = () => {
    const segments = buildSelectedSegments();
    if (segments.length === 0) return;
    killReadAloud();
    options.playMultipleSegments(segments, SELECTED_MULTI_KEY);
  };

  const loopSelected = () => {
    const segments = buildSelectedSegments();
    if (segments.length === 0) return;
    killReadAloud();
    options.loopMultipleSegments(segments, SELECTED_MULTI_KEY);
  };

  const readKeyPrefix = computed(() => {
    const metadata = options.metadata();
    return metadata ? `meta:${metadata.songId}:` : '';
  });
  const metaQueueKey = computed(() => {
    const metadata = options.metadata();
    return metadata ? `queue:meta:${metadata.songId}` : '';
  });

  /** 入口语言以主进程补的 `entry.language` 为准；旧缓存没有该字段时回退 token.lang。 */
  const entryLanguage = (entry: { language?: unknown; tokens?: Array<{ lang?: unknown }> }): TtsLanguage | null => {
    if (isTtsLanguage(entry.language)) {
      return entry.language;
    }
    const tokenLanguage = entry.tokens?.find((token) => isTtsLanguage(token.lang))?.lang;
    return isTtsLanguage(tokenLanguage) ? tokenLanguage : null;
  };

  const buildSpeakKey = (entry: { time: number; rawText: string }, index: number): string => {
    const prefix = readKeyPrefix.value;
    return prefix ? `${prefix}${options.buildEntryKey(entry, index)}` : '';
  };

  const isEntryReadActive = (entry: { time: number; rawText: string }, index: number): boolean => {
    const key = buildSpeakKey(entry, index);
    return key !== '' && tts.activeLineKey.value === key;
  };

  const isEntryReadSynthesizing = (entry: { time: number; rawText: string }, index: number): boolean => {
    const key = buildSpeakKey(entry, index);
    return isEntryReadActive(entry, index) && tts.synthesizingKey.value.startsWith(key);
  };

  const entryReadDisabled = (
    entry: { time: number; rawText: string; language?: unknown; tokens?: Array<{ lang?: unknown }> },
    index: number
  ): boolean => {
    const language = entryLanguage(entry);
    return !language || !entry.rawText.trim() || (tts.isEngineOffline(language) && !isEntryReadActive(entry, index));
  };

  const readButtonClass = (entry: { time: number; rawText: string }, index: number): string =>
    isEntryReadActive(entry, index)
      ? 'border-[color-mix(in_srgb,var(--ok-brand-text)_58%,transparent)] bg-[var(--ok-brand-subtle)] text-[var(--ok-brand-text)]'
      : 'border-[var(--ok-control-border)] bg-[var(--ok-control-bg)] text-[var(--ok-control-text)] hover:bg-[var(--ok-control-hover)]';

  const readButtonTitle = (entry: LyricsMetadataEntry, index: number): string => {
    const language = entryLanguage(entry);
    if (!language) {
      return t('lyrics.tokenization.ttsUnsupportedLanguage');
    }
    if (!entry.rawText.trim()) {
      return t('lyrics.tokenization.ttsEmptyLine');
    }
    if (isEntryReadActive(entry, index)) {
      return ttsStopLabel();
    }
    if (tts.isEngineOffline(language)) {
      return ttsDisconnectedHint();
    }
    return t('lyrics.tokenization.ttsReadLine');
  };

  const toggleEntrySpeak = (entry: LyricsMetadataEntry, index: number): void => {
    const key = buildSpeakKey(entry, index);
    const language = entryLanguage(entry);
    if (!key || !language || !entry.rawText.trim()) {
      return;
    }
    if (isEntryReadActive(entry, index)) {
      tts.stop();
      return;
    }
    options.stopShadowReading();
    void tts.speak(entry.rawText, key, 'line', language);
  };

  const isReadingSelected = computed(() => tts.isQueueActive.value && tts.activeQueueKey.value === metaQueueKey.value);
  const isReadingSelectedSynthesizing = computed(() => isReadingSelected.value && tts.synthesizingKey.value !== '');
  const selectedReadLanguage = computed<TtsLanguage | null>(() => {
    const metadata = options.metadata();
    if (!metadata) {
      return null;
    }
    for (const [index, entry] of metadata.entries.entries()) {
      if (!options.selectedLineKeys.value.has(options.buildEntryKey(entry, index))) {
        continue;
      }
      const language = entryLanguage(entry);
      if (language) {
        return language;
      }
    }
    return null;
  });

  const readingSelectedDisabled = computed(
    () =>
      options.selectedLineKeys.value.size === 0 ||
      !selectedReadLanguage.value ||
      (tts.isEngineOffline(selectedReadLanguage.value) && !isReadingSelected.value)
  );
  const readingSelectedTitle = computed(() => {
    if (isReadingSelected.value) {
      return ttsStopLabel();
    }
    if (!selectedReadLanguage.value) {
      return options.selectedLineKeys.value.size === 0
        ? t('lyrics.tokenization.ttsSelectFirst')
        : t('lyrics.tokenization.ttsSelectedUnsupported');
    }
    if (tts.isEngineOffline(selectedReadLanguage.value)) {
      return ttsDisconnectedHint();
    }
    return t('lyrics.tokenization.ttsReadSelectedOrder');
  });

  /** 朗读所选：按时间轴顺序单次朗读（不循环）；空行跳过。 */
  const speakSelected = (): void => {
    const metadata = options.metadata();
    if (!metadata) {
      return;
    }
    if (isReadingSelected.value) {
      tts.stopQueue();
      return;
    }

    const lines: TtsSpeechLine[] = [];
    let language: TtsLanguage | null = null;
    metadata.entries.forEach((entry, index) => {
      if (!options.selectedLineKeys.value.has(options.buildEntryKey(entry, index))) {
        return;
      }
      if (!entry.rawText.trim()) {
        return;
      }
      const entryLang = entryLanguage(entry);
      if (!entryLang) {
        return;
      }
      if (!language) {
        language = entryLang;
      }
      if (entryLang !== language) {
        return;
      }
      lines.push({ text: entry.rawText, lineKey: buildSpeakKey(entry, index) });
    });
    if (lines.length === 0 || !language) {
      return;
    }
    options.stopShadowReading();
    options.resetManualScrollIntent();
    void tts.speakLines(lines, 'line', metaQueueKey.value, language);
  };

  let readCenteringTimers: number[] = [];

  const clearReadCenteringTimers = (): void => {
    for (const timer of readCenteringTimers) {
      window.clearTimeout(timer);
    }
    readCenteringTimers = [];
  };

  const centerReadEntry = (): void => {
    const scroller = options.scrollerRef.value;
    if (!scroller) {
      return;
    }
    const target = scroller.querySelector<HTMLElement>('[data-read-entry="true"]');
    if (!target) {
      return;
    }

    const scrollerRect = scroller.getBoundingClientRect();
    const targetRect = target.getBoundingClientRect();
    const targetTopInScroller = targetRect.top - scrollerRect.top + scroller.scrollTop;
    const desiredTop = targetTopInScroller - (scroller.clientHeight - targetRect.height) / 2;
    const maxTop = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
    const clampedTop = Math.min(Math.max(0, desiredTop), maxTop);

    if (Math.abs(scroller.scrollTop - clampedTop) <= options.centerTolerancePx) {
      return;
    }

    cancelSmoothScroll(scroller);
    smoothScrollTo(scroller, clampedTop);
  };

  const scheduleCenterReadEntry = (): void => {
    clearReadCenteringTimers();
    void nextTick(() => {
      if (!options.hasManualScrollIntent()) {
        centerReadEntry();
      }
    });
    for (const delay of [140, 380]) {
      readCenteringTimers.push(
        window.setTimeout(() => {
          if (!options.hasManualScrollIntent()) {
            centerReadEntry();
          }
        }, delay)
      );
    }
  };

  watch(
    () => tts.activeLineKey.value,
    (key) => {
      if (!key || !readKeyPrefix.value || !key.startsWith(readKeyPrefix.value)) {
        return;
      }
      scheduleCenterReadEntry();
    }
  );

  /** 本面板是否持有当前朗读（队列或单行）：上下文收走时只收自己的，别误伤释义弹窗的朗读。 */
  const ownsReadPlayback = (): boolean => {
    if (!options.metadata()) {
      return false;
    }
    if (isReadingSelected.value) {
      return true;
    }
    return tts.activeLineKey.value.startsWith(readKeyPrefix.value);
  };

  const stopReadAloudIfOwned = (): void => {
    if (ownsReadPlayback()) {
      tts.abandon();
    }
  };

  const stopReadAloudOnSongChange = (): void => {
    if (tts.activeLineKey.value.startsWith('meta:')) {
      tts.abandon();
    }
  };

  onMounted(() => {
    void tts.refreshEngineState();
  });

  onBeforeUnmount(() => {
    clearReadCenteringTimers();
    stopReadAloudIfOwned();
  });

  return {
    isShadowActiveForSelected,
    playSingleLineForEntry,
    loopSingleLineForEntry,
    playSelected,
    loopSelected,
    entryLanguage,
    isEntryReadActive,
    isEntryReadSynthesizing,
    entryReadDisabled,
    readButtonClass,
    readButtonTitle,
    toggleEntrySpeak,
    isReadingSelected,
    isReadingSelectedSynthesizing,
    selectedReadLanguage,
    readingSelectedDisabled,
    readingSelectedTitle,
    speakSelected,
    stopReadAloudIfOwned,
    stopReadAloudOnSongChange
  };
}
