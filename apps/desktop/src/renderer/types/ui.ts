import type { InjectionKey, Ref } from 'vue';
import type { LucideIcon } from 'lucide-vue-next';
import type { SearchHitItem } from '@shared/types/search.js';

/** 顶层路由 name（router.ts 的路由表按此命名），sidebar 之外的 'playlist-detail' 是唯一子视图 */
export type ViewId =
  | 'home'
  | 'search'
  | 'library'
  | 'playlists'
  | 'playlist-detail'
  | 'word-stats'
  | 'gojuuon'
  | 'tokenize'
  | 'import'
  | 'settings';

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
  playPrevious: () => void;
  playNext: () => void;
  onSeek: (time: number) => void;
  setVolume: (value: number) => void;
  setPlaybackRate: (value: number) => void;
}

export const AudioPlayerStateKey: InjectionKey<AudioPlayerState> = Symbol('AudioPlayerState');
export const AudioPlayerActionsKey: InjectionKey<AudioPlayerActions> = Symbol('AudioPlayerActions');
