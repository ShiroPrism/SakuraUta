import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';

import { WORD_STATS_SCHEMA_VERSION } from '@okashi/core';
import { SqliteSearchService } from '../src/index.js';
import { WORD_STATS_SCHEMA } from './word-stats-fixtures.js';

function withSearchAndStatsDb(run: (service: SqliteSearchService) => Promise<void>): Promise<void> {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'okashi-exclude-remote-'));
  const dbPath = path.join(dir, 'search.sqlite');
  const db = new Database(dbPath);
  db.exec(`
    CREATE TABLE song_lyrics (
      id INTEGER PRIMARY KEY,
      song_id TEXT NOT NULL,
      timestamp REAL NOT NULL,
      original_text TEXT NOT NULL,
      media_kind TEXT NOT NULL DEFAULT 'audio'
    );
    CREATE TABLE lyric_tokens (
      lyric_id INTEGER NOT NULL,
      token_index INTEGER NOT NULL,
      surface TEXT NOT NULL,
      reading TEXT,
      base_form TEXT NOT NULL,
      pos TEXT,
      lang TEXT NOT NULL DEFAULT 'ja',
      PRIMARY KEY (lyric_id, token_index)
    );
    ${WORD_STATS_SCHEMA}
  `);

  const insertLyric = db.prepare(
    'INSERT INTO song_lyrics (id, song_id, timestamp, original_text, media_kind) VALUES (?, ?, ?, ?, ?)'
  );
  const insertToken = db.prepare(
    'INSERT INTO lyric_tokens (lyric_id, token_index, surface, reading, base_form, pos, lang) VALUES (?, ?, ?, ?, ?, ?, ?)'
  );
  insertLyric.run(1, 'local-song', 1, '夜空を見る', 'audio');
  insertToken.run(1, 0, '夜空', 'よぞら', '夜空', '名詞-一般', 'ja');
  insertLyric.run(2, 'remote:netease:100', 1, '夜空を駆ける', 'audio');
  insertToken.run(2, 0, '夜空', 'よぞら', '夜空', '名詞-一般', 'ja');

  db.prepare(
    'INSERT INTO word_stats_by_song (song_id, lang, base_form, pos, reading, reading_initial, token_count) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).run('local-song', 'ja', '夜空', '名詞-一般', 'よぞら', 'よ', 1);
  db.prepare(
    'INSERT INTO word_stats_by_song (song_id, lang, base_form, pos, reading, reading_initial, token_count) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).run('remote:netease:100', 'ja', '夜空', '名詞-一般', 'よぞら', 'よ', 2);

  db.prepare(
    'INSERT INTO word_stats_library (lang, pos_filter, base_form, pos, reading, initial, song_count, token_count) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
  ).run('ja', 'content', '夜空', '名詞-一般', 'よぞら', 'よ', 2, 3);
  db.prepare(
    'INSERT INTO word_stats_totals (lang, pos_filter, initial, total_songs, total_count, total_words) VALUES (?, ?, ?, ?, ?, ?)'
  ).run('ja', 'content', '', 2, 3, 1);
  db.prepare('INSERT INTO word_stats_meta (id, schema_version, built_at, source_token_rows) VALUES (1, ?, 1, 2)').run(
    WORD_STATS_SCHEMA_VERSION
  );
  db.close();

  return (async () => {
    try {
      await run(new SqliteSearchService({ dbPath }));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  })();
}

test('excludeRemote 过滤词汇搜索与原文搜索中的 remote: 曲目', async () => {
  await withSearchAndStatsDb(async (service) => {
    const allToken = await service.searchAny(['夜空'], { excludeRemote: false });
    assert.equal(allToken.length, 2);
    const localToken = await service.searchAny(['夜空'], { excludeRemote: true });
    assert.deepEqual(
      localToken.map((h) => h.songId),
      ['local-song']
    );

    const pagedToken = await service.searchPage(['夜空'], { excludeRemote: true });
    assert.equal(pagedToken.totalHits, 1);
    assert.equal(pagedToken.totalGroups, 1);
    assert.deepEqual(
      pagedToken.hits.map((h) => h.songId),
      ['local-song']
    );

    const allRaw = await service.searchRaw('夜空', { excludeRemote: false });
    assert.equal(allRaw.length, 2);
    const localRaw = await service.searchRaw('夜空', { excludeRemote: true });
    assert.deepEqual(
      localRaw.map((h) => h.songId),
      ['local-song']
    );

    const pagedRaw = await service.searchRawPage('夜空', { excludeRemote: true });
    assert.equal(pagedRaw.totalHits, 1);
    assert.deepEqual(
      pagedRaw.hits.map((h) => h.songId),
      ['local-song']
    );
  });
});

test('excludeRemote 在词频统计 library / playlist / media 范围过滤 remote: 曲目', async () => {
  await withSearchAndStatsDb(async (service) => {
    const allStats = await service.wordStats({ lang: 'ja', posFilter: 'content', excludeRemote: false });
    assert.equal(allStats.totalSongs, 2);
    assert.equal(allStats.totalCount, 3);
    assert.equal(allStats.entries[0]?.songCount, 2);
    assert.equal(allStats.entries[0]?.tokenCount, 3);

    const localStats = await service.wordStats({ lang: 'ja', posFilter: 'content', excludeRemote: true });
    assert.equal(localStats.totalSongs, 1);
    assert.equal(localStats.totalCount, 1);
    assert.equal(localStats.entries[0]?.songCount, 1);
    assert.equal(localStats.entries[0]?.tokenCount, 1);

    const playlistFiltered = await service.wordStats({
      lang: 'ja',
      posFilter: 'content',
      songIds: ['local-song', 'remote:netease:100'],
      excludeRemote: true
    });
    assert.equal(playlistFiltered.totalSongs, 1);
    assert.equal(playlistFiltered.totalCount, 1);

    const remoteOnlyFiltered = await service.wordStats({
      lang: 'ja',
      posFilter: 'content',
      songIds: ['remote:netease:100'],
      excludeRemote: true
    });
    assert.equal(remoteOnlyFiltered.totalSongs, 0);
    assert.equal(remoteOnlyFiltered.entries.length, 0);
  });
});
