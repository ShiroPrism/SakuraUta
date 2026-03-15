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
              word: string;
              candidates: string[];
              tokens: Array<{
                surface: string;
                base: string;
                pos: string;
                reading?: string;
              }>;
              verb: {
                surface: string;
                base: string;
                reading?: string;
                verbType: '五段动词' | '一段动词' | 'サ变动词' | 'カ变动词';
                verbClass: '一类动词' | '二类动词' | '三类动词';
                isInflected: boolean;
                conjugationForm: string;
                conjugationRule: string;
              } | null;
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
