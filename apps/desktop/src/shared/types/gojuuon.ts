import type { GroupedSearchResult } from './search.js';

/** 五十音页面的单词条目：来自 /api/word-stats，读音必须是纯平假名（前端过滤） */
export interface GojuuonWordEntry {
  word: string;
  reading: string;
  romaji: string;
  count: number;
}

/** /api/song-lines 返回的歌词行（句尾时间计算只需 time） */
export interface GojuuonSongLine {
  time: number;
  rawText?: string;
}

/** 展开某单词时惰性加载的数据：含该词的歌词句（按歌曲分组）+ 每首歌的全部歌词行（算句尾时间），按词缓存 */
export interface GojuuonWordLyrics {
  groups: GroupedSearchResult[];
  linesBySong: Record<string, GojuuonSongLine[]>;
}

/** 单句播放状态（供歌词行展示播放/暂停图标） */
export interface GojuuonLinePlayState {
  activeKey: string;
  isPlaying: boolean;
  isPaused: boolean;
}

/** 歌词句点击后上抛给 App.vue 的播放路由载荷；key = `${songId}@${time}` */
export interface GojuuonLinePlayPayload {
  songId: string;
  time: number;
  /** 下一句起始时间；末句为 null（影子播放回退 5 秒） */
  end: number | null;
  key: string;
}
