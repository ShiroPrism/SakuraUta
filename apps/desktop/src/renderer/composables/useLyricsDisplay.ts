import { computed, ref, type CSSProperties } from 'vue';
import { t } from '../i18n/index.js';
import { formatTemporaryLyricOffsetSeconds, normalizeTemporaryLyricOffset } from '../utils/temporaryLyricOffset.js';

export type LyricPanelMode = 'timeline' | 'tokenization' | 'metadata';

const FIXED_LYRIC_FONT_SIZE = 28;
const FIXED_ACTIVE_LYRIC_FONT_SIZE = 32;

export function useLyricsDisplay() {
  const furiganaEnabled = ref(true);
  const showLyricTranslation = ref(false);
  const showLyricRomaji = ref(false);
  /**
   * 视频字幕的译文显示开关（ADR-0033）。
   *
   * ⚠️ 与 `showLyricTranslation` 是**刻意独立**的两枚开关，不共享也不互斥：视频面板没有
   * 罗马音，音频侧点「罗马音」会把 `showLyricTranslation` 顶掉，若共享就会连带把视频字幕
   * 译文一起关掉（用户会读成 bug）。故 `toggleSubtitleTranslation` 里**不写**任何互斥分支。
   */
  const showSubtitleTranslation = ref(true);
  /** 段落分词视图的「翻译」与「罗马音」独立开关（默认开翻译、关罗马音）。 */
  const showParagraphTokenTranslation = ref(true);
  const showParagraphTokenRomaji = ref(false);
  const lyricPanelMode = ref<LyricPanelMode>('timeline');
  const showMetadataTranslation = ref(true);
  const showMetadataRomaji = ref(false);
  const showMetadataTimeline = ref(true);
  /** 歌词元信息面板的「分词」呈现：按入库词元渲染原文，会话内偏好（不持久化）。 */
  const showMetadataTokens = ref(false);
  const metadataCurrentLineColor = ref('var(--ok-brand-text)');
  /** 临时时间偏移（纯内存，不持久化；切歌与重启一律归零，ADR-0087）。 */
  const temporaryLyricOffset = ref(0);

  const temporaryLyricOffsetDisplay = computed(() =>
    t('lyrics.display.temporaryOffsetSeconds', {
      value: formatTemporaryLyricOffsetSeconds(temporaryLyricOffset.value)
    })
  );

  const toggleLyricTranslation = () => {
    if (!showLyricTranslation.value) {
      showLyricRomaji.value = false;
    }
    showLyricTranslation.value = !showLyricTranslation.value;
  };

  const toggleLyricRomaji = () => {
    if (!showLyricRomaji.value) {
      showLyricTranslation.value = false;
    }
    showLyricRomaji.value = !showLyricRomaji.value;
  };

  /**
   * 视频字幕译文的显隐。⚠️ **不写**互斥分支、**不碰** `showLyricTranslation`（见 ref 处注释）。
   */
  const toggleSubtitleTranslation = () => {
    showSubtitleTranslation.value = !showSubtitleTranslation.value;
  };

  const toggleParagraphTokenTranslation = () => {
    showParagraphTokenTranslation.value = !showParagraphTokenTranslation.value;
  };

  const toggleParagraphTokenRomaji = () => {
    showParagraphTokenRomaji.value = !showParagraphTokenRomaji.value;
  };

  const setLyricPanelMode = (mode: LyricPanelMode) => {
    lyricPanelMode.value = mode;
  };

  const toggleMetadataTranslation = () => {
    showMetadataTranslation.value = !showMetadataTranslation.value;
  };

  const toggleMetadataRomaji = () => {
    showMetadataRomaji.value = !showMetadataRomaji.value;
  };

  const toggleMetadataTimeline = () => {
    showMetadataTimeline.value = !showMetadataTimeline.value;
  };

  const toggleMetadataTokens = () => {
    showMetadataTokens.value = !showMetadataTokens.value;
  };

  const normalizeMetadataCurrentLineColor = (value: string) => {
    return /^#[0-9a-fA-F]{6}$/.test(value) ? value : 'var(--ok-brand-text)';
  };

  const onMetadataCurrentLineColorInput = (event: Event) => {
    const target = event.target;
    if (!(target instanceof HTMLInputElement)) {
      return;
    }

    metadataCurrentLineColor.value = normalizeMetadataCurrentLineColor(target.value);
  };

  const getLyricLineStyle = (isActive: boolean): CSSProperties => {
    const size = isActive ? FIXED_ACTIVE_LYRIC_FONT_SIZE : FIXED_LYRIC_FONT_SIZE;
    return {
      fontSize: `${size}px`,
      opacity: isActive ? '1' : '0.72',
      transform: isActive ? 'translateY(0) scale(1.02)' : 'translateY(1px) scale(0.985)',
      filter: isActive ? 'saturate(1.03)' : 'saturate(0.94)'
    };
  };

  const adjustTemporaryLyricOffset = (delta: number) => {
    temporaryLyricOffset.value = normalizeTemporaryLyricOffset(temporaryLyricOffset.value + delta);
  };

  const setTemporaryLyricOffset = (value: number) => {
    temporaryLyricOffset.value = normalizeTemporaryLyricOffset(value);
  };

  const resetTemporaryLyricOffset = () => {
    temporaryLyricOffset.value = 0;
  };

  const toggleFurigana = () => {
    furiganaEnabled.value = !furiganaEnabled.value;
  };

  return {
    furiganaEnabled,
    showLyricTranslation,
    showLyricRomaji,
    showSubtitleTranslation,
    showParagraphTokenTranslation,
    showParagraphTokenRomaji,
    lyricPanelMode,
    showMetadataTranslation,
    showMetadataRomaji,
    showMetadataTimeline,
    showMetadataTokens,
    metadataCurrentLineColor,
    temporaryLyricOffset,
    temporaryLyricOffsetDisplay,
    toggleLyricTranslation,
    toggleLyricRomaji,
    toggleSubtitleTranslation,
    toggleParagraphTokenTranslation,
    toggleParagraphTokenRomaji,
    setLyricPanelMode,
    toggleMetadataTranslation,
    toggleMetadataRomaji,
    toggleMetadataTimeline,
    toggleMetadataTokens,
    onMetadataCurrentLineColorInput,
    getLyricLineStyle,
    adjustTemporaryLyricOffset,
    setTemporaryLyricOffset,
    resetTemporaryLyricOffset,
    toggleFurigana,
    normalizeMetadataCurrentLineColor
  };
}
