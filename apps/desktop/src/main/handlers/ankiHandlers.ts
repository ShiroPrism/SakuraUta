import type { IncomingMessage, ServerResponse } from 'node:http';

import type { AnkiCardPayload, AnkiSubmitResult } from '@shared/types/anki.js';
import { parseJsonBody } from './httpBody.js';

/**
 * POST /api/anki/cards —— Anki 制卡（ADR-0038 决策 3：业务通道 HTTP-first）。
 *
 * 错误模型（design.md §1，ADR-0039 判例）：**领域结果一律 200 + `AnkiSubmitResult`**
 * （成功 / 去重 append / AnkiConnect 不可达都是 `status` 分支，不是 HTTP 失败）；
 * 只有 body 非法 → 400、未预期异常 → 500 用非 200。
 */
export interface AnkiCardsContext {
  /** 与 `mediaHandlers` 同源：`searchRuntime.getCurrentDbPath()`（canonical workspace 解析）。 */
  getDbPath: () => string;
  resolveAudioPath: (songId: string) => Promise<string | null>;
  submitAnkiCard: (payload: AnkiCardPayload) => Promise<AnkiSubmitResult>;
}

function isAnkiLyricLine(value: unknown): value is AnkiCardPayload['selectedLines'][number] {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const line = value as Record<string, unknown>;
  return (
    typeof line.time === 'number' &&
    typeof line.rawText === 'string' &&
    (line.translationText === undefined || typeof line.translationText === 'string')
  );
}

/** 形状校验：字段齐全且类型正确才算合法请求体；否则返回 null（→ 400）。 */
function parseAnkiCardPayload(body: Record<string, unknown>): AnkiCardPayload | null {
  const stringFields = [
    'baseForm',
    'reading',
    'songId',
    'deckName',
    'noteType',
    'ankiConnectUrl',
    'audioFilePath'
  ] as const;
  for (const field of stringFields) {
    if (typeof body[field] !== 'string') {
      return null;
    }
  }
  if (
    typeof body.audioStartSec !== 'number' ||
    typeof body.audioEndSec !== 'number' ||
    typeof body.songVolumeGain !== 'number' ||
    !Number.isFinite(body.songVolumeGain) ||
    body.songVolumeGain < 0 ||
    body.songVolumeGain > 1
  ) {
    return null;
  }
  if (!Array.isArray(body.selectedLines) || !body.selectedLines.every(isAnkiLyricLine)) {
    return null;
  }

  return {
    baseForm: body.baseForm as string,
    reading: body.reading as string,
    songId: body.songId as string,
    selectedLines: body.selectedLines as AnkiCardPayload['selectedLines'],
    deckName: body.deckName as string,
    noteType: body.noteType as string,
    ankiConnectUrl: body.ankiConnectUrl as string,
    audioFilePath: body.audioFilePath as string,
    audioStartSec: body.audioStartSec as number,
    audioEndSec: body.audioEndSec as number,
    songVolumeGain: body.songVolumeGain as number
  };
}

export async function handleAnkiCardsRequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: AnkiCardsContext
): Promise<boolean> {
  if (req.url !== '/api/anki/cards' || req.method !== 'POST') {
    return false;
  }

  try {
    const body = await parseJsonBody(req);
    const payload = parseAnkiCardPayload(body);
    if (!payload) {
      res.writeHead(400);
      res.end(JSON.stringify({ error: 'Invalid Anki card payload' }));
      return true;
    }

    if (!ctx.getDbPath()) {
      res.writeHead(200);
      res.end(JSON.stringify({ status: 'error', message: '数据库未就绪，请稍后再试' } satisfies AnkiSubmitResult));
      return true;
    }

    // 与原 IPC handler 相同的参数补全：renderer 只传 songId，音频路径由服务端从索引库解析。
    let audioFilePath = payload.audioFilePath;
    if (!audioFilePath && payload.songId) {
      audioFilePath = (await ctx.resolveAudioPath(payload.songId)) ?? '';
    }

    const result = await ctx.submitAnkiCard({ ...payload, audioFilePath });
    res.writeHead(200);
    res.end(JSON.stringify(result));
  } catch (error) {
    if (error instanceof SyntaxError) {
      res.writeHead(400);
      res.end(JSON.stringify({ error: 'malformed JSON body' }));
      return true;
    }
    console.error('Anki submit error:', error);
    res.writeHead(500);
    res.end(JSON.stringify({ error: error instanceof Error ? error.message : 'unknown' }));
  }

  return true;
}
