export interface AnkiLyricLine {
  time: number;
  rawText: string;
  translationText?: string;
}

export interface AnkiCardPayload {
  baseForm: string;
  reading: string;
  songId: string;
  selectedLines: AnkiLyricLine[];
  deckName: string;
  noteType: string;
  ankiConnectUrl: string;
  audioFilePath: string;
  audioStartSec: number;
  audioEndSec: number;
  /** 播放时的有效线性增益（主控 × 歌曲音量补偿，已钳位 0..1）；切片按它缩放，所听即所得。 */
  songVolumeGain: number;
}

export type AnkiSubmitStatus = 'added' | 'appended' | 'error';

export interface AnkiSubmitResult {
  status: AnkiSubmitStatus;
  message: string;
  noteId?: number;
}

export interface DuplicateNoteInfo {
  noteId: number;
  existingSentences: string;
}

export interface AnkiModalTarget {
  baseForm: string;
  reading: string;
  songId: string;
  hitTime: number;
}
