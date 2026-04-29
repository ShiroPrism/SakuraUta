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
  mediaPath: string;
  audioFilePath: string;
  audioStartSec: number;
  audioEndSec: number;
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
