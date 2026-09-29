/// <reference types="electron" />
import type { AnkiLyricLine, AnkiCardPayload, AnkiSubmitResult } from '@shared/types/anki.js';
import type { LibraryUpdatedPayload } from '@shared/types/library.js';

/**
 * `window.okashi`：**原生面**桥（ADR-0038 决策 3）。
 * 业务数据一律走 HTTP（见 `renderer/utils/apiClient.ts`）；媒体字节走 URL（`utils/audioUrl.ts`）。
 * 这里只保留三类：文件对话框、窗口控制、事件订阅。
 * ⚠️ 新增业务方法前先读 ADR-0038 决策 3 —— 业务面不走 IPC。
 */
declare global {
  interface Window {
    okashi: {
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
    };
  }
}

export {};
