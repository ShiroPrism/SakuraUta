import { computed, nextTick, onBeforeUnmount, onMounted, ref, type Ref } from 'vue';
import { t } from '../i18n/index.js';

interface UseLyricsDisplayOptions {
  lyricsContainer: Ref<HTMLDivElement | null>;
}

const MIN_LYRIC_FONT_SIZE = 20;
const MAX_LYRIC_FONT_SIZE = 44;

export type LyricPanelMode = 'timeline' | 'tokenization' | 'metadata';

export function useLyricsDisplay(options: UseLyricsDisplayOptions) {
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
  /** 分词面板「当前行卡片」（原句 + 注音 + 罗马音 + 译文整块）的显隐开关（ADR-0033）。 */
  const showTokenSentenceBox = ref(true);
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
  const lyricFontSize = ref(28);
  const lyricClickOffset = ref(0);
  const isLyricsContextMenuVisible = ref(false);
  const lyricsContextMenuPosition = ref({ x: 0, y: 0 });
  const lyricsContextMenuRef = ref<HTMLElement | null>(null);
  let isAdjustingLyricLayout = false;

  const normalizeLyricFontSize = (value: number) => {
    if (!Number.isFinite(value)) {
      return 28;
    }
    return Math.min(MAX_LYRIC_FONT_SIZE, Math.max(MIN_LYRIC_FONT_SIZE, Math.round(value)));
  };

  const normalizeLyricClickOffset = (value: number): number => {
    if (!Number.isFinite(value)) {
      return 0;
    }
    const rounded = Math.round(value * 2) / 2;
    return Object.is(rounded, -0) ? 0 : rounded;
  };

  const lyricClickOffsetDisplay = computed(() => {
    const value = lyricClickOffset.value;
    const prefix = value > 0 ? '+' : '';
    return t('lyrics.display.clickOffsetSeconds', { value: `${prefix}${value.toFixed(1)}` });
  });

  const closeLyricsContextMenu = () => {
    isLyricsContextMenuVisible.value = false;
  };

  const keepLyricsContextMenuInViewport = (x: number, y: number) => {
    const menuWidth = 264;
    const menuHeight = 224;
    const margin = 10;

    return {
      x: Math.min(Math.max(margin, x), Math.max(margin, window.innerWidth - menuWidth - margin)),
      y: Math.min(Math.max(margin, y), Math.max(margin, window.innerHeight - menuHeight - margin))
    };
  };

  const openLyricsContextMenu = (event: MouseEvent) => {
    const fixedPosition = keepLyricsContextMenuInViewport(event.clientX, event.clientY);
    lyricsContextMenuPosition.value = fixedPosition;
    isLyricsContextMenuVisible.value = true;
  };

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

  /** 分词面板「当前行卡片」的显隐（音频/视频共用同一个偏好，R5.3）。 */
  const toggleTokenSentenceBox = () => {
    showTokenSentenceBox.value = !showTokenSentenceBox.value;
  };

  const toggleParagraphTokenTranslation = () => {
    showParagraphTokenTranslation.value = !showParagraphTokenTranslation.value;
  };

  const toggleParagraphTokenRomaji = () => {
    showParagraphTokenRomaji.value = !showParagraphTokenRomaji.value;
  };

  const setLyricPanelMode = (mode: LyricPanelMode) => {
    lyricPanelMode.value = mode;
    if (mode !== 'timeline') {
      closeLyricsContextMenu();
    }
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

  const getLyricLineStyle = (isActive: boolean) => {
    const baseSize = lyricFontSize.value;
    const size = isActive ? Math.min(MAX_LYRIC_FONT_SIZE + 4, baseSize + 4) : baseSize;
    return {
      fontSize: `${size}px`,
      opacity: isActive ? '1' : '0.72',
      transform: isActive ? 'translateY(0) scale(1.02)' : 'translateY(1px) scale(0.985)',
      filter: isActive ? 'saturate(1.03)' : 'saturate(0.94)'
    };
  };

  const updateLyricFontSize = async (nextFontSize: number) => {
    const container = options.lyricsContainer.value;
    const previousScrollTop = container?.scrollTop ?? 0;
    lyricFontSize.value = normalizeLyricFontSize(nextFontSize);

    if (!container) {
      return;
    }

    isAdjustingLyricLayout = true;
    await nextTick();
    container.scrollTo({
      top: previousScrollTop,
      behavior: 'auto'
    });
    window.setTimeout(() => {
      isAdjustingLyricLayout = false;
    }, 80);
  };

  const increaseLyricFontSize = async () => {
    await updateLyricFontSize(lyricFontSize.value + 2);
  };

  const decreaseLyricFontSize = async () => {
    await updateLyricFontSize(lyricFontSize.value - 2);
  };

  const resetLyricFontSize = async () => {
    await updateLyricFontSize(28);
  };

  const adjustLyricClickOffset = (delta: number) => {
    lyricClickOffset.value = normalizeLyricClickOffset(lyricClickOffset.value + delta);
  };

  const resetLyricClickOffset = () => {
    lyricClickOffset.value = 0;
  };

  const toggleFuriganaFromContextMenu = () => {
    furiganaEnabled.value = !furiganaEnabled.value;
  };

  // ── 右键菜单的「点击外部 / Esc 关闭」───────────────────────────────────────
  // 菜单状态与菜单元素都在本模块，故关闭监听也归本模块：此前挂在 App.vue 上，
  // 等于让组合根代管别人的状态。
  const onGlobalPointerDown = (event: PointerEvent) => {
    const target = event.target;
    if (!(target instanceof Node)) {
      closeLyricsContextMenu();
      return;
    }

    const menuElement = lyricsContextMenuRef.value;
    if (isLyricsContextMenuVisible.value && (!menuElement || !menuElement.contains(target))) {
      closeLyricsContextMenu();
    }
  };

  const onGlobalKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      closeLyricsContextMenu();
    }
  };

  onMounted(() => {
    document.addEventListener('pointerdown', onGlobalPointerDown);
    document.addEventListener('keydown', onGlobalKeyDown);
  });

  onBeforeUnmount(() => {
    document.removeEventListener('pointerdown', onGlobalPointerDown);
    document.removeEventListener('keydown', onGlobalKeyDown);
  });

  return {
    furiganaEnabled,
    showLyricTranslation,
    showLyricRomaji,
    showSubtitleTranslation,
    showTokenSentenceBox,
    showParagraphTokenTranslation,
    showParagraphTokenRomaji,
    lyricPanelMode,
    showMetadataTranslation,
    showMetadataRomaji,
    showMetadataTimeline,
    showMetadataTokens,
    metadataCurrentLineColor,
    lyricFontSize,
    lyricClickOffset,
    lyricClickOffsetDisplay,
    isLyricsContextMenuVisible,
    lyricsContextMenuPosition,
    lyricsContextMenuRef,
    closeLyricsContextMenu,
    openLyricsContextMenu,
    toggleLyricTranslation,
    toggleLyricRomaji,
    toggleSubtitleTranslation,
    toggleTokenSentenceBox,
    toggleParagraphTokenTranslation,
    toggleParagraphTokenRomaji,
    setLyricPanelMode,
    toggleMetadataTranslation,
    toggleMetadataRomaji,
    toggleMetadataTimeline,
    toggleMetadataTokens,
    onMetadataCurrentLineColorInput,
    getLyricLineStyle,
    increaseLyricFontSize,
    decreaseLyricFontSize,
    resetLyricFontSize,
    adjustLyricClickOffset,
    resetLyricClickOffset,
    toggleFuriganaFromContextMenu,
    normalizeLyricFontSize,
    normalizeLyricClickOffset,
    normalizeMetadataCurrentLineColor,
    isAdjustingLyricLayout: () => isAdjustingLyricLayout
  };
}
