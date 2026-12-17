/**
 * edge-tts 的主进程客户端：声线在主进程走 HTTP；合成放进 Node worker（ADR-0059）。
 *
 * 主进程 Chromium 初始化后，Edge WebSocket 返回 200 + 空音频；worker_thread
 * 的 Node 网络正常。每条合成起一个短生命周期 worker，随请求结束终止。
 */

import { Worker } from 'node:worker_threads';

import { NodeEdgeTtsClient, TtsError, type EdgeClient, type EdgeVoice, type TtsErrorKind } from '@okashi/tts';

const EDGE_TTS_WORKER_URL = new URL('./edgeTtsWorker.js', import.meta.url);

interface EdgeTtsWorkerRequest {
  text: string;
  voiceShortName: string;
  speed: number;
}

interface EdgeTtsWorkerResult {
  ok: boolean;
  data?: Uint8Array;
  kind?: TtsErrorKind;
  retryable?: boolean;
  message?: string;
}

export class EdgeTtsWorkerClient implements EdgeClient {
  /** 声线列表是普通 HTTP，主进程可直接取；60s 缓存由 NodeEdgeTtsClient 负责。 */
  private readonly voices = new NodeEdgeTtsClient();

  listVoices(localePrefix: string): Promise<EdgeVoice[]> {
    return this.voices.listVoices(localePrefix);
  }

  synthesize(options: { text: string; voiceShortName: string; speed: number; signal?: AbortSignal }): Promise<Buffer> {
    const signal = options.signal;
    if (signal?.aborted) {
      return Promise.reject(new TtsError('engine_offline', 'edge-tts 合成已取消', { retryable: false }));
    }
    const request: EdgeTtsWorkerRequest = {
      text: options.text,
      voiceShortName: options.voiceShortName,
      speed: options.speed
    };
    return new Promise<Buffer>((resolve, reject) => {
      const worker = new Worker(EDGE_TTS_WORKER_URL, { workerData: request });
      let settled = false;
      const finish = (action: () => void): void => {
        if (settled) {
          return;
        }
        settled = true;
        signal?.removeEventListener('abort', onAbort);
        void worker.terminate();
        action();
      };
      const onAbort = (): void => {
        finish(() => reject(new TtsError('engine_offline', 'edge-tts 合成已取消', { retryable: false })));
      };
      signal?.addEventListener('abort', onAbort, { once: true });

      worker.once('message', (message: EdgeTtsWorkerResult) => {
        if (message.ok && message.data) {
          finish(() => resolve(Buffer.from(message.data as Uint8Array)));
          return;
        }
        finish(() =>
          reject(
            new TtsError(message.kind ?? 'engine_error', message.message ?? 'edge-tts 合成失败', {
              retryable: message.retryable
            })
          )
        );
      });
      worker.once('error', (error) => {
        finish(() =>
          reject(new TtsError('engine_error', error instanceof Error ? error.message : String(error), { cause: error }))
        );
      });
      worker.once('exit', (code) => {
        if (!settled) {
          finish(() => reject(new TtsError('engine_error', `edge-tts worker 提前退出（code ${code}）`)));
        }
      });
    });
  }
}
