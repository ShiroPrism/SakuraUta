/// <reference types="electron" />
import type { AnkiLyricLine, AnkiCardPayload, AnkiSubmitResult } from '@shared/types/anki.js';
import type { LibraryUpdatedPayload } from '@shared/types/library.js';
import type { GroupedSearchResult, SearchQueryMeta } from '@shared/types/search.js';
import type { WordStatsQuery, WordStatsApiResponse } from '@shared/types/wordStats.js';

declare global {
  interface Window {
    okashi: {
      search(
        word: string
      ): Promise<GroupedSearchResult[] | { results: GroupedSearchResult[]; query?: SearchQueryMeta }>;
      wordStats(query: Partial<WordStatsQuery>): Promise<WordStatsApiResponse>;
      resolveAudioPath(songId: string): Promise<string | null>;
      getAppInfo(): Promise<{
        version: string;
        isDev: boolean;
      }>;
      pickLibraryDirectory(): Promise<string | null>;
      pickYomitanZipFile(): Promise<string | null>;
      ankiGetSongLyrics(songId: string): Promise<AnkiLyricLine[]>;
      ankiCheckConnect(url: string): Promise<boolean>;
      ankiSubmitCard(payload: AnkiCardPayload): Promise<AnkiSubmitResult>;
      windowMinimize(): Promise<void>;
      windowMaximize(): Promise<void>;
      windowClose(): Promise<void>;
      windowIsMaximized(): Promise<boolean>;
      windowToggleFullscreen(): Promise<boolean>;
      windowIsFullscreen(): Promise<boolean>;
      windowExitFullscreen(): Promise<void>;
      onWindowMaximizedChange(callback: (isMaximized: boolean) => void): () => void;
      onWindowFullscreenChange(callback: (isFullScreen: boolean) => void): () => void;
      onLibraryUpdated(callback: (payload: LibraryUpdatedPayload) => void): () => void;
      getLibraryRevision(): Promise<number>;
    };
  }
}

export {};
