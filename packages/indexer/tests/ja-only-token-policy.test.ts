/**
 * 官方 NLP 只处理 ja（ADR-0054）。
 *
 * 阶段一与 enrich 都必须满足：
 *   - ja 正文行生成 token；
 *   - ko / zh / en / null 只写 original_text，零 token、零缓存；
 *   - 日语歌中的纯汉字行按 songPrimary 覆写为 ja；
 *   - 译文行零 token；
 *   - 旧非日语缓存不会被读取，也不会重新写回 lyric_tokens；
 *   - upsert 的写入口过滤非 ja token。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { StubJpNlpAnalyzer, type JpNlpAnalyzer, type LanguageCode, type Token } from '@okashi/jp-nlp';
import { SqliteIndexer, type IndexRecord } from '../src/index.js';

const JA_LINE = '君を想う';
const KO_LINE = '사랑해';
const ZH_LINE = '你好世界';
const EN_LINE = 'hello world';
const SYMBOL_LINE = '♪♪';
const MIXED_LINE = '君を想う hello';
const HAN_JA_LINE = '金輪際';
const TRANSLATION_LINE = '想着你';

async function makeFixture(): Promise<{ dir: string; dbPath: string }> {
  const dir = await mkdtemp(path.join(tmpdir(), 'okashi-ja-only-'));
  const songs: Array<[string, string]> = [
    ['ja', `[00:01.00]${JA_LINE}\n`],
    ['ko', `[00:01.00]${KO_LINE}\n`],
    ['zh', `[00:01.00]${ZH_LINE}\n`],
    ['en', `[00:01.00]${EN_LINE}\n`],
    ['symbol', `[00:01.00]${SYMBOL_LINE}\n`],
    ['mixed', `[00:01.00]${MIXED_LINE}\n`],
    ['han-ja', `[00:01.00]君のことが好き\n[00:02.00]${HAN_JA_LINE}\n`],
    ['translation', `[00:01.00]${JA_LINE}\n[00:01.00]${TRANSLATION_LINE}\n`]
  ];
  for (const [name, lrc] of songs) {
    await writeFile(path.join(dir, `${name}.mp3`), Buffer.from('dummy-audio-bytes'));
    await writeFile(path.join(dir, `${name}.lrc`), lrc, 'utf8');
  }
  return { dir, dbPath: path.join(dir, 'okashi.sqlite') };
}

function withDb<T>(dbPath: string, fn: (db: Database.Database) => T): T {
  const db = new Database(dbPath);
  try {
    return fn(db);
  } finally {
    db.close();
  }
}

function tokenCount(dbPath: string, text: string): number {
  return withDb(dbPath, (db) =>
    Number(
      (
        db
          .prepare(
            `SELECT COUNT(*) AS n FROM lyric_tokens lt
             JOIN song_lyrics sl ON sl.id = lt.lyric_id
             WHERE sl.original_text = ?`
          )
          .get(text) as { n: number }
      ).n
    )
  );
}

function tokenCountByLang(dbPath: string, lang: string): number {
  return withDb(dbPath, (db) =>
    Number((db.prepare('SELECT COUNT(*) AS n FROM lyric_tokens WHERE lang = ?').get(lang) as { n: number }).n)
  );
}

function cacheRowCount(dbPath: string, text: string): number {
  return withDb(dbPath, (db) =>
    Number(
      (
        db.prepare('SELECT COUNT(*) AS n FROM line_token_cache WHERE text_key LIKE ?').get(`%${text}`) as {
          n: number;
        }
      ).n
    )
  );
}

class PerCharAnalyzer implements JpNlpAnalyzer {
  readonly analyzed: string[] = [];

  async analyze(text: string): Promise<Token[]> {
    this.analyzed.push(text);
    return this.tokenize(text);
  }

  async analyzeBatch(texts: string[]): Promise<Token[][]> {
    this.analyzed.push(...texts);
    return texts.map((text) => this.tokenize(text));
  }

  private tokenize(text: string): Token[] {
    return [...text.trim()].map((char) => ({
      surface: char,
      base: `${char}!`,
      pos: '名詞',
      lang: 'ja' as LanguageCode
    }));
  }
}

test('阶段一：只有 ja 行生成 token，非日语行零 token / 零缓存', async () => {
  const { dir, dbPath } = await makeFixture();
  try {
    await new SqliteIndexer({ dbPath, libraryDir: dir, analyzer: new StubJpNlpAnalyzer() }).index();

    assert.ok(tokenCount(dbPath, JA_LINE) > 0, '日语正文行必须有 token');
    assert.ok(tokenCount(dbPath, MIXED_LINE) > 0, '含假名的日拉混排行按 ja 生成 token');
    assert.ok(tokenCount(dbPath, HAN_JA_LINE) > 0, '日语歌中的纯汉字行按 songPrimary 走 ja');

    for (const line of [KO_LINE, ZH_LINE, EN_LINE, SYMBOL_LINE, TRANSLATION_LINE]) {
      assert.equal(tokenCount(dbPath, line), 0, `${line} 必须零 token`);
      assert.equal(cacheRowCount(dbPath, line), 0, `${line} 不得写缓存`);
    }
    assert.equal(tokenCountByLang(dbPath, 'ko'), 0);
    assert.equal(tokenCountByLang(dbPath, 'zh'), 0);
    assert.equal(tokenCountByLang(dbPath, 'en'), 0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('rebuild：同样只生成 ja token，旧 ko 缓存不会被读取', async () => {
  const { dir, dbPath } = await makeFixture();
  try {
    const indexer = new SqliteIndexer({ dbPath, libraryDir: dir, analyzer: new StubJpNlpAnalyzer() });
    await indexer.index();
    withDb(dbPath, (db) => {
      db.prepare('INSERT INTO line_token_cache (text_key, tokens_json, updated_at) VALUES (?, ?, ?)').run(
        `test:ko:${KO_LINE}`,
        JSON.stringify([{ surface: '사', base: '사', pos: '名詞', lang: 'ko' }]),
        Date.now()
      );
    });

    await new SqliteIndexer({ dbPath, libraryDir: dir, analyzer: new StubJpNlpAnalyzer() }).rebuild();

    assert.ok(tokenCount(dbPath, JA_LINE) > 0, 'rebuild 后 ja 正文仍有 token');
    assert.ok(tokenCount(dbPath, HAN_JA_LINE) > 0, 'rebuild 后纯汉字日语行仍走 ja');
    for (const line of [KO_LINE, ZH_LINE, EN_LINE, SYMBOL_LINE, TRANSLATION_LINE]) {
      assert.equal(tokenCount(dbPath, line), 0, `${line} 在 rebuild 后必须零 token`);
    }
    assert.equal(cacheRowCount(dbPath, KO_LINE), 1, '旧缓存行保留但不被读取');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('远程投影：非日语正文只存原文，ja 正文生成 token', async () => {
  const { dir, dbPath } = await makeFixture();
  try {
    const indexer = new SqliteIndexer({ dbPath, libraryDir: dir, analyzer: new StubJpNlpAnalyzer() });
    const songId = await indexer.upsertRemoteTrack({
      provider: 'netease',
      externalId: 'ja-only-remote',
      title: 't',
      artists: ['a'],
      lyricState: 'ok',
      lyricLrc: `[00:01.00]${KO_LINE}\n[00:02.00]${JA_LINE}\n`
    });
    assert.equal(await indexer.projectRemoteTrack(songId), true);
    assert.equal(tokenCount(dbPath, KO_LINE), 0, '远程非日语行零 token');
    assert.ok(tokenCount(dbPath, JA_LINE) > 0, '远程日语行有 token');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('enrich 只分析 ja；旧 ko 缓存不会被读取或重新写回 token', async () => {
  const { dir, dbPath } = await makeFixture();
  try {
    await new SqliteIndexer({ dbPath, libraryDir: dir, analyzer: new StubJpNlpAnalyzer() }).index();

    // 模拟旧版本留下的 ko 缓存：key 含 :ko:，token 值足够独特，若被读取会写回 lyric_tokens。
    withDb(dbPath, (db) => {
      db.prepare('INSERT INTO line_token_cache (text_key, tokens_json, updated_at) VALUES (?, ?, ?)').run(
        `test:ko:${KO_LINE}`,
        JSON.stringify([{ surface: '사', base: '사', pos: '名詞', lang: 'ko' }]),
        Date.now()
      );
    });

    const analyzer = new PerCharAnalyzer();
    await new SqliteIndexer({
      dbPath,
      libraryDir: dir,
      analyzer,
      availableLanguages: new Set<LanguageCode>(['ja'])
    }).enrichTokens();

    assert.equal(analyzer.analyzed.includes(KO_LINE), false, '旧 ko 缓存不得让 ko 行进入分析器');
    assert.equal(tokenCount(dbPath, KO_LINE), 0, '旧 ko 缓存不得写回 lyric_tokens');
    assert.ok(analyzer.analyzed.includes(JA_LINE), 'ja 行照常 enrich');
    assert.ok(tokenCount(dbPath, JA_LINE) > 0);
    // 旧缓存行本身保留（不写迁移/清理代码），但永远不会被构造 key 命中。
    assert.equal(cacheRowCount(dbPath, KO_LINE), 1);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('upsert 写入口过滤非 ja token', async () => {
  const { dir, dbPath } = await makeFixture();
  try {
    const indexer = new SqliteIndexer({ dbPath, libraryDir: dir, analyzer: new StubJpNlpAnalyzer() });
    const records: IndexRecord[] = [
      { songId: 'manual', lineIndex: 0, time: 1, base: '', surface: '', rawText: 'manual line' },
      {
        songId: 'manual',
        lineIndex: 0,
        time: 1,
        tokenIndex: 0,
        base: '사',
        surface: '사',
        rawText: 'manual line',
        pos: '名詞',
        lang: 'ko'
      },
      {
        songId: 'manual',
        lineIndex: 0,
        time: 1,
        tokenIndex: 1,
        base: '君',
        surface: '君',
        rawText: 'manual line',
        pos: '名詞',
        lang: 'ja'
      }
    ];
    await indexer.upsert(records);

    withDb(dbPath, (db) => {
      const rows = db
        .prepare(
          `SELECT lt.lang, lt.base_form FROM lyric_tokens lt
           JOIN song_lyrics sl ON sl.id = lt.lyric_id
           WHERE sl.original_text = 'manual line'`
        )
        .all() as Array<{ lang: string; base_form: string }>;
      assert.deepEqual(rows, [{ lang: 'ja', base_form: '君' }], '只允许 ja token 落库');
    });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
