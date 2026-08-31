// PROTOTYPE-MOCK: All data in this file is temporary and used for UI prototyping only.
// Replace with real API calls in later phases.

import type { RecentlyPlayedItem, Playlist, ImportPlatform } from '../types/ui.js';

export const MOCK_RECENTLY_PLAYED: RecentlyPlayedItem[] = [
  {
    songId: '25時、ナイトコードで。 - 25時の情熱',
    title: '25時の情熱',
    artist: '25時、ナイトコードで。',
    playedAt: Date.now() - 1000 * 60 * 5
  },
  {
    songId: 'YOASOBI - 夜に駆ける',
    title: '夜に駆ける',
    artist: 'YOASOBI',
    playedAt: Date.now() - 1000 * 60 * 60
  },
  {
    songId: 'Aimer - 残響散歌',
    title: '残響散歌',
    artist: 'Aimer',
    playedAt: Date.now() - 1000 * 60 * 60 * 3
  },
  {
    songId: 'Official髭男dism - Pretender',
    title: 'Pretender',
    artist: 'Official髭男dism',
    playedAt: Date.now() - 1000 * 60 * 60 * 24
  },
  {
    songId: '米津玄師 - Lemon',
    title: 'Lemon',
    artist: '米津玄師',
    playedAt: Date.now() - 1000 * 60 * 60 * 48
  }
];

export const MOCK_PLAYLISTS: Playlist[] = [
  {
    id: 'playlist-1',
    name: '初級日语学习',
    description: '适合 N5/N4 学习者的慢速歌曲',
    songIds: ['song-1', 'song-2', 'song-3'],
    createdAt: Date.now() - 1000 * 60 * 60 * 24 * 7,
    updatedAt: Date.now() - 1000 * 60 * 60 * 24 * 2
  },
  {
    id: 'playlist-2',
    name: '动漫神曲',
    description: '历年经典动画歌曲',
    songIds: ['song-4', 'song-5', 'song-6', 'song-7'],
    createdAt: Date.now() - 1000 * 60 * 60 * 24 * 14,
    updatedAt: Date.now() - 1000 * 60 * 60 * 24 * 5
  },
  {
    id: 'playlist-3',
    name: '动词变形练习',
    description: '包含大量动词用例的歌曲',
    songIds: ['song-8', 'song-9'],
    createdAt: Date.now() - 1000 * 60 * 60 * 24 * 3,
    updatedAt: Date.now() - 1000 * 60 * 60 * 24 * 1
  }
];

export const MOCK_IMPORT_PLATFORMS: ImportPlatform[] = [
  {
    id: 'netease',
    name: '网易云音乐',
    placeholder: '粘贴网易云音乐歌单链接',
    exampleUrl: 'https://music.163.com/#/playlist?id=123456789'
  },
  {
    id: 'qq',
    name: 'QQ音乐',
    placeholder: '粘贴 QQ 音乐歌单链接',
    exampleUrl: 'https://y.qq.com/n/ryqq/playlist/1234567890'
  },
  {
    id: 'spotify',
    name: 'Spotify',
    placeholder: '粘贴 Spotify playlist 链接',
    exampleUrl: 'https://open.spotify.com/playlist/xxxxxxxx'
  },
  {
    id: 'apple',
    name: 'Apple Music',
    placeholder: '粘贴 Apple Music 播放列表链接',
    exampleUrl: 'https://music.apple.com/playlist/xxx'
  },
  {
    id: 'youtube',
    name: 'YouTube Music',
    placeholder: '粘贴 YouTube Music 播放列表链接',
    exampleUrl: 'https://music.youtube.com/playlist?list=xxx'
  }
];

export const MOCK_IMPORT_RESULT: Playlist = {
  id: 'imported-1',
  name: '导入的歌单',
  description: '从外部平台导入的播放列表',
  songIds: ['song-10', 'song-11', 'song-12'],
  createdAt: Date.now(),
  updatedAt: Date.now()
};
