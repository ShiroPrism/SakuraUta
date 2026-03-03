/// <reference types="electron" />

declare global {
  interface Window {
    okashi: {
      search(word: string): Promise<Array<{
        songId: string;
        hits: Array<{
          songId: string;
          time: number;
          rawText?: string;
        }>;
      }>>;
      resolveAudioPath(songId: string): Promise<string | null>;
      getAppInfo(): Promise<{
        version: string;
        isDev: boolean;
      }>;
    };
  }
}

export {};
