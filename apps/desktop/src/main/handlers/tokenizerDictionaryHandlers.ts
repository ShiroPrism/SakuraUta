import type { IncomingMessage, ServerResponse } from 'node:http';

import type {
  TokenizerDictionariesResponse,
  TokenizerDictionaryRemoveResponse,
  TokenizerDictionaryRestoreResponse,
  TokenizerDictionarySelectResponse
} from '@shared/types/tokenizerDictionary.js';
import { PayloadTooLargeError, parseJsonBody } from './httpBody.js';

const LIST_PATH = '/api/tokenizer-dictionaries';
const DOWNLOAD_PATH = '/api/tokenizer-dictionaries/download';
const SELECT_PATH = '/api/tokenizer-dictionaries/select';
const REMOVE_PATH = '/api/tokenizer-dictionaries/remove';
const RESTORE_PATH = '/api/tokenizer-dictionaries/restore';

const MAX_BODY_BYTES = 8 * 1024;

interface TokenizerDictionaryContext {
  getStatus: (options?: { rebuilding?: boolean }) => Promise<TokenizerDictionariesResponse>;
  startDownload: (id: string) => { started: boolean; reason?: string };
  select: (id: string) => Promise<{ ok: true; rebuildRequired: boolean } | { ok: false; reason: string }>;
  remove: (id: string) => Promise<{ removed: true } | { removed: false; reason: string }>;
  restore: (id: string) => Promise<{ restored: true } | { restored: false; reason: string }>;
  isDownloading: () => boolean;
  isRebuilding: () => boolean;
  /** 仅 `index` 任务在跑（不含 backfill / enrich / reproject 收尾链）。 */
  isIndexTaskRunning: () => boolean;
  /** 任一索引族任务（重建 / 自动索引 / 收尾链）是否在跑。 */
  isIndexing: () => boolean;
}

function readId(body: Record<string, unknown>): string | null {
  return typeof body.id === 'string' && body.id.trim().length > 0 ? body.id.trim() : null;
}

/**
 * GET /api/tokenizer-dictionaries —— 设置页「分词词典」的状态快照。
 */
export async function handleTokenizerDictionariesListRequest(
  req: IncomingMessage,
  res: ServerResponse,
  context: TokenizerDictionaryContext
): Promise<boolean> {
  if (req.method !== 'GET') {
    return false;
  }
  const url = new URL(req.url ?? '', `http://${req.headers.host ?? 'localhost'}`);
  if (url.pathname !== LIST_PATH) {
    return false;
  }
  try {
    const payload = await context.getStatus({ rebuilding: context.isRebuilding() });
    res.writeHead(200);
    res.end(JSON.stringify(payload));
  } catch (error) {
    console.error('Tokenizer dictionary status error:', error);
    res.writeHead(500);
    res.end(
      JSON.stringify({
        error: error instanceof Error ? error.message : 'Failed to read dictionary status'
      })
    );
  }
  return true;
}

/**
 * POST /api/tokenizer-dictionaries/download —— 启动下载，**立即返回**。
 *
 * 下载是分钟级长任务（NEologd 约 290MB），所以这里只负责起任务；进度由
 * 上面的状态端点轮询——与曲库重建同一种模式，不引入第二套进度机制。
 */
export async function handleTokenizerDictionaryDownloadRequest(
  req: IncomingMessage,
  res: ServerResponse,
  context: TokenizerDictionaryContext
): Promise<boolean> {
  if (req.url !== DOWNLOAD_PATH || req.method !== 'POST') {
    return false;
  }
  try {
    const body = await parseJsonBody(req, MAX_BODY_BYTES);
    const id = readId(body);
    if (id === null) {
      res.writeHead(400);
      res.end(JSON.stringify({ error: 'id must be a non-empty string' }));
      return true;
    }

    // 重建进行中不接受换词典：中途换口径会让这轮重建产出半新半旧的数据。
    if (context.isRebuilding()) {
      res.writeHead(409);
      res.end(
        JSON.stringify({
          error: '正在重建索引，请等重建结束后再下载词典。',
          code: 'tokenizer_download_blocked_by_rebuild'
        })
      );
      return true;
    }

    const result = context.startDownload(id);
    if (!result.started) {
      // 已有任务在跑 → 409 冲突；其它原因（未知 id / 绑定版本不足）→ 400。
      const downloadingConflict = context.isDownloading();
      const status = downloadingConflict ? 409 : 400;
      res.writeHead(status);
      res.end(
        JSON.stringify({
          error: result.reason ?? '无法开始下载',
          ...(downloadingConflict ? { code: 'tokenizer_download_in_progress' } : {})
        })
      );
      return true;
    }

    res.writeHead(202);
    res.end(JSON.stringify({ started: true, id }));
  } catch (error) {
    if (error instanceof PayloadTooLargeError) {
      res.writeHead(413);
      res.end(JSON.stringify({ error: error.message }));
      return true;
    }
    if (error instanceof SyntaxError) {
      res.writeHead(400);
      res.end(JSON.stringify({ error: 'malformed JSON body' }));
      return true;
    }
    console.error('Tokenizer dictionary download error:', error);
    res.writeHead(500);
    res.end(JSON.stringify({ error: 'Failed to start dictionary download' }));
  }
  return true;
}

/**
 * POST /api/tokenizer-dictionaries/select —— 选用某套词典。
 *
 * 只写入"期望值"；真正生效要等一次全库重建（响应里的 rebuildRequired 告知 UI）。
 */
export async function handleTokenizerDictionarySelectRequest(
  req: IncomingMessage,
  res: ServerResponse,
  context: TokenizerDictionaryContext
): Promise<boolean> {
  if (req.url !== SELECT_PATH || req.method !== 'POST') {
    return false;
  }
  try {
    const body = await parseJsonBody(req, MAX_BODY_BYTES);
    const id = readId(body);
    if (id === null) {
      res.writeHead(400);
      res.end(JSON.stringify({ error: 'id must be a non-empty string' }));
      return true;
    }

    if (context.isRebuilding() || context.isIndexTaskRunning()) {
      res.writeHead(409);
      res.end(
        JSON.stringify({
          error: '正在索引或重建，请结束后再切换词典。',
          code: 'tokenizer_select_blocked_by_index'
        })
      );
      return true;
    }

    const result = await context.select(id);
    if (!result.ok) {
      res.writeHead(400);
      res.end(JSON.stringify({ error: result.reason }));
      return true;
    }

    const payload: TokenizerDictionarySelectResponse = {
      selected: id,
      rebuildRequired: result.rebuildRequired
    };
    res.writeHead(200);
    res.end(JSON.stringify(payload));
  } catch (error) {
    if (error instanceof PayloadTooLargeError) {
      res.writeHead(413);
      res.end(JSON.stringify({ error: error.message }));
      return true;
    }
    if (error instanceof SyntaxError) {
      res.writeHead(400);
      res.end(JSON.stringify({ error: 'malformed JSON body' }));
      return true;
    }
    console.error('Tokenizer dictionary select error:', error);
    res.writeHead(500);
    res.end(JSON.stringify({ error: 'Failed to select dictionary' }));
  }
  return true;
}

/**
 * POST /api/tokenizer-dictionaries/remove —— 删除本地词典。
 *
 * 只有 transport：删除规则在 `dictionaryAssets.removeDictionary`；索引族忙时拒绝，
 * 避免删除正在被 worker 读取的目录。
 */
export async function handleTokenizerDictionaryRemoveRequest(
  req: IncomingMessage,
  res: ServerResponse,
  context: TokenizerDictionaryContext
): Promise<boolean> {
  if (req.url !== REMOVE_PATH || req.method !== 'POST') {
    return false;
  }
  try {
    const body = await parseJsonBody(req, MAX_BODY_BYTES);
    const id = readId(body);
    if (id === null) {
      res.writeHead(400);
      res.end(JSON.stringify({ error: 'id must be a non-empty string' }));
      return true;
    }

    if (context.isDownloading()) {
      res.writeHead(409);
      res.end(
        JSON.stringify({
          error: '正在下载词典，请等下载结束后再删除。',
          code: 'tokenizer_remove_blocked_by_download'
        })
      );
      return true;
    }
    if (context.isRebuilding()) {
      res.writeHead(409);
      res.end(
        JSON.stringify({
          error: '正在重建索引，请等重建结束后再删除词典。',
          code: 'tokenizer_remove_blocked_by_rebuild'
        })
      );
      return true;
    }
    if (context.isIndexing()) {
      res.writeHead(409);
      res.end(
        JSON.stringify({
          error: '正在索引，请等索引结束后再删除词典。',
          code: 'tokenizer_remove_blocked_by_index'
        })
      );
      return true;
    }

    const result = await context.remove(id);
    if (!result.removed) {
      res.writeHead(400);
      res.end(JSON.stringify({ error: result.reason }));
      return true;
    }

    const payload: TokenizerDictionaryRemoveResponse = { removed: true, id };
    res.writeHead(200);
    res.end(JSON.stringify(payload));
  } catch (error) {
    if (error instanceof PayloadTooLargeError) {
      res.writeHead(413);
      res.end(JSON.stringify({ error: error.message }));
      return true;
    }
    if (error instanceof SyntaxError) {
      res.writeHead(400);
      res.end(JSON.stringify({ error: 'malformed JSON body' }));
      return true;
    }
    console.error('Tokenizer dictionary remove error:', error);
    res.writeHead(500);
    res.end(JSON.stringify({ error: 'Failed to remove dictionary' }));
  }
  return true;
}

/** POST /api/tokenizer-dictionaries/restore —— 恢复用户此前删除的随包词典。 */
export async function handleTokenizerDictionaryRestoreRequest(
  req: IncomingMessage,
  res: ServerResponse,
  context: TokenizerDictionaryContext
): Promise<boolean> {
  if (req.url !== RESTORE_PATH || req.method !== 'POST') {
    return false;
  }
  try {
    const body = await parseJsonBody(req, MAX_BODY_BYTES);
    const id = readId(body);
    if (id === null) {
      res.writeHead(400);
      res.end(JSON.stringify({ error: 'id must be a non-empty string' }));
      return true;
    }
    const result = await context.restore(id);
    if (!result.restored) {
      res.writeHead(400);
      res.end(JSON.stringify({ error: result.reason }));
      return true;
    }
    const payload: TokenizerDictionaryRestoreResponse = { restored: true, id };
    res.writeHead(200);
    res.end(JSON.stringify(payload));
  } catch (error) {
    if (error instanceof PayloadTooLargeError) {
      res.writeHead(413);
      res.end(JSON.stringify({ error: error.message }));
      return true;
    }
    if (error instanceof SyntaxError) {
      res.writeHead(400);
      res.end(JSON.stringify({ error: 'malformed JSON body' }));
      return true;
    }
    console.error('Tokenizer dictionary restore error:', error);
    res.writeHead(500);
    res.end(JSON.stringify({ error: 'Failed to restore dictionary' }));
  }
  return true;
}
