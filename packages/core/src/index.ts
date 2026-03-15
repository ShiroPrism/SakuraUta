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
