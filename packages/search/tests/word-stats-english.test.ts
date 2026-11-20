/**
 * 英语词频口径（ADR-0064 / ADR-0071）：派生表按 UPOS 物化后，查询端只读
 * `word_stats_library` / `word_stats_by_song`；reading 恒为空，语言互不串榜。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { SqliteSearchService } from '../src/index.js';
import { createWordStatsDb, insertBySong, insertLibrary, insertMeta, insertTotals } from './word-stats-fixtures.js';

function createDb(dbPath: string): void {
  const db = createWordStatsDb(dbPath);
  try {
    insertMeta(db);
    insertLibrary(db, [
      {
        lang: 'en',
        posFilter: 'content',
        baseForm: 'learn',
        pos: 'VERB',
        reading: '',
        initial: 'L',
        songCount: 2,
        tokenCount: 4
      },
      {
        lang: 'en',
        posFilter: 'content',
        baseForm: 'kindness',
        pos: 'NOUN',
        reading: '',
        initial: 'K',
        songCount: 1,
        tokenCount: 1
      },
      {
        lang: 'en',
        posFilter: 'content',
        baseForm: 'angel',
        pos: 'PROPN',
        reading: '',
        initial: 'A',
        songCount: 1,
        tokenCount: 1
      },
      {
        lang: 'en',
        posFilter: 'content',
        baseForm: 'happy',
        pos: 'ADJ',
        reading: '',
        initial: 'H',
        songCount: 1,
        tokenCount: 1
      },
      {
        lang: 'en',
        posFilter: 'content',
        baseForm: 'quickly',
        pos: 'ADV',
        reading: '',
        initial: 'Q',
        songCount: 1,
        tokenCount: 1
      },
      {
        lang: 'en',
        posFilter: 'noun',
        baseForm: 'learn',
        pos: 'NOUN',
        reading: '',
        initial: 'L',
        songCount: 1,
        tokenCount: 1
      },
      {
        lang: 'en',
        posFilter: 'noun',
        baseForm: 'kindness',
        pos: 'NOUN',
        reading: '',
        initial: 'K',
        songCount: 1,
        tokenCount: 1
      },
      {
        lang: 'en',
        posFilter: 'noun',
        baseForm: 'angel',
        pos: 'PROPN',
        reading: '',
        initial: 'A',
        songCount: 1,
        tokenCount: 1
      },
      {
        lang: 'en',
        posFilter: 'verb',
        baseForm: 'learn',
        pos: 'VERB',
        reading: '',
        initial: 'L',
        songCount: 2,
        tokenCount: 4
      },
      {
        lang: 'en',
        posFilter: 'adjective',
        baseForm: 'happy',
        pos: 'ADJ',
        reading: '',
        initial: 'H',
        songCount: 1,
        tokenCount: 1
      },
      {
        lang: 'en',
        posFilter: 'adverb',
        baseForm: 'quickly',
        pos: 'ADV',
        reading: '',
        initial: 'Q',
        songCount: 1,
        tokenCount: 1
      },
      ...['learn', 'kindness', 'angel', 'happy', 'quickly', 'i', 'you', 'two', 'the', 'and'].map((word) => ({
        lang: 'en' as const,
        posFilter: 'all',
        baseForm: word,
        pos:
          word === 'i' || word === 'you'
            ? 'PRON'
            : word === 'two'
              ? 'NUM'
              : word === 'the'
                ? 'DET'
                : word === 'and'
                  ? 'CCONJ'
                  : word === 'learn'
                    ? 'VERB'
                    : word === 'angel'
                      ? 'PROPN'
                      : word === 'happy'
                        ? 'ADJ'
                        : word === 'quickly'
                          ? 'ADV'
                          : 'NOUN',
        reading: '',
        initial: word[0].toUpperCase(),
        songCount: word === 'learn' ? 2 : 1,
        tokenCount: word === 'learn' ? 4 : 1
      })),
      {
        lang: 'ja',
        posFilter: 'content',
        baseForm: '愛',
        pos: '名詞',
        reading: 'あい',
        initial: 'あ',
        songCount: 1,
        tokenCount: 1
      }
    ]);
    insertTotals(db, [
      { lang: 'en', posFilter: 'content', initial: '', totalSongs: 2, totalCount: 8, totalWords: 5 },
      { lang: 'en', posFilter: 'content', initial: 'L', totalSongs: 2, totalCount: 4, totalWords: 1 },
      { lang: 'en', posFilter: 'content', initial: 'A', totalSongs: 1, totalCount: 1, totalWords: 1 },
      { lang: 'en', posFilter: 'noun', initial: '', totalSongs: 2, totalCount: 3, totalWords: 3 },
      { lang: 'en', posFilter: 'verb', initial: '', totalSongs: 2, totalCount: 4, totalWords: 1 },
      { lang: 'en', posFilter: 'adjective', initial: '', totalSongs: 1, totalCount: 1, totalWords: 1 },
      { lang: 'en', posFilter: 'adverb', initial: '', totalSongs: 1, totalCount: 1, totalWords: 1 },
      { lang: 'en', posFilter: 'all', initial: '', totalSongs: 2, totalCount: 13, totalWords: 10 },
      { lang: 'ja', posFilter: 'content', initial: '', totalSongs: 1, totalCount: 1, totalWords: 1 }
    ]);
    insertBySong(db, [
      { songId: 'song-en', lang: 'en', baseForm: 'learn', pos: 'VERB', reading: '', tokenCount: 2 },
      { songId: 'song-en', lang: 'en', baseForm: 'learn', pos: 'NOUN', reading: '', tokenCount: 1 },
      { songId: 'song-en', lang: 'en', baseForm: 'kindness', pos: 'NOUN', reading: '', tokenCount: 1 },
      { songId: 'song-en', lang: 'en', baseForm: 'angel', pos: 'PROPN', reading: '', tokenCount: 1 },
      { songId: 'song-en', lang: 'en', baseForm: 'happy', pos: 'ADJ', reading: '', tokenCount: 1 },
      { songId: 'song-en', lang: 'en', baseForm: 'quickly', pos: 'ADV', reading: '', tokenCount: 1 },
      { songId: 'song-en', lang: 'en', baseForm: 'i', pos: 'PRON', reading: '', tokenCount: 1 },
      { songId: 'song-en', lang: 'en', baseForm: 'you', pos: 'PRON', reading: '', tokenCount: 1 },
      { songId: 'song-en', lang: 'en', baseForm: 'two', pos: 'NUM', reading: '', tokenCount: 1 },
      { songId: 'song-en', lang: 'en', baseForm: 'the', pos: 'DET', reading: '', tokenCount: 1 },
      { songId: 'song-en', lang: 'en', baseForm: 'and', pos: 'CCONJ', reading: '', tokenCount: 1 },
      { songId: 'song-en-b', lang: 'en', baseForm: 'learn', pos: 'VERB', reading: '', tokenCount: 1 }
    ]);
  } finally {
    db.close();
  }
}

async function withDb(run: (service: SqliteSearchService) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(path.join(tmpdir(), 'okashi-word-stats-en-'));
  const dbPath = path.join(dir, 'stats.sqlite');
  try {
    createDb(dbPath);
    await run(new SqliteSearchService({ dbPath }));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test('英语曲库：默认实词含 NOUN/PROPN/VERB/ADJ/ADV，reading 恒为空', () =>
  withDb(async (service) => {
    const result = await service.wordStats({ lang: 'en' });
    assert.deepEqual(
      result.entries.map((entry) => [entry.word, entry.pos, entry.reading]),
      [
        ['learn', 'VERB', ''],
        ['angel', 'PROPN', ''],
        ['happy', 'ADJ', ''],
        ['kindness', 'NOUN', ''],
        ['quickly', 'ADV', '']
      ]
    );
    assert.equal(result.totalCount, 8);
    assert.equal(result.totalWords, 5);
    assert.ok(result.entries.every((entry) => entry.lang === 'en'));
  }));

test('英语曲库：名词含 PROPN；verb/adjective/adverb 只读对应物化口径', () =>
  withDb(async (service) => {
    const noun = await service.wordStats({ lang: 'en', posFilter: 'noun' });
    assert.deepEqual(noun.entries.map((entry) => entry.word).sort(), ['angel', 'kindness', 'learn']);

    const verb = await service.wordStats({ lang: 'en', posFilter: 'verb' });
    assert.deepEqual(
      verb.entries.map((entry) => [entry.word, entry.tokenCount]),
      [['learn', 4]]
    );
  }));

test('英语曲库：all 含功能词，initial 按词典形首字母', () =>
  withDb(async (service) => {
    const all = await service.wordStats({ lang: 'en', posFilter: 'all' });
    for (const word of ['i', 'you', 'two', 'the', 'and']) {
      assert.ok(
        all.entries.some((entry) => entry.word === word),
        `${word} 应在 all 口径`
      );
    }
    assert.equal(all.totalCount, 13);
    assert.equal(all.totalWords, 10);

    const initial = await service.wordStats({ lang: 'en', initial: 'A' });
    assert.equal(initial.totalSongs, 1);
    assert.equal(initial.totalCount, 1);
    assert.deepEqual(
      initial.entries.map((entry) => entry.word),
      ['angel']
    );
  }));

test('英语语言隔离：ja 查询不返回英语词，en 查询不返回日语词', () =>
  withDb(async (service) => {
    const ja = await service.wordStats({ lang: 'ja' });
    assert.deepEqual(
      ja.entries.map((entry) => entry.word),
      ['愛']
    );
    assert.equal(ja.entries[0].reading, 'あい');

    const en = await service.wordStats({ lang: 'en', posFilter: 'all' });
    assert.ok(!en.entries.some((entry) => entry.word === '愛'));
  }));

test('英语播放队列：by_song 聚合保留众数词性、跨歌计数与空 reading', () =>
  withDb(async (service) => {
    const result = await service.wordStats({ lang: 'en', songIds: ['song-en', 'song-en-b'] });
    const learn = result.entries.find((entry) => entry.word === 'learn');
    assert.ok(learn);
    assert.equal(learn!.pos, 'VERB');
    assert.equal(learn!.reading, '');
    assert.equal(learn!.songCount, 2);
    assert.equal(learn!.tokenCount, 4);
    assert.equal(result.totalSongs, 2);
    assert.equal(result.totalCount, 8);
    assert.equal(result.totalWords, 5);

    const noun = await service.wordStats({ lang: 'en', songIds: ['song-en', 'song-en-b'], posFilter: 'noun' });
    assert.equal(noun.totalCount, 3);
    assert.deepEqual(noun.entries.map((entry) => entry.word).sort(), ['angel', 'kindness', 'learn']);
  }));
