import type { IncomingMessage } from 'node:http';

export const DEFAULT_MAX_JSON_BODY_BYTES = 8 * 1024 * 1024;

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
 * @param maxBytes 体积上限，默认 8 MB。
 */
export async function parseJsonBody(
  req: IncomingMessage,
  maxBytes = DEFAULT_MAX_JSON_BODY_BYTES
): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let totalBytes = 0;

  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    totalBytes += buffer.byteLength;
    if (totalBytes > maxBytes) {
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

/**
 * 读取并解析 JSON 对象请求体；超过上限、非法 JSON 或非纯对象（含数组）返回 `null`。
 */
export async function parseJsonObjectBody(
  req: IncomingMessage,
  maxBytes = DEFAULT_MAX_JSON_BODY_BYTES
): Promise<Record<string, unknown> | null> {
  try {
    const parsed: unknown = await parseJsonBody(req, maxBytes);
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}
