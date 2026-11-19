import type { IncomingMessage } from 'node:http';

const DEFAULT_MAX_REQUEST_BODY_BYTES = 8 * 1024 * 1024;

/** 读取 JSON 请求体；超过上限、非对象或解析失败返回 null。 */
export async function readJsonBody(
  req: IncomingMessage,
  maxBytes = DEFAULT_MAX_REQUEST_BODY_BYTES
): Promise<Record<string, unknown> | null> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > maxBytes) {
      return null;
    }
    chunks.push(buffer);
  }
  if (chunks.length === 0) {
    return {};
  }
  try {
    const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}
