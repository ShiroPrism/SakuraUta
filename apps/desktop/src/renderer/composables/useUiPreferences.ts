import { watch, type Ref } from 'vue';
import type { NowPlayingOpenAnimation, ThemeMode } from './useAppearance.js';
import type { LyricPanelMode } from './useLyricsDisplay.js';

/**
 * UI 偏好持久化：`okashi:desktop-settings` 这一个 localStorage 键的读写、旧格式归一与持久化订阅。
 *
 * 只做「存取」，不持有状态——每个 ref 仍归它的 composable 所有（搜索历史、最近播放、
 * 歌单各自有独立的键，不在本模块范围内）。启动恢复由 App.vue 在挂载时按顺序调用
 * `restoreUiPreferences()`：必须在 `useSearch.loadSearchHistoryFromStorage()` 之前，
 * 因为历史按 searchHistoryLimit 切片。
 */

export const UI_SETTINGS_STORAGE_KEY = 'okashi:desktop-settings';

type StoredUiSettings = {
  searchHistoryLimit?: number;
  themeMode?: ThemeMode;
  nowPlayingOpenAnimation?: NowPlayingOpenAnimation;
  furiganaEnabled?: boolean;
  recordNoResultSearchHistory?: boolean;
  showLyricTranslation?: boolean;
  showLyricRomaji?: boolean;
  /** 视频字幕的译文开关（ADR-0033）。与 `showLyricTranslation` 刻意独立，默认 true = 显示。 */
  showSubtitleTranslation?: boolean;
  /** 段落分词视图的「翻译 / 罗马音」独立开关，默认开翻译、关罗马音。 */
  showParagraphTokenTranslation?: boolean;
  showParagraphTokenRomaji?: boolean;
  lyricPanelMode?: LyricPanelMode;
  showMetadataTranslation?: boolean;
  showMetadataRomaji?: boolean;
  showMetadataTimeline?: boolean;
  lyricFontSize?: number;
  lyricClickOffset?: number;
  /**
   * 三路音量补偿（ADR-0040）：单位 **dB**（amplitude），`0` = 恒等；是校准系数而非音量状态。
   * 名字带 `Db` 是刻意的 —— 存着的 `1` 在线性倍数下是恒等、在 dB 下是 +1 dB，同名不同单位是静默错误。
   * ⚠️ 本版早期曾以**倍数**存在 `videoVolumeTrim` / `ttsVolumeTrim` 两个键下。改名后不读它们；
   * 且因为 `persistUiSettings` 每次**全量重写**这个键，不在清单里的旧字段会在第一次落盘时被自动丢弃
   * （实机核验：本机 localStorage 现已无这两个键）—— 不需要清理代码，也不要写"兼容读取"。
   */
  songVolumeTrimDb?: number;
  videoVolumeTrimDb?: number;
  ttsVolumeTrimDb?: number;
  audioDirs?: string[];
  lyricsDirs?: string[];
  subtitleDirs?: string[];
  ankiConnectUrl?: string;
  ankiDeckName?: string;
  ankiNoteType?: string;
};

interface UseUiPreferencesOptions {
  // 搜索
  searchHistoryLimit: Ref<number>;
  recordNoResultSearchHistory: Ref<boolean>;
  clampSearchHistoryLimit: (value: number) => number;
  // 外观
  themeMode: Ref<ThemeMode>;
  nowPlayingOpenAnimation?: Ref<NowPlayingOpenAnimation>;
  // 歌词显示
  furiganaEnabled: Ref<boolean>;
  showLyricTranslation: Ref<boolean>;
  showLyricRomaji: Ref<boolean>;
  showSubtitleTranslation: Ref<boolean>;
  showParagraphTokenTranslation?: Ref<boolean>;
  showParagraphTokenRomaji?: Ref<boolean>;
  lyricPanelMode: Ref<LyricPanelMode>;
  showMetadataTranslation: Ref<boolean>;
  showMetadataRomaji: Ref<boolean>;
  showMetadataTimeline: Ref<boolean>;
  lyricFontSize: Ref<number>;
  lyricClickOffset: Ref<number>;
  normalizeLyricFontSize: (value: number) => number;
  normalizeLyricClickOffset: (value: number) => number;
  // 音量补偿（ADR-0040）：歌曲 / 视频 / 朗读三路的持久化校准系数，单位 dB（0 = 恒等）
  songVolumeTrimDb: Ref<number>;
  videoVolumeTrimDb: Ref<number>;
  ttsVolumeTrimDb: Ref<number>;
  normalizeVolumeTrimDb: (value: number) => number;
  // 音乐库路径与 Anki
  settingsAudioDirs: Ref<string[]>;
  settingsLyricsDirs: Ref<string[]>;
  settingsSubtitleDirs: Ref<string[]>;
  ankiConnectUrl: Ref<string>;
  ankiDeckName: Ref<string>;
  ankiNoteType: Ref<string>;
}

export function useUiPreferences(options: UseUiPreferencesOptions) {
  const persistUiSettings = () => {
    try {
      localStorage.setItem(
        UI_SETTINGS_STORAGE_KEY,
        JSON.stringify({
          searchHistoryLimit: options.searchHistoryLimit.value,
          themeMode: options.themeMode.value,
          nowPlayingOpenAnimation: options.nowPlayingOpenAnimation?.value ?? 'dock-morph',
          furiganaEnabled: options.furiganaEnabled.value,
          recordNoResultSearchHistory: options.recordNoResultSearchHistory.value,
          showLyricTranslation: options.showLyricTranslation.value,
          showLyricRomaji: options.showLyricRomaji.value,
          showSubtitleTranslation: options.showSubtitleTranslation.value,
          showParagraphTokenTranslation: options.showParagraphTokenTranslation?.value ?? true,
          showParagraphTokenRomaji: options.showParagraphTokenRomaji?.value ?? false,
          lyricPanelMode: options.lyricPanelMode.value,
          showMetadataTranslation: options.showMetadataTranslation.value,
          showMetadataRomaji: options.showMetadataRomaji.value,
          showMetadataTimeline: options.showMetadataTimeline.value,
          lyricFontSize: options.lyricFontSize.value,
          lyricClickOffset: options.lyricClickOffset.value,
          songVolumeTrimDb: options.songVolumeTrimDb.value,
          videoVolumeTrimDb: options.videoVolumeTrimDb.value,
          ttsVolumeTrimDb: options.ttsVolumeTrimDb.value,
          audioDirs: options.settingsAudioDirs.value,
          lyricsDirs: options.settingsLyricsDirs.value,
          subtitleDirs: options.settingsSubtitleDirs.value,
          ankiConnectUrl: options.ankiConnectUrl.value,
          ankiDeckName: options.ankiDeckName.value,
          ankiNoteType: options.ankiNoteType.value
        })
      );
    } catch {
      // ignore storage write failure
    }
  };

  /** 从 localStorage 恢复全部 UI 偏好（含旧格式迁移）；解析失败保持默认值。 */
  const restoreUiPreferences = () => {
    try {
      const rawSettings = localStorage.getItem(UI_SETTINGS_STORAGE_KEY);
      if (!rawSettings) {
        return;
      }

      const parsed = JSON.parse(rawSettings) as StoredUiSettings;

      options.searchHistoryLimit.value = options.clampSearchHistoryLimit(parsed.searchHistoryLimit ?? 10);
      options.themeMode.value = parsed.themeMode === 'light' ? 'light' : 'dark';
      if (options.nowPlayingOpenAnimation) {
        options.nowPlayingOpenAnimation.value =
          parsed.nowPlayingOpenAnimation === 'editorial-split' ? 'editorial-split' : 'dock-morph';
      }
      options.furiganaEnabled.value = parsed.furiganaEnabled !== false;
      options.recordNoResultSearchHistory.value = parsed.recordNoResultSearchHistory !== false;
      options.showLyricRomaji.value = parsed.showLyricRomaji === true;
      if (options.showLyricRomaji.value) {
        options.showLyricTranslation.value = false;
      } else {
        options.showLyricTranslation.value = parsed.showLyricTranslation === true;
      }
      options.lyricPanelMode.value = ['timeline', 'tokenization', 'metadata'].includes(parsed.lyricPanelMode as string)
        ? (parsed.lyricPanelMode as LyricPanelMode)
        : 'timeline';
      options.showMetadataTranslation.value = parsed.showMetadataTranslation !== false;
      // 默认 true 的写法（与 showMetadataTranslation 同款）：缺失/刷新后仍为「显示」。
      options.showSubtitleTranslation.value = parsed.showSubtitleTranslation !== false;
      if (options.showParagraphTokenTranslation) {
        options.showParagraphTokenTranslation.value = parsed.showParagraphTokenTranslation !== false;
      }
      if (options.showParagraphTokenRomaji) {
        options.showParagraphTokenRomaji.value = parsed.showParagraphTokenRomaji === true;
      }
      options.showMetadataRomaji.value = parsed.showMetadataRomaji === true;
      options.showMetadataTimeline.value = parsed.showMetadataTimeline !== false;
      options.lyricFontSize.value = options.normalizeLyricFontSize(parsed.lyricFontSize ?? 28);
      options.lyricClickOffset.value = options.normalizeLyricClickOffset(Number(parsed.lyricClickOffset ?? 0));
      // 音量补偿（ADR-0040）：缺字段 / 损坏值一律回落恒等 0 dB（老用户零迁移，行为与改动前一致）。
      // ⚠️ 刻意**不**读 V1 的倍数键 videoVolumeTrim / ttsVolumeTrim —— 它们的 `1` 是「1 倍」而不是「1 dB」，
      // 两种单位下都合法、无法区分，读过来就是静默错 12%。它们会随全量重写自动消失（见类型定义处的注记）。
      options.songVolumeTrimDb.value = options.normalizeVolumeTrimDb(Number(parsed.songVolumeTrimDb ?? 0));
      options.videoVolumeTrimDb.value = options.normalizeVolumeTrimDb(Number(parsed.videoVolumeTrimDb ?? 0));
      options.ttsVolumeTrimDb.value = options.normalizeVolumeTrimDb(Number(parsed.ttsVolumeTrimDb ?? 0));

      if (Array.isArray(parsed.audioDirs) && parsed.audioDirs.length > 0) {
        options.settingsAudioDirs.value = parsed.audioDirs.filter((v) => typeof v === 'string' && v.trim());
      }

      if (Array.isArray(parsed.lyricsDirs) && parsed.lyricsDirs.length > 0) {
        options.settingsLyricsDirs.value = parsed.lyricsDirs.filter((v) => typeof v === 'string' && v.trim());
      } else if (options.settingsAudioDirs.value.length > 0) {
        options.settingsLyricsDirs.value = [...options.settingsAudioDirs.value];
      }
      if (Array.isArray(parsed.subtitleDirs)) {
        options.settingsSubtitleDirs.value = parsed.subtitleDirs.filter((v) => typeof v === 'string' && v.trim());
      }

      if (typeof parsed.ankiConnectUrl === 'string' && parsed.ankiConnectUrl.trim()) {
        options.ankiConnectUrl.value = parsed.ankiConnectUrl.trim();
      }
      if (typeof parsed.ankiDeckName === 'string' && parsed.ankiDeckName.trim()) {
        options.ankiDeckName.value = parsed.ankiDeckName.trim();
      }
      if (typeof parsed.ankiNoteType === 'string' && parsed.ankiNoteType.trim()) {
        options.ankiNoteType.value = parsed.ankiNoteType.trim();
      }
    } catch {
      // ignore malformed ui settings
    }
  };

  watch(
    [
      options.themeMode,
      () => options.nowPlayingOpenAnimation?.value,
      options.furiganaEnabled,
      options.recordNoResultSearchHistory,
      options.showLyricTranslation,
      options.showLyricRomaji,
      options.showSubtitleTranslation,
      () => options.showParagraphTokenTranslation?.value,
      () => options.showParagraphTokenRomaji?.value,
      options.lyricPanelMode,
      options.showMetadataTranslation,
      options.showMetadataRomaji,
      options.showMetadataTimeline,
      options.lyricFontSize,
      options.lyricClickOffset,
      options.songVolumeTrimDb,
      options.videoVolumeTrimDb,
      options.ttsVolumeTrimDb
    ],
    () => {
      persistUiSettings();
    }
  );

  watch([options.settingsAudioDirs, options.settingsLyricsDirs, options.settingsSubtitleDirs], () => {
    persistUiSettings();
  });

  return {
    persistUiSettings,
    restoreUiPreferences
  };
}
