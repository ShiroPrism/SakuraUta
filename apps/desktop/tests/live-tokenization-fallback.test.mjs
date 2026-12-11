/**
 * 词典重建后未富化歌曲的「读时按需实时分词」与 `launchLibraryRebuildTask` 调度回归测试。
 *
 * 环境无关：使用临时目录 + 最小 SQLite 夹具 + 内置英语分析器（wink-nlp，无需外部词典），
 * 验证：
 * 1. `lyric_tokens` 仅有 `pos='unknown'` 占位时，`handleLineTokens` 实时返回词元且绝不写回 SQLite；
 * 2. `handleLyricsMetadata` 对未富化行批量实时分词并补齐 `tokens` 与元信息，同样零写库；
 * 3. `launchLibraryRebuildTask` 在 `finally` 中 `rebuildInProgress = false` 之后才调度 `scheduleBackgroundPhase`。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { SqliteIndexer } from '@okashi/indexer';
import { closeIndexReadDbs } from '../src/main/services/indexDb.ts';
import { getAnalyzer, initializeServices } from '../src/main/services/searchRuntime.ts';
import { handleLineTokens, handleLyricsMetadata } from '../src/main/services/songLibraryService.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const libraryIndexerPath = path.join(here, '..', 'src', 'main', 'services', 'libraryIndexer.ts');

test('未富化歌曲在播放读路径触发纯内存按需实时分词，且绝不写回索引库', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'okashi-live-tokenize-'));
  const previousAppRoot = process.env['OKASHI_APP_ROOT'];
  const dbPath = path.join(dir, 'data', 'okashi.sqlite');
  const lrcPath = path.join(dir, 'lyrics', 'song-a.lrc');
  const audioPath = path.join(dir, 'audio', 'song-a.mp3');

  try {
    await fs.mkdir(path.dirname(dbPath), { recursive: true });
    await fs.mkdir(path.dirname(lrcPath), { recursive: true });
    await fs.mkdir(path.dirname(audioPath), { recursive: true });
    await fs.writeFile(
      lrcPath,
      ['[00:01.00]I am running fast', '[00:05.00]Singing under the stars'].join('\n'),
      'utf8'
    );
    await fs.writeFile(audioPath, '', 'utf8');

    process.env['OKASHI_APP_ROOT'] = dir;

    // 建库并写入设置路径，以便 resolveTextPath 能定位 LRC 文件。
    await fs.writeFile(
      path.join(dir, 'data', 'settings.json'),
      JSON.stringify({ audioDirs: [path.join(dir, 'audio')], lyricsDirs: [path.join(dir, 'lyrics')] }),
      'utf8'
    );
    const indexer = new SqliteIndexer({
      dbPath,
      audioDirs: [path.join(dir, 'audio')],
      lyricsDirs: [path.join(dir, 'lyrics')]
    });
    await indexer.upsertRemotePlaylist({ provider: 'netease', externalId: 'PL', name: '夹具' });

    const db = new Database(dbPath);
    try {
      const songId = 'song-a';
      const now = Date.now();
      db.prepare(
        `INSERT INTO song_state (song_id, text_path, media_path, text_mtime_ms, media_mtime_ms, modified_at_ms, updated_at, first_seen_at, media_kind)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'audio')`
      ).run(songId, lrcPath, audioPath, now, now, now, now, now);

      const line1 = db
        .prepare(`INSERT INTO song_lyrics (song_id, timestamp, original_text, media_kind) VALUES (?, ?, ?, 'audio')`)
        .run(songId, 1.0, 'I am running fast');
      const line2 = db
        .prepare(`INSERT INTO song_lyrics (song_id, timestamp, original_text, media_kind) VALUES (?, ?, ?, 'audio')`)
        .run(songId, 5.0, 'Singing under the stars');

      // 模拟阶段一建库留下的 pos='unknown' 占位词元
      db.prepare(
        `INSERT INTO lyric_tokens (lyric_id, token_index, surface, reading, base_form, pos, lang)
         VALUES (?, 0, ?, NULL, ?, 'unknown', 'en')`
      ).run(line1.lastInsertRowid, 'I am running fast', 'I am running fast');
      db.prepare(
        `INSERT INTO lyric_tokens (lyric_id, token_index, surface, reading, base_form, pos, lang)
         VALUES (?, 0, ?, NULL, ?, 'unknown', 'en')`
      ).run(line2.lastInsertRowid, 'Singing under the stars', 'Singing under the stars');
    } finally {
      db.close();
    }

    await initializeServices();

    const lineResult = await handleLineTokens('song-a', 1.0);
    assert.ok(lineResult, 'handleLineTokens 应返回结果');
    assert.equal(lineResult.language, 'en');
    assert.ok(lineResult.tokens.length >= 3, `应返回实时分词词元，实际为 ${lineResult.tokens.length}`);
    assert.ok(
      lineResult.tokens.some((t) => t.surface.toLowerCase() === 'running' && t.base === 'run'),
      '实时分词应正确还原屈折词根'
    );

    const metaResult = await handleLyricsMetadata('song-a');
    assert.ok(metaResult, 'handleLyricsMetadata 应返回结果');
    assert.equal(metaResult.entries.length, 2);
    assert.ok((metaResult.entries[0]?.tokens?.length ?? 0) >= 3, '段落视图第一行应含实时分词词元');
    assert.ok((metaResult.entries[1]?.tokens?.length ?? 0) >= 3, '段落视图第二行应含实时分词词元');

    // 验证纯内存读时计算：数据库里的 lyric_tokens 仍保持原先的两条 unknown 占位，零写库。
    const verifyDb = new Database(dbPath, { readonly: true });
    try {
      const countRow = verifyDb.prepare(`SELECT COUNT(*) AS cnt FROM lyric_tokens`).get();
      const unknownRow = verifyDb.prepare(`SELECT COUNT(*) AS cnt FROM lyric_tokens WHERE pos = 'unknown'`).get();
      assert.equal(countRow.cnt, 2, '读时按需分词不得新增写入 lyric_tokens');
      assert.equal(unknownRow.cnt, 2, '读时按需分词不得改写既有 lyric_tokens');
    } finally {
      verifyDb.close();
    }
  } finally {
    await getAnalyzer()
      ?.terminate()
      .catch(() => undefined);
    closeIndexReadDbs();
    if (previousAppRoot === undefined) {
      delete process.env['OKASHI_APP_ROOT'];
    } else {
      process.env['OKASHI_APP_ROOT'] = previousAppRoot;
    }
    rmSync(dir, { recursive: true, force: true });
  }
});

test('launchLibraryRebuildTask 必须在 rebuildInProgress 复位后才调度 backgroundPhase', async () => {
  const src = await fs.readFile(libraryIndexerPath, 'utf8');
  const fnStart = src.indexOf('export function launchLibraryRebuildTask(');
  assert.ok(fnStart >= 0);
  const fnBody = src.slice(fnStart, src.indexOf('export async function cancelIndexTasks', fnStart));
  const resetIdx = fnBody.indexOf('rebuildInProgress = false;');
  const scheduleIdx = fnBody.indexOf('scheduleBackgroundPhase(backgroundDirs)');
  assert.ok(resetIdx >= 0, '必须复位 rebuildInProgress = false');
  assert.ok(scheduleIdx > resetIdx, 'scheduleBackgroundPhase 必须在 rebuildInProgress = false 之后调用');
});
