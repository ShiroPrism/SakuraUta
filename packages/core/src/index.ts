// 歌词文字判定（ADR-0017）：入库与词频统计共用的单一口径
export {
  SYMBOL_POS_EXACT,
  SYMBOL_POS_PREFIXES,
  isLyricText,
  isLyricToken,
  isSymbolPos,
  type LyricTokenLike
} from './lyric-text.js';

// 词性口径（ADR-0013/0020）：跨分词词典都成立的「实词/语法词」分类，单一来源
export {
  CONTENT_POS_HEADS,
  PARTICLE_POS_HEADS,
  classifyPos,
  isContentPos,
  posHead,
  type PosClass
} from './pos-taxonomy.js';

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
