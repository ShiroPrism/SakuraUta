import type { CSSProperties } from 'vue';
import type { LucideIcon } from '@lucide/vue';
import type { MediaKind } from '@okashi/core';
import type { WordStatsLanguage } from '@shared/types/wordStats.js';
import type { LyricsMetadataEntry } from '../composables/useLyricsMetadata.js';

/**
 * 顶层路由 name（router.ts 的路由表按此命名）。
 *
 * 与 `SIDEBAR_ITEMS` 的 id **一一对应** —— 侧栏高亮（`currentView === item.id`）与
 * `pageTitle` 都直接按这个对应关系派生，所以不存在「不占侧栏入口的子视图」值。
 * 0.34.0 起「首页（最近播放）/ 歌单」两个原型页连同它们的 id 一起移除；
 * 「导入」页已在 ADR-0046 中删除，导入与账号入口统一进入在线歌单页。
 */
export type ViewId = 'search' | 'library' | 'folders' | 'playlists' | 'word-stats' | 'tokenize' | 'settings';

/**
 * 全屏播放面板左栏页签（ADR-0024）。
 *
 * 收口在类型层是必要的：这个联合类型的值集每变一次，都要同时改
 * `usePlaybackPanels`（默认落点）、`useTokenizationSync`（分词面板可见性）
 * 与 `NowPlayingOverlay`（标签表 + props/emits），漏一处就是静默失效。
 */
export type NowPlayingLeftTab = 'queue' | 'tokenization';

/** 分词面板没有可见词元时的原因；文案只在 `TokenizationPanel` 一处映射。 */
export type TokenizationEmptyState = 'no-song' | 'lyrics-loading' | 'no-lyrics' | 'waiting-line' | 'no-tokens';

export interface SidebarItem {
  id: ViewId;
  labelKey: string;
  icon: LucideIcon;
}

export interface WordStat {
  lang: WordStatsLanguage;
  word: string;
  reading: string;
  romaji: string;
  pos: string;
  songCount: number;
  tokenCount: number;
  percentage: number;
}

/**
 * 视频播放面板（`VideoPlaybackPanel.vue`）的完整输入面。
 *
 * 两个宿主（搜索页右栏 / 全屏播放面板右栏）都在 App.vue 侧组装好这一个对象，
 * 用 `v-bind` 一次性投进组件 —— 这样「哪个宿主提供什么」的差异只留在组合根，
 * 组件本身对上下文无感（同一份呈现，两处复用）。
 *
 * ⚠️ 组件内的 `Props` 与本类型是**结构相同**的两份声明（SFC 的 `defineProps` 不解析
 * 跨文件导入的根类型）。改字段时必须同时改两处。
 */
export interface VideoPanelBinding {
  /** 视频条目的 songId（**含** `video:` 前缀，它是回调用身份）。 */
  songId: string;
  /** 字幕行（来自 `/api/lyrics-metadata` 的字幕分支，与音频条目同一形状）。 */
  entries: LyricsMetadataEntry[];
  isLoading: boolean;
  error: string;
  /** 激活行时间：最后一个 `time ≤ activeTime` 的条目即当前行。 */
  activeTime: number;
  /** 搜索页 false（静态定位，瞬时落位）/ 全屏面板 true（跟随，平滑滚动）。 */
  follow: boolean;
  isPlaying: boolean;
  videoError: string | null;
  videoDecodeFailed: boolean;
  /**
   * 舞台插槽注册：把全应用唯一的 `<video>` 搬进本面板的舞台（优先级高者持有）。
   * 元素归 `useVideoPlayer`，组件不再渲染 `<video>`、也不持有播放状态。
   */
  registerVideoStage: (element: HTMLElement, priority: number) => () => void;
  /** 搜索页 1 / 全屏面板 2：面板盖住搜索页时元素被搬给面板，关闭后搬回来，均不重载。 */
  stagePriority: number;
  /** 当前条目已知的宽高比（`videoWidth / videoHeight`）；未知 = null（舞台按 16:9 兜底）。 */
  aspectRatio: number | null;
  /** 定位执行者：搜索页注入试听定位（`seekPreview`），全屏面板注入全局定位（`seekVideo`）。 */
  seekVideo: (time: number) => void;
  formatTime: (seconds: number) => string;
  /** 行形制复用 `useLyricsDisplay.getLyricLineStyle`（不重写），故由宿主注入。 */
  getLyricLineStyle: (isActive: boolean) => CSSProperties;
  /**
   * 字幕译文的显示开关（ADR-0033）。**与音频侧的 `showLyricTranslation` 刻意独立**：
   * 视频面板没有罗马音，音频侧的「翻译 ↔ 罗马音」互斥不该影响这里。
   */
  showTranslation: boolean;
  toggleTranslation: () => void;
}

/** 媒体类型徽标 / 底栏占位图标的值域：没播任何媒体时为 null。 */
export type MediaBadgeKind = MediaKind | null;
