/**
 * edge-tts 合成 worker（ADR-0059）。
 *
 * 主进程在 Chromium 初始化后，Edge WebSocket 会返回 200 + 空音频；同一库在
 * Node worker / CLI 下正常。这里只做一次合成请求的 Node 网络隔离，不是通用
 * JobRegistry，也不碰索引族。
 */

import './edgeTtsWorkerDns.js';

import { parentPort, workerData } from 'node:worker_threads';

import { NodeEdgeTtsClient, isTtsError } from '@okashi/tts';

interface EdgeTtsWorkerRequest {
  text: string;
  voiceShortName: string;
  speed: number;
}

if (!parentPort) {
  throw new Error('edgeTtsWorker 必须运行在 worker_thread 中（parentPort 为空）');
}
const port = parentPort;
const request = workerData as EdgeTtsWorkerRequest;
const client = new NodeEdgeTtsClient();

try {
  const data = await client.synthesize(request);
  port.postMessage({ ok: true, data: new Uint8Array(data) });
} catch (error) {
  port.postMessage({
    ok: false,
    kind: isTtsError(error) ? error.kind : 'engine_error',
    retryable: isTtsError(error) ? error.retryable : false,
    message: error instanceof Error ? error.message : String(error)
  });
}
