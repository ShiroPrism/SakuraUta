import type { IncomingMessage } from 'node:http';

/**
 * 请求体超出 `parseJsonBody` 的 `maxBytes` 上限时抛出。
 *
 * 与解析失败（`SyntaxError`）区分开：前者是调用方的输入太大（HTTP 413），
 * 后者是输入不合法（HTTP 400/500）。
 */
export class PayloadTooLargeError extends Error {
  constructor(maxBytes: number) {
    super(`Request body exceeds ${maxBytes} bytes`);
    this.name = 'PayloadTooLargeError';
  }
}

/**
 * 读取并解析 JSON 请求体。
 *
 * 原先 `settingsHandlers.ts` 与 `dictionaryHandlers.ts` 各有一份逐字相同的实现，
 * 本模块是那两份的合并（行为不变：空体返回 `{}`，非法 JSON 抛 `SyntaxError`）。
 *
 * @param maxBytes 可选的体积上限；未传时不做限制（保持既有调用方行为不变）。
 */
export async function parseJsonBody(
  req: IncomingMessage,
  maxBytes?: number
): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let totalBytes = 0;

  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    totalBytes += buffer.byteLength;
    if (maxBytes !== undefined && totalBytes > maxBytes) {
      throw new PayloadTooLargeError(maxBytes);
    }
    chunks.push(buffer);
  }

  const raw = Buffer.concat(chunks).toString('utf-8').trim();
  if (!raw) {
    return {};
  }

  return JSON.parse(raw) as Record<string, unknown>;
}
