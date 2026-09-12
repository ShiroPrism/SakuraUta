// 歌词文字判定（ADR-0017）：入库与词频统计共用的单一口径
export {
  SYMBOL_POS_EXACT,
  SYMBOL_POS_PREFIXES,
  isLyricText,
  isLyricToken,
  isSymbolPos,
  type LyricTokenLike
} from './lyric-text.js';

export interface LyricLine {
  songId: string;
  time: number;
  rawText: string;
}

export interface TokenIndex {
  songId: string;
  time: number;
  surface: string;
  base: string;
  pos: string;
  reading?: string;
  matched?: boolean;
}
