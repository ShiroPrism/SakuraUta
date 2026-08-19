import type { Component, InjectionKey, Ref } from 'vue';
import type { LucideIcon } from 'lucide-vue-next';
import type { SearchHitItem } from '@/types/search.js';

export type ViewId =
  | 'home'
  | 'search'
  | 'library'
  | 'now-playing'
  | 'playlists'
  | 'playlist-detail'
  | 'word-stats'
  | 'gojuuon'
  | 'gojuuon-words'
  | 'import'
  | 'settings';

export interface ViewParams {
  playlistId?: string;
  kana?: string;
}

export interface SidebarItem {
  id: ViewId;
  label: string;
  icon: LucideIcon;
  view: string;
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
  count: number;
  percentage: number;
  exampleSongId?: string;
}

export interface GojuuonWord {
  word: string;
  reading: string;
  meaning?: string;
  songIds: string[];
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

export type ViewComponentMap = Record<ViewId, Component>;
