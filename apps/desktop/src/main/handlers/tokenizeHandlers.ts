import type { IncomingMessage, ServerResponse } from 'node:http';

import type { TokenizeApiResponse } from '@shared/types/tokenize.js';
import { PayloadTooLargeError, parseJsonBody } from './httpBody.js';

/**
 * 输入体积上限（字符数）。
 *
 * 调试页的正常用量是几百到几千字符；上限只用来挡住"误粘贴超大文件"把
 * 单线程 worker 占用过久，不是安全边界。按 UTF-8 最坏情况（3 字节/字符，
 * 日文按 3 字节算）折算成字节数传给 body 读取层。
 */
const MAX_TEXT_CHARS = 200_000;
const MAX_BODY_BYTES = MAX_TEXT_CHARS * 3;

export async function handleTokenizeRequest(
  req: IncomingMessage,
  res: ServerResponse,
  tokenize: (text: string, previewDictionary?: string | null) => Promise<TokenizeApiResponse>
): Promise<boolean> {
  if (req.url !== '/api/tokenize' || req.method !== 'POST') {
    return false;
  }

  try {
    const body = await parseJsonBody(req, MAX_BODY_BYTES);
    const text = typeof body.text === 'string' ? body.text : null;
    // 词典选择（ADR-0020，0.60.2 起「词典即语种」）：可选参数，非字符串/空串都按
    // "用当前生效词典"处理。id 是否在受管清单内、按哪个语种路由由 `searchRuntime.handleTokenize`
    // 判定——本 handler 只做形状校验（ADR-0038 决策 4）。
    const previewDictionary =
      typeof body.previewDictionary === 'string' && body.previewDictionary.trim().length > 0
        ? body.previewDictionary.trim()
        : null;

    if (text === null) {
      res.writeHead(400);
      res.end(JSON.stringify({ error: 'text must be a string' }));
      return true;
    }

    if (text.length > MAX_TEXT_CHARS) {
      res.writeHead(413);
      res.end(JSON.stringify({ error: `text exceeds ${MAX_TEXT_CHARS} characters` }));
      return true;
    }

    const payload = await tokenize(text, previewDictionary);
    res.writeHead(200);
    res.end(JSON.stringify(payload));
  } catch (error) {
    if (error instanceof PayloadTooLargeError) {
      res.writeHead(413);
      res.end(JSON.stringify({ error: error.message }));
      return true;
    }
    // 请求体不是合法 JSON：这是调用方的问题（400），不该记成服务端故障（500）。
    if (error instanceof SyntaxError) {
      res.writeHead(400);
      res.end(JSON.stringify({ error: 'malformed JSON body' }));
      return true;
    }
    console.error('Tokenize error:', error);
    res.writeHead(500);
    res.end(JSON.stringify({ error: 'Tokenize failed' }));
  }

  return true;
}
