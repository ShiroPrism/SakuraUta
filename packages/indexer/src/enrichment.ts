import Database from 'better-sqlite3';
import {
  DEFAULT_ROUTE_LANGUAGE,
  classifyStoredLyricLines,
  isLyricToken,
  isIndexedNlpLanguage,
  type StoredLyricLineLike
} from '@okashi/core';
import {
  detectLanguage,
  detectSongPrimaryLanguage,
  inspectInstalledLanguages,
  resolveDictPaths,
  tokenizeFallback,
  type LanguageCode,
  type LanguageContext,
  type NlpAnalyzer
} from '@okashi/nlp';
import {
  TRANSLATION_TOKEN_DELETE_CHUNK_SIZE,
  dictKindForRoute,
  lineTokenKey,
  readLineTokenCache
} from './batchWriter.js';
import { DriveCircuit, mapWithConcurrency } from './scanner.js';
import { applyPerformancePragmas, ensureIndexSchema } from './schema.js';
import { isWordStatsReady, rebuildWordStats } from './wordStats.js';

export async function runBackfillDurations(
  dbPath: string,
  options?: {
    onProgress?: (filled: number, total: number, currentSongId?: string) => void;
    concurrency?: number;
    chunkSize?: number;
  }
): Promise<{ filled: number; failed: number; total: number }> {
  // 默认串行（ADR-0016）：音频解码是最重的 I/O，对齐 SPlayer 的单请求模型。
  const concurrency = Math.max(1, options?.concurrency ?? 1);
  const chunkSize = Math.max(1, options?.chunkSize ?? 25);
  const circuit = new DriveCircuit();

  const { parseFile } = await import('music-metadata');
  const db = new Database(dbPath);
  try {
    ensureIndexSchema(db);
    applyPerformancePragmas(db);

    const rows = db
      .prepare(
        `SELECT s.song_id, s.media_path
         FROM song_state s
         WHERE (s.duration_sec = 0 OR s.duration_sec IS NULL)
           AND (s.source_id IS NULL OR s.source_id = '')
         ORDER BY s.song_id ASC`
      )
      .all() as Array<{ song_id: string; media_path: string }>;

    const total = rows.length;
    let filled = 0;
    let failed = 0;

    const updateDuration = db.prepare(`UPDATE song_state SET duration_sec = ?, updated_at = ? WHERE song_id = ?`);

    for (let i = 0; i < rows.length; i += chunkSize) {
      const chunk = rows.slice(i, i + chunkSize);
      const results = await mapWithConcurrency(chunk, concurrency, async (row) => {
        if (circuit.isTripped(row.media_path)) {
          return { songId: row.song_id, duration: 0, ok: false };
        }
        try {
          const metadata = await parseFile(row.media_path, { duration: true });
          circuit.recordSuccess(row.media_path);
          const duration = Math.max(0, Number(metadata.format.duration ?? 0));
          return { songId: row.song_id, duration, ok: true };
        } catch {
          circuit.recordFailure(row.media_path);
          return { songId: row.song_id, duration: 0, ok: false };
        }
      });

      db.exec('BEGIN TRANSACTION;');
      try {
        for (const result of results) {
          if (result.ok && result.duration > 0) {
            updateDuration.run(result.duration, Date.now(), result.songId);
            filled += 1;
          } else {
            failed += 1;
          }
          options?.onProgress?.(filled + failed, total, result.songId);
        }
        db.exec('COMMIT;');
      } catch (error) {
        db.exec('ROLLBACK;');
        throw error;
      }

      // Yield to the event loop so progress callbacks and IPC can interleave.
      await new Promise<void>((resolve) => setImmediate(resolve));
    }

    return { filled, failed, total };
  } finally {
    db.close();
  }
}

export interface EnrichTokensContext {
  analyzer: NlpAnalyzer;
  jaDictKind: string;
  zhDictKind: string;
  availableLanguages?: ReadonlySet<LanguageCode>;
}

export async function runEnrichTokens(
  dbPath: string,
  ctx: EnrichTokensContext,
  options?: {
    onProgress?: (processed: number, total: number, currentKey?: string) => void;
    chunkSize?: number;
  }
): Promise<{ enriched: number; failed: number; total: number }> {
  const chunkSize = Math.max(1, options?.chunkSize ?? 250);

  const db = new Database(dbPath);
  try {
    ensureIndexSchema(db);
    applyPerformancePragmas(db);

    const rows = db
      .prepare(
        `SELECT id, song_id AS songId, timestamp AS time, original_text AS rawText
         FROM song_lyrics
         ORDER BY song_id ASC, id ASC`
      )
      .all() as StoredLyricLineLike[];
    const indexableIds = new Set(classifyStoredLyricLines(rows).text.map((row) => row.id));
    const translationIds = rows.filter((row) => !indexableIds.has(row.id)).map((row) => row.id);

    // ADR-0010：歌曲级主语种判定 → 行级路由 context。同一行文本在不同
    // 主语种歌曲里路由可能不同，缓存 key 含路由结果，按 (key) 维度分别富化。
    const linesBySong = new Map<string, string[]>();
    // original_text → lyric ids 内存映射（0.17.2 写入瓶颈优化）
    const lyricIdsByOriginal = new Map<string, number[]>();
    for (const row of rows) {
      const lines = linesBySong.get(row.songId) ?? [];
      lines.push(row.rawText);
      linesBySong.set(row.songId, lines);
      if (indexableIds.has(row.id)) {
        const ids = lyricIdsByOriginal.get(row.rawText) ?? [];
        ids.push(row.id);
        lyricIdsByOriginal.set(row.rawText, ids);
      }
    }
    const contextBySong = new Map<string, LanguageContext>();
    for (const [songId, lines] of linesBySong) {
      contextBySong.set(songId, { songPrimary: detectSongPrimaryLanguage(lines) });
    }

    const keyToOriginals = new Map<string, Set<string>>();
    const keyToContext = new Map<string, LanguageContext>();
    const keyToRoute = new Map<string, LanguageCode>();
    for (const row of rows) {
      if (!indexableIds.has(row.id)) {
        continue;
      }
      const context = contextBySong.get(row.songId) ?? {};
      const route = detectLanguage(row.rawText, context);
      if (!isIndexedNlpLanguage(route)) {
        continue;
      }
      const key = lineTokenKey(row.rawText, route, dictKindForRoute(route, ctx.jaDictKind, ctx.zhDictKind));
      if (!key) {
        continue;
      }
      const originals = keyToOriginals.get(key) ?? new Set<string>();
      originals.add(row.rawText);
      keyToOriginals.set(key, originals);
      keyToContext.set(key, context);
      keyToRoute.set(key, route);
    }

    const availableLanguages =
      ctx.availableLanguages ??
      inspectInstalledLanguages({
        dictDir: resolveDictPaths().dictDir,
        jaDictKind: ctx.jaDictKind,
        zhDictKind: ctx.zhDictKind
      });
    const cachedKeys = readLineTokenCache(db, [...keyToOriginals.keys()]);
    const misses = [...keyToOriginals.keys()].filter((key) => {
      const route = keyToRoute.get(key);
      return route !== undefined && availableLanguages.has(route) && !cachedKeys.has(key);
    });
    const total = misses.length;
    let enriched = 0;
    let failed = 0;

    const insertCache = db.prepare(
      `INSERT INTO line_token_cache (text_key, tokens_json, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(text_key) DO UPDATE SET
         tokens_json = excluded.tokens_json,
         updated_at = excluded.updated_at`
    );
    const deleteTokensByLyricId = db.prepare('DELETE FROM lyric_tokens WHERE lyric_id = ?');
    const insertToken = db.prepare(
      `INSERT INTO lyric_tokens (lyric_id, token_index, surface, reading, base_form, pos, lang)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    );

    let translationTokensDeleted = 0;
    if (translationIds.length > 0) {
      const runDelete = db.transaction(() => {
        for (let i = 0; i < translationIds.length; i += TRANSLATION_TOKEN_DELETE_CHUNK_SIZE) {
          const chunk = translationIds.slice(i, i + TRANSLATION_TOKEN_DELETE_CHUNK_SIZE);
          const result = db
            .prepare(`DELETE FROM lyric_tokens WHERE lyric_id IN (${chunk.map(() => '?').join(', ')})`)
            .run(...chunk);
          translationTokensDeleted += result.changes;
        }
      });
      runDelete();
    }

    for (let i = 0; i < misses.length; i += chunkSize) {
      const chunkKeys = misses.slice(i, i + chunkSize);
      const chunkTexts = chunkKeys.map((key) => keyToOriginals.get(key)?.values().next().value ?? key);
      const chunkContexts = chunkKeys.map((key) => keyToContext.get(key) ?? null);
      const tokenBatches = ctx.analyzer.analyzeBatch
        ? await ctx.analyzer.analyzeBatch(chunkTexts, chunkContexts)
        : await Promise.all(
            chunkTexts.map((text, index) => ctx.analyzer.analyze(text, chunkContexts[index] ?? undefined))
          );

      db.exec('BEGIN TRANSACTION;');
      try {
        for (let j = 0; j < chunkKeys.length; j += 1) {
          const key = chunkKeys[j];
          const route = keyToRoute.get(key) ?? DEFAULT_ROUTE_LANGUAGE;
          try {
            const analyzed = (tokenBatches[j] ?? []).filter((token) => token.surface.trim().length > 0);
            const fallbackOnly =
              analyzed.length === 0 || analyzed.every((token) => token.pos === 'unknown' && !token.reading);
            if (route !== DEFAULT_ROUTE_LANGUAGE && fallbackOnly) {
              options?.onProgress?.(enriched + failed, total, key);
              continue;
            }
            const rawTokens =
              analyzed.length > 0 ? analyzed : tokenizeFallback(chunkTexts[j], chunkContexts[j] ?? undefined);
            insertCache.run(key, JSON.stringify(rawTokens), Date.now());
            const tokens = rawTokens.filter(isLyricToken);

            for (const original of keyToOriginals.get(key) ?? new Set<string>()) {
              for (const lyricId of lyricIdsByOriginal.get(original) ?? []) {
                deleteTokensByLyricId.run(lyricId);
                for (let tokenIndex = 0; tokenIndex < tokens.length; tokenIndex += 1) {
                  const token = tokens[tokenIndex];
                  insertToken.run(
                    lyricId,
                    tokenIndex,
                    token.surface,
                    token.reading ?? null,
                    token.base,
                    token.pos ?? null,
                    token.lang ?? 'ja'
                  );
                }
              }
            }
            enriched += 1;
          } catch {
            failed += 1;
          }
          options?.onProgress?.(enriched + failed, total, key);
        }
        db.exec('COMMIT;');
      } catch (error) {
        db.exec('ROLLBACK;');
        throw error;
      }

      // Yield to the event loop so progress callbacks and IPC can interleave.
      await new Promise<void>((resolve) => setImmediate(resolve));
    }

    if (enriched > 0 || translationTokensDeleted > 0 || !isWordStatsReady(db)) {
      rebuildWordStats(db);
    }

    return { enriched, failed, total };
  } finally {
    db.close();
  }
}
