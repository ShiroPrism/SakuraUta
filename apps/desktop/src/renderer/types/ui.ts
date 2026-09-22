import type { CSSProperties, InjectionKey, Ref } from 'vue';
import type { LucideIcon } from '@lucide/vue';
import type { MediaKind } from '@okashi/core';
import type { SearchHitItem } from '@shared/types/search.js';
import type { LyricsMetadataEntry } from '../composables/useLyricsMetadata.js';

/** 顶层路由 name（router.ts 的路由表按此命名），sidebar 之外的 'playlist-detail' 是唯一子视图 */
export type ViewId =
  | 'home'
  | 'search'
  | 'library'
  | 'folders'
  | 'playlists'
  | 'playlist-detail'
  | 'word-stats'
  | 'gojuuon'
  | 'tokenize'
  | 'import'
  | 'settings';

/**
 * 全屏播放面板左栏页签（ADR-0024）。
 *
 * 收口在类型层是必要的：这个联合类型的值集每变一次，都要同时改
 * `usePlaybackPanels`（默认落点）、`useTokenizationSync`（分词面板可见性）
 * 与 `NowPlayingOverlay`（标签表 + props/emits），漏一处就是静默失效。
 */
export type NowPlayingLeftTab = 'queue' | 'tokenization';

export interface SidebarItem {
  id: ViewId;
  label: string;
  icon: LucideIcon;
}

export interface RecentlyPlayedItem {
  songId: string;
  title: string;
  artist: string;
  coverUrl?: string;
  playedAt: number;
}

export interface Playlist {
  id: string;
  name: string;
  description?: string;
  coverUrl?: string;
  songIds: string[];
  createdAt: number;
  updatedAt: number;
}

export interface WordStat {
  word: string;
  reading: string;
  romaji: string;
  pos: string;
  count: number;
  percentage: number;
}

export interface ImportPlatform {
  id: string;
  name: string;
  placeholder: string;
  exampleUrl: string;
}

export interface AudioPlayerState {
  playingSongId: Ref<string | null>;
  isPlaying: Ref<boolean>;
  currentPlayTime: Ref<number>;
  duration: Ref<number>;
  volume: Ref<number>;
  playbackRate: Ref<number>;
}

export interface AudioPlayerActions {
  playResult: (hit: SearchHitItem) => Promise<void>;
  togglePlay: () => void;
  /**
   * 上一条 / 下一条。实现已上移到组合根（`App.vue`）：它们必须按媒体类型分派
   * ——视频条目交给 `<audio>` 必然错（ADR-0026 遗留的越界问题也在这里补了守卫）。
   * 签名不变（接口仍是「无参、无返回」），只是执行者换了。
   */
  playPrevious: () => void;
  playNext: () => void;
  onSeek: (time: number) => void;
  setVolume: (value: number) => void;
  setPlaybackRate: (value: number) => void;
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
  /** 宿主生命周期与动作（全部来自 `useVideoPlayer`，组件内不持播放器状态）。 */
  attachVideoElement: (element: HTMLVideoElement | null) => void;
  detachVideoElement: (element: HTMLVideoElement | null) => void;
  seekVideo: (time: number) => void;
  toggleVideo: () => void;
  formatTime: (seconds: number) => string;
  /**
   * 本实例是否是「画面宿主」。false = 只显示占位与「在此播放」（**不渲染 `<video>`**，
   * 避免两个解码上下文）。全屏面板打开时，被它盖住的搜索页宿主传 false。
   */
  canHost: boolean;
  /** 行形制复用 `useLyricsDisplay.getLyricLineStyle`（不重写），故由宿主注入。 */
  getLyricLineStyle: (isActive: boolean) => CSSProperties;
  /**
   * 字幕译文的显示开关（ADR-0033）。**与音频侧的 `showLyricTranslation` 刻意独立**：
   * 视频面板没有罗马音，音频侧的「翻译 ↔ 罗马音」互斥不该影响这里。
   */
  showTranslation: boolean;
  toggleTranslation: () => void;
}

/** 媒体类型徽标的值域：没播任何媒体时不显示徽标。 */
export type MediaBadgeKind = MediaKind | null;

export const AudioPlayerStateKey: InjectionKey<AudioPlayerState> = Symbol('AudioPlayerState');
export const AudioPlayerActionsKey: InjectionKey<AudioPlayerActions> = Symbol('AudioPlayerActions');
