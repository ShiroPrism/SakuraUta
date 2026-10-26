import type { IncomingMessage, ServerResponse } from 'node:http';

import type { GrammarSidecarResult } from '@okashi/core';

/**
 * GET /api/lyric-grammar —— transport only.
 *
 * 五态是正常业务结果（200），只有请求本身非法才是 400；service 未预期失败才 500。
 */
export async function handleLyricGrammarRequest(
  req: IncomingMessage,
  res: ServerResponse,
  getGrammar: (songId: string) => Promise<GrammarSidecarResult>
): Promise<boolean> {
  const url = new URL(req.url ?? '/', `http://${req.headers.host}`);
  if (url.pathname !== '/api/lyric-grammar') {
    return false;
  }

  if (req.method !== 'GET') {
    res.writeHead(405);
    res.end(JSON.stringify({ error: 'Method not allowed' }));
    return true;
  }

  const songId = url.searchParams.get('songId')?.trim() ?? '';
  if (!songId) {
    res.writeHead(400);
    res.end(JSON.stringify({ error: 'Missing songId parameter' }));
    return true;
  }

  try {
    const result = await getGrammar(songId);
    res.writeHead(200);
    res.end(JSON.stringify(result));
  } catch (error) {
    console.error('Lyric grammar error:', error);
    res.writeHead(500);
    res.end(JSON.stringify({ error: 'Lyric grammar failed' }));
  }

  return true;
}
