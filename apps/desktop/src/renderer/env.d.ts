/// <reference types="electron" />
import type { AnkiLyricLine, AnkiCardPayload, AnkiSubmitResult } from '@shared/types/anki.js';
import type { WordStatsQuery, WordStatsApiResponse } from '@shared/types/wordStats.js';

declare global {
  interface Window {
    okashi: {
      search(word: string): Promise<
        | Array<{
            songId: string;
            hits: Array<{
              songId: string;
              time: number;
              rawText?: string;
              tokens: Array<{
                surface: string;
                base: string;
                reading?: string;
                pos?: string;
                matched: boolean;
                glosses?: string[];
              }>;
            }>;
          }>
        | {
            results: Array<{
              songId: string;
              hits: Array<{
                songId: string;
                time: number;
                rawText?: string;
                tokens: Array<{
                  surface: string;
                  base: string;
                  reading?: string;
                  pos?: string;
                  matched: boolean;
                  glosses?: string[];
                }>;
              }>;
            }>;
            query?: {
              originalWord: string;
              word: string;
              normalizedByWanakana: boolean;
              candidates: string[];
              tokens: Array<{
                surface: string;
                base: string;
                pos: string;
                reading?: string;
              }>;
            };
          }
      >;
      wordStats(query: Partial<WordStatsQuery>): Promise<WordStatsApiResponse>;
      resolveAudioPath(songId: string): Promise<string | null>;
      getAppInfo(): Promise<{
        version: string;
        isDev: boolean;
      }>;
      pickLibraryDirectory(): Promise<string | null>;
      pickDictionaryDatabaseFile(): Promise<string | null>;
      ankiGetSongLyrics(songId: string): Promise<AnkiLyricLine[]>;
      ankiCheckConnect(url: string): Promise<boolean>;
      ankiSubmitCard(payload: AnkiCardPayload): Promise<AnkiSubmitResult>;
      windowMinimize(): Promise<void>;
      windowMaximize(): Promise<void>;
      windowClose(): Promise<void>;
      windowIsMaximized(): Promise<boolean>;
      onWindowMaximizedChange(callback: (isMaximized: boolean) => void): () => void;
    };
  }
}

export {};
