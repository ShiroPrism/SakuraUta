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
      /** TTS 设置页「导入本地 .vvm」的文件选择对话框；取消返回 null。 */
      pickVvmModelFile(): Promise<string | null>;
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
      /** 把主题底色交给主进程（窗口 `frame: false` 时的露底区域）；返回主进程回读值。 */
      windowSetBackgroundColor(color: string): Promise<string>;
      onWindowMaximizedChange(callback: (isMaximized: boolean) => void): () => void;
      onWindowFullscreenChange(callback: (isFullScreen: boolean) => void): () => void;
      onLibraryUpdated(callback: (payload: LibraryUpdatedPayload) => void): () => void;
      getLibraryRevision(): Promise<number>;
    };
  }
}

export {};
