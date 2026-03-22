/// <reference types="electron" />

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
      resolveAudioPath(songId: string): Promise<string | null>;
      getAppInfo(): Promise<{
        version: string;
        isDev: boolean;
      }>;
      pickLibraryDirectory(): Promise<string | null>;
    };
  }
}

export {};
