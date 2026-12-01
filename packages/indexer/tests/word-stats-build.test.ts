/**
 * 词频统计派生表构建（ADR-0071）。
 *
 * 用临时 SQLite 库验证：歌词文字/词性/语言过滤、众数读音与词性、六个词性口径、
 * totals 的歌曲并集、幂等重建、meta 版本与失败回滚。schema 来自真实的
 * `SqliteIndexer.index()`（空曲库也能完成 ensureSchema 与派生表自举），避免测试
 * 复制一份 DDL 而漏掉 ensureSchema 的接线。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { StubNlpAnalyzer } from '@okashi/nlp';
import { SqliteIndexer } from '../src/index.js';
import { WORD_STATS_SCHEMA_VERSION, rebuildWordStats } from '../src/wordStats.js';

interface FixtureToken {
  lyricId: number;
  surface: string;
  reading: string | null;
  base: string;
  pos: string;
  lang?: string;
}

async function createSchemaDb(run: (dbPath: string) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(path.join(tmpdir(), 'okashi-word-stats-build-'));
  const dbPath = path.join(dir, 'index.sqlite');
  try {
    await new SqliteIndexer({
      dbPath,
      audioDirs: [dir],
      analyzer: new StubNlpAnalyzer()
    }).index();
    await run(dbPath);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

function seedFixture(db: Database.Database): void {
  db.exec('DELETE FROM lyric_tokens; DELETE FROM song_lyrics;');

  const insertLyric = db.prepare('INSERT INTO song_lyrics (id, song_id, timestamp, original_text) VALUES (?, ?, ?, ?)');
  insertLyric.run(1, 'song-a', 1, '愛 する 広い の');
  insertLyric.run(2, 'song-b', 1, '愛 ゆっくり');
  insertLyric.run(3, 'song-c', 1, 'apple learn the bonjour');

  const nextIndex = new Map<number, number>();
  const insertToken = db.prepare(
    'INSERT INTO lyric_tokens (lyric_id, token_index, surface, reading, base_form, pos, lang) VALUES (?, ?, ?, ?, ?, ?, ?)'
  );
  const push = (token: FixtureToken): void => {
    const index = nextIndex.get(token.lyricId) ?? 0;
    nextIndex.set(token.lyricId, index + 1);
    insertToken.run(token.lyricId, index, token.surface, token.reading, token.base, token.pos, token.lang ?? 'ja');
  };

  // song-a：多读音/多词性 + 应被排除的 token
  push({ lyricId: 1, surface: '愛', reading: 'あい', base: '愛', pos: '名詞' });
  push({ lyricId: 1, surface: '愛', reading: 'あい', base: '愛', pos: '名詞' });
  push({ lyricId: 1, surface: '愛', reading: 'かなた', base: '愛', pos: '名詞' });
  push({ lyricId: 1, surface: 'する', reading: 'する', base: 'する', pos: '動詞' });
  push({ lyricId: 1, surface: 'した', reading: 'する', base: 'する', pos: '動詞' });
  push({ lyricId: 1, surface: 'すれ', reading: 'すれ', base: 'する', pos: '名詞' });
  push({ lyricId: 1, surface: '広い', reading: 'ひろい', base: '広い', pos: '形容詞' });
  push({ lyricId: 1, surface: '広い', reading: 'ひろい', base: '広い', pos: '形容詞' });
  push({ lyricId: 1, surface: 'の', reading: 'の', base: 'の', pos: '助詞' });
  push({ lyricId: 1, surface: '謎', reading: 'なぞ', base: '謎', pos: 'unknown' });
  push({ lyricId: 1, surface: '。', reading: null, base: '', pos: '記号' });
  push({ lyricId: 1, surface: '(', reading: '(', base: '(', pos: '名詞-サ変接続' });
  push({ lyricId: 1, surface: 'ー', reading: 'ー', base: 'ー', pos: '名詞-一般' });
  // 混合行整行路由 ja 时，Lindera 可能把纯拉丁 token 标成 ja；统计口径必须按词形剔除。
  push({ lyricId: 1, surface: 'ADAMAS', reading: 'ADAMAS', base: 'ADAMAS', pos: '名詞-固有名詞-一般' });
  push({ lyricId: 1, surface: 'I', reading: 'I', base: 'I', pos: '名詞-代名詞-一般' });
  push({ lyricId: 1, surface: 'LOVE', reading: 'LOVE', base: 'LOVE', pos: '名詞-一般' });

  // song-b：爱跨歌，ゆっくり 仅副词
  push({ lyricId: 2, surface: '愛', reading: 'あい', base: '愛', pos: '名詞' });
  push({ lyricId: 2, surface: 'ゆっくり', reading: 'ゆっくり', base: 'ゆっくり', pos: '副詞' });

  // song-c：英语 + 非 ja/en 语言
  push({ lyricId: 3, surface: 'apple', reading: null, base: 'apple', pos: 'NOUN', lang: 'en' });
  push({ lyricId: 3, surface: 'apple', reading: null, base: 'apple', pos: 'NOUN', lang: 'en' });
  push({ lyricId: 3, surface: 'learn', reading: null, base: 'learn', pos: 'VERB', lang: 'en' });
  push({ lyricId: 3, surface: 'learn', reading: null, base: 'learn', pos: 'VERB', lang: 'en' });
  push({ lyricId: 3, surface: 'learn', reading: null, base: 'learn', pos: 'NOUN', lang: 'en' });
  push({ lyricId: 3, surface: 'the', reading: null, base: 'the', pos: 'DET', lang: 'en' });
  push({ lyricId: 3, surface: 'bonjour', reading: null, base: 'bonjour', pos: 'NOUN', lang: 'fr' });
}

function readMeta(db: Database.Database): { schema_version: number; source_token_rows: number } | undefined {
  return db.prepare('SELECT schema_version, source_token_rows FROM word_stats_meta WHERE id = 1').get() as
    { schema_version: number; source_token_rows: number } | undefined;
}

function libraryRows(
  db: Database.Database,
  lang: string,
  posFilter: string
): Map<string, { pos: string; reading: string; initial: string; songCount: number; tokenCount: number }> {
  const rows = db
    .prepare(
      `SELECT base_form, pos, reading, initial, song_count, token_count
       FROM word_stats_library
       WHERE lang = ? AND pos_filter = ?`
    )
    .all(lang, posFilter) as Array<{
    base_form: string;
    pos: string;
    reading: string;
    initial: string;
    song_count: number;
    token_count: number;
  }>;
  return new Map(
    rows.map((row) => [
      row.base_form,
      {
        pos: row.pos,
        reading: row.reading,
        initial: row.initial,
        songCount: Number(row.song_count),
        tokenCount: Number(row.token_count)
      }
    ])
  );
}

function readTotals(
  db: Database.Database,
  lang: string,
  posFilter: string,
  initial: string
): { totalSongs: number; totalCount: number; totalWords: number } {
  const row = db
    .prepare(
      `SELECT total_songs, total_count, total_words
       FROM word_stats_totals
       WHERE lang = ? AND pos_filter = ? AND initial = ?`
    )
    .get(lang, posFilter, initial) as { total_songs: number; total_count: number; total_words: number } | undefined;
  assert.ok(row, `totals 缺少 ${lang}/${posFilter}/${initial || '<all>'}`);
  return {
    totalSongs: Number(row.total_songs),
    totalCount: Number(row.total_count),
    totalWords: Number(row.total_words)
  };
}

test('rebuildWordStats：过滤非歌词/unknown/非统计语言/空词形，并写 by_song 首字', () =>
  createSchemaDb(async (dbPath) => {
    const db = new Database(dbPath);
    try {
      seedFixture(db);
      rebuildWordStats(db);

      const bySong = db
        .prepare(
          `SELECT song_id, lang, base_form, pos, reading, reading_initial, token_count
           FROM word_stats_by_song
           ORDER BY song_id, base_form, pos, reading`
        )
        .all() as Array<{
        song_id: string;
        lang: string;
        base_form: string;
        pos: string;
        reading: string;
        reading_initial: string;
        token_count: number;
      }>;
      const bases = new Set(bySong.map((row) => row.base_form));
      for (const excluded of ['謎', '', '(', 'ー', 'bonjour', 'ADAMAS', 'I', 'LOVE']) {
        assert.ok(!bases.has(excluded), `不应写入 ${JSON.stringify(excluded)}`);
      }
      assert.ok(bases.has('apple'), '英语 token 应写入');
      assert.ok(bases.has('愛'), '含日文字符的日语 token 应写入');

      const aiReadings = bySong.filter((row) => row.base_form === '愛');
      assert.deepEqual(
        aiReadings.map((row) => [row.song_id, row.reading, row.reading_initial, Number(row.token_count)]),
        [
          ['song-a', 'あい', 'あ', 2],
          ['song-a', 'かなた', 'か', 1],
          ['song-b', 'あい', 'あ', 1]
        ]
      );
    } finally {
      db.close();
    }
  }));

test('rebuildWordStats：众数读音/词性与六个词性口径', () =>
  createSchemaDb(async (dbPath) => {
    const db = new Database(dbPath);
    try {
      seedFixture(db);
      rebuildWordStats(db);

      const content = libraryRows(db, 'ja', 'content');
      assert.deepEqual(content.get('愛'), {
        pos: '名詞',
        reading: 'あい',
        initial: 'あ',
        songCount: 2,
        tokenCount: 4
      });
      assert.deepEqual(content.get('する'), {
        pos: '動詞',
        reading: 'する',
        initial: 'す',
        songCount: 1,
        tokenCount: 3
      });

      const noun = libraryRows(db, 'ja', 'noun');
      assert.equal(noun.get('する')?.tokenCount, 1, 'noun 口径只计 名詞 上下文');
      assert.equal(noun.get('愛')?.tokenCount, 4);

      const verb = libraryRows(db, 'ja', 'verb');
      assert.deepEqual([...verb.keys()], ['する']);
      assert.equal(verb.get('する')?.tokenCount, 2, 'verb 口径只计 動詞 上下文');

      const adjective = libraryRows(db, 'ja', 'adjective');
      assert.deepEqual([...adjective.keys()], ['広い']);
      assert.equal(adjective.get('広い')?.tokenCount, 2);

      const adverb = libraryRows(db, 'ja', 'adverb');
      assert.deepEqual([...adverb.keys()], ['ゆっくり']);
      assert.equal(adverb.get('ゆっくり')?.tokenCount, 1);

      const all = libraryRows(db, 'ja', 'all');
      assert.equal(all.get('の')?.tokenCount, 1, 'all 口径放开虚词');
      assert.ok(!all.has('謎'), 'all 口径仍排除 unknown');

      const english = libraryRows(db, 'en', 'content');
      assert.deepEqual(english.get('learn'), {
        pos: 'VERB',
        reading: '',
        initial: 'L',
        songCount: 1,
        tokenCount: 3
      });
      assert.equal(english.get('apple')?.initial, 'A');
      assert.ok(!english.has('the'), '英语实词口径排除 DET');
    } finally {
      db.close();
    }
  }));

test('rebuildWordStats：totals 用精确歌曲并集，不用 song_count 求和', () =>
  createSchemaDb(async (dbPath) => {
    const db = new Database(dbPath);
    try {
      seedFixture(db);
      rebuildWordStats(db);

      assert.deepEqual(readTotals(db, 'ja', 'content', ''), {
        totalSongs: 2,
        totalCount: 10,
        totalWords: 4
      });
      assert.deepEqual(readTotals(db, 'ja', 'content', 'あ'), {
        totalSongs: 2,
        totalCount: 4,
        totalWords: 1
      });
      assert.deepEqual(readTotals(db, 'ja', 'noun', ''), {
        totalSongs: 2,
        totalCount: 5,
        totalWords: 2
      });
      assert.deepEqual(readTotals(db, 'ja', 'verb', ''), {
        totalSongs: 1,
        totalCount: 2,
        totalWords: 1
      });
      assert.deepEqual(readTotals(db, 'ja', 'all', ''), {
        totalSongs: 2,
        totalCount: 11,
        totalWords: 5
      });
      assert.deepEqual(readTotals(db, 'en', 'content', ''), {
        totalSongs: 1,
        totalCount: 5,
        totalWords: 2
      });
    } finally {
      db.close();
    }
  }));

test('rebuildWordStats：重复构建幂等，meta 版本使用共享常量', () =>
  createSchemaDb(async (dbPath) => {
    const db = new Database(dbPath);
    try {
      seedFixture(db);
      rebuildWordStats(db);
      const first = db.prepare('SELECT * FROM word_stats_library ORDER BY lang, pos_filter, base_form').all();
      const firstMeta = readMeta(db);
      assert.equal(firstMeta?.schema_version, WORD_STATS_SCHEMA_VERSION);
      assert.equal(Number(firstMeta?.source_token_rows), 17);

      rebuildWordStats(db);
      const second = db.prepare('SELECT * FROM word_stats_library ORDER BY lang, pos_filter, base_form').all();
      const secondMeta = readMeta(db);
      assert.deepEqual(second, first);
      assert.equal(secondMeta?.schema_version, WORD_STATS_SCHEMA_VERSION);
      assert.equal(Number(secondMeta?.source_token_rows), 17);
    } finally {
      db.close();
    }
  }));

test('rebuildWordStats：混排行 en token 进英语榜，不串入日语榜；totals 与明细一致', () =>
  createSchemaDb(async (dbPath) => {
    const db = new Database(dbPath);
    try {
      db.exec('DELETE FROM lyric_tokens; DELETE FROM song_lyrics;');
      db.prepare('INSERT INTO song_lyrics (id, song_id, timestamp, original_text) VALUES (?, ?, ?, ?)').run(
        1,
        'song-mixed',
        1,
        'ありがとう thank you'
      );
      db.prepare('INSERT INTO song_lyrics (id, song_id, timestamp, original_text) VALUES (?, ?, ?, ?)').run(
        2,
        'song-ja',
        2,
        '愛してる'
      );
      const insertToken = db.prepare(
        'INSERT INTO lyric_tokens (lyric_id, token_index, surface, reading, base_form, pos, lang) VALUES (?, ?, ?, ?, ?, ?, ?)'
      );
      insertToken.run(1, 0, 'ありがとう', 'ありがとう', 'ありがとう', '感動詞', 'ja');
      insertToken.run(1, 1, 'thank', null, 'thank', 'VERB', 'en');
      insertToken.run(1, 2, 'you', null, 'you', 'PRON', 'en');
      insertToken.run(2, 0, '愛し', 'あいし', '愛する', '動詞', 'ja');

      rebuildWordStats(db);

      const ja = libraryRows(db, 'ja', 'content');
      assert.equal(ja.has('thank'), false, '英语 token 不得进入日语榜');
      assert.equal(ja.has('you'), false);
      assert.deepEqual(ja.get('愛する'), {
        pos: '動詞',
        reading: 'あいし',
        initial: 'あ',
        songCount: 1,
        tokenCount: 1
      });

      const en = libraryRows(db, 'en', 'content');
      assert.deepEqual(en.get('thank'), {
        pos: 'VERB',
        reading: '',
        initial: 'T',
        songCount: 1,
        tokenCount: 1
      });
      assert.equal(en.has('ありがとう'), false, '日语 token 不得进入英语榜');

      const enAll = libraryRows(db, 'en', 'all');
      assert.equal(enAll.get('you')?.pos, 'PRON', '功能词只在 all 口径');

      assert.deepEqual(readTotals(db, 'en', 'content', ''), {
        totalSongs: 1,
        totalCount: 1,
        totalWords: 1
      });
      assert.deepEqual(readTotals(db, 'ja', 'content', ''), {
        totalSongs: 1,
        totalCount: 1,
        totalWords: 1
      });
    } finally {
      db.close();
    }
  }));

test('rebuildWordStats：失败整体回滚，保留上一版派生表与 meta', () =>
  createSchemaDb(async (dbPath) => {
    const db = new Database(dbPath);
    try {
      seedFixture(db);
      rebuildWordStats(db);
      const before = db.prepare('SELECT * FROM word_stats_library ORDER BY lang, pos_filter, base_form').all();
      const beforeTotals = db.prepare('SELECT * FROM word_stats_totals ORDER BY lang, pos_filter, initial').all();
      const beforeMeta = db.prepare('SELECT * FROM word_stats_meta').all();

      db.exec(`
        CREATE TRIGGER fail_word_stats_library
        BEFORE INSERT ON word_stats_library
        BEGIN
          SELECT RAISE(ABORT, 'forced word stats failure');
        END;
      `);
      assert.throws(() => rebuildWordStats(db), /forced word stats failure/);

      assert.deepEqual(
        db.prepare('SELECT * FROM word_stats_library ORDER BY lang, pos_filter, base_form').all(),
        before
      );
      assert.deepEqual(
        db.prepare('SELECT * FROM word_stats_totals ORDER BY lang, pos_filter, initial').all(),
        beforeTotals
      );
      assert.deepEqual(db.prepare('SELECT * FROM word_stats_meta').all(), beforeMeta);
    } finally {
      db.close();
    }
  }));

test('index 在 meta 缺失时自举派生表；rebuild 发出「正在重建词频统计」', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'okashi-word-stats-hooks-'));
  const dbPath = path.join(dir, 'index.sqlite');
  try {
    const messages: string[] = [];
    const indexer = new SqliteIndexer({
      dbPath,
      audioDirs: [dir],
      analyzer: new StubNlpAnalyzer(),
      onRebuildProgress: (progress) => {
        if (progress.message) {
          messages.push(progress.message);
        }
      }
    });

    await indexer.index();
    const db = new Database(dbPath, { readonly: true });
    try {
      assert.equal(Number(readMeta(db)?.schema_version), WORD_STATS_SCHEMA_VERSION);
      const tables = (
        db
          .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'word_stats_%' ORDER BY name")
          .all() as Array<{ name: string }>
      ).map((row) => row.name);
      assert.deepEqual(tables, ['word_stats_by_song', 'word_stats_library', 'word_stats_meta', 'word_stats_totals']);
    } finally {
      db.close();
    }

    await indexer.rebuild();
    assert.ok(messages.includes('正在重建词频统计'), `进度消息应包含重建词频统计：${messages.join(' | ')}`);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('rebuildWordStats：缺派生表时自行建表（删除类短事务不需要预先 ensure）', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'okashi-word-stats-self-heal-'));
  const dbPath = path.join(dir, 'index.sqlite');
  try {
    const db = new Database(dbPath);
    try {
      db.exec(`
        CREATE TABLE song_lyrics (
          id INTEGER PRIMARY KEY,
          song_id TEXT NOT NULL,
          timestamp REAL NOT NULL,
          original_text TEXT NOT NULL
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
        INSERT INTO song_lyrics (id, song_id, timestamp, original_text) VALUES (1, 'song-a', 1, '愛');
        INSERT INTO lyric_tokens (lyric_id, token_index, surface, reading, base_form, pos, lang)
          VALUES (1, 0, '愛', 'あい', '愛', '名詞', 'ja');
      `);

      rebuildWordStats(db);

      const tables = (
        db
          .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'word_stats_%' ORDER BY name")
          .all() as Array<{ name: string }>
      ).map((row) => row.name);
      assert.deepEqual(tables, ['word_stats_by_song', 'word_stats_library', 'word_stats_meta', 'word_stats_totals']);
      const countRow = db.prepare('SELECT COUNT(*) AS n FROM word_stats_by_song').get() as { n: number | bigint };
      assert.equal(Number(countRow.n), 1);
      assert.equal(Number(readMeta(db)?.schema_version), WORD_STATS_SCHEMA_VERSION);
    } finally {
      db.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('rebuildWordStats：物化中文拼音与韩语词形（韩语 reading 置空，cc-cedict 缺读音降级）', () =>
  createSchemaDb(async (dbPath) => {
    const db = new Database(dbPath);
    try {
      db.exec('DELETE FROM lyric_tokens; DELETE FROM song_lyrics;');
      db.prepare('INSERT INTO song_lyrics (id, song_id, timestamp, original_text) VALUES (?, ?, ?, ?)').run(
        1,
        'song-zhko',
        1,
        '快乐 的 사랑했어요'
      );
      const insertToken = db.prepare(
        'INSERT INTO lyric_tokens (lyric_id, token_index, surface, reading, base_form, pos, lang) VALUES (?, ?, ?, ?, ?, ?, ?)'
      );
      insertToken.run(1, 0, '快乐', 'kuài lè', '快乐', 'a', 'zh');
      insertToken.run(1, 1, '过夜', '*', '过夜', 'v', 'zh');
      insertToken.run(1, 2, '的', 'de', '的', 'uj', 'zh');
      insertToken.run(1, 3, '사랑했어요', null, '사랑하다', 'VV', 'ko');

      rebuildWordStats(db);

      const zhRows = libraryRows(db, 'zh', 'content');
      assert.deepEqual(zhRows.get('快乐'), {
        pos: 'a',
        reading: 'kuài lè',
        initial: 'K',
        songCount: 1,
        tokenCount: 1
      });
      assert.deepEqual(zhRows.get('过夜'), {
        pos: 'v',
        reading: '',
        initial: 'other',
        songCount: 1,
        tokenCount: 1
      });
      assert.equal(zhRows.has('的'), false, '助词 的 不应进默认实词口径');

      const koRows = libraryRows(db, 'ko', 'content');
      assert.deepEqual(koRows.get('사랑하다'), {
        pos: 'VV',
        reading: '',
        initial: 'ㅅ',
        songCount: 1,
        tokenCount: 1
      });
    } finally {
      db.close();
    }
  }));
